'use strict';

// Plans and payments. A member picks a plan, pays on Paystack (MoMo or card), and the plan switches on
// automatically the moment Paystack confirms the money: through the signed webhook, or when the member
// comes back to the app. Both paths run the same check, and a payment can only ever be applied once.

const crypto = require('crypto');
const config = require('../config');
const db = require('../db');
const { bad, notFound, HttpError } = require('../lib/http');
const { requireUser } = require('../lib/router');
const { limiter } = require('../lib/security');
const { audit, publicUser, getConfig } = require('../lib/common');
const plans = require('../lib/plans');
const paystack = require('../lib/paystack');
const referrals = require('../lib/referrals');
const push = require('../lib/push');

function publicPayment(p) {
  return {
    reference: p.reference, plan: p.plan, period: p.period, amount: p.amount / 100, currency: p.currency,
    status: p.status, channel: p.channel, message: p.message, planUntil: p.plan_until, paidAt: p.paid_at, createdAt: p.created_at,
  };
}

// Applies a confirmed Paystack transaction. Checks the amount and currency against what we asked for.
async function settle(reference, tx) {
  let reward = null;
  const out = await db.tx(async (client) => {
    const pay = (await client.query('SELECT * FROM payments WHERE reference = $1 FOR UPDATE', [reference])).rows[0];
    if (!pay) return null;
    if (pay.status === 'success') return { payment: pay, applied: false };
    const ok = tx && tx.status === 'success' && Number(tx.amount) === pay.amount && String(tx.currency).toUpperCase() === pay.currency;
    if (!ok) {
      const status = tx && ['failed', 'abandoned'].includes(tx.status) ? tx.status : tx && tx.status === 'success' ? 'failed' : 'pending';
      const message = tx && tx.status === 'success' ? 'Amount or currency did not match the plan price.' : (tx && tx.gateway_response) || null;
      const row = (await client.query('UPDATE payments SET status = $2, message = $3, updated_at = now() WHERE id = $1 RETURNING *', [pay.id, status, message ? String(message).slice(0, 200) : null])).rows[0];
      return { payment: row, applied: false };
    }
    const user = (await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [pay.user_id])).rows[0];
    let until = null;
    if (pay.plan === 'verify') {
      await client.query('UPDATE users SET is_verified = true, verified_at = coalesce(verified_at, now()), updated_at = now() WHERE id = $1', [user.id]);
      await client.query("UPDATE verification_requests SET status = 'approved', note = 'Paid online', decided_at = now() WHERE user_id = $1 AND status = 'pending'", [user.id]);
    } else {
      until = plans.extendUntil(user, pay.plan, pay.period);
      await client.query('UPDATE users SET plan = $2, plan_until = $3, updated_at = now() WHERE id = $1', [user.id, pay.plan, until]);
      reward = await referrals.rewardInviter(client, user, pay.reference);
    }
    const row = (await client.query(
      `UPDATE payments SET status = 'success', channel = $2, message = NULL, plan_until = $3, paid_at = COALESCE($4::timestamptz, now()), updated_at = now() WHERE id = $1 RETURNING *`,
      [pay.id, tx.channel ? String(tx.channel).slice(0, 30) : null, until, tx.paid_at || null]
    )).rows[0];
    return { payment: row, applied: true };
  });
  if (out && out.applied) {
    const p = out.payment;
    const name = p.plan === 'promax' ? 'Pro Max' : p.plan === 'pro' ? 'Pro' : null;
    push.notify(p.user_id, name
      ? { title: `Payment received: ${name} is active`, body: `Thank you. ${name} is on until ${new Date(p.plan_until).toDateString().slice(4)}. Your daily signals are ready, and your TEMPOFX VIP invite is on the Plans page.`, url: '/plans', tag: 'payment', urgent: true }
      : { title: 'Payment received: blue check is on', body: 'Your profile now shows the verified blue check.', url: '/account', tag: 'payment', urgent: true });
    if (reward && reward.inviterId) {
      push.notify(reward.inviterId, { title: `You earned ${reward.days} free Pro days`, body: 'A friend you invited just upgraded. Thank you for sharing TEMPOFX.', url: '/invite', tag: 'referral' });
    }
  }
  return out;
}

async function catalogue() {
  const prices = await plans.prices();
  return plans.PLAN_IDS.map((id) => {
    const p = plans.PLANS[id];
    return {
      id, name: p.name, tagline: p.tagline, features: p.features, analyses: p.analyses,
      prices: id === 'free' ? null : prices[id],
    };
  });
}

function register(router) {
  // Public price list (website pricing page): no account needed.
  router.get('/api/public/plans', async () => ({
    plans: await catalogue(),
    periods: Object.keys(plans.PERIODS).map((id) => ({ id, label: plans.PERIOD_LABELS[id], days: plans.PERIODS[id] })),
    currency: plans.CURRENCY,
    verifyPrice: Number((await db.one("SELECT value FROM app_config WHERE key = 'verification_price'"))?.value ?? 120),
  }));

  router.get('/api/plans', requireUser, async (ctx) => {
    const current = plans.planOf(ctx.user);
    const last = await db.many('SELECT * FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 5', [ctx.user.id]);
    return {
      plans: await catalogue(),
      periods: Object.keys(plans.PERIODS).map((id) => ({ id, label: plans.PERIOD_LABELS[id], days: plans.PERIODS[id] })),
      currency: plans.CURRENCY,
      current: { plan: current.id, until: current.until, unlimited: current.unlimited },
      payments: { ready: config.services().payments.configured },
      history: last.map(publicPayment),
    };
  });

  router.post('/api/plans/checkout', requireUser, async (ctx) => {
    const body = await ctx.json();
    const planId = body.plan;
    const isVerify = planId === 'verify';
    const period = isVerify ? 'once' : body.period;
    if (!['pro', 'promax', 'verify'].includes(planId)) throw bad('Choose Pro or Pro Max.');
    if (!isVerify && !plans.PERIODS[period]) throw bad('Choose 1 week, 1 month or 3 months.');
    if (plans.isStaff(ctx.user)) throw bad('Your account already has every feature, with no limits.');
    if (isVerify && ctx.user.is_verified) throw bad('Your account already has the blue check.');
    const current = plans.planOf(ctx.user);
    if (!isVerify && plans.RANK[current.id] > plans.RANK[planId]) {
      throw bad(`You are on ${plans.PLANS[current.id].name} until ${new Date(current.until).toUTCString().slice(5, 16)}. You can renew ${plans.PLANS[current.id].name} or choose Pro after it ends.`);
    }
    if (!config.services().payments.configured) {
      throw new HttpError(503, 'payments_offline', 'Online payment is being connected right now. Please try again shortly.');
    }
    limiter.hit(`checkout:${ctx.user.id}`, 10, 10 * 60 * 1000);
    const price = isVerify ? Number(await getConfig('verification_price', 120)) : (await plans.prices())[planId][period];
    if (!Number.isInteger(price) || price < 1) throw bad('This item is not for sale right now.');
    const itemName = isVerify ? 'TEMPOFX blue check' : `TEMPOFX ${plans.PLANS[planId].name}, ${plans.PERIOD_LABELS[period]}`;
    const reference = `TFX${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`.toUpperCase();
    await db.query(
      'INSERT INTO payments (user_id, reference, plan, period, amount, currency) VALUES ($1,$2,$3,$4,$5,$6)',
      [ctx.user.id, reference, planId, period, price * 100, plans.CURRENCY]
    );
    let init;
    try {
      init = await paystack.initialize({
        email: ctx.user.email,
        amount: price * 100,
        currency: plans.CURRENCY,
        reference,
        callbackUrl: `${config.appUrl}${isVerify ? '/account' : '/plans'}`,
        metadata: {
          cancel_action: `${config.appUrl}${isVerify ? '/account' : '/plans'}`,
          user_id: ctx.user.id,
          plan: planId,
          period,
          custom_fields: [
            { display_name: 'Item', variable_name: 'item', value: itemName },
            { display_name: 'Member', variable_name: 'member', value: ctx.user.display_name },
          ],
        },
      });
    } catch (err) {
      await db.query("UPDATE payments SET status = 'failed', message = $2, updated_at = now() WHERE reference = $1", [reference, String(err.message).slice(0, 200)]);
      throw new HttpError(502, 'payment_start_failed', err instanceof paystack.PaystackError ? `Payment could not start: ${err.message}` : 'Payment could not start. Please try again.');
    }
    await audit(ctx, 'plan.checkout_started', { targetType: 'payment', targetId: reference, details: { plan: planId, period, amount: price } });
    return { authorizationUrl: init.authorization_url, reference };
  });

  // Called when the member returns from Paystack. Asks Paystack directly whether the money arrived.
  router.post('/api/plans/verify', requireUser, async (ctx) => {
    const body = await ctx.json();
    const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
    if (!/^[A-Z0-9]{8,40}$/.test(reference)) throw bad('Unknown payment reference.');
    limiter.hit(`verify:${ctx.user.id}`, 30, 10 * 60 * 1000);
    const pay = await db.one('SELECT * FROM payments WHERE reference = $1 AND user_id = $2', [reference, ctx.user.id]);
    if (!pay) throw notFound('Payment not found.');
    let result = { payment: pay, applied: false };
    if (pay.status !== 'success') {
      let tx = null;
      try {
        tx = await paystack.verify(reference);
      } catch (err) {
        if (!(err instanceof paystack.PaystackError)) throw err;
      }
      if (tx) result = (await settle(reference, tx)) || result;
    }
    if (result.applied) await audit(ctx, 'plan.activated', { targetType: 'payment', targetId: reference, details: { plan: pay.plan, period: pay.period, via: 'return' } });
    const user = await db.one('SELECT * FROM users WHERE id = $1', [ctx.user.id]);
    return { payment: publicPayment(result.payment), user: publicUser(user) };
  });

  // Paystack tells us about every payment here, even if the member closes the app before coming back.
  router.post('/api/paystack/webhook', async (ctx) => {
    const raw = await ctx.raw(64 * 1024);
    if (!paystack.validSignature(raw, ctx.req.headers['x-paystack-signature'])) throw new HttpError(401, 'bad_signature', 'Invalid signature.');
    let event;
    try {
      event = JSON.parse(raw.toString('utf8'));
    } catch {
      throw bad('Invalid JSON.');
    }
    const reference = event && event.data && typeof event.data.reference === 'string' ? event.data.reference : '';
    if (event.event === 'charge.success' && reference) {
      // Confirm with Paystack directly before switching anything on.
      let tx = null;
      try {
        tx = await paystack.verify(reference);
      } catch (err) {
        if (!(err instanceof paystack.PaystackError)) throw err;
        throw new HttpError(503, 'verify_failed', 'Could not confirm the payment yet.'); // Paystack retries.
      }
      const result = await settle(reference, tx);
      if (result && result.applied) {
        await audit(ctx, 'plan.activated', { actorId: result.payment.user_id, targetType: 'payment', targetId: reference, details: { plan: result.payment.plan, period: result.payment.period, via: 'webhook' } });
      }
    }
    return { ok: true };
  });
}

// Safety net: every few minutes, asks Paystack about recent unfinished payments, so a plan still switches on
// if the member closed the app before returning and the webhook was not delivered.
async function reconcilePending() {
  if (!config.services().payments.configured) return 0;
  const rows = await db.many(
    `SELECT reference FROM payments WHERE status = 'pending' AND created_at < now() - interval '1 minute'
       AND created_at > now() - interval '48 hours' ORDER BY created_at LIMIT 25`);
  let applied = 0;
  for (const r of rows) {
    try {
      const tx = await paystack.verify(r.reference);
      const result = await settle(r.reference, tx);
      if (result && result.applied) {
        applied += 1;
        await audit({ ip: 'paystack' }, 'plan.activated', { actorId: result.payment.user_id, targetType: 'payment', targetId: r.reference, details: { plan: result.payment.plan, period: result.payment.period, via: 'check' } });
      }
    } catch (err) {
      if (!(err instanceof paystack.PaystackError)) console.error(JSON.stringify({ level: 'error', msg: 'payment check failed', error: err.message }));
    }
  }
  // Checkouts nobody finished within two days are closed off.
  await db.query("UPDATE payments SET status = 'abandoned', updated_at = now() WHERE status = 'pending' AND created_at < now() - interval '48 hours'");
  return applied;
}

module.exports = { register, settle, publicPayment, reconcilePending };
