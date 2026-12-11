'use strict';

// Plans and automatic payments. A stand-in Paystack server plays the real one, so no real money moves.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const { Client } = require('pg');
const { resetDatabase, startServer, client, TEST_DB } = require('./helpers');

const PW = 'StrongPass2026';
const SECRET = 'sk_test_tempofx_stand_in_key';
const DAY = 86400000;

// ---------- Stand-in Paystack ----------
const paystack = { inits: [], tx: {}, auth: new Set() };
let fake;
function startFake() {
  const server = http.createServer((req, res) => {
    paystack.auth.add(req.headers.authorization);
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.method === 'POST' && req.url === '/transaction/initialize') {
        const b = JSON.parse(body);
        paystack.inits.push(b);
        paystack.tx[b.reference] = { status: 'ongoing', amount: b.amount, currency: b.currency };
        return send(200, { status: true, data: { authorization_url: `https://checkout.paystack.test/${b.reference}`, access_code: 'ac', reference: b.reference } });
      }
      const m = /^\/transaction\/verify\/([A-Z0-9]+)$/.exec(req.url);
      if (req.method === 'GET' && m) {
        const t = paystack.tx[m[1]];
        if (!t) return send(404, { status: false, message: 'Transaction reference not found' });
        return send(200, { status: true, data: { reference: m[1], channel: 'mobile_money', paid_at: new Date().toISOString(), gateway_response: t.status === 'failed' ? 'Declined' : 'Approved', ...t } });
      }
      send(404, { status: false, message: 'not found' });
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve(server)));
}

let srv;
let founder;
let ama;
let amaId;
let kojo;
let kojoId;
let db;

const sign = (raw) => crypto.createHmac('sha512', SECRET).update(raw).digest('hex');
async function webhook(event) {
  const raw = JSON.stringify(event);
  const res = await fetch(`${srv.base}/api/paystack/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-paystack-signature': sign(raw) }, body: raw });
  return res.status;
}
async function checkout(c, plan, period) {
  const r = await c.post('/api/plans/checkout', { plan, period });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.reference;
}
const me = async (c) => (await c.get('/api/auth/me')).data.user;

test.before(async () => {
  resetDatabase();
  fake = await startFake();
  srv = await startServer({ PAYSTACK_SECRET_KEY: SECRET, PAYSTACK_TEST_BASE_URL: `http://127.0.0.1:${fake.address().port}` });
  founder = client(srv.base);
  ama = client(srv.base);
  kojo = client(srv.base);
  await founder.post('/api/auth/register', { displayName: 'TEMPOFX', email: 'founder@tempofx.test', password: PW });
  amaId = (await ama.post('/api/auth/register', { displayName: 'Ama Trader', email: 'ama@test.dev', password: PW })).data.user.id;
  kojoId = (await kojo.post('/api/auth/register', { displayName: 'Kojo Pips', email: 'kojo@test.dev', password: PW })).data.user.id;
  db = new Client({ connectionString: TEST_DB });
  await db.connect();
});
test.after(async () => {
  if (db) await db.end();
  if (srv) await srv.stop();
  if (fake) fake.close();
});

test('new members start on Free and see all three plans with prices', async () => {
  const u = await me(ama);
  assert.equal(u.plan, 'free');
  assert.equal(u.planUntil, null);
  const r = await ama.get('/api/plans');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.plans.map((p) => p.id), ['free', 'pro', 'promax']);
  assert.deepEqual(r.data.plans[1].prices, { week: 20, month: 70, quarter: 180 });
  assert.deepEqual(r.data.plans[2].prices, { week: 40, month: 140, quarter: 360 });
  assert.equal(r.data.currency, 'GHS');
  assert.equal(r.data.payments.ready, true);
  assert.equal(r.data.current.plan, 'free');
});

test('Free gives 5 analyses in total; the 6th asks to upgrade', async () => {
  const q = (await ama.get('/api/analyses/quota')).data;
  assert.deepEqual([q.limit, q.remaining, q.per], [5, 5, 'total']);
  for (let i = 0; i < 5; i++) {
    await db.query("INSERT INTO analyses (user_id, status, created_at) VALUES ($1, 'completed', now() - interval '3 days')", [amaId]);
  }
  await db.query("INSERT INTO analyses (user_id, status) VALUES ($1, 'failed')", [amaId]);
  assert.equal((await ama.get('/api/analyses/quota')).data.remaining, 0, 'old analyses count for Free; failed ones never do');
  const blocked = await ama.upload('/api/analyses', Buffer.from('x'), 'image/png');
  assert.equal(blocked.status, 402);
  assert.equal(blocked.data.error.code, 'plan_limit');
  assert.equal(blocked.data.error.details.upgrade, true);
});

test('Free members cannot use the MT5 dashboard or the performance report', async () => {
  const r = await ama.upload('/api/account-sync', Buffer.from('x'), 'image/png');
  assert.equal(r.status, 402);
  assert.equal(r.data.error.code, 'plan_required');
  assert.equal((await ama.get('/api/analyses/report')).status, 402);
});

test('paying switches Pro on automatically, once, for the right time', async () => {
  const ref = await checkout(ama, 'pro', 'month');
  const init = paystack.inits.at(-1);
  assert.equal(init.amount, 7000, 'GH₵70 in pesewas');
  assert.equal(init.currency, 'GHS');
  assert.equal(init.email, 'ama@test.dev');
  assert.deepEqual(init.channels, ['mobile_money', 'card']);
  assert.match(init.callback_url, /\/plans$/);
  assert.ok(paystack.auth.has(`Bearer ${SECRET}`), 'the secret key is only sent to Paystack');

  // Not paid yet: nothing changes.
  let v = await ama.post('/api/plans/verify', { reference: ref });
  assert.equal(v.data.payment.status, 'pending');
  assert.equal(v.data.user.plan, 'free');

  // Paid.
  paystack.tx[ref].status = 'success';
  v = await ama.post('/api/plans/verify', { reference: ref });
  assert.equal(v.data.payment.status, 'success');
  assert.equal(v.data.user.plan, 'pro');
  const until = new Date(v.data.user.planUntil).getTime();
  assert.ok(Math.abs(until - (Date.now() + 30 * DAY)) < 60000, 'one month from now');

  // Coming back again, or Paystack's webhook arriving too, never adds the month twice.
  await ama.post('/api/plans/verify', { reference: ref });
  assert.equal(await webhook({ event: 'charge.success', data: { reference: ref } }), 200);
  assert.equal(new Date((await me(ama)).planUntil).getTime(), until);

  const q = (await ama.get('/api/analyses/quota')).data;
  assert.deepEqual([q.limit, q.per, q.plan], [15, 'day', 'pro']);

  // The Pro performance report counts only the member's own BUY and SELL results.
  await db.query(`INSERT INTO analyses (user_id, status, instrument, timeframe, decision, confidence, outcome) VALUES
    ($1, 'completed', 'XAUUSD', 'M15', 'SELL', 82, 'tp2'), ($1, 'completed', 'XAUUSD', 'M15', 'BUY', 74, 'sl'),
    ($1, 'completed', 'EURUSD', 'H1', 'BUY', 66, 'tp1'), ($1, 'completed', 'EURUSD', 'H1', 'WAIT', 60, NULL)`, [amaId]);
  const rep = (await ama.get('/api/analyses/report')).data;
  assert.deepEqual([rep.overall.signals, rep.overall.wins, rep.overall.losses, rep.overall.hitRate, rep.tp2], [3, 2, 1, 67, 1]);
  assert.deepEqual(rep.byInstrument.find((g) => g.key === 'XAUUSD'), { key: 'XAUUSD', signals: 2, wins: 1, losses: 1, notTriggered: 0, hitRate: 50 });
  assert.equal(rep.byConfidence.find((g) => g.key === '80% and above').hitRate, 100);
  assert.equal((await kojo.get('/api/analyses/report')).status, 402, 'Kojo is still on Free here');
  assert.equal(q.remaining, 15, 'old trial analyses are outside the last 24 hours');
  assert.notEqual((await ama.upload('/api/account-sync', Buffer.from('x'), 'image/png')).status, 402, 'MT5 dashboard is open on Pro');
});

test('renewing adds the new time on top of what is left', async () => {
  const before = new Date((await me(ama)).planUntil).getTime();
  const ref = await checkout(ama, 'pro', 'week');
  paystack.tx[ref].status = 'success';
  await ama.post('/api/plans/verify', { reference: ref });
  const after = new Date((await me(ama)).planUntil).getTime();
  assert.ok(Math.abs(after - (before + 7 * DAY)) < 1000);
});

test('a payment of the wrong amount never switches a plan on', async () => {
  const ref = await checkout(kojo, 'promax', 'month');
  paystack.tx[ref] = { status: 'success', amount: 100, currency: 'GHS' };
  const v = await kojo.post('/api/plans/verify', { reference: ref });
  assert.equal(v.data.payment.status, 'failed');
  assert.equal(v.data.user.plan, 'free');
});

test('the signed Paystack webhook switches Pro Max on even if the member never comes back', async () => {
  const ref = await checkout(kojo, 'promax', 'quarter');
  assert.equal(paystack.inits.at(-1).amount, 36000);
  paystack.tx[ref].status = 'success';

  // Forged calls are refused.
  const raw = JSON.stringify({ event: 'charge.success', data: { reference: ref } });
  const forged = await fetch(`${srv.base}/api/paystack/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-paystack-signature': 'a'.repeat(128) }, body: raw });
  assert.equal(forged.status, 401);
  assert.equal((await me(kojo)).plan, 'free');

  assert.equal(await webhook({ event: 'charge.success', data: { reference: ref } }), 200);
  const u = await me(kojo);
  assert.equal(u.plan, 'promax');
  assert.equal(u.isVerified, true, 'Pro Max carries the blue check while active');
  assert.equal((await kojo.get('/api/analyses/quota')).data.limit, 40);

  // While on Pro Max, buying the lower Pro plan is refused.
  const down = await kojo.post('/api/plans/checkout', { plan: 'pro', period: 'month' });
  assert.equal(down.status, 400);
});

test('the blue check can be bought online and switches on by itself', async () => {
  const efua = client(srv.base);
  await efua.post('/api/auth/register', { displayName: 'Efua Charts', email: 'efua@test.dev', password: PW });
  const info = (await efua.get('/api/verification')).data;
  assert.equal(info.payOnline, true);
  const ref = await checkout(efua, 'verify');
  assert.equal(paystack.inits.at(-1).amount, 12000);
  assert.match(paystack.inits.at(-1).callback_url, /\/account$/);
  paystack.tx[ref].status = 'success';
  const v = await efua.post('/api/plans/verify', { reference: ref });
  assert.equal(v.data.user.isVerified, true);
  assert.equal(v.data.user.plan, 'free');
  assert.equal((await efua.post('/api/plans/checkout', { plan: 'verify' })).status, 400, 'cannot pay twice');
});

test('members only see their own payments', async () => {
  const mine = (await ama.get('/api/plans')).data.history;
  assert.ok(mine.length >= 2);
  const ref = mine[0].reference;
  assert.equal((await kojo.post('/api/plans/verify', { reference: ref })).status, 404);
});

test('the founder is unlimited, sees every payment and can give or end a plan', async () => {
  const f = await me(founder);
  assert.equal(f.unlimited, true);
  assert.equal((await founder.get('/api/analyses/quota')).data.limit, null);
  assert.equal((await founder.post('/api/plans/checkout', { plan: 'pro', period: 'month' })).status, 400);

  const pays = (await founder.get('/api/admin/payments')).data;
  assert.equal(pays.ready, true);
  assert.equal(pays.live, false);
  assert.ok(pays.payments.every((p) => p.status === 'success'));
  assert.ok(pays.payments.some((p) => p.user.email === 'kojo@test.dev' && p.plan === 'promax'));

  const o = (await founder.get('/api/admin/overview')).data.counts;
  assert.equal(o.proActive, 1);
  assert.equal(o.proMaxActive, 1);
  assert.equal(o.revenueTotal, 70 + 20 + 360 + 120);

  assert.equal((await ama.post(`/api/admin/users/${kojoId}/plan`, { plan: 'free' })).status, 403, 'members cannot change plans');
  const gift = await founder.post(`/api/admin/users/${amaId}/plan`, { plan: 'promax', period: 'week' });
  assert.equal(gift.status, 200);
  assert.equal(gift.data.user.plan, 'promax');
  const end = await founder.post(`/api/admin/users/${amaId}/plan`, { plan: 'free' });
  assert.equal(end.data.user.plan, 'free');
  assert.equal((await me(ama)).plan, 'free');
  assert.ok((await founder.get('/api/admin/users?filter=paid')).data.users.every((u) => u.plan !== 'free'));
});

test('plans end by themselves when their time is up', async () => {
  await db.query("UPDATE users SET plan_until = now() - interval '1 minute' WHERE id = $1", [kojoId]);
  const u = await me(kojo);
  assert.equal(u.plan, 'free');
  assert.equal(u.isVerified, false, 'the Pro Max blue check ends with the plan');
});

test('the founder sets plan prices; bad prices are refused', async () => {
  assert.equal((await founder.put('/api/admin/config', { plan_prices: { pro: { week: 25, month: 90, quarter: 240 }, promax: { week: 50, month: 180, quarter: 450 } } })).status, 200);
  assert.deepEqual((await ama.get('/api/plans')).data.plans[2].prices, { week: 50, month: 180, quarter: 450 });
  assert.equal((await founder.put('/api/admin/config', { plan_prices: { pro: { week: 0, month: 90, quarter: 240 }, promax: { week: 50, month: 180, quarter: 450 } } })).status, 400);
  assert.equal((await ama.put('/api/admin/config', { plan_prices: {} })).status, 403);
});

test('referrals: invited friends get 2 extra free analyses; the inviter gets 7 free days once, when the friend first pays', async () => {
  const inv = (await ama.get('/api/invite')).data;
  assert.match(inv.code, /^AMATR[A-Z2-9]{4}$/);
  assert.match(inv.link, new RegExp(`/register\\?ref=${inv.code}$`));
  assert.equal((await client(srv.base).get(`/api/public/invite/${inv.code}`)).data.inviter, 'Ama');
  assert.equal((await client(srv.base).get('/api/public/invite/NOPE1234')).status, 404);

  const friend = client(srv.base);
  const reg = await friend.post('/api/auth/register', { displayName: 'Yaw Friend', email: 'yaw@test.dev', password: PW, ref: inv.code.toLowerCase() });
  assert.equal(reg.status, 201);
  assert.equal((await friend.get('/api/analyses/quota')).data.limit, 7, '5 free + 2 bonus');
  assert.equal((await ama.get('/api/invite')).data.stats.joined, 1);

  const before = await me(ama);
  const ref = await checkout(friend, 'pro', 'week');
  paystack.tx[ref].status = 'success';
  await friend.post('/api/plans/verify', { reference: ref });
  const after = await me(ama);
  assert.equal(after.plan, 'pro', 'a Free inviter gets Pro');
  const days = (new Date(after.planUntil) - Math.max(Date.now(), before.planUntil ? new Date(before.planUntil).getTime() : 0)) / DAY;
  assert.ok(days > 6.9 && days <= 7.01, `7 days added (got ${days})`);
  const stats = (await ama.get('/api/invite')).data;
  assert.deepEqual(stats.stats, { joined: 1, paid: 1, daysEarned: 7 });
  assert.equal(stats.friends[0].status, 'paid');

  // Renewing later never pays the inviter twice.
  const ref2 = await checkout(friend, 'pro', 'week');
  paystack.tx[ref2].status = 'success';
  await friend.post('/api/plans/verify', { reference: ref2 });
  assert.equal(new Date((await me(ama)).planUntil).getTime(), new Date(after.planUntil).getTime());

  // A gift from the founder is not a payment and earns nothing.
  const other = client(srv.base);
  const oid = (await other.post('/api/auth/register', { displayName: 'Esi Gift', email: 'esi@test.dev', password: PW, ref: inv.code })).data.user.id;
  await founder.post(`/api/admin/users/${oid}/plan`, { plan: 'pro', period: 'week' });
  assert.equal((await ama.get('/api/invite')).data.stats.paid, 1);
  assert.equal((await founder.get('/api/admin/referrals')).data.top[0].paid, 1);
  assert.equal((await ama.get('/api/admin/referrals')).status, 403);
});

test('members outside Ghana see dollar prices; a dollar plan is charged in cedis at the founder\'s rate', async () => {
  const kwame = client(srv.base);
  await kwame.post('/api/auth/register', { displayName: 'Kwame Abroad', email: 'kwame.abroad@test.dev', password: 'StrongPass2026' });
  const d = (await kwame.get('/api/plans?currency=USD')).data;
  assert.equal(d.currency, 'USD', JSON.stringify(d).slice(0, 300));
  assert.deepEqual(d.plans[1].prices, { week: 5, month: 15, quarter: 40 });
  assert.equal(d.usdRate, 11.5);
  assert.equal((await kwame.get('/api/plans?currency=XYZ')).data.currency, 'GHS', 'unknown currency falls back to cedis');
  assert.equal((await founder.put('/api/admin/config', { usd_ghs_rate: 12, plan_prices_usd: { pro: { week: 6, month: 16, quarter: 45 }, promax: { week: 12, month: 32, quarter: 90 } } })).status, 200);
  assert.equal((await founder.put('/api/admin/config', { usd_ghs_rate: 0.5 })).status, 400);
  assert.equal((await founder.put('/api/admin/config', { plan_prices_usd: { pro: { week: 0 } } })).status, 400);
  assert.deepEqual((await kwame.get('/api/plans?currency=USD')).data.plans[1].prices, { week: 6, month: 16, quarter: 45 });
  const r = await kwame.post('/api/plans/checkout', { plan: 'pro', period: 'month', currency: 'USD' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const init = paystack.inits.at(-1);
  assert.equal(init.currency, 'GHS');
  assert.equal(init.amount, 16 * 12 * 100, '$16 × 12 cedis, in pesewas');
});


test('the public pricing list works without an account', async () => {
  const { resetDatabase: reset, startServer: start, client: cl } = require('./helpers');
  reset();
  const app = await start();
  try {
    const r = await cl(app.base).get('/api/public/plans');
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.plans.map((p) => p.id), ['free', 'pro', 'promax']);
    assert.equal(r.data.plans.find((p) => p.id === 'pro').prices.month, 70);
    assert.equal(r.data.currency, 'GHS');
    assert.ok(r.data.verifyPrice > 0);
  } finally {
    await app.stop();
  }
});

test('Mobile Money: member pays, sends the Transaction ID, founder approves and the plan switches on', async () => {
  resetDatabase();
  const srv = await startServer();
  try {
    const f = client(srv.base);
    await f.post('/api/auth/register', { displayName: 'Founder', email: 'founder@tempofx.test', password: 'StrongPass2026' });
    await f.put('/api/admin/config', { verification_pay_number: '0557219270', verification_pay_name: 'Fameye Adonle' });
    const m = client(srv.base);
    await m.post('/api/auth/register', { displayName: 'Ama', email: 'ama@momo.test', password: 'StrongPass2026' });

    let p = (await m.get('/api/plans')).data;
    assert.equal(p.payments.ready, false);
    assert.equal(p.momo.number, '0557219270');
    assert.equal(p.momo.pending, false);

    const badRef = await m.post('/api/plans/momo', { plan: 'pro', period: 'month', momoRef: 'x', payerName: 'Ama', payerNumber: '12' });
    assert.equal(badRef.status, 400);
    assert.ok(badRef.data.error.details.fields.momoRef && badRef.data.error.details.fields.payerNumber);

    const ok = await m.post('/api/plans/momo', { plan: 'pro', period: 'month', momoRef: '52134567890', payerName: 'Ama Mensah', payerNumber: '024 123 4567' });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.momo.pending, true);
    assert.equal(ok.data.momo.last.amount, 70);
    assert.equal((await m.post('/api/plans/momo', { plan: 'pro', period: 'week', momoRef: '52134567891', payerName: 'Ama', payerNumber: '0241234567' })).status, 400, 'one at a time');

    const q = await f.get('/api/admin/momo');
    assert.equal(q.data.requests.length, 1);
    const r = q.data.requests[0];
    assert.equal(r.momoRef, '52134567890');
    assert.equal(r.payerNumber, '0241234567');
    assert.equal((await m.post(`/api/admin/momo/${r.id}`, { decision: 'approve' })).status, 403, 'members cannot approve');
    assert.equal((await f.post(`/api/admin/momo/${r.id}`, { decision: 'approve' })).status, 200);
    assert.equal((await f.post(`/api/admin/momo/${r.id}`, { decision: 'approve' })).status, 404, 'approved once only');

    p = (await m.get('/api/plans')).data;
    assert.equal(p.current.plan, 'pro');
    assert.equal(p.momo.pending, false);
    assert.equal(p.momo.last.status, 'approved');
    assert.ok(p.history.some((h) => h.status === 'success' && h.amount === 70 && h.channel === 'mobile_money'));
    const o = (await f.get('/api/admin/overview')).data;
    assert.equal(o.counts.revenueTotal, 70);

    // The same Transaction ID cannot be used again.
    const again = await m.post('/api/plans/momo', { plan: 'pro', period: 'month', momoRef: '52134567890', payerName: 'Ama', payerNumber: '0241234567' });
    assert.equal(again.status, 400);
    assert.match(again.data.error.message, /already been sent/);
  } finally {
    await srv.stop();
  }
});
