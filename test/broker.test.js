'use strict';

// Exness connection and journal tests. A stand-in MetaApi server plays the role of the real service,
// so no real account or money is ever involved.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { cashflows, closedTrades, sessionOf } = require('../server/broker/sync');
const { resetDatabase, startServer, client } = require('./helpers');

const PW = 'StrongPass2026';
const T = (h) => new Date(Date.UTC(2026, 11, 1, h)).toISOString();

const DEALS = [
  { id: '1', type: 'DEAL_TYPE_BALANCE', profit: 500, time: T(1), comment: 'Deposit' },
  { id: '2', type: 'DEAL_TYPE_BUY', entryType: 'DEAL_ENTRY_IN', symbol: 'XAUUSDm', volume: 0.1, price: 3770, profit: 0, commission: -0.5, swap: 0, positionId: 'P1', time: T(8) },
  { id: '3', type: 'DEAL_TYPE_SELL', entryType: 'DEAL_ENTRY_OUT', symbol: 'XAUUSDm', volume: 0.1, price: 3780, profit: 100, commission: -0.5, swap: -1, positionId: 'P1', time: T(9) },
  { id: '4', type: 'DEAL_TYPE_SELL', entryType: 'DEAL_ENTRY_IN', symbol: 'EURUSDm', volume: 0.2, price: 1.08, profit: 0, positionId: 'P2', time: T(13) },
  { id: '5', type: 'DEAL_TYPE_BUY', entryType: 'DEAL_ENTRY_OUT', symbol: 'EURUSDm', volume: 0.2, price: 1.082, profit: -40, positionId: 'P2', time: T(14) },
  { id: '6', type: 'DEAL_TYPE_BUY', entryType: 'DEAL_ENTRY_IN', symbol: 'BTCUSDm', volume: 0.01, price: 90000, profit: 0, positionId: 'P3', time: T(15) },
  { id: '7', type: 'DEAL_TYPE_BALANCE', profit: -150, time: T(20), comment: 'Withdrawal' },
];

// ---------- Pure calculations ----------
test('deposits and withdrawals are added up from balance deals', () => {
  assert.deepEqual(cashflows(DEALS.map((d) => ({ ...d }))), { deposits: 500, withdrawals: 150, net: 350, operations: 2 });
});

test('closed positions become journal trades with profit including commission and swap', () => {
  const rows = DEALS.map((d) => ({ ...d, position_id: d.positionId, entry_type: d.entryType }));
  const t = closedTrades(rows);
  assert.equal(t.length, 2, 'the still-open BTC position is not a closed trade');
  assert.deepEqual(
    t.map((x) => [x.positionId, x.instrument, x.side, x.entryPrice, x.exitPrice, x.pnl]),
    [['P1', 'XAUUSD', 'BUY', 3770, 3780, 98], ['P2', 'EURUSD', 'SELL', 1.08, 1.082, -40]]
  );
  assert.equal(sessionOf(T(8)), 'london');
  assert.equal(sessionOf(T(13)), 'overlap');
  assert.equal(sessionOf(T(2)), 'asian');
});

// ---------- Stand-in MetaApi ----------
let fake;
const seen = { createBodies: [], authTokens: new Set(), deleted: [] };
function startFakeMetaApi() {
  let state = 'DEPLOYED';
  let connected = false;
  const server = http.createServer((req, res) => {
    seen.authTokens.add(req.headers['auth-token']);
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const u = req.url;
      if (req.method === 'POST' && u === '/prov/users/current/accounts') {
        const b = JSON.parse(body);
        seen.createBodies.push(b);
        if (b.password === 'wrong') return send(400, { message: 'Invalid account credentials' });
        return send(201, { id: 'acc-123', state });
      }
      if (req.method === 'GET' && u === '/prov/users/current/accounts/acc-123') return send(200, { state, connectionStatus: connected ? 'CONNECTED' : 'DISCONNECTED', region: 'london' });
      if (req.method === 'DELETE' && u === '/prov/users/current/accounts/acc-123') { seen.deleted.push('acc-123'); return send(204, {}); }
      if (u.startsWith('/client/london/users/current/accounts/acc-123/')) {
        if (!connected) return send(404, { message: 'not connected' });
        if (u.endsWith('/account-information')) return send(200, { login: '12345678', server: 'Exness-MT5Real8', broker: 'Exness', currency: 'USD', balance: 408, equity: 431.5, margin: 9, freeMargin: 422.5, marginLevel: 4794, leverage: 200, type: 'ACCOUNT_TRADE_MODE_REAL' });
        if (u.endsWith('/positions')) return send(200, [{ id: 'P3', type: 'POSITION_TYPE_BUY', symbol: 'BTCUSDm', volume: 0.01, openPrice: 90000, currentPrice: 92350, stopLoss: 89000, takeProfit: 95000, profit: 23.5, unrealizedProfit: 23.5, swap: 0, commission: 0, time: T(15) }]);
        if (u.includes('/history-deals/time/')) return send(200, DEALS);
      }
      send(404, { message: 'unknown' });
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve({ server, url: `http://127.0.0.1:${server.address().port}`, connect: () => { connected = true; } })));
}

let srv;
let founder;
test.before(async () => {
  resetDatabase();
  fake = await startFakeMetaApi();
  srv = await startServer({ METAAPI_TOKEN: 'metaapi-test-token', METAAPI_TEST_BASE_URL: fake.url });
  founder = client(srv.base);
  const r = await founder.post('/api/auth/register', { displayName: 'TEMPOFX', email: 'founder@tempofx.test', password: PW });
  assert.equal(r.data.user.isFounder, true);
});
test.after(async () => {
  if (srv) await srv.stop();
  if (fake) fake.server.close();
});

test('members cannot use the broker connection unless the founder allows it', async () => {
  const m = client(srv.base);
  await m.post('/api/auth/register', { displayName: 'Member One', email: 'member1@test.dev', password: PW });
  assert.equal((await m.get('/api/broker')).data.available, false);
  assert.equal((await m.post('/api/broker/connect', { login: '111111', server: 'Exness-MT5Real8', investorPassword: 'readonly1' })).status, 403);
});

test('connection details are checked before anything is sent', async () => {
  const r = await founder.post('/api/broker/connect', { login: 'abc', server: '', investorPassword: '' });
  assert.equal(r.status, 400);
  assert.ok(r.data.error.details.fields.login && r.data.error.details.fields.server && r.data.error.details.fields.investorPassword);
  assert.equal(seen.createBodies.length, 0);
});

test('a broker rejection is shown clearly', async () => {
  const r = await founder.post('/api/broker/connect', { login: '12345678', server: 'Exness-MT5Real8', investorPassword: 'wrong' });
  assert.equal(r.status, 400);
  assert.match(r.data.error.message, /Invalid account credentials/);
});

test('the founder connects Exness read-only; the password is not stored or returned', async () => {
  const r = await founder.post('/api/broker/connect', { login: '12345678', server: 'Exness-MT5Real8', investorPassword: 'readonly-pass' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.account.login, '12345678');
  assert.equal(JSON.stringify(r.data).includes('readonly-pass'), false);
  const sent = seen.createBodies[seen.createBodies.length - 1];
  assert.equal(sent.platform, 'mt5');
  assert.equal(sent.server, 'Exness-MT5Real8');
  assert.ok(seen.authTokens.has('metaapi-test-token'));
  const { execFileSync } = require('child_process');
  const dump = execFileSync('psql', [require('./helpers').TEST_DB, '-At', '-c', 'SELECT row_to_json(b)::text FROM broker_accounts b']).toString();
  assert.equal(dump.includes('readonly-pass'), false);
});

test('while Exness is still connecting, the dashboard says so instead of showing numbers', async () => {
  const r = await founder.get('/api/broker/live');
  assert.equal(r.status, 200);
  assert.equal(r.data.status, 'connecting');
});

test('once connected: live balance, equity, open trade and floating P/L', async () => {
  fake.connect();
  const r = await founder.get('/api/broker/live');
  assert.equal(r.data.status, 'live');
  assert.equal(r.data.account.balance, 408);
  assert.equal(r.data.account.equity, 431.5);
  assert.equal(r.data.account.floating, 23.5);
  assert.equal(r.data.positions.length, 1);
  assert.deepEqual([r.data.positions[0].symbol, r.data.positions[0].side, r.data.positions[0].takeProfit], ['BTCUSDm', 'BUY', 95000]);
});

test('history sync imports deposits, withdrawals and closed trades into the journal', async () => {
  const s = await founder.post('/api/broker/sync');
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(s.data.trades, 2);
  const sum = await founder.get('/api/broker/summary');
  assert.deepEqual(sum.data.cash, { deposits: 500, withdrawals: 150, net: 350, operations: 2 });
  const j = await founder.get('/api/journal');
  assert.equal(j.data.total, 2);
  assert.ok(j.data.trades.every((t) => t.source === 'broker'));
  // Syncing again does not duplicate anything.
  await founder.post('/api/broker/sync');
  assert.equal((await founder.get('/api/journal')).data.total, 2);
  const d = (await founder.get('/api/dashboard')).data.journal;
  assert.equal(d.totalTrades, 2);
  assert.equal(d.netPnl, 58);
});

test('imported trades keep their Exness prices; notes, emotions and lessons can be added', async () => {
  const t = (await founder.get('/api/journal?instrument=XAUUSD')).data.trades[0];
  const r = await founder.patch(`/api/journal/${t.id}`, { pnl: 99999, entryPrice: 1, notes: 'Clean retest of 3770', emotions: ['calm', 'not-a-real-emotion'], followedPlan: true, lessons: 'Wait for the close.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.trade.pnl, 98);
  assert.equal(r.data.trade.entryPrice, 3770);
  assert.deepEqual(r.data.trade.emotions, ['calm']);
  assert.equal(r.data.trade.followedPlan, true);
});

test('manual journal: add, validate, edit, filter, statistics, export and delete', async () => {
  const bad = await founder.post('/api/journal', { instrument: '', side: 'UP', entryPrice: 'x' });
  assert.equal(bad.status, 400);
  const closedNoPnl = await founder.post('/api/journal', { instrument: 'GBPUSD', side: 'BUY', entryPrice: 1.27, exitPrice: 1.28 });
  assert.equal(closedNoPnl.status, 400);
  const add = await founder.post('/api/journal', { instrument: 'gbpusd', side: 'BUY', entryPrice: 1.27, stopLoss: 1.265, takeProfit: 1.28, exitPrice: 1.28, pnl: 50, timeframe: 'H1', session: 'london', strategy: 'Breakout retest', mistakes: ['early_exit'], followedPlan: false, openedAt: T(9) });
  assert.equal(add.status, 201, JSON.stringify(add.data));
  assert.equal(add.data.trade.instrument, 'GBPUSD');
  assert.equal(add.data.trade.status, 'closed');
  assert.equal(add.data.trade.plannedRR, 2);
  const open = await founder.post('/api/journal', { instrument: 'USDJPY', side: 'SELL', entryPrice: 150.2 });
  assert.equal(open.data.trade.status, 'open');
  const edit = await founder.patch(`/api/journal/${open.data.trade.id}`, { exitPrice: 149.9, pnl: 30 });
  assert.equal(edit.data.trade.status, 'closed');

  assert.equal((await founder.get('/api/journal?source=manual')).data.total, 2);
  assert.equal((await founder.get('/api/journal?result=loss')).data.total, 1);
  const st = (await founder.get('/api/journal/stats')).data;
  assert.equal(st.overall.totalTrades, 4);
  assert.equal(st.overall.netPnl, 138);
  assert.ok(st.byInstrument.find((x) => x.key === 'GBPUSD'));
  assert.equal(st.discipline.recorded, 2);
  assert.equal(st.discipline.followedPlanPct, 50);
  assert.equal(st.discipline.topMistakes[0].key, 'early_exit');
  assert.ok(st.daily.length >= 1);

  const csv = await founder.raw('GET', '/api/journal/export');
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const text = await csv.text();
  assert.match(text, /GBPUSD/);
  assert.equal(text.split('\n').length, 5);

  assert.equal((await founder.del(`/api/journal/${open.data.trade.id}`)).status, 200);
  assert.equal((await founder.get('/api/journal')).data.total, 3);
});

test('journal screenshots and trades are private', async () => {
  const m = client(srv.base);
  await m.post('/api/auth/register', { displayName: 'Member Two', email: 'member2@test.dev', password: PW });
  const { fakePng } = require('./fixtures');
  const up = await founder.upload('/api/journal/screenshot?kind=before', fakePng());
  assert.equal(up.status, 201);
  const t = (await founder.get('/api/journal')).data.trades[0];
  assert.equal((await m.get(`/api/journal/${t.id}`)).status, 404);
  assert.equal((await m.patch(`/api/journal/${t.id}`, { notes: 'x' })).status, 404);
  assert.equal((await m.raw('GET', up.data.url)).status, 404);
  assert.equal((await m.post('/api/journal', { instrument: 'EURUSD', side: 'BUY', entryPrice: 1.1, beforeFileId: up.data.fileId })).status, 400);
  assert.equal((await m.get('/api/journal')).data.total, 0);
});

test('disconnecting removes the account from MetaApi but keeps the journal', async () => {
  assert.equal((await founder.del('/api/broker')).status, 200);
  assert.deepEqual(seen.deleted, ['acc-123']);
  assert.equal((await founder.get('/api/broker')).data.account, null);
  assert.ok((await founder.get('/api/journal')).data.total >= 2);
});
