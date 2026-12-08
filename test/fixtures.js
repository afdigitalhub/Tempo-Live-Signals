'use strict';

// Sample AI readings used ONLY by the automated tests to check the validation rules.
// They are never shown to users.

function sellReading(overrides = {}) {
  return {
    readable: true,
    chart: {
      platform: 'TradingView',
      instrument: 'EURUSD',
      instrument_confidence: 'high',
      timeframe: '4h',
      timeframe_confidence: 'high',
      price_axis_readable: true,
      visible_price_low: 1.0700,
      visible_price_high: 1.0950,
      last_price: 1.0868,
      visible_indicators: ['EMA 50'],
      ...(overrides.chart || {}),
    },
    market: {
      trend: 'bearish',
      structure: 'Lower highs and lower lows since the 1.0950 top; the latest rally failed below 1.0895.',
      momentum: 'Bullish candles are shrinking into resistance while bearish candles are larger.',
      candles: ['Two upper-wick rejections at 1.0895', 'Bearish engulfing candle closed at 1.0866'],
      buyers: 'Buyers pushed into 1.0895 twice but could not close above it.',
      sellers: 'Sellers defended 1.0895 and closed the last candle near its low.',
      indicators: ['Price is below the falling EMA 50.'],
    },
    key_levels: [
      { kind: 'resistance', price: 1.0895, note: 'Rejected twice' },
      { kind: 'support', price: 1.0812, note: 'Previous range low' },
      { kind: 'support', price: 1.0764, note: 'Swing low' },
    ],
    evidence: {
      trend_clear: true, structure_supports: true, at_key_level: true, confirmation_candle: true,
      momentum_supports: true, indicators_support: true, room_to_target: true, conflicts: [],
      ...(overrides.evidence || {}),
    },
    decision: 'SELL',
    summary: 'Price rejected the range high and momentum is rolling over.',
    reasons_for: ['Rejected 1.0895 twice', 'Lower highs on H4', 'Back inside prior range', 'Momentum turning down'],
    reasons_against: ['Support at 1.0812 is close'],
    setup: { entry_low: 1.0860, entry_high: 1.0876, stop_loss: 1.0895, take_profit_1: 1.0812, take_profit_2: 1.0764, ...(overrides.setup || {}) },
    wait_trigger: '',
    invalidation: 'An H4 close above 1.0895.',
    watch_next: 'Watch for a retest of 1.0876 that fails.',
    risk_notes: 'Risk no more than 1% of the account.',
    ...(overrides.top || {}),
  };
}

const unreadable = {
  readable: false,
  readability_issue: 'The image is a photo of a screen with heavy glare; candles and prices cannot be read.',
  chart: { instrument: 'unknown', instrument_confidence: 'low', timeframe: 'unknown', timeframe_confidence: 'low', price_axis_readable: false, visible_price_low: null, visible_price_high: null, last_price: null, visible_indicators: [] },
  market: { trend: 'unclear', structure: '', momentum: '', candles: [], buyers: '', sellers: '' },
  evidence: { trend_clear: false, structure_supports: false, at_key_level: false, confirmation_candle: false, momentum_supports: false, indicators_support: null, room_to_target: false, conflicts: [] },
  decision: 'WAIT', summary: '', reasons_for: [], reasons_against: [],
  setup: { entry_low: null, entry_high: null, stop_loss: null, take_profit_1: null, take_profit_2: null },
  invalidation: '', watch_next: '',
};

// A tiny but valid PNG header that reports 1200 x 800 pixels.
function fakePng(width = 1200, height = 800) {
  const buf = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

module.exports = { sellReading, unreadable, fakePng };
