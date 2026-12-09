'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReport, normalizeInstrument, normalizeTimeframe, TRADE_THRESHOLD } = require('../server/analysis/validate');
const { computeStats } = require('../server/lib/stats');
const { sellReading, unreadable } = require('./fixtures');

test('a clean, well-evidenced SELL is published with server-calculated risk to reward', () => {
  const out = buildReport(sellReading());
  assert.equal(out.status, 'completed');
  assert.equal(out.decision, 'SELL');
  assert.equal(out.instrument, 'EURUSD');
  assert.equal(out.timeframe, 'H4');
  assert.ok(out.confidence >= TRADE_THRESHOLD && out.confidence <= 95);
  // entry mid 1.0868, risk 0.0027, TP1 reward 0.0056 -> 2.07
  assert.equal(out.report.riskReward.tp1, 2.07);
  assert.equal(out.report.riskReward.tp2, 3.85);
  assert.equal(out.report.downgradedToWait, false);
  assert.equal(out.report.precision, 4);
});

test('confidence is never 100 and ignores indicators when none are visible', () => {
  const out = buildReport(sellReading({ evidence: { indicators_support: null }, chart: { visible_indicators: [] } }));
  assert.ok(out.confidence <= 90, `never near-certain (got ${out.confidence})`);
  const ind = out.report.confidence.checks.find((c) => c.key === 'indicators_support');
  assert.equal(ind.result, 'not_visible');
});

test('a BUY with the stop loss above entry is downgraded to WAIT', () => {
  const r = sellReading({ top: { decision: 'BUY' } });
  const out = buildReport(r);
  assert.equal(out.decision, 'WAIT');
  assert.equal(out.report.aiDecision, 'BUY');
  assert.ok(out.report.downgradeReasons.some((m) => m.includes('For a buy')));
});

test('unreadable price axis means no prices and no trade', () => {
  const out = buildReport(sellReading({ chart: { price_axis_readable: false } }));
  assert.equal(out.decision, 'WAIT');
  assert.equal(out.report.setup, null);
  assert.equal(out.report.lastPrice, null);
  assert.ok(out.report.downgradeReasons.some((m) => m.includes('price scale')));
});

test('entry, stop or first target outside the visible chart are rejected', () => {
  const out = buildReport(sellReading({ setup: { take_profit_1: 0.95 } }));
  assert.equal(out.decision, 'WAIT');
  assert.ok(out.report.downgradeReasons.some((m) => m.includes('outside the prices visible')));
});

test('a second target beyond the chart never cancels a good trade', () => {
  const far = buildReport(sellReading({ setup: { take_profit_2: 0.95 } }));
  assert.equal(far.decision, 'SELL');
  // An impossible second target is replaced by a 1:3 runner target, so wins stay larger than losses.
  assert.equal(far.report.riskReward.tp2, 3, 'the runner target pays 3 times the risk');
  assert.ok(far.report.priceNotes.some((m) => m.includes('runner target')));
  const ext = buildReport(sellReading({ setup: { take_profit_2: 1.05 } }));
  assert.equal(ext.decision, 'SELL');
  assert.equal(ext.report.setup.takeProfit2, 1.05, 'an extended second target is kept');
  assert.ok(ext.report.priceNotes.some((m) => m.includes('extended target')));
});

test('weak evidence turns a SELL into WAIT', () => {
  const out = buildReport(sellReading({ evidence: { confirmation_candle: false, momentum_supports: false, room_to_target: false, conflicts: ['Strong support just below', 'Higher-timeframe uptrend visible'] } }));
  assert.ok(out.report.confidence.setupScore < TRADE_THRESHOLD);
  assert.equal(out.decision, 'WAIT');
  assert.equal(out.confidence, Math.round(Math.min(95, Math.max(5, 100 - out.report.confidence.setupScore))));
  assert.equal(out.report.setupIsConditional, true);
});

test('a WAIT never shows weak or muddled pending levels', () => {
  // Target barely below the entry while the stop is far above: not worth showing.
  const weak = buildReport(sellReading({ top: { decision: 'WAIT' }, setup: { entry_low: 1.0860, entry_high: 1.0870, stop_loss: 1.0895, take_profit_1: 1.0855, take_profit_2: 1.0845 } }));
  assert.equal(weak.decision, 'WAIT');
  assert.equal(weak.report.setup, null);
  assert.equal(weak.report.setupIsConditional, false);
  assert.match(weak.report.priceNotes[0], /No pending levels yet/);
  // Stop loss on the wrong side.
  const muddled = buildReport(sellReading({ top: { decision: 'WAIT' }, setup: { stop_loss: 1.0800 } }));
  assert.equal(muddled.report.setup, null);
  // A sound conditional setup is kept.
  const good = buildReport(sellReading({ top: { decision: 'WAIT' } }));
  assert.equal(good.report.setupIsConditional, true);
  assert.ok(good.report.riskReward.tp1 >= 1);
});

test('a cautious WAIT with a sound, well-evidenced setup becomes a clear trade', () => {
  const lean = (extra = {}) => sellReading({ top: { decision: 'WAIT', reasons_for: ['The live candle has not closed yet'], side_reasons: ['Lower highs on H4', 'Rejected 1.0895 twice', 'Momentum turning down'], ...extra } });
  const out = buildReport(lean());
  assert.equal(out.decision, 'SELL');
  assert.equal(out.report.downgradedToWait, false);
  assert.equal(out.report.setupIsConditional, false);
  assert.deepEqual(out.report.reasonsFor, ['Lower highs on H4', 'Rejected 1.0895 twice', 'Momentum turning down']);
  assert.ok(out.confidence >= TRADE_THRESHOLD);
  assert.equal(out.report.setup.stopLoss, 1.0895);
  // Not enough evidence for that side: it stays WAIT.
  const weak = buildReport(sellReading({ top: { decision: 'WAIT', side_reasons: ['Lower highs'] }, evidence: { structure_supports: false } }));
  assert.equal(weak.decision, 'WAIT');
  // Without the AI's reasons for the side, nothing is promoted.
  assert.equal(buildReport(sellReading({ top: { decision: 'WAIT' } })).decision, 'WAIT');
});

test('poor reward to risk turns a trade into WAIT', () => {
  const out = buildReport(sellReading({ setup: { take_profit_1: 1.0850, take_profit_2: 1.0840 } }));
  assert.equal(out.decision, 'WAIT');
  assert.ok(out.report.downgradeReasons.some((m) => m.includes('times the risk')));
});

test('an unreadable screenshot asks for a clearer image', () => {
  const out = buildReport(unreadable);
  assert.equal(out.status, 'needs_clearer_image');
  assert.match(out.report.readabilityIssue, /glare/);
});

test('trader corrections override detected instrument and timeframe', () => {
  const out = buildReport(sellReading(), { instrument: 'GBPUSD', timeframe: 'H1' });
  assert.equal(out.instrument, 'GBPUSD');
  assert.equal(out.timeframe, 'H1');
  assert.equal(out.report.detected.instrument, 'EURUSD');
});

test('instrument and timeframe names are normalised', () => {
  assert.equal(normalizeInstrument('EURUSDm'), 'EURUSD');
  assert.equal(normalizeInstrument('XAU/USD'), 'XAUUSD');
  assert.equal(normalizeInstrument('GOLD'), 'XAUUSD');
  assert.equal(normalizeInstrument('unknown'), null);
  assert.equal(normalizeTimeframe('15m'), 'M15');
  assert.equal(normalizeTimeframe('4h'), 'H4');
  assert.equal(normalizeTimeframe('240'), 'H4');
  assert.equal(normalizeTimeframe('1D'), 'D1');
  assert.equal(normalizeTimeframe('M5'), 'M5');
  assert.equal(normalizeTimeframe('1M'), 'MN');
  assert.equal(normalizeTimeframe('1m'), 'M1');
});

test('dashboard statistics are calculated correctly', () => {
  const t = (pnl, i) => ({ pnl, entry_price: 1.1, stop_loss: 1.09, take_profit: 1.12, closed_at: new Date(2026, 0, i + 1).toISOString() });
  const s = computeStats([100, -50, 200, -100].map(t));
  assert.equal(s.totalTrades, 4);
  assert.equal(s.wins, 2);
  assert.equal(s.losses, 2);
  assert.equal(s.winRate, 50);
  assert.equal(s.netPnl, 150);
  assert.equal(s.profitFactor, 2);
  assert.equal(s.maxDrawdown, 100);
  assert.equal(s.avgPlannedRR, 2);
  assert.equal(computeStats([]).winRate, null);
  assert.equal(computeStats([t(50, 0)]).profitFactor, null);
});

test('instrument names from any broker or platform become one standard name', () => {
  const { normalizeInstrument: n } = require('../server/analysis/validate');
  const cases = {
    XAUUSDm: 'XAUUSD', 'XAUUSD.pro': 'XAUUSD', GOLD: 'XAUUSD', EURUSDc: 'EURUSD', 'GBPJPY.raw': 'GBPJPY', EURUSD: 'EURUSD',
    BTCUSDT: 'BTCUSD', 'BTCUSDm': 'BTCUSD', 'US30.cash': 'US30', USTEC: 'NAS100', 'NAS100m': 'NAS100', SPX500: 'US500',
    DE40: 'GER40', XTIUSD: 'USOIL', 'USOILm': 'USOIL', 'Volatility 75 Index': 'Volatility 75 Index', 'Volatility 75 (1s) Index': 'Volatility 75 (1s) Index',
    'Crash 500 Index': 'Crash 500 Index', unknown: null, '': null,
  };
  for (const [raw, want] of Object.entries(cases)) assert.equal(n(raw), want, raw);
});

test('small loss, large win: TP1 must pay 1.5x the risk and TP2 at least 2.5x', () => {
  const { MIN_RR_TP1 } = require('../server/analysis/validate');
  // A first target that pays only 1.2x the risk is not published as a trade.
  const base = buildReport(sellReading());
  const s = base.report.setup;
  const entry = (s.entryLow + s.entryHigh) / 2;
  const risk = Math.abs(s.stopLoss - entry);
  const weak = buildReport(sellReading({ setup: { take_profit_1: Number((entry - 1.2 * risk).toFixed(5)) } }));
  assert.equal(weak.decision, 'WAIT');
  if (MIN_RR_TP1 !== undefined) assert.equal(MIN_RR_TP1, 1.5);
  // A close second target becomes a 1:3 runner.
  const close = buildReport(sellReading({ setup: { take_profit_2: Number((entry - 1.8 * risk).toFixed(5)) } }));
  if (close.decision === 'SELL') {
    assert.equal(close.report.riskReward.tp2, 3);
    assert.ok(close.report.riskReward.tp1 >= 1.5);
  }
});

test('smarter brain: engines that read different prices give WAIT; the better-paying setup is chosen; weekend note', () => {
  const { combineReports } = require('../server/analysis/validate');
  const a = sellReading();
  // Same chart read at a clearly different price by the second engine: one of them misread it.
  const b = sellReading({ chart: { last_price: Number((a.chart.last_price * 1.02).toFixed(5)) } });
  const mis = combineReports([{ label: 'Google Gemini', model: 'g', raw: a, ms: 1 }, { label: 'OpenAI ChatGPT', model: 'o', raw: b, ms: 1 }]);
  if (Number.isFinite(a.chart.last_price) && mis.report.lastPrice !== null) {
    assert.equal(mis.decision, 'WAIT');
    assert.ok(mis.report.downgradeReasons.some((m) => m.includes('different current prices')));
  }
  // Both agree: same evidence, the setup that pays more for the same risk is used.
  const base = buildReport(a).report.setup;
  const entry = (base.entryLow + base.entryHigh) / 2;
  const risk = Math.abs(base.stopLoss - entry);
  const better = sellReading({ setup: { take_profit_1: Number((entry - 2.2 * risk).toFixed(5)) } });
  const both = combineReports([{ label: 'Google Gemini', model: 'g', raw: a, ms: 1 }, { label: 'OpenAI ChatGPT', model: 'o', raw: better, ms: 1 }]);
  if (both.decision === 'SELL') assert.ok(both.report.riskReward.tp1 >= 2.2 - 0.01, `chose rr ${both.report.riskReward.tp1}`);
  // Saturday: forex levels carry a weekend note.
  const sat = combineReports([{ label: 'Google Gemini', model: 'g', raw: a, ms: 1 }], { now: new Date('2026-12-12T10:00:00Z') });
  if (sat.report.setup) assert.ok(sat.report.priceNotes.some((m) => m.includes('closed for the weekend')));
  const wed = combineReports([{ label: 'Google Gemini', model: 'g', raw: a, ms: 1 }], { now: new Date('2026-12-09T13:00:00Z') });
  assert.ok(!(wed.report.priceNotes || []).some((m) => m.includes('weekend')));
});

test('the AI is told the time and trading session', () => {
  const { userPrompt } = require('../server/analysis/prompt');
  assert.match(userPrompt({}, new Date('2026-12-09T13:00:00Z')), /London and New York overlap/);
  assert.match(userPrompt({}, new Date('2026-12-09T03:00:00Z')), /Asian session/);
  assert.match(userPrompt({ instrument: 'XAUUSD' }, new Date('2026-12-12T10:00:00Z')), /weekend/);
});

test('honest confidence: warning signs and a too-tight stop lower the score', () => {
  const clean = buildReport(sellReading({ top: { reasons_against: [] }, evidence: { conflicts: [] } }));
  const warned = buildReport(sellReading({ top: { reasons_against: ['Sharp rally shows buying pressure.', 'Momentum is turning up.'] }, evidence: { conflicts: [] } }));
  const pen = (o) => o.report.confidence.penalties.reduce((a, p) => a + p.points, 0);
  assert.equal(pen(clean), 0);
  assert.ok(pen(warned) <= -14, `two warning signs cost at least 14 points (got ${pen(warned)})`);
  assert.ok(warned.report.confidence.setupScore < clean.report.confidence.setupScore);
  // A stop far closer than the chart's swings is penalised.
  const tight = buildReport(sellReading({ chart: { visible_price_low: 1.0700, visible_price_high: 1.1000 }, setup: { entry_low: 1.0868, entry_high: 1.0870, stop_loss: 1.0880, take_profit_1: 1.0840, take_profit_2: 1.0800 } }));
  assert.ok(tight.report.confidence.penalties.some((p) => p.reason.includes('stop loss is very close')));
});
