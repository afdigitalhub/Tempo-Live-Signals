'use strict';

// Markets: the saved chart setup. Free uses the standard chart, Pro saves its setup, Pro Max adds multi-chart.

const test = require('node:test');
const assert = require('node:assert/strict');
const { resetDatabase, startServer, client } = require('./helpers');

const PW = 'StrongPass2026';
let srv;
let founder;
let free;
let pro;
let max;

test.before(async () => {
  resetDatabase();
  srv = await startServer();
  founder = client(srv.base);
  await founder.post('/api/auth/register', { displayName: 'TEMPOFX', email: 'founder@tempofx.test', password: PW });
  const mk = async (name, email, plan) => {
    const c = client(srv.base);
    const id = (await c.post('/api/auth/register', { displayName: name, email, password: PW })).data.user.id;
    if (plan) await founder.post(`/api/admin/users/${id}/plan`, { plan, period: 'month' });
    return c;
  };
  free = await mk('Free Fiifi', 'free@test.dev');
  pro = await mk('Pro Pat', 'pro@test.dev', 'pro');
  max = await mk('Max Maame', 'max@test.dev', 'promax');
});
test.after(async () => { if (srv) await srv.stop(); });

test('Free sees the standard chart and cannot save a setup', async () => {
  const r = (await free.get('/api/markets/prefs')).data;
  assert.deepEqual(r.caps, { customize: false, multiChart: false });
  assert.equal(r.prefs.layout, 1);
  const save = await free.put('/api/markets/prefs', { style: '8' });
  assert.equal(save.status, 402);
  assert.equal(save.data.error.details.upgrade, true);
});

test('Pro saves pairs, chart type, indicators and drawing tools to the account', async () => {
  const r = await pro.put('/api/markets/prefs', {
    favorites: ['OANDA:XAUUSD', 'OANDA:GBPJPY', 'BITSTAMP:BTCUSD'], symbol: 'OANDA:GBPJPY', interval: '240', style: '8',
    studies: ['BB@tv-basicstudies', 'MACD@tv-basicstudies'], drawings: false,
  });
  assert.equal(r.status, 200);
  const again = (await pro.get('/api/markets/prefs')).data;
  assert.deepEqual(again.caps, { customize: true, multiChart: false });
  assert.deepEqual([again.prefs.symbol, again.prefs.interval, again.prefs.style, again.prefs.drawings], ['OANDA:GBPJPY', '240', '8', false]);
  assert.deepEqual(again.prefs.studies, ['BB@tv-basicstudies', 'MACD@tv-basicstudies']);
  assert.deepEqual(again.prefs.favorites, ['OANDA:XAUUSD', 'OANDA:GBPJPY', 'BITSTAMP:BTCUSD']);
});

test('unknown pairs, indicators and chart types are ignored; limits are enforced', async () => {
  await pro.put('/api/markets/prefs', { style: '99', symbol: 'EVIL:HACK', studies: ['Nope@x', 'RSI@tv-basicstudies'] });
  const p = (await pro.get('/api/markets/prefs')).data.prefs;
  assert.equal(p.style, '1');
  assert.equal(p.symbol, 'OANDA:XAUUSD');
  assert.deepEqual(p.studies, ['RSI@tv-basicstudies']);
  assert.equal((await pro.put('/api/markets/prefs', { studies: ['a', 'b', 'c', 'd', 'e'] })).status, 400);
  assert.equal((await pro.put('/api/markets/prefs', { favorites: [] })).status, 400);
});

test('multi-chart is Pro Max only', async () => {
  const no = await pro.put('/api/markets/prefs', { layout: 4 });
  assert.equal(no.status, 402);
  const yes = await max.put('/api/markets/prefs', { layout: 4, panes: ['D', '240', '60', '15'] });
  assert.equal(yes.status, 200);
  const p = (await max.get('/api/markets/prefs')).data;
  assert.deepEqual(p.caps, { customize: true, multiChart: true });
  assert.equal(p.prefs.layout, 4);
  assert.deepEqual(p.prefs.panes, ['D', '240', '60', '15']);
  assert.equal((await max.put('/api/markets/prefs', { layout: 3 })).status, 400);
});
