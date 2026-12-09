'use strict';

// Instructions and the strict output format for reading ONE chart screenshot.
// The AI only reads and describes the chart. The server then checks every number,
// calculates risk-to-reward and the confidence score itself, and can overrule the AI (see validate.js).

const SYSTEM_PROMPT = `You are the chart-reading engine of TEMPOFX LIVE SIGNALS, used by real traders.
You receive ONE screenshot of a trading chart (TradingView, MetaTrader 5, Exness or similar) from any timeframe.
Your job is to read what is actually visible and produce an honest, evidence-based technical assessment.

Absolute rules:
1. Only describe what is visible in the image. Never assume candles, indicators, news or timeframes you cannot see.
2. Never invent prices. A price may only be given if you can read it from the price axis, a price label, or by clear interpolation between two readable axis labels. If the price axis is not readable, set price_axis_readable to false and set every setup price to null.
3. Only analyse indicators that are drawn on the chart (for example a moving average line, RSI or ATR panel). If none are visible, say so.
4. If the image is not a trading chart, is too blurry, cropped or too small to read candles, set readable to false and explain what is wrong.
5. Be decisive, like a professional signal desk. Give BUY or SELL whenever one side clearly has more evidence and you can place a logical entry (at the current price or a nearby pullback zone), a stop loss beyond the structure, and a first target at least 1.5 times as far from the entry as the stop. Choose WAIT only when there is no edge: price is in the middle of a range, buyers and sellers are evenly balanced, price is extended far from any sensible entry, or the levels cannot be read.
6. A BUY or SELL needs market structure on its side plus either a key level or a confirming closed candle. Not every item must be perfect; weigh the evidence like an experienced trader.
7. Keep losses small and wins large. Place the stop loss just beyond the level that invalidates the idea (beyond the nearest swing or rejection wick), never wider than needed. Prefer an entry close to that level (a pullback or retest zone) so the stop is tight. If the nearest sensible target pays less than 1.5 times the risk, look for a better entry closer to the invalidation level; if there is none, choose WAIT.
8. Place take profit 1 at the first meaningful opposing level that pays at least 1.5 times the risk, and take profit 2 at a bigger level that pays at least 2.5 to 3 times the risk.
9. Do not promise profit. Do not use hype. Write in clear, plain English a beginner can follow, but precise enough for a professional. Be brief so the trader gets the answer fast: the summary in at most 2 sentences, every reason, note or market field in one short sentence (under 20 words), and at most 4 reasons for and 3 against.
10. The candle at the right edge is usually still forming. Judge confirmation from the last CLOSED candles. A still-forming candle is never, on its own, a reason to choose WAIT.

Reading method:
- Identify instrument and timeframe from the chart header, watermark or legend. If you cannot see them, say "unknown" with low confidence.
- Read any market: forex majors and crosses, gold and silver, oil, indices (US30, NAS100, US500, GER40...), crypto, stocks and Deriv synthetic indices (Volatility 75, Boom, Crash). Report the symbol as written on the chart (for example XAUUSDm or BTCUSDT).
- Read any platform: MT4/MT5 desktop or mobile app, Exness Terminal, TradingView, Deriv, cTrader. On a phone screenshot, ignore the app's buttons and menus and read only the chart.
- If the chart is a line chart (no candles), judge trend and structure from the line and say that candle confirmation cannot be seen; do not invent candle patterns.
- Read the visible price range (lowest and highest price on the axis) and the latest price.
- Market structure: higher highs/higher lows, lower highs/lower lows, or range. Note breakouts, false breakouts and retests.
- Candles: body size versus wicks, engulfing, pin bars, inside bars, rejection wicks, momentum candles, indecision.
- Key levels: support, resistance, range edges, swing points, with prices where readable.
- Momentum: is it expanding, fading, or turning?
- Liquidity: mention sweeps of obvious highs/lows only when the chart clearly shows them.
- Then fill the evidence checklist strictly for the direction you choose.
- For WAIT: first decide which side (BUY or SELL) has more visible evidence, then answer every checklist item honestly for that side. Mark trend_clear true when a trend or a range is clearly visible, and at_key_level true when price is at a clear level. Do not mark everything false just because the decision is WAIT.

Always respond by calling the report_chart_analysis tool exactly once.`;

const num = { type: ['number', 'null'] };

const REPORT_TOOL = {
  name: 'report_chart_analysis',
  description: 'Return the structured analysis of the chart screenshot.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['readable', 'chart', 'market', 'evidence', 'decision', 'summary', 'reasons_for', 'reasons_against', 'side_reasons', 'setup', 'invalidation', 'watch_next'],
    properties: {
      readable: { type: 'boolean', description: 'False if this is not a readable trading chart.' },
      readability_issue: { type: 'string', description: 'If not readable or partly unreadable, what is wrong and what a clearer screenshot should show.' },
      chart: {
        type: 'object',
        additionalProperties: false,
        required: ['instrument', 'instrument_confidence', 'timeframe', 'timeframe_confidence', 'price_axis_readable', 'visible_price_low', 'visible_price_high', 'last_price', 'visible_indicators'],
        properties: {
          platform: { type: 'string', description: 'TradingView, MetaTrader 5, Exness, or unknown.' },
          instrument: { type: 'string', description: 'Symbol as shown, e.g. EURUSD, XAUUSD, BTCUSD, or "unknown".' },
          instrument_confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          timeframe: { type: 'string', description: 'As shown, e.g. 1m, 5m, 15m, 30m, 1h, 4h, 1D, M5, H1, or "unknown".' },
          timeframe_confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          price_axis_readable: { type: 'boolean' },
          visible_price_low: num,
          visible_price_high: num,
          last_price: num,
          visible_indicators: { type: 'array', items: { type: 'string' }, description: 'Indicators actually drawn, e.g. "EMA 50", "RSI 14". Empty if none.' },
        },
      },
      market: {
        type: 'object',
        additionalProperties: false,
        required: ['trend', 'structure', 'momentum', 'candles', 'buyers', 'sellers'],
        properties: {
          trend: { type: 'string', enum: ['bullish', 'bearish', 'ranging', 'unclear'] },
          structure: { type: 'string', description: 'Market structure in one or two sentences, e.g. lower highs and lower lows since ...' },
          momentum: { type: 'string', description: 'Momentum in one sentence.' },
          candles: { type: 'array', items: { type: 'string' }, description: 'Specific candlestick observations near the right edge and at key levels (2 to 5 items).' },
          buyers: { type: 'string', description: 'What buyers are doing, in one sentence.' },
          sellers: { type: 'string', description: 'What sellers are doing, in one sentence.' },
          indicators: { type: 'array', items: { type: 'string' }, description: 'What each visible indicator shows. Empty if none visible.' },
        },
      },
      key_levels: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'price', 'note'],
          properties: { kind: { type: 'string', enum: ['support', 'resistance', 'range_high', 'range_low', 'swing_high', 'swing_low'] }, price: num, note: { type: 'string' } },
        },
      },
      evidence: {
        type: 'object',
        additionalProperties: false,
        required: ['trend_clear', 'structure_supports', 'at_key_level', 'confirmation_candle', 'momentum_supports', 'indicators_support', 'room_to_target', 'conflicts'],
        properties: {
          trend_clear: { type: 'boolean', description: 'The visible trend or range is clear, not choppy.' },
          structure_supports: { type: 'boolean', description: 'Market structure supports the chosen direction.' },
          at_key_level: { type: 'boolean', description: 'Price is reacting at a clearly identifiable key level.' },
          confirmation_candle: { type: 'boolean', description: 'A closed candle confirms the direction (engulfing, rejection, strong close).' },
          momentum_supports: { type: 'boolean', description: 'Momentum agrees with the direction.' },
          indicators_support: { type: ['boolean', 'null'], description: 'Visible indicators agree. Null if no indicators are visible.' },
          room_to_target: { type: 'boolean', description: 'There is clear space to the first target before the next opposing level.' },
          conflicts: { type: 'array', items: { type: 'string' }, description: 'Each piece of visible evidence that argues against the direction.' },
        },
      },
      decision: { type: 'string', enum: ['BUY', 'SELL', 'WAIT'] },
      summary: { type: 'string', description: 'One sentence, max 20 words, saying what price is doing.' },
      reasons_for: { type: 'array', items: { type: 'string' }, description: '3 to 5 short, specific evidence points for the decision (for WAIT: why waiting is right).' },
      reasons_against: { type: 'array', items: { type: 'string' }, description: '1 to 4 short points that argue against the decision.' },
      side_reasons: { type: 'array', items: { type: 'string' }, description: 'Always fill: 3 to 5 short, specific evidence points FOR the side (BUY or SELL) with more visible evidence, even when the decision is WAIT.' },
      setup: {
        type: 'object',
        additionalProperties: false,
        required: ['entry_low', 'entry_high', 'stop_loss', 'take_profit_1', 'take_profit_2'],
        properties: { entry_low: num, entry_high: num, stop_loss: num, take_profit_1: num, take_profit_2: num, entry_note: { type: 'string' } },
        description: 'For BUY/SELL: prices read from the chart, or null if not reliably readable. For WAIT: whenever one side has more evidence, ALWAYS give the exact conditional setup for that side (entry, stop loss, two targets read from the chart), so the trader knows precisely where to act once the wait_trigger happens. All null only if the chart has no direction at all.',
      },
      wait_trigger: { type: 'string', description: 'For WAIT: the exact condition that would turn this into a BUY or SELL.' },
      invalidation: { type: 'string', description: 'What would invalidate the idea.' },
      watch_next: { type: 'string', description: 'What the trader should watch next.' },
      risk_notes: { type: 'string', description: 'Risk considerations for this specific chart.' },
    },
  },
};

// Which trading session is open, so the AI weighs liquidity like a desk trader would.
function marketContext(now = new Date()) {
  const h = now.getUTCHours();
  const day = now.getUTCDay(); // 0 Sunday
  const session = h < 7 ? 'Asian session (quieter for EUR, GBP and gold; ranges are common)'
    : h < 12 ? 'London session (high liquidity, breakouts and trend moves are common)'
      : h < 16 ? 'London and New York overlap (the most liquid hours; strong moves)'
        : h < 21 ? 'New York session (liquid until about 19:00 UTC, then slows)'
          : 'late New York / pre-Asian hours (thin liquidity; spreads can widen)';
  const weekend = day === 6 || (day === 0 && h < 21) || (day === 5 && h >= 21);
  if (weekend) return { time: `${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`, session: 'weekend', weekend };
  const time = `${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  return { time, session, weekend };
}

function userPrompt({ instrument, timeframe }, now = new Date()) {
  const hints = [];
  if (instrument) hints.push(`The trader says the instrument is ${instrument}.`);
  if (timeframe) hints.push(`The trader says the timeframe is ${timeframe}.`);
  const ctx = marketContext(now);
  const market = `Context: it is now ${ctx.time}, ${ctx.weekend ? 'the weekend: forex, gold and index markets are closed (crypto and Deriv synthetic indices still trade), and a gap at the open can skip the entry.' : `during the ${ctx.session}.`} Weigh this like a professional: in quiet hours prefer range plays and tighter targets, in liquid hours breakouts and trend continuation are more reliable.`;
  const newsLine = typeof arguments[0].news === 'string' && arguments[0].news ? ` News: ${arguments[0].news}` : '';
  return `Analyse this chart screenshot. ${hints.join(' ')} ${market}${newsLine} Respond with the report_chart_analysis tool.`.replace(/\s+/g, ' ').trim();
}

module.exports = { SYSTEM_PROMPT, REPORT_TOOL, userPrompt, marketContext };
