'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const { resetDatabase, startServer, client, waitForAnalysis, TEST_DB } = require('./helpers');
const { sellReading, unreadable, fakePng } = require('./fixtures');

let srv;
const PW = 'StrongPass2026';

test.before(async () => {
  resetDatabase();
  srv = await startServer();
});
test.after(async () => {
  if (srv) await srv.stop();
});

async function newUser(name = 'Kofi Mensah', email) {
  const c = client(srv.base);
  const r = await c.post('/api/auth/register', { displayName: name, email: email || `${name.split(' ')[0].toLowerCase()}${Date.now()}${Math.random().toString(36).slice(2, 6)}@test.dev`, password: PW });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { c, user: r.data.user };
}

test('health check reports the database', async () => {
  const r = await client(srv.base).get('/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.database, 'ok');
});

test('security headers are sent on every page', async () => {
  const res = await client(srv.base).raw('GET', '/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('the app shell loads for deep links and static files are protected from path tricks', async () => {
  const c = client(srv.base);
  const deep = await c.get('/analyse');
  assert.equal(deep.status, 200);
  assert.match(deep.data, /TEMPOFX LIVE SIGNALS/);
  const trick = await c.raw('GET', '/..%2f..%2fpackage.json');
  assert.notEqual(trick.status, 200);
});

test('registration validates input and creates a private session', async () => {
  const c = client(srv.base);
  const bad = await c.post('/api/auth/register', { displayName: 'A', email: 'nope', password: 'short' });
  assert.equal(bad.status, 400);
  assert.ok(bad.data.error.details.fields.email);
  assert.ok(bad.data.error.details.fields.password);
  assert.ok(bad.data.error.details.fields.displayName);

  const { c: c2, user } = await newUser('Ama Owusu', 'ama@test.dev');
  assert.equal(user.role, 'user');
  assert.equal(user.isVerified, false);
  assert.equal(user.isFounder, false);
  assert.equal('password_hash' in user, false);
  const me = await c2.get('/api/auth/me');
  assert.equal(me.data.user.email, 'ama@test.dev');

  const dup = await c.post('/api/auth/register', { displayName: 'Ama Again', email: 'AMA@test.dev', password: PW });
  assert.equal(dup.status, 400);
});

test('requests without the anti-forgery header or from another site are blocked', async () => {
  const noHeader = await fetch(`${srv.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.9' }, body: '{}' });
  assert.equal(noHeader.status, 403);
  const evil = await fetch(`${srv.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TFX-Request': '1', Origin: 'https://evil.example', 'X-Forwarded-For': '10.9.9.8' }, body: '{}' });
  assert.equal(evil.status, 403);
});

test('login, wrong password, logout', async () => {
  await newUser('Yaw Boateng', 'yaw@test.dev');
  const c = client(srv.base);
  const wrong = await c.post('/api/auth/login', { email: 'yaw@test.dev', password: 'WrongPass2026' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.data.error.message, 'Email or password is incorrect.');
  const unknown = await c.post('/api/auth/login', { email: 'nobody@test.dev', password: 'WrongPass2026' });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.data.error.message, wrong.data.error.message);
  const ok = await c.post('/api/auth/login', { email: 'YAW@test.dev', password: PW });
  assert.equal(ok.status, 200);
  assert.equal((await c.get('/api/auth/me')).status, 200);
  await c.post('/api/auth/logout');
  assert.equal((await c.get('/api/auth/me')).status, 401);
});

test('an account locks after repeated wrong passwords', async () => {
  await newUser('Lock Test', 'lock@test.dev');
  const c = client(srv.base);
  for (let i = 0; i < 8; i++) await c.post('/api/auth/login', { email: 'lock@test.dev', password: 'WrongPass2026' });
  const r = await c.post('/api/auth/login', { email: 'lock@test.dev', password: PW });
  assert.equal(r.status, 429);
  assert.equal(r.data.error.code, 'locked');
});

let founder;
test('the founder email becomes the founder automatically, with the verified Founder badge and no code', async () => {
  const c = client(srv.base);
  const r = await c.post('/api/auth/register', { displayName: 'Adonle Fameye', email: 'Founder@TempoFX.test', password: PW });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.user.role, 'founder');
  assert.equal(r.data.user.isFounder, true);
  assert.equal(r.data.user.isVerified, true);
  founder = c;
});

test('nobody can register the founder email a second time', async () => {
  const r = await client(srv.base).post('/api/auth/register', { displayName: 'Impostor', email: 'founder@tempofx.test', password: PW });
  assert.equal(r.status, 400);
});

test('the founder is recognised again at every sign-in', async () => {
  const c = client(srv.base);
  const r = await c.post('/api/auth/login', { email: 'founder@tempofx.test', password: PW });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.isFounder, true);
  assert.equal(r.data.user.isVerified, true);
});

test('changing the founder email later cannot create a second founder', async () => {
  const other = await startServer({ FOUNDER_EMAIL: 'second@tempofx.test' });
  try {
    const c = client(other.base);
    const reg = await c.post('/api/auth/register', { displayName: 'Second Try', email: 'second@tempofx.test', password: PW });
    assert.equal(reg.status, 400);
  } finally {
    await other.stop();
  }
});

test('only one founder can ever exist, even at database level', async () => {
  const { user } = await newUser('Second Person');
  assert.throws(() => execFileSync('psql', [TEST_DB, '-q', '-c', `UPDATE users SET role='founder' WHERE id='${user.id}'`], { stdio: 'pipe' }));
});

test('members cannot give themselves the founder role, badge or another email', async () => {
  const { c } = await newUser('Sneaky Member');
  for (const body of [{ role: 'founder' }, { isVerified: true }, { is_verified: true }, { email: 'x@y.com' }, { displayName: 'Fine', role: 'admin' }]) {
    const r = await c.patch('/api/profile', body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  const me = await c.get('/api/auth/me');
  assert.equal(me.data.user.role, 'user');
  assert.equal(me.data.user.isVerified, false);
  assert.equal(me.data.user.displayName, 'Sneaky Member');
});

test('members can update their own profile safely', async () => {
  const { c } = await newUser('Profile Person');
  const r = await c.patch('/api/profile', { displayName: 'Esi Profile', timezone: 'Africa/Accra', baseCurrency: 'GHS', defaultRiskPct: 0.5, experienceLevel: 'intermediate', bio: 'Gold scalper' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.timezone, 'Africa/Accra');
  assert.equal(r.data.user.baseCurrency, 'GHS');
  assert.equal(r.data.user.defaultRiskPct, 0.5);
  const bad = await c.patch('/api/profile', { timezone: 'Mars/Base', defaultRiskPct: 50 });
  assert.equal(bad.status, 400);
});

test('members cannot open the founder console', async () => {
  const { c } = await newUser('Plain Member');
  for (const p of ['/api/admin/overview', '/api/admin/users', '/api/admin/audit', '/api/admin/config']) {
    assert.equal((await c.get(p)).status, 403, p);
  }
  assert.equal((await client(srv.base).get('/api/admin/users')).status, 401);
});

test('the founder can manage members, and suspension signs them out', async () => {
  const { c: member, user } = await newUser('To Suspend', 'suspend@test.dev');
  const list = await founder.get('/api/admin/users?q=suspend');
  assert.equal(list.status, 200);
  assert.equal(list.data.users[0].id, user.id);
  assert.equal('password_hash' in list.data.users[0], false);

  const s = await founder.post(`/api/admin/users/${user.id}/status`, { status: 'suspended' });
  assert.equal(s.status, 200);
  assert.equal((await member.get('/api/auth/me')).status, 401);
  const relog = await client(srv.base).post('/api/auth/login', { email: 'suspend@test.dev', password: PW });
  assert.equal(relog.status, 403);
  await founder.post(`/api/admin/users/${user.id}/status`, { status: 'active' });

  const me = (await founder.get('/api/auth/me')).data.user;
  const selfSuspend = await founder.post(`/api/admin/users/${me.id}/status`, { status: 'suspended' });
  assert.equal(selfSuspend.status, 403);
  const promote = await founder.post(`/api/admin/users/${user.id}/role`, { role: 'founder' });
  assert.equal(promote.status, 400);
});

test('an admin cannot touch the founder or change roles', async () => {
  const { c: adminC, user } = await newUser('Helper Admin');
  await founder.post(`/api/admin/users/${user.id}/role`, { role: 'admin' });
  const me = (await founder.get('/api/auth/me')).data.user;
  assert.equal((await adminC.post(`/api/admin/users/${me.id}/status`, { status: 'suspended' })).status, 403);
  assert.equal((await adminC.post(`/api/admin/users/${user.id}/role`, { role: 'user' })).status, 403);
  assert.equal((await adminC.put('/api/admin/config', { registrations_open: false })).status, 403);
});

test('a founder-issued reset link changes the password once and signs out old sessions', async () => {
  const { c: member, user } = await newUser('Forgetful', 'forgetful@test.dev');
  const r = await founder.post(`/api/admin/users/${user.id}/reset-link`);
  assert.equal(r.status, 200);
  const token = new URL(r.data.link).hash.split('token=')[1];
  const anon = client(srv.base);
  const reset = await anon.post('/api/auth/reset', { token, password: 'BrandNewPass2026' });
  assert.equal(reset.status, 200);
  assert.equal((await member.get('/api/auth/me')).status, 401);
  assert.equal((await anon.post('/api/auth/reset', { token, password: 'AnotherPass2026' })).status, 400);
  assert.equal((await anon.post('/api/auth/login', { email: 'forgetful@test.dev', password: 'BrandNewPass2026' })).status, 200);
});

test('forgot-password gives the same answer for known and unknown emails', async () => {
  const c = client(srv.base);
  const a = await c.post('/api/auth/forgot', { email: 'ama@test.dev' });
  const b = await c.post('/api/auth/forgot', { email: 'ghost@test.dev' });
  assert.equal(a.status, 200);
  assert.deepEqual(a.data, b.data);
});

test('registrations can be closed by the founder', async () => {
  assert.equal((await founder.put('/api/admin/config', { registrations_open: false })).status, 200);
  const r = await client(srv.base).post('/api/auth/register', { displayName: 'Late Comer', email: 'late@test.dev', password: PW });
  assert.equal(r.status, 403);
  await founder.put('/api/admin/config', { registrations_open: true });
});

test('screenshot analysis: one upload returns a complete, validated SELL report', async () => {
  srv.setFixture(sellReading());
  const { c } = await newUser('Trader One');
  const q0 = (await c.get('/api/analyses/quota')).data;
  assert.equal(q0.engine.configured, true);
  const up = await c.upload('/api/analyses', fakePng());
  assert.equal(up.status, 202, JSON.stringify(up.data));
  assert.equal(up.data.analysis.status, 'processing');
  const a = await waitForAnalysis(c, up.data.analysis.id);
  assert.equal(a.status, 'completed');
  assert.equal(a.decision, 'SELL');
  assert.equal(a.instrument, 'EURUSD');
  assert.equal(a.timeframe, 'H4');
  const r = a.report;
  assert.equal(r.setup.entryLow, 1.086);
  assert.equal(r.setup.stopLoss, 1.0895);
  assert.equal(r.setup.takeProfit1, 1.0812);
  assert.equal(r.setup.takeProfit2, 1.0764);
  assert.equal(r.riskReward.tp1, 2.07);
  assert.ok(r.reasonsFor.length >= 3);
  assert.ok(r.confidence.meaning.includes('not a probability'));
  assert.ok(r.market.buyers && r.market.sellers && r.invalidation && r.watchNext);
  const img = await c.raw('GET', a.imageUrl);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  const q1 = (await c.get('/api/analyses/quota')).data;
  assert.equal(q1.used, q0.used + 1);
});

test('analyses and screenshots are private to their owner', async () => {
  srv.setFixture(sellReading());
  const { c: owner } = await newUser('Owner Trader');
  const { c: other } = await newUser('Other Trader');
  const up = await owner.upload('/api/analyses', fakePng());
  const a = await waitForAnalysis(owner, up.data.analysis.id);
  assert.equal((await other.get(`/api/analyses/${a.id}`)).status, 404);
  assert.equal((await other.raw('GET', a.imageUrl)).status, 404);
  assert.equal((await other.del(`/api/analyses/${a.id}`)).status, 404);
  assert.equal((await other.get('/api/analyses')).data.analyses.length, 0);
  assert.equal((await founder.raw('GET', a.imageUrl)).status, 404);
  assert.equal((await client(srv.base).get(`/api/analyses/${a.id}`)).status, 401);
});

test('an unreadable screenshot asks for a clearer image instead of guessing', async () => {
  srv.setFixture(unreadable);
  const { c } = await newUser('Blurry Trader');
  const up = await c.upload('/api/analyses', fakePng());
  const a = await waitForAnalysis(c, up.data.analysis.id);
  assert.equal(a.status, 'needs_clearer_image');
  assert.equal(a.decision, null);
  assert.match(a.report.readabilityIssue, /glare/);
  const q = (await c.get('/api/analyses/quota')).data;
  assert.equal(q.used, 0, 'a screenshot the engine could not read does not use up a free analysis');
  assert.equal(q.remaining, 5);
});

test('inconsistent AI levels are overruled to WAIT before reaching the trader', async () => {
  srv.setFixture(sellReading({ top: { decision: 'BUY' } }));
  const { c } = await newUser('Safety Trader');
  const up = await c.upload('/api/analyses', fakePng());
  const a = await waitForAnalysis(c, up.data.analysis.id);
  assert.equal(a.decision, 'WAIT');
  assert.equal(a.report.downgradedToWait, true);
});

test('non-images, tiny images and bad corrections are rejected', async () => {
  srv.setFixture(sellReading());
  const { c } = await newUser('Upload Tester');
  const txt = await c.upload('/api/analyses', Buffer.from('this is not an image at all, just text'), 'image/png');
  assert.equal(txt.status, 400);
  const tiny = await c.upload('/api/analyses', fakePng(120, 80));
  assert.equal(tiny.status, 400);
  const huge = await c.upload('/api/analyses', Buffer.alloc(9 * 1024 * 1024));
  assert.equal(huge.status, 413);
  const badTf = await c.upload('/api/analyses?timeframe=banana', fakePng());
  assert.equal(badTf.status, 400);
});

test('a trader can correct the timeframe and re-run on the same screenshot', async () => {
  srv.setFixture(sellReading());
  const { c } = await newUser('Correcting Trader');
  const up = await c.upload('/api/analyses', fakePng());
  const first = await waitForAnalysis(c, up.data.analysis.id);
  const rr = await c.post(`/api/analyses/${first.id}/rerun`, { instrument: 'gbpusd', timeframe: 'H1' });
  assert.equal(rr.status, 202);
  const second = await waitForAnalysis(c, rr.data.analysis.id);
  assert.equal(second.instrument, 'GBPUSD');
  assert.equal(second.timeframe, 'H1');
  assert.equal(second.imageUrl, first.imageUrl);
});

test('outcomes can be recorded and appear on the dashboard', async () => {
  srv.setFixture(sellReading());
  const { c } = await newUser('Results Trader');
  const up = await c.upload('/api/analyses', fakePng());
  const a = await waitForAnalysis(c, up.data.analysis.id);
  assert.equal((await c.post(`/api/analyses/${a.id}/outcome`, { outcome: 'tp1' })).status, 200);
  const d = (await c.get('/api/dashboard')).data;
  assert.equal(d.analyses.total, 1);
  assert.equal(d.analyses.byDecision.SELL, 1);
  assert.equal(d.analyses.outcomes.tp1, 1);
  assert.equal(d.analyses.recent[0].id, a.id);
});

test('engine failures are reported honestly and do not use up the daily limit', async () => {
  srv.setFixture({ __error: 'The analysis service is busy right now. Please try again in a minute.', __retryable: true });
  const { c } = await newUser('Unlucky Trader');
  const before = (await c.get('/api/analyses/quota')).data.used;
  const up = await c.upload('/api/analyses', fakePng());
  const a = await waitForAnalysis(c, up.data.analysis.id);
  assert.equal(a.status, 'failed');
  assert.match(a.error, /busy/);
  assert.equal((await c.get('/api/analyses/quota')).data.used, before);
});

test('the Free trial of 5 analyses is enforced, and the founder is unlimited', async () => {
  srv.setFixture(sellReading());
  const { c } = await newUser('Busy Trader');
  for (let i = 0; i < 5; i++) await waitForAnalysis(c, (await c.upload('/api/analyses', fakePng())).data.analysis.id);
  const sixth = await c.upload('/api/analyses', fakePng());
  assert.equal(sixth.status, 402);
  assert.equal(sixth.data.error.code, 'plan_limit');
  const fq = (await founder.get('/api/analyses/quota')).data;
  assert.equal(fq.limit, null);
});

test('deleting an analysis removes its private screenshot', async () => {
  srv.setFixture(sellReading());
  const { c } = await newUser('Tidy Trader');
  const a = await waitForAnalysis(c, (await c.upload('/api/analyses', fakePng())).data.analysis.id);
  assert.equal((await c.del(`/api/analyses/${a.id}`)).status, 200);
  assert.equal((await c.raw('GET', a.imageUrl)).status, 404);
});

test('a new member sees a true empty dashboard, not sample figures', async () => {
  const { c } = await newUser('Fresh Member');
  const d = (await c.get('/api/dashboard')).data;
  assert.equal(d.journal.totalTrades, 0);
  assert.equal(d.journal.winRate, null);
  assert.equal(d.journal.profitFactor, null);
  assert.deepEqual(d.journal.equity, []);
  assert.equal(d.analyses.total, 0);
  assert.deepEqual(d.analyses.recent, []);
});

test('dashboard statistics come from the member\'s own journal trades only', async () => {
  const { c, user } = await newUser('Journal Trader');
  const { user: other } = await newUser('Other Journal');
  const ins = (uid, pnl, day) => `INSERT INTO journal_trades (user_id, instrument, side, entry_price, stop_loss, take_profit, pnl, status, closed_at) VALUES ('${uid}', 'EURUSD', 'BUY', 1.1, 1.09, 1.12, ${pnl}, 'closed', '2026-11-0${day}')`;
  const sql = [ins(user.id, 100, 1), ins(user.id, -50, 2), ins(user.id, 200, 3), ins(user.id, -100, 4), ins(other.id, 9999, 5)].join(';');
  execFileSync('psql', [TEST_DB, '-q', '-c', sql], { stdio: 'pipe' });
  const j = (await c.get('/api/dashboard')).data.journal;
  assert.equal(j.totalTrades, 4);
  assert.equal(j.netPnl, 150);
  assert.equal(j.winRate, 50);
  assert.equal(j.profitFactor, 2);
  assert.equal(j.maxDrawdown, 100);
  assert.equal(j.equity.length, 4);
});

test('the audit log records security events', async () => {
  const actions = new Set();
  for (let page = 1; page <= 10; page++) {
    const r = await founder.get(`/api/admin/audit?page=${page}`);
    r.data.entries.forEach((e) => actions.add(e.action));
    if (r.data.entries.length < r.data.pageSize) break;
  }
  for (const a of ['auth.founder_registered', 'admin.user_suspended', 'admin.reset_link_created', 'analysis.started']) assert.ok(actions.has(a), a);
});

test('engine offline: uploads are refused honestly and nothing is faked', async () => {
  const off = await startServer({ AI_PROVIDER: '', AI_API_KEY: '' });
  try {
    const c = client(off.base);
    await c.post('/api/auth/register', { displayName: 'Offline Trader', email: `off${Date.now()}@test.dev`, password: PW });
    const q = (await c.get('/api/analyses/quota')).data;
    assert.equal(q.engine.configured, false);
    const up = await c.upload('/api/analyses', fakePng());
    assert.equal(up.status, 503);
    assert.equal(up.data.error.code, 'engine_offline');
    assert.equal((await c.get('/api/analyses')).data.analyses.length, 0);
  } finally {
    await off.stop();
  }
});

test('sign-ups from one network address are rate limited', async () => {
  const c = client(srv.base, '10.250.250.250');
  let last;
  for (let i = 0; i < 11; i++) last = await c.post('/api/auth/register', { displayName: 'Spam Bot', email: `spam${i}${Date.now()}@test.dev`, password: PW });
  assert.equal(last.status, 429);
  assert.equal(last.data.error.code, 'rate_limited');
});

test('the server never logged a crash during these tests', () => {
  assert.doesNotMatch(srv.stderr(), /"level":"error".*(TypeError|ReferenceError|SyntaxError)/);
});

test('members never see the names of the outside AI services', async () => {
  const { brandSafeForTest } = require('../server/routes/analyses');
  const r = brandSafeForTest({ consensus: 'Analysed by OpenAI ChatGPT.', engines: [{ name: 'Google Gemini', model: 'gemini-3.5-flash', decision: 'SELL' }, { name: 'OpenAI ChatGPT', model: 'openai/gpt-5-mini', decision: 'SELL' }], failedEngines: [{ engine: 'OpenAI ChatGPT', reason: 'OpenAI ChatGPT has no credit left.' }], summary: 'Gemini and GPT see sellers.' });
  const text = JSON.stringify(r);
  assert.ok(!/gemini|openai|chatgpt|claude|gpt-|openrouter/i.test(text), text);
  assert.deepEqual(r.engines.map((e) => e.name), ['Engine A', 'Engine B']);
  assert.equal(r.consensus, '');
  assert.ok(!/TEMPOFX AI/.test(text));
});

test('joint review: when the analyses disagree, a third reading settles it and findings are combined', async () => {
  const wait = sellReading({ top: { decision: 'WAIT', reasons_for: ['Waiting for the retest'] } });
  srv.setFixture({ __engines: [sellReading(), wait], __review: sellReading({ top: { reasons_for: ['Liquidity sweep above 1.0895 closed back inside', 'Bearish engulfing at resistance', 'Lower highs on H4'] } }) });
  const { c } = await newUser('Review Trader');
  const up = await c.upload('/api/analyses', fakePng());
  const a = await waitForAnalysis(c, up.data.analysis.id);
  assert.equal(a.decision, 'SELL', 'two of three readings say SELL');
  assert.match(a.report.consensus, /2 of 3 analyses agree on SELL/);
  assert.match(a.report.consensus, /joint review/);
  assert.ok(a.report.reasonsFor.some((x) => /Liquidity sweep/.test(x)), 'the review\'s findings are merged in');
  assert.ok(a.report.reasonsFor.some((x) => /Rejected 1.0895 twice/.test(x)));
});
