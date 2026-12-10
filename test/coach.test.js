'use strict';

// AI Coach: facts come only from the member's own trades; the report never invents numbers.

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const { resetDatabase, startServer, client, TEST_DB } = require('./helpers');
const coach = require('../server/lib/coach');

test('the AI answer is accepted only when it is complete JSON, and vendor names are removed', () => {
  assert.equal(coach.parseAi('Test reply to: FACTS'), null);
  const ok = coach.parseAi('Here: {"headline":"8 trades, net +$12.00","strengths":[{"title":"Gold","detail":"Gold made +$15.00"}],"leaks":[{"title":"News","detail":"Trades near news lost -$6.00 says ChatGPT","cost":"-$6.00"}],"rules":["Wait for news to pass"],"focus":"News"}');
  assert.equal(ok.leaks[0].cost, '-$6.00');
  assert.doesNotMatch(JSON.stringify(ok), /ChatGPT/);
});

test('AI Coach: needs 5 trades, then reports leaks from the member\'s own numbers, with a refresh limit', async () => {
  resetDatabase();
  const srv = await startServer();
  try {
    const c = client(srv.base);
    const reg = await c.post('/api/auth/register', { displayName: 'Coach Trader', email: 'coach@test.dev', password: 'StrongPass2026' });
    // The first account is the founder; a second, ordinary member is coached here.
    const m = client(srv.base);
    const r2 = await m.post('/api/auth/register', { displayName: 'Member Trader', email: 'member@test.dev', password: 'StrongPass2026' });
    const uid = r2.data.user.id;
    assert.ok(reg.status === 201 && r2.status === 201);

    let s = (await m.get('/api/coach')).data;
    assert.equal(s.closedTrades, 0);
    assert.equal(s.canRefresh, false);
    assert.equal((await m.post('/api/coach', {})).status, 400);

    // Gold on small lots wins; big lots lose; one trade right after a loss loses.
    const t = (pnl, lot, opened, closed, inst = 'XAUUSD') => `('${uid}', '${inst}', 'SELL', 2650, 2655, 2640, ${lot}, ${pnl}, 'closed', '${opened}', '${closed}', 'london')`;
    const now = Date.now();
    const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
    const rows = [
      t(5, 0.01, iso(3000), iso(2990)), t(6, 0.01, iso(2900), iso(2890)), t(-12, 0.1, iso(2800), iso(2790), 'EURUSD'),
      t(-9, 0.1, iso(2780), iso(2770), 'EURUSD'), t(4, 0.01, iso(2000), iso(1990)), t(7, 0.01, iso(1000), iso(990)), t(-4, 0.01, iso(500), iso(490)), t(-2, 0.01, iso(480), iso(470)),
    ].join(',');
    execFileSync('psql', [TEST_DB, '-q', '-c', `INSERT INTO journal_trades (user_id, instrument, side, entry_price, stop_loss, take_profit, position_size, pnl, status, opened_at, closed_at, session) VALUES ${rows}`], { stdio: 'pipe' });

    s = (await m.get('/api/coach')).data;
    assert.equal(s.closedTrades, 8);
    assert.equal(s.canRefresh, true);
    const made = await m.post('/api/coach', {});
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const rep = made.data.report;
    assert.equal(made.data.tradeCount, 8);
    assert.match(rep.headline, /8 closed trades: 4 won, 4 lost, net -\$5\.00/);
    assert.ok(rep.leaks.some((l) => /too big/.test(l.title) && l.cost === '-$21.00'), JSON.stringify(rep.leaks));
    assert.ok(rep.leaks.some((l) => /Revenge/.test(l.title)), 'trades opened 10 minutes after a loss are flagged');
    assert.ok(rep.strengths.some((x) => /XAUUSD/.test(x.title)));
    assert.ok(rep.rules.length >= 1 && rep.focus);

    // A free member waits a week for the next report.
    const again = await m.post('/api/coach', {});
    assert.equal(again.status, 400);
    assert.match(again.data.error.message, /Pro members get a fresh report every day/);
    assert.ok((await m.get('/api/coach')).data.nextAt);
  } finally {
    await srv.stop();
  }
});
