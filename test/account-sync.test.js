'use strict';

// Free account sync from MT5 screenshots: reading, checking, confirming, journal import, privacy.

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeReading, parseMt5Time, mergeReadings } = require('../server/routes/account-sync');
const { resetDatabase, startServer, client } = require('./helpers');
const { fakePng } = require('./fixtures');

const PW = 'StrongPass2026';

const tradeScreen = {
  screen: 'trade',
  account: { login: '490003595', currency: 'USD', balance: 9.94, equity: 11.24, margin: 0.75, free_margin: 10.49, margin_level: 1498.67 },
  positions: [{ symbol: 'XAUUSDm', side: 'BUY', volume: 0.01, open_price: 3772.41, current_price: 3785.41, stop_loss: 3765, take_profit: 3800, profit: 1.3, open_time: '2026.12.08 14:02:11' }],
  summary: { profit: null, deposit: null, withdrawal: null, balance: null },
  closed_trades: [],
  note: '',
};

const historyScreen = {
  screen: 'history',
  account: { login: null, currency: 'USD', balance: null, equity: null, margin: null, free_margin: null, margin_level: null },
  positions: [],
  summary: { profit: -40.06, credit: 0, deposit: 100, withdrawal: -50, swap: -0.12, commission: 0, balance: 9.94, period: 'Last month' },
  closed_trades: [
    { symbol: 'XAUUSDm', side: 'BUY', volume: 0.01, open_price: 3770.1, close_price: 3780.5, profit: 10.4, open_time: '2026.12.05 09:10:00', close_time: '2026.12.05 10:00:00' },
    { symbol: 'EURUSDm', side: 'SELL', volume: 0.05, open_price: 1.08, close_price: 1.09, profit: -50.46, open_time: '2026.12.06 13:05:00', close_time: '2026.12.06 15:30:00' },
  ],
  note: '',
};

test('MT5 dates are read as UTC times', () => {
  assert.equal(parseMt5Time('2026.12.08 14:02:11'), '2026-12-08T14:02:11.000Z');
  assert.equal(parseMt5Time('2026-12-08 09:05'), '2026-12-08T09:05:00.000Z');
  assert.equal(parseMt5Time('yesterday'), null);
});

test('a Trade screenshot reading is cleaned and checked', () => {
  const d = normalizeReading(tradeScreen);
  assert.equal(d.screen, 'trade');
  assert.equal(d.account.balance, 9.94);
  assert.equal(d.positions[0].symbol, 'XAUUSD');
  assert.equal(d.positions[0].openTime, '2026-12-08T14:02:11.000Z');
  assert.deepEqual(d.warnings, []);
  const off = normalizeReading({ ...tradeScreen, account: { ...tradeScreen.account, equity: 50 } });
  assert.match(off.warnings[0], /Equity does not equal/);
});

test('withdrawals are stored as positive amounts; other screens are flagged', () => {
  const d = normalizeReading(historyScreen);
  assert.equal(d.summary.withdrawal, 50);
  assert.equal(d.summary.deposit, 100);
  assert.equal(d.closedTrades.length, 2);
  assert.match(normalizeReading({ ...historyScreen, screen: 'other' }).warnings[0], /does not look like/);
});

test('several readings of the same screen are merged without duplicates', () => {
  const a = normalizeReading(tradeScreen);
  const b = normalizeReading({ ...tradeScreen, account: { ...tradeScreen.account, balance: null },
    positions: [tradeScreen.positions[0], { ...tradeScreen.positions[0], symbol: 'BTCUSDm', open_price: 91000, current_price: 91200, profit: 2 }] });
  const m = mergeReadings([a, b]);
  assert.equal(m.positions.length, 2, 'the same trade on two screenshots counts once');
  assert.equal(m.account.balance, 9.94, 'a missing number is filled from the other screenshot');
  assert.equal(m.mergedFrom, 2);
});

let srv;
let me;
test.before(async () => {
  resetDatabase();
  srv = await startServer();
  me = client(srv.base);
  await me.post('/api/auth/register', { displayName: 'TEMPOFX', email: 'founder@tempofx.test', password: PW });
});
test.after(async () => { if (srv) await srv.stop(); });

test('upload a Trade screenshot → check → save → dashboard shows balance and running trades', async () => {
  srv.setFixture({ __account: tradeScreen });
  const up = await me.upload('/api/account-sync', fakePng());
  assert.equal(up.status, 201, JSON.stringify(up.data));
  assert.equal(up.data.snapshot.status, 'pending');
  assert.equal(up.data.snapshot.data.account.balance, 9.94);
  assert.equal((await me.get('/api/account-sync/latest')).data.trade, null, 'nothing shows until it is confirmed');
  const ok = await me.post(`/api/account-sync/${up.data.snapshot.id}/confirm`, { account: { balance: 9.95 } });
  assert.equal(ok.status, 200);
  const latest = (await me.get('/api/account-sync/latest')).data;
  assert.equal(latest.trade.data.account.balance, 9.95, 'the trader\'s correction is kept');
  assert.equal(latest.trade.data.positions.length, 1);
  assert.equal((await me.post(`/api/account-sync/${up.data.snapshot.id}/confirm`, {})).status, 404, 'cannot be saved twice');
});

test('a History screenshot adds deposits, withdrawals and closed trades to the journal, without duplicates', async () => {
  srv.setFixture({ __account: historyScreen });
  const up = await me.upload('/api/account-sync', fakePng());
  const ok = await me.post(`/api/account-sync/${up.data.snapshot.id}/confirm`, {});
  assert.equal(ok.data.imported, 2);
  const latest = (await me.get('/api/account-sync/latest')).data;
  assert.equal(latest.history.data.summary.deposit, 100);
  assert.equal(latest.history.data.summary.withdrawal, 50);
  const j = (await me.get('/api/journal?source=screenshot')).data;
  assert.equal(j.total, 2);
  assert.ok(j.trades.every((t) => t.source === 'screenshot'));
  // The same screenshot uploaded again adds nothing new.
  const again = await me.upload('/api/account-sync', fakePng());
  assert.equal((await me.post(`/api/account-sync/${again.data.snapshot.id}/confirm`, {})).data.imported, 0);
  assert.equal((await me.get('/api/journal')).data.total, 2);
  const d = (await me.get('/api/dashboard')).data.journal;
  assert.equal(d.totalTrades, 2);
  assert.equal(d.netPnl, -40.06);
});

test('a discarded reading changes nothing', async () => {
  srv.setFixture({ __account: { ...tradeScreen, account: { ...tradeScreen.account, balance: 999 } } });
  const up = await me.upload('/api/account-sync', fakePng());
  assert.equal((await me.del(`/api/account-sync/${up.data.snapshot.id}`)).status, 200);
  assert.equal((await me.get('/api/account-sync/latest')).data.trade.data.account.balance, 9.95);
});

test('account screenshots and readings are private', async () => {
  const other = client(srv.base);
  await other.post('/api/auth/register', { displayName: 'Other Trader', email: 'other@test.dev', password: PW });
  const latest = (await me.get('/api/account-sync/latest')).data;
  assert.equal((await other.raw('GET', latest.trade.imageUrl)).status, 404);
  const mine = (await other.get('/api/account-sync/latest')).data;
  assert.equal(mine.trade, null);
  assert.equal(mine.history, null);
  srv.setFixture({ __account: tradeScreen });
  const up = await me.upload('/api/account-sync', fakePng());
  assert.equal((await other.post(`/api/account-sync/${up.data.snapshot.id}/confirm`, {})).status, 404);
});

test('a reading failure is reported clearly and stores nothing', async () => {
  srv.setFixture({ __error: 'The analysis service is busy right now. Please try again in a minute.' });
  const up = await me.upload('/api/account-sync', fakePng());
  assert.equal(up.status, 502);
  assert.match(up.data.error.message, /busy/);
});

test('up to 5 screenshots are saved together: same screens merge, closed trades never double', async () => {
  const u = client(srv.base);
  const uid = (await u.post('/api/auth/register', { displayName: 'Batch Trader', email: 'batch@test.dev', password: PW })).data.user.id;
  assert.equal((await me.post(`/api/admin/users/${uid}/plan`, { plan: 'pro', period: 'month' })).status, 200, 'the MT5 dashboard is a Pro feature');
  const read = async (fixture) => { srv.setFixture({ __account: fixture }); return (await u.upload('/api/account-sync', fakePng())).data.snapshot; };
  const t1 = await read(tradeScreen);
  const t2 = await read({ ...tradeScreen, positions: [tradeScreen.positions[0], { ...tradeScreen.positions[0], symbol: 'BTCUSDm', open_price: 91000, current_price: 91200, profit: 2 }] });
  const h1 = await read(historyScreen);
  const h2 = await read({ ...historyScreen, summary: { ...historyScreen.summary, deposit: null, withdrawal: null },
    closed_trades: [historyScreen.closed_trades[1], { symbol: 'GBPUSDm', side: 'BUY', volume: 0.02, open_price: 1.27, close_price: 1.275, profit: 10, open_time: '2026.12.07 08:00:00', close_time: '2026.12.07 09:00:00' }] });

  const tooMany = await u.post('/api/account-sync/confirm-batch', { items: [1, 2, 3, 4, 5, 6].map(() => ({ id: t1.id })) });
  assert.equal(tooMany.status, 400);

  const ok = await u.post('/api/account-sync/confirm-batch', { items: [
    { id: t1.id, account: { balance: 10 } }, { id: t2.id }, { id: h1.id }, { id: h2.id },
  ] });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.imported, 3, 'EURUSD appears on both history screenshots but is saved once');

  const latest = (await u.get('/api/account-sync/latest')).data;
  assert.equal(latest.trade.data.positions.length, 2);
  assert.equal(latest.trade.data.account.balance, 10, 'the trader\'s correction is kept');
  assert.equal(latest.history.data.summary.deposit, 100);
  assert.equal(latest.history.data.closedTrades.length, 3);
  assert.equal(latest.saved, 2, 'one saved picture per screen; the others are merged into it');
  assert.equal((await u.get('/api/journal')).data.total, 3);

  // Saving the same readings again is refused; nothing doubles.
  assert.equal((await u.post('/api/account-sync/confirm-batch', { items: [{ id: t1.id }] })).status, 404);
});
