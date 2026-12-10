'use strict';

// Lot size and trade plan numbers, checked against real Exness trades.

const test = require('node:test');
const assert = require('node:assert/strict');

let risk;
test.before(async () => { risk = await import('../public/js/pages/risk.js'); });

test('point values match real Exness results', () => {
  // A real trade: XAUUSD BUY 0.02 lot, 3773.612 → 3770.454 lost $6.31.
  assert.equal(Math.round(3.158 * risk.usdPerPointPerLot('XAUUSD', 3773) * 0.02 * 100) / 100, 6.32);
  // A real trade: EURUSD SELL 0.02 lot, 1.08695 → 1.08679 made $0.32.
  assert.equal(Math.round(0.00016 * risk.usdPerPointPerLot('EURUSD', 1.087) * 0.02 * 100) / 100, 0.32);
  assert.equal(risk.usdPerPointPerLot('BTCUSD', 90000), 1);
  assert.equal(Math.round(risk.usdPerPointPerLot('USDJPY', 150)), 667);
  assert.equal(risk.usdPerPointPerLot('EURJPY', 160), null, 'crosses get no lot suggestion');
});

const gold = { entryLow: 3769.5, entryHigh: 3771, stopLoss: 3777.8, takeProfit1: 3762, takeProfit2: 3756 };

test('the lot keeps a loss within the chosen risk', () => {
  const t = risk.sizeTrade({ symbol: 'XAUUSD', setup: gold, balance: 5000, riskPct: 1 });
  assert.equal(t.lot, 0.06);
  assert.ok(t.loss <= 50, `loss ${t.loss} must not exceed 1% of 5000`);
  assert.equal(t.tooSmall, false);
  // Half closed at TP1, the rest runs to TP2.
  assert.equal(t.half, 0.03);
  assert.equal(Math.round(t.atTp1 * 100) / 100, Math.round(0.03 * 8.25 * 100 * 100) / 100);
  assert.ok(t.atTp2 > t.atTp1);
});

test('a small account is warned when even 0.01 lot is too risky', () => {
  const t = risk.sizeTrade({ symbol: 'XAUUSD', setup: gold, balance: 9.94, riskPct: 2 });
  assert.equal(t.lot, 0.01);
  assert.equal(t.tooSmall, true);
  assert.ok(t.lossPct > 70);
});

test('a Cent account lets an $11 balance keep gold risk at about 2%', () => {
  const std = risk.sizeTrade({ symbol: 'XAUUSD', setup: gold, balance: 11, riskPct: 2 });
  assert.equal(std.tooSmall, true, 'on a standard account 0.01 lot is far too big');
  const cent = risk.sizeTrade({ symbol: 'XAUUSD', setup: gold, balance: 11, riskPct: 2, cent: true });
  assert.equal(cent.tooSmall, false);
  assert.ok(cent.loss <= 0.22, `loss ${cent.loss} must stay within 2% of $11`);
  assert.ok(cent.lot >= 0.01);
});
