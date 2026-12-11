'use strict';

const config = require('../config');
const db = require('../db');
const { bad, notFound, forbidden } = require('../lib/http');
const { requireRole } = require('../lib/router');
const { audit, UUID_RE, str } = require('../lib/common');
const sessions = require('../lib/sessions');
const { createResetToken } = require('./auth');
const plans = require('../lib/plans');
const { publicPayment } = require('./plans');
const push = require('../lib/push');
const referrals = require('../lib/referrals');

const staff = requireRole('founder', 'admin');
const founderOnly = requireRole('founder');

// Admin views show account information only. Members' private journals, analyses and screenshots are never exposed here.
const ONLINE_MS = 3 * 60 * 1000;
function adminUser(u) {
  return {
    id: u.id, email: u.email, displayName: u.display_name, role: u.role, status: u.status, isVerified: u.is_verified,
    verifiedAt: u.verified_at, createdAt: u.created_at, lastLoginAt: u.last_login_at, lockedUntil: u.locked_until,
    avatarUrl: u.avatar_file_id ? `/api/files/${u.avatar_file_id}` : null,
    plan: plans.planOf(u).id, planUntil: plans.planOf(u).until, hasBlueCheck: plans.hasBlueCheck(u),
    seenAt: u.seen_at, online: Boolean(u.seen_at && Date.now() - new Date(u.seen_at).getTime() < ONLINE_MS),
  };
}

async function loadTarget(id) {
  if (!UUID_RE.test(id)) throw notFound('User not found.');
  const u = await db.one('SELECT * FROM users WHERE id = $1', [id]);
  if (!u) throw notFound('User not found.');
  return u;
}

function register(router) {
  router.get('/api/admin/overview', staff, async () => {
    const t0 = Date.now();
    const c = await db.one(`SELECT
        (SELECT count(*) FROM users)::int AS users,
        (SELECT count(*) FROM users WHERE created_at > now() - interval '7 days')::int AS users_7d,
        (SELECT count(*) FROM users WHERE status = 'suspended')::int AS suspended,
        (SELECT count(DISTINCT user_id) FROM sessions WHERE last_seen_at > now() - interval '24 hours')::int AS active_24h,
        (SELECT count(*) FROM users WHERE seen_at > now() - ${sessions.ONLINE_WINDOW_SQL})::int AS online_now,
        (SELECT count(*) FROM users WHERE is_verified AND role <> 'founder')::int AS verified,
        (SELECT count(*) FROM verification_requests WHERE status = 'pending')::int AS pending_verifications,
        (SELECT count(*) FROM momo_requests WHERE status = 'pending')::int AS pending_momo,
        (SELECT count(*) FROM password_help_requests WHERE handled_at IS NULL)::int AS password_help,
        (SELECT count(*) FROM users WHERE plan = 'pro' AND plan_until > now())::int AS pro_active,
        (SELECT count(DISTINCT coalesce(post_id, comment_id)) FROM community_reports WHERE handled_at IS NULL)::int AS community_reports,
        (SELECT count(*) FROM users WHERE plan = 'promax' AND plan_until > now())::int AS promax_active,
        (SELECT coalesce(sum(amount), 0) FROM payments WHERE status = 'success' AND paid_at >= date_trunc('month', now()))::bigint AS revenue_month,
        (SELECT coalesce(sum(amount), 0) FROM payments WHERE status = 'success')::bigint AS revenue_total,
        (SELECT count(*) FROM analyses)::int AS analyses,
        (SELECT count(*) FROM analyses WHERE created_at > now() - interval '24 hours')::int AS analyses_24h,
        (SELECT count(*) FROM journal_trades)::int AS trades,
        (SELECT pg_database_size(current_database()))::bigint AS db_bytes`);
    const dbMs = Date.now() - t0;
    const analysisHealth = await db.one(`SELECT
        count(*) FILTER (WHERE status = 'completed')::int AS completed,
        count(*) FILTER (WHERE status = 'failed')::int AS failed,
        count(*) FILTER (WHERE status = 'needs_clearer_image')::int AS unclear,
        count(*) FILTER (WHERE status = 'processing')::int AS processing,
        count(*) FILTER (WHERE decision = 'BUY')::int AS buy,
        count(*) FILTER (WHERE decision = 'SELL')::int AS sell,
        count(*) FILTER (WHERE decision = 'WAIT')::int AS wait,
        round(avg(duration_ms) FILTER (WHERE status = 'completed'))::int AS avg_ms
      FROM analyses WHERE created_at > now() - interval '7 days'`);
    return {
      counts: { users: c.users, onlineNow: c.online_now, verified: c.verified, pendingVerifications: c.pending_verifications, pendingMomo: c.pending_momo, passwordHelp: c.password_help, proActive: c.pro_active, communityReports: c.community_reports, proMaxActive: c.promax_active, revenueMonth: c.revenue_month / 100, revenueTotal: c.revenue_total / 100, newUsers7d: c.users_7d, suspended: c.suspended, active24h: c.active_24h, analyses: c.analyses, analyses24h: c.analyses_24h, journalTrades: c.trades },
      analysis7d: analysisHealth,
      health: {
        version: config.version,
        uptimeSeconds: Math.round(process.uptime()),
        memoryMb: Math.round(process.memoryUsage().rss / 1048576),
        database: { ok: true, latencyMs: dbMs, sizeMb: Math.round((c.db_bytes / 1048576) * 10) / 10 },
        services: config.services(),
        engineCheck: config.aiProbe || null,
      },
    };
  });

  router.get('/api/admin/users', staff, async (ctx) => {
    const q = (ctx.query.get('q') || '').trim().slice(0, 100);
    const page = Math.max(1, Math.min(1000, Number(ctx.query.get('page')) || 1));
    const size = 25;
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    const filter = ctx.query.get('filter') || 'all';
    if (!['all', 'online', 'verified', 'unverified', 'suspended', 'paid'].includes(filter)) throw bad('Unknown filter.');
    const rows = await db.many(
      `SELECT *, count(*) OVER()::int AS total FROM users
        WHERE ($1 = '' OR email ILIKE $2 OR display_name ILIKE $2)
          AND ($5 = 'all'
            OR ($5 = 'online' AND seen_at > now() - ${sessions.ONLINE_WINDOW_SQL})
            OR ($5 = 'verified' AND is_verified)
            OR ($5 = 'unverified' AND NOT is_verified)
            OR ($5 = 'suspended' AND status = 'suspended')
            OR ($5 = 'paid' AND plan <> 'free' AND plan_until > now()))
        ORDER BY (role = 'founder') DESC, (seen_at > now() - ${sessions.ONLINE_WINDOW_SQL}) DESC NULLS LAST, created_at DESC LIMIT $3 OFFSET $4`,
      [q, like, size, (page - 1) * size, filter]
    );
    return { users: rows.map(adminUser), total: rows[0] ? rows[0].total : 0, page, pageSize: size };
  });

  router.post('/api/admin/users/:id/status', staff, async (ctx) => {
    const body = await ctx.json();
    if (!['active', 'suspended'].includes(body.status)) throw bad('Status must be active or suspended.');
    const target = await loadTarget(ctx.params.id);
    if (target.role === 'founder') throw forbidden('The founder account cannot be suspended.');
    if (target.id === ctx.user.id) throw forbidden('You cannot change your own status.');
    if (target.role === 'admin' && ctx.user.role !== 'founder') throw forbidden('Only the founder can manage admins.');
    const u = await db.one('UPDATE users SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [target.id, body.status]);
    if (body.status === 'suspended') await sessions.destroyUserSessions(target.id);
    await audit(ctx, `admin.user_${body.status === 'active' ? 'reactivated' : 'suspended'}`, { targetType: 'user', targetId: target.id, details: { email: target.email } });
    return { user: adminUser(u) };
  });

  // Paid verification: the founder gives (or removes) the blue check after a member pays.
  router.post('/api/admin/users/:id/verify', founderOnly, async (ctx) => {
    const body = await ctx.json();
    if (typeof body.verified !== 'boolean') throw bad('verified must be true or false.');
    const target = await loadTarget(ctx.params.id);
    if (target.role === 'founder') throw forbidden('The founder is always verified.');
    const u = await db.one(
      'UPDATE users SET is_verified = $2, verified_at = CASE WHEN $2 THEN now() ELSE NULL END, updated_at = now() WHERE id = $1 RETURNING *',
      [target.id, body.verified]
    );
    await audit(ctx, body.verified ? 'admin.user_verified' : 'admin.user_unverified', { targetType: 'user', targetId: target.id, details: { email: target.email } });
    return { user: adminUser(u) };
  });

  router.get('/api/admin/verification-requests', staff, async (ctx) => {
    const status = ctx.query.get('status') || 'pending';
    if (!['pending', 'approved', 'declined'].includes(status)) throw bad('Unknown status.');
    const rows = await db.many(
      `SELECT v.*, u.display_name, u.email, u.avatar_file_id, u.seen_at, u.is_verified, u.role, u.status AS user_status, u.created_at AS user_created_at, u.last_login_at, u.verified_at, u.locked_until, u.id AS uid
         FROM verification_requests v JOIN users u ON u.id = v.user_id
        WHERE v.status = $1 ORDER BY v.created_at ${status === 'pending' ? 'ASC' : 'DESC'} LIMIT 100`,
      [status]
    );
    return {
      requests: rows.map((r) => ({
        id: r.id, status: r.status, paymentRef: r.payment_ref, payerName: r.payer_name, amount: r.amount, currency: r.currency,
        note: r.note, createdAt: r.created_at, decidedAt: r.decided_at,
        user: adminUser({ ...r, id: r.uid, status: r.user_status, created_at: r.user_created_at }),
      })),
    };
  });

  router.post('/api/admin/verification-requests/:id', founderOnly, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound('Request not found.');
    const body = await ctx.json();
    if (!['approve', 'decline'].includes(body.decision)) throw bad('Decision must be approve or decline.');
    const note = typeof body.note === 'string' ? str(body.note, 200) || '' : '';
    const result = await db.tx(async (c) => {
      const r = (await c.query("UPDATE verification_requests SET status = $2, note = $3, decided_at = now(), decided_by = $4 WHERE id = $1 AND status = 'pending' RETURNING *",
        [ctx.params.id, body.decision === 'approve' ? 'approved' : 'declined', note, ctx.user.id])).rows[0];
      if (!r) throw notFound('This request was already handled.');
      if (body.decision === 'approve') await c.query('UPDATE users SET is_verified = true, verified_at = now(), updated_at = now() WHERE id = $1', [r.user_id]);
      return r;
    });
    await audit(ctx, body.decision === 'approve' ? 'admin.user_verified' : 'admin.verification_declined', { targetType: 'user', targetId: result.user_id, details: { paymentRef: result.payment_ref } });
    return { ok: true };
  });

  // Mobile Money plan payments: the founder checks the MoMo account, then approves or declines.
  router.get('/api/admin/momo', staff, async (ctx) => {
    const status = ctx.query.get('status') || 'pending';
    if (!['pending', 'approved', 'declined'].includes(status)) throw bad('Unknown status.');
    const rows = await db.many(
      `SELECT m.*, u.display_name, u.email, u.avatar_file_id, u.seen_at, u.is_verified, u.role, u.status AS user_status, u.created_at AS user_created_at,
              u.last_login_at, u.verified_at, u.locked_until, u.plan AS user_plan, u.plan_until, u.id AS uid
         FROM momo_requests m JOIN users u ON u.id = m.user_id
        WHERE m.status = $1 ORDER BY m.created_at ${status === 'pending' ? 'ASC' : 'DESC'} LIMIT 100`,
      [status]
    );
    return {
      requests: rows.map((r) => ({
        id: r.id, status: r.status, plan: r.plan, period: r.period, amount: r.amount, currency: r.currency,
        momoRef: r.momo_ref, payerName: r.payer_name, payerNumber: r.payer_number, note: r.note, createdAt: r.created_at, decidedAt: r.decided_at,
        user: adminUser({ ...r, id: r.uid, status: r.user_status, created_at: r.user_created_at, plan: r.user_plan }),
      })),
    };
  });

  router.post('/api/admin/momo/:id', founderOnly, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound('Payment not found.');
    const body = await ctx.json();
    if (!['approve', 'decline'].includes(body.decision)) throw bad('Decision must be approve or decline.');
    const note = typeof body.note === 'string' ? str(body.note, 200) || '' : '';
    let reward = null;
    const result = await db.tx(async (c) => {
      const r = (await c.query("UPDATE momo_requests SET status = $2, note = $3, decided_at = now(), decided_by = $4 WHERE id = $1 AND status = 'pending' RETURNING *",
        [ctx.params.id, body.decision === 'approve' ? 'approved' : 'declined', note, ctx.user.id])).rows[0];
      if (!r) throw notFound('This payment was already handled.');
      if (body.decision !== 'approve') return { request: r, until: null };
      const user = (await c.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [r.user_id])).rows[0];
      const until = plans.extendUntil(user, r.plan, r.period);
      await c.query('UPDATE users SET plan = $2, plan_until = $3, updated_at = now() WHERE id = $1', [user.id, r.plan, until]);
      // Recorded as a payment too, so revenue and the member's history include it.
      const reference = `MOMO-${String(r.momo_ref).toUpperCase()}`;
      await c.query(
        `INSERT INTO payments (user_id, provider, reference, plan, period, amount, currency, status, channel, plan_until, paid_at)
         VALUES ($1, 'momo', $2, $3, $4, $5, $6, 'success', 'mobile_money', $7, now()) ON CONFLICT (reference) DO NOTHING`,
        [user.id, reference, r.plan, r.period, r.amount * 100, r.currency, until]
      );
      reward = await referrals.rewardInviter(c, user, reference);
      return { request: r, until };
    });
    const r = result.request;
    const name = plans.PLANS[r.plan].name;
    if (body.decision === 'approve') {
      push.notify(r.user_id, { title: `Payment received: ${name} is active`, body: `Thank you. ${name} is on until ${new Date(result.until).toDateString().slice(4)}. Your daily signals are ready, and your TEMPOFX VIP invite is on the Plans page.`, url: '/plans', tag: 'payment', urgent: true });
      if (reward && reward.inviterId) push.notify(reward.inviterId, { title: `You earned ${reward.days} free Pro days`, body: 'A friend you invited just upgraded. Thank you for sharing TEMPOFX.', url: '/invite', tag: 'referral' });
    } else {
      push.notify(r.user_id, { title: 'Your MoMo payment could not be confirmed', body: note || 'We could not find this payment. Please check the Transaction ID, or message the TEMPOFX team.', url: '/plans', tag: 'payment' });
    }
    await audit(ctx, body.decision === 'approve' ? 'admin.momo_approved' : 'admin.momo_declined', { targetType: 'user', targetId: r.user_id, details: { plan: r.plan, period: r.period, amount: r.amount, momoRef: r.momo_ref } });
    return { ok: true };
  });

  // Payments: every Paystack checkout, newest first. Plans switch on by themselves; this is the record.
  router.get('/api/admin/payments', staff, async (ctx) => {
    const status = ctx.query.get('status') || 'success';
    if (!['success', 'pending', 'failed', 'abandoned', 'all'].includes(status)) throw bad('Unknown status.');
    const rows = await db.many(
      `SELECT p.*, u.display_name, u.email, u.avatar_file_id, u.id AS uid FROM payments p JOIN users u ON u.id = p.user_id
        WHERE ($1 = 'all' OR p.status = $1) ORDER BY coalesce(p.paid_at, p.created_at) DESC LIMIT 100`, [status]);
    return {
      payments: rows.map((r) => ({ ...publicPayment(r), user: { id: r.uid, displayName: r.display_name, email: r.email, avatarUrl: r.avatar_file_id ? `/api/files/${r.avatar_file_id}` : null } })),
      ready: config.services().payments.configured,
      live: config.services().payments.live,
    };
  });

  // The founder can give a plan (a gift, a prize, a refund made good) or end one.
  router.post('/api/admin/users/:id/plan', founderOnly, async (ctx) => {
    const body = await ctx.json();
    const target = await loadTarget(ctx.params.id);
    if (target.role === 'founder' || target.role === 'admin') throw bad('Staff accounts already have every feature.');
    let u;
    if (body.plan === 'free') {
      u = await db.one("UPDATE users SET plan = 'free', plan_until = NULL, updated_at = now() WHERE id = $1 RETURNING *", [target.id]);
    } else {
      if (!['pro', 'promax'].includes(body.plan)) throw bad('Plan must be free, pro or promax.');
      if (!plans.PERIODS[body.period]) throw bad('Choose 1 week, 1 month or 3 months.');
      u = await db.one('UPDATE users SET plan = $2, plan_until = $3, updated_at = now() WHERE id = $1 RETURNING *', [target.id, body.plan, plans.extendUntil(target, body.plan, body.period)]);
    }
    await audit(ctx, 'admin.plan_changed', { targetType: 'user', targetId: target.id, details: { email: target.email, plan: body.plan, period: body.period || null } });
    return { user: adminUser(u) };
  });

  // Password help: members who used "Forgot password" while no email service is connected.
  router.get('/api/admin/password-help', staff, async () => {
    const rows = await db.many(
      `SELECT u.*, p.id AS request_id, p.created_at AS requested_at FROM password_help_requests p JOIN users u ON u.id = p.user_id
        WHERE p.handled_at IS NULL ORDER BY p.created_at ASC LIMIT 100`);
    return { requests: rows.map((r) => ({ id: r.request_id, createdAt: r.requested_at, user: adminUser(r) })) };
  });

  router.post('/api/admin/password-help/:id/link', staff, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound('Request not found.');
    const req = await db.one('SELECT p.id, p.user_id, u.email, u.display_name, u.role FROM password_help_requests p JOIN users u ON u.id = p.user_id WHERE p.id = $1 AND p.handled_at IS NULL', [ctx.params.id]);
    if (!req) throw notFound('This request was already handled.');
    if (req.role === 'founder' && ctx.user.role !== 'founder') throw forbidden('Only the founder can reset the founder account.');
    if (req.role === 'admin' && ctx.user.role !== 'founder') throw forbidden('Only the founder can do this for an admin.');
    const link = await createResetToken(req.user_id, ctx.user.id);
    await db.query('UPDATE password_help_requests SET handled_at = now(), handled_by = $2 WHERE id = $1', [req.id, ctx.user.id]);
    await audit(ctx, 'admin.reset_link_created', { targetType: 'user', targetId: req.user_id, details: { email: req.email, via: 'password_help' } });
    return { link, email: req.email, displayName: req.display_name, minutes: 60 };
  });

  router.post('/api/admin/users/:id/role', founderOnly, async (ctx) => {
    const body = await ctx.json();
    // The founder role can never be granted through the API.
    if (!['user', 'admin'].includes(body.role)) throw bad('Role must be user or admin.');
    const target = await loadTarget(ctx.params.id);
    if (target.role === 'founder') throw forbidden('The founder role cannot be changed.');
    const u = await db.one('UPDATE users SET role = $2, updated_at = now() WHERE id = $1 RETURNING *', [target.id, body.role]);
    await audit(ctx, 'admin.role_changed', { targetType: 'user', targetId: target.id, details: { from: target.role, to: body.role } });
    return { user: adminUser(u) };
  });

  router.post('/api/admin/users/:id/reset-link', staff, async (ctx) => {
    const target = await loadTarget(ctx.params.id);
    if (target.role === 'founder' && ctx.user.id !== target.id) throw forbidden();
    if (target.role === 'admin' && ctx.user.role !== 'founder') throw forbidden('Only the founder can do this for an admin.');
    const link = await createResetToken(target.id, ctx.user.id);
    await audit(ctx, 'admin.reset_link_created', { targetType: 'user', targetId: target.id, details: { email: target.email } });
    return { link, expiresInMinutes: 60 };
  });

  router.get('/api/admin/audit', staff, async (ctx) => {
    const page = Math.max(1, Math.min(1000, Number(ctx.query.get('page')) || 1));
    const size = 50;
    const rows = await db.many(
      `SELECT a.id, a.action, a.target_type, a.target_id, a.ip, a.details, a.created_at, u.email AS actor_email, u.display_name AS actor_name
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
        ORDER BY a.created_at DESC LIMIT $1 OFFSET $2`,
      [size, (page - 1) * size]
    );
    return {
      entries: rows.map((r) => ({ id: r.id, action: r.action, targetType: r.target_type, targetId: r.target_id, ip: r.ip, details: r.details, at: r.created_at, actorEmail: r.actor_email, actorName: r.actor_name })),
      page,
      pageSize: size,
    };
  });

  router.get('/api/admin/config', staff, async () => {
    const rows = await db.many('SELECT key, value, updated_at FROM app_config ORDER BY key');
    return { config: Object.fromEntries(rows.map((r) => [r.key, r.value])) };
  });

  router.put('/api/admin/config', founderOnly, async (ctx) => {
    const body = await ctx.json();
    const changes = {};
    if ('registrations_open' in body) {
      if (typeof body.registrations_open !== 'boolean') throw bad('registrations_open must be true or false.');
      changes.registrations_open = body.registrations_open;
    }
    if ('daily_analysis_limit' in body) {
      const n = Number(body.daily_analysis_limit);
      if (!Number.isInteger(n) || n < 1 || n > 500) throw bad('Daily analysis limit must be a whole number from 1 to 500.');
      changes.daily_analysis_limit = n;
    }
    if ('broker_access' in body) {
      if (!['founder', 'all'].includes(body.broker_access)) throw bad('broker_access must be founder or all.');
      changes.broker_access = body.broker_access;
    }
    if ('verification_pay_number' in body) {
      const raw = typeof body.verification_pay_number === 'string' ? body.verification_pay_number.trim() : null;
      const v = raw === null || /[^\d+\s().-]/.test(raw) ? null : raw.replace(/[^\d+]/g, '');
      if (v === null || (v && !/^\+?\d{9,15}$/.test(v))) throw bad('Enter the mobile money number that receives payments, like 024 123 4567.');
      changes.verification_pay_number = v;
    }
    if ('verification_pay_name' in body) {
      const v = typeof body.verification_pay_name === 'string' ? str(body.verification_pay_name, 60) : null;
      if (v === null) throw bad('Enter the name on the mobile money account.');
      changes.verification_pay_name = v || '';
    }
    if ('verification_whatsapp' in body) {
      const raw = typeof body.verification_whatsapp === 'string' ? body.verification_whatsapp.trim() : null;
      const v = raw === null || /[^\d+\s().-]/.test(raw) ? null : raw.replace(/[^\d+]/g, '');
      if (v === null || (v && !/^\+?\d{9,15}$/.test(v))) throw bad('Enter a WhatsApp number with country code, like +233 24 123 4567.');
      changes.verification_whatsapp = v;
    }
    if ('verification_currency' in body) {
      if (!['GHS', 'USD', 'EUR', 'GBP', 'NGN', 'KES', 'ZAR', 'XOF'].includes(body.verification_currency)) throw bad('Choose a supported currency.');
      changes.verification_currency = body.verification_currency;
    }
    if ('verification_price' in body) {
      const n = Number(body.verification_price);
      if (!Number.isInteger(n) || n < 0 || n > 10000) throw bad('Verification price must be a whole number.');
      changes.verification_price = n;
    }
    if ('plan_prices' in body) {
      const v = body.plan_prices;
      const out = {};
      for (const p of ['pro', 'promax']) {
        out[p] = {};
        for (const k of Object.keys(plans.PERIODS)) {
          const n = Number(v && v[p] && v[p][k]);
          if (!Number.isInteger(n) || n < 1 || n > 100000) throw bad('Every plan price must be a whole number of cedis.');
          out[p][k] = n;
        }
      }
      changes.plan_prices = out;
    }
    if ('plan_prices_usd' in body) {
      const v = body.plan_prices_usd;
      const out = {};
      for (const p of ['pro', 'promax']) {
        out[p] = {};
        for (const k of Object.keys(plans.PERIODS)) {
          const n = Number(v && v[p] && v[p][k]);
          if (!Number.isInteger(n) || n < 1 || n > 10000) throw bad('Every dollar price must be a whole number of dollars.');
          out[p][k] = n;
        }
      }
      changes.plan_prices_usd = out;
    }
    if ('usd_ghs_rate' in body) {
      const n = Number(body.usd_ghs_rate);
      if (!Number.isFinite(n) || n <= 1 || n >= 100) throw bad('The dollar rate must be the number of cedis for 1 dollar, for example 11.5.');
      changes.usd_ghs_rate = Math.round(n * 100) / 100;
    }
    if ('announcement' in body) {
      const v = typeof body.announcement === 'string' ? str(body.announcement, 240) : null;
      if (v === null) throw bad('Announcement must be 240 characters or fewer.');
      changes.announcement = v;
    }
    const unknown = Object.keys(body).filter((k) => !(k in changes));
    if (unknown.length) throw bad(`Unknown setting: ${unknown[0]}`);
    for (const [k, v] of Object.entries(changes)) {
      await db.query(
        `INSERT INTO app_config (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [k, JSON.stringify(v), ctx.user.id]
      );
    }
    await audit(ctx, 'admin.config_updated', { details: changes });
    const rows = await db.many('SELECT key, value FROM app_config ORDER BY key');
    return { config: Object.fromEntries(rows.map((r) => [r.key, r.value])) };
  });
}

module.exports = { register };
