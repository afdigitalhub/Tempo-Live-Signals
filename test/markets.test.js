'use strict';

// Trading calculators and market sessions, checked against real trades and known times.

const test = require('node:test');
const assert = require('node:assert/strict');

let c;
test.before(async () => { c = await import('../public/js/markets/calc.js'); });
const r2 = (x) => Math.round(x * 100) / 100;

test('profit and loss matches real Exness trades', () => {
  // XAUUSD BUY 0.02, 3773.612 → 3770.454 lost $6.31 on the founder's account.
  assert.equal(r2(c.profitLoss({ symbol: 'XAUUSD', side: 'BUY', lots: 0.02, entry: 3773.612, exit: 3770.454 }).money), -6.32);
  // EURUSD SELL 0.02, 1.08695 → 1.08679 made $0.32.
  const eu = c.profitLoss({ symbol: 'EURUSD', side: 'SELL', lots: 0.02, entry: 1.08695, exit: 1.08679 });
  assert.equal(r2(eu.money), 0.32);
  assert.equal(r2(eu.pips), 1.6);
  assert.equal(c.profitLoss({ symbol: 'EURUSD', side: 'BUY', lots: 0, entry: 1, exit: 1 }), null);
});

test('pip value, margin and lot size use standard contract sizes', () => {
  assert.equal(r2(c.pipValue({ symbol: 'EURUSD', lots: 1, price: 1.08 })), 10);
  assert.equal(r2(c.pipValue({ symbol: 'USDJPY', lots: 1, price: 150 })), 6.67);
  assert.equal(r2(c.pipValue({ symbol: 'XAUUSD', lots: 0.01, price: 3770 })), 0.1);
  assert.equal(r2(c.margin({ symbol: 'EURUSD', lots: 1, price: 1.08, leverage: 100 }).margin), 1080);
  assert.equal(r2(c.margin({ symbol: 'XAUUSD', lots: 0.01, price: 3770, leverage: 1000 }).margin), 3.77);
  assert.equal(r2(c.margin({ symbol: 'USDJPY', lots: 1, price: 150, leverage: 500 }).margin), 200);
  const lot = c.lotSize({ symbol: 'XAUUSD', balance: 5000, riskPct: 1, entry: 3770, stop: 3762 });
  assert.equal(lot.lots, 0.06);
  assert.ok(lot.lots * 8 * 100 <= 50, 'never risks more than chosen');
  assert.equal(c.lotSize({ symbol: 'XAUUSD', balance: 10, riskPct: 1, entry: 3770, stop: 3762 }).tooSmall, true);
  const rr = c.riskReward({ entry: 100, stop: 98, target: 104 });
  assert.equal(rr.ratio, 2);
  assert.equal(Math.round(rr.breakEvenWinRate), 33);
  assert.equal(c.riskReward({ entry: 100, stop: 98, target: 97 }).sideOk, false);
});

test('market sessions follow each city\'s clock and the weekend closure', () => {
  const london = c.SESSIONS.find((s) => s.key === 'london');
  const ny = c.SESSIONS.find((s) => s.key === 'newyork');
  // Wednesday 10 December 2026, 10:00 in London (winter, UTC+0): London open, New York not yet.
  const wed = new Date(Date.UTC(2026, 11, 10, 10, 0));
  assert.equal(c.sessionStatus(london, wed).open, true);
  assert.equal(c.sessionStatus(london, wed).localTime, '10:00');
  const nyWed = c.sessionStatus(ny, wed);
  assert.equal(nyWed.open, false);
  assert.equal(nyWed.next.toISOString(), '2026-12-10T13:00:00.000Z', 'New York opens 08:00 local = 13:00 UTC in winter');
  // In summer London opens an hour earlier in UTC.
  const june = c.sessionStatus(london, new Date(Date.UTC(2026, 5, 10, 7, 30)));
  assert.equal(june.open, true);
  // Saturday: everything closed, next London open is Monday.
  const sat = new Date(Date.UTC(2026, 11, 12, 12, 0));
  assert.equal(c.forexClosed(sat), true);
  const ls = c.sessionStatus(london, sat);
  assert.equal(ls.open, false);
  assert.equal(ls.next.toISOString(), '2026-12-14T08:00:00.000Z');
  assert.equal(c.forexClosed(wed), false);
});
