'use strict';

// Rule-based validation. The AI reads the chart; this file decides what is safe to publish.
// It recalculates risk-to-reward, computes the confidence score, checks every price,
// and downgrades BUY/SELL to WAIT whenever the evidence or the numbers do not hold up.

const TRADE_THRESHOLD = 62; // minimum confidence for BUY or SELL
const SINGLE_TRADE_MIN = 72; // when only one analysis answered, a trade needs this much evidence on its own
const MIN_RR_TP1 = 1.5; // small loss, bigger win: TP1 must pay at least 1.5 times the risk
const MIN_RR_TP2 = 2.5;
const MAX_SCORE = 90; // the highest score any setup can show
const SINGLE_CHECK_MAX = 80; // the highest score when only one analysis answered // the runner target must pay at least 2.5 times the risk
const RUNNER_RR = 3; // when the chart's second level is too close, TP2 becomes a 1:3 runner target

// What the confidence score measures: the weighted share of our evidence checklist that
// the chart meets for the chosen direction, minus penalties for conflicts and uncertainty.
const WEIGHTS = {
  structure_supports: 20,
  at_key_level: 18,
  confirmation_candle: 18,
  trend_clear: 12,
  momentum_supports: 12,
  room_to_target: 10,
  indicators_support: 10, // skipped (not counted) when no indicator is visible
};
const CHECK_LABELS = {
  structure_supports: 'Market structure supports the direction',
  at_key_level: 'Price is reacting at a key level',
  confirmation_candle: 'A closed candle confirms the move',
  trend_clear: 'Trend or range is clear',
  momentum_supports: 'Momentum agrees',
  room_to_target: 'Clear room to the first target',
  indicators_support: 'Visible indicators agree',
};

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// Brokers and platforms name the same market many ways (XAUUSDm, GOLD, US30.cash, BTCUSDT, DE40...).
// Everything is turned into one standard name.
const INSTRUMENT_ALIASES = {
  GOLD: 'XAUUSD', XAU: 'XAUUSD', XAUUSDT: 'XAUUSD', SILVER: 'XAGUSD', XAG: 'XAGUSD',
  BITCOIN: 'BTCUSD', BTC: 'BTCUSD', BTCUSDT: 'BTCUSD', XBTUSD: 'BTCUSD', ETHEREUM: 'ETHUSD', ETH: 'ETHUSD', ETHUSDT: 'ETHUSD',
  SOLUSDT: 'SOLUSD', XRPUSDT: 'XRPUSD', BNBUSDT: 'BNBUSD',
  US30: 'US30', DJ30: 'US30', DJI: 'US30', DOW: 'US30', DOWJONES: 'US30', WALLSTREET: 'US30', WS30: 'US30', USA30: 'US30',
  NAS100: 'NAS100', USTEC: 'NAS100', NDX: 'NAS100', NASDAQ: 'NAS100', US100: 'NAS100', USTECH: 'NAS100', NQ: 'NAS100',
  US500: 'US500', SPX500: 'US500', SP500: 'US500', SPX: 'US500', USA500: 'US500', ES: 'US500',
  GER40: 'GER40', DE40: 'GER40', DAX: 'GER40', GER30: 'GER40', DE30: 'GER40', UK100: 'UK100', FTSE: 'UK100', JP225: 'JP225', NIKKEI: 'JP225',
  USOIL: 'USOIL', WTI: 'USOIL', XTIUSD: 'USOIL', CRUDE: 'USOIL', UKOIL: 'UKOIL', BRENT: 'UKOIL', XBRUSD: 'UKOIL', XNGUSD: 'NATGAS', NATGAS: 'NATGAS',
};
const SUFFIX = /(M|C|Z|PRO|ECN|RAW|CASH|SPOT|STD|MICRO|MINI|PLUS|I|X|R)$/;

function normalizeInstrument(raw) {
  if (typeof raw !== 'string') return null;
  // Deriv synthetic indices keep their readable name.
  const syn = raw.match(/(volatility|crash|boom|jump|step)\s*(index)?\s*(\d+)?\s*(\(1s\))?/i);
  if (syn) return `${syn[1][0].toUpperCase()}${syn[1].slice(1).toLowerCase()}${syn[3] ? ` ${syn[3]}` : ''}${syn[4] ? ' (1s)' : ''} Index`;
  let s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!s || s === 'UNKNOWN') return null;
  if (INSTRUMENT_ALIASES[s]) return INSTRUMENT_ALIASES[s];
  // Broker suffix: EURUSDm, XAUUSD.pro, US30.cash, GBPUSDc ...
  for (let i = 0; i < 2; i++) {
    const m = s.match(SUFFIX);
    if (!m) break;
    const base = s.slice(0, -m[1].length);
    if (INSTRUMENT_ALIASES[base]) return INSTRUMENT_ALIASES[base];
    if (/^[A-Z]{6}$/.test(base)) { s = base; break; }
    if (base.length < 3) break;
    s = base;
  }
  return s.length >= 3 && s.length <= 12 ? s : null;
}

function normalizeTimeframe(raw) {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t || /^unknown$/i.test(t)) return null;
  if (/^(1M|MN1?|1MO)$/.test(t) || /^month/i.test(t)) return 'MN';
  let m;
  if ((m = t.match(/^(\d{1,3})\s*(m|min|mins|minutes?)$/))) return `M${Number(m[1])}`;
  if ((m = t.match(/^(\d{1,2})\s*(h|hr|hours?)$/i))) return `H${Number(m[1])}`;
  if ((m = t.match(/^(\d)?\s*(d|day|days|daily)$/i))) return `D${m[1] ? Number(m[1]) : 1}`;
  if ((m = t.match(/^(\d)?\s*(w|week|weekly)$/i))) return `W${m[1] ? Number(m[1]) : 1}`;
  if ((m = t.match(/^([MHDW])(\d{1,3})$/i))) return `${m[1].toUpperCase()}${Number(m[2])}`;
  if ((m = t.match(/^(\d{1,4})$/))) {
    // TradingView style: bare number = minutes
    const n = Number(m[1]);
    if (n < 60) return `M${n}`;
    if (n % 60 === 0 && n < 1440) return `H${n / 60}`;
    if (n === 1440) return 'D1';
  }
  return t.toUpperCase().slice(0, 8);
}

function decimalsOf(n) {
  const s = String(n);
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

function scoreEvidence(ev, ctx) {
  let earned = 0;
  let possible = 0;
  const checks = [];
  for (const [key, w] of Object.entries(WEIGHTS)) {
    const v = ev ? ev[key] : undefined;
    if (key === 'indicators_support' && (v === null || v === undefined)) {
      checks.push({ key, label: CHECK_LABELS[key], result: 'not_visible' });
      continue;
    }
    possible += w;
    if (v === true) earned += w;
    checks.push({ key, label: CHECK_LABELS[key], result: v === true ? 'met' : 'not_met', weight: w });
  }
  const base = possible ? (earned / possible) * 100 : 0;
  const penalties = [];
  const conflicts = Array.isArray(ev && ev.conflicts) ? ev.conflicts.filter((c) => typeof c === 'string' && c.trim()) : [];
  // Every real warning on the chart costs points: the signals listed as conflicts and the reasons against the trade.
  const warnings = Math.max(conflicts.length, ctx.against || 0);
  if (warnings) penalties.push({ reason: `${warnings} warning sign${warnings > 1 ? 's' : ''} against the trade on the chart`, points: -Math.min(30, warnings * 7) });
  if (ctx.tightStop) penalties.push({ reason: 'The stop loss is very close compared with the swings on this chart, so normal noise can hit it', points: -10 });
  if (ctx.instrumentLow) penalties.push({ reason: 'Instrument could not be identified with certainty', points: -5 });
  if (ctx.timeframeLow) penalties.push({ reason: 'Timeframe could not be identified with certainty', points: -5 });
  if (isNum(ctx.rr1) && ctx.rr1 < 1.5) penalties.push({ reason: 'Reward to the first target is less than 1.5 times the risk', points: -8 });
  // Never near-certain: no chart reading deserves more than 90.
  const score = Math.round(clamp(base + penalties.reduce((a, p) => a + p.points, 0), 0, MAX_SCORE));
  return { score, base: Math.round(base), checks, penalties, conflicts };
}

function checkSetup(decision, s, chart) {
  // Returns { setup, problems[] }. Problems mean the numbers cannot be trusted for a trade.
  const problems = [];
  const notes = [];
  let { entry_low: el, entry_high: eh, stop_loss: sl, take_profit_1: tp1, take_profit_2: tp2 } = s || {};
  [el, eh, sl, tp1, tp2] = [el, eh, sl, tp1, tp2].map((v) => (isNum(v) && v > 0 ? v : null));

  if (!chart.price_axis_readable) {
    return { setup: null, problems: ['The price scale could not be read reliably, so no prices are given.'], notes };
  }
  if (el === null) el = eh;
  if (eh === null) eh = el;
  if (el !== null && el > eh) [el, eh] = [eh, el];

  const lo = chart.visible_price_low;
  const hi = chart.visible_price_high;
  if (isNum(lo) && isNum(hi) && hi > lo) {
    const pad = (hi - lo) * 0.5;
    const outside = [['Entry', el], ['Stop loss', sl], ['Take profit 1', tp1]].filter(([, v]) => v !== null && (v < lo - pad || v > hi + pad));
    if (outside.length) problems.push(`${outside.map((o) => o[0]).join(', ')} ${outside.length === 1 ? 'falls' : 'fall'} outside the prices visible on the chart.`);
    // The second target is an extended target: it may sit beyond the visible chart.
    // It never cancels a trade; a far-off value is dropped, a slightly-off one is kept with a note.
    if (tp2 !== null && (tp2 < lo - pad || tp2 > hi + pad)) {
      const far = (hi - lo) * 2;
      if (tp2 < lo - far || tp2 > hi + far) {
        tp2 = null;
        notes.push('Take profit 2 could not be confirmed from this chart, so only one target is given.');
      } else {
        notes.push('Take profit 2 is beyond the part of the chart shown. Treat it as an extended target.');
      }
    }
  }

  if (decision === 'BUY' || decision === 'SELL') {
    if (el === null || sl === null || tp1 === null) {
      problems.push('Entry, stop loss and first target could not all be read from the chart.');
    } else if (decision === 'BUY') {
      if (!(sl < el && eh < tp1)) problems.push('For a buy, the stop loss must be below the entry and the target above it.');
      if (tp2 !== null && tp2 <= tp1) tp2 = null;
    } else {
      if (!(sl > eh && el > tp1)) problems.push('For a sell, the stop loss must be above the entry and the target below it.');
      if (tp2 !== null && tp2 >= tp1) tp2 = null;
    }
  }

  const all = [el, eh, sl, tp1, tp2].filter((v) => v !== null);
  if (!all.length) return { setup: null, problems, notes };
  return { setup: { entryLow: el, entryHigh: eh, stopLoss: sl, takeProfit1: tp1, takeProfit2: tp2 }, problems, notes };
}

function riskReward(setup) {
  if (!setup || setup.entryLow === null || setup.stopLoss === null) return { rr1: null, rr2: null };
  const entry = (setup.entryLow + setup.entryHigh) / 2;
  const risk = Math.abs(entry - setup.stopLoss);
  if (!(risk > 0)) return { rr1: null, rr2: null };
  const r = (tp) => (tp === null ? null : Math.round((Math.abs(tp - entry) / risk) * 100) / 100);
  return { rr1: r(setup.takeProfit1), rr2: r(setup.takeProfit2) };
}

const cleanList = (a, n) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).slice(0, n) : []);
const cleanText = (v) => (typeof v === 'string' ? v.trim() : '');

// Turns the AI reading into the final, safe report.
function buildReport(raw, hints = {}) {
  if (!raw || typeof raw !== 'object') throw new Error('Empty analysis result');
  const chart = raw.chart || {};

  const detectedInstrument = normalizeInstrument(chart.instrument);
  const detectedTimeframe = normalizeTimeframe(chart.timeframe);
  const instrument = hints.instrument || detectedInstrument;
  const timeframe = hints.timeframe || detectedTimeframe;

  if (raw.readable === false) {
    return {
      status: 'needs_clearer_image',
      instrument, timeframe,
      report: {
        readabilityIssue: cleanText(raw.readability_issue) || 'The screenshot could not be read as a trading chart.',
        instrument, timeframe,
      },
    };
  }

  let decision = ['BUY', 'SELL', 'WAIT'].includes(raw.decision) ? raw.decision : 'WAIT';
  const aiDecision = decision;
  const downgrades = [];

  const { setup, problems, notes } = checkSetup(decision, raw.setup, chart);
  const { rr1, rr2 } = riskReward(setup);

  const against = cleanList(raw.reasons_against, 6).length;
  const span = isNum(chart.visible_price_high) && isNum(chart.visible_price_low) ? chart.visible_price_high - chart.visible_price_low : null;
  const stopDist = setup && isNum(setup.stopLoss) && isNum(setup.entryLow) && isNum(setup.entryHigh) ? Math.abs((setup.entryLow + setup.entryHigh) / 2 - setup.stopLoss) : null;
  const tightStop = span > 0 && stopDist !== null && stopDist / span < 0.1;
  const evidence = scoreEvidence(raw.evidence, {
    instrumentLow: !hints.instrument && chart.instrument_confidence === 'low',
    timeframeLow: !hints.timeframe && chart.timeframe_confidence === 'low',
    rr1: decision === 'WAIT' ? null : rr1,
    against,
    tightStop: decision !== 'WAIT' && tightStop,
  });

  if (decision !== 'WAIT') {
    if (problems.length) downgrades.push(...problems);
    if (isNum(rr1) && rr1 < MIN_RR_TP1) downgrades.push(`The first target pays only ${rr1} times the risk, which does not justify the trade.`);
    if (evidence.score < TRADE_THRESHOLD) downgrades.push(`Confidence is ${evidence.score}, below the ${TRADE_THRESHOLD} needed for a trade.`);
    const ev = raw.evidence || {};
    if (!ev.structure_supports) downgrades.push('Market structure does not support the direction.');
    if (!ev.at_key_level && !ev.confirmation_candle) downgrades.push('There is no key-level reaction or confirming candle yet.');
    if (downgrades.length) decision = 'WAIT';
  }

  // The AI said WAIT, but its own reading leans one way with a complete, sound setup that passes
  // exactly the same checks as any BUY or SELL: give the trader that trade instead of a WAIT.
  let promoted = false;
  if (aiDecision === 'WAIT' && setup && !problems.length) {
    const { entryLow: a, entryHigh: b, stopLoss: stop, takeProfit1: t1 } = setup;
    const side = [a, b, stop, t1].every(isNum) ? (stop > b && a > t1 ? 'SELL' : stop < a && b < t1 ? 'BUY' : null) : null;
    const ev = raw.evidence || {};
    const sideReasons = cleanList(raw.side_reasons, 6);
    const asTrade = side ? scoreEvidence(raw.evidence, {
      instrumentLow: !hints.instrument && chart.instrument_confidence === 'low',
      timeframeLow: !hints.timeframe && chart.timeframe_confidence === 'low',
      rr1,
    }) : null;
    if (side && sideReasons.length >= 2 && isNum(rr1) && rr1 >= MIN_RR_TP1 && asTrade.score >= TRADE_THRESHOLD
        && ev.structure_supports && (ev.at_key_level || ev.confirmation_candle)) {
      decision = side;
      promoted = true;
      evidence.score = asTrade.score;
      evidence.checks = asTrade.checks;
      evidence.penalties = asTrade.penalties;
      raw = { ...raw, reasons_for: sideReasons, reasons_against: [], wait_trigger: '' };
      if (side === 'BUY' && isNum(setup.takeProfit2) && setup.takeProfit2 <= setup.takeProfit1) setup.takeProfit2 = null;
      if (side === 'SELL' && isNum(setup.takeProfit2) && setup.takeProfit2 >= setup.takeProfit1) setup.takeProfit2 = null;
    }
  }

  // A WAIT shows pending levels only when they would make a sound trade once the trigger happens:
  // complete, on the right sides of the entry, readable from the chart, and paying at least the risk.
  let finalSetup = setup;
  let finalRR = promoted ? (({ rr1: x, rr2: y }) => ({ tp1: x, tp2: y }))(riskReward(setup)) : { tp1: rr1, tp2: rr2 };
  let finalNotes = [...(decision === 'WAIT' ? problems : []), ...notes];
  if (decision === 'WAIT' && setup) {
    const { entryLow: a, entryHigh: b, stopLoss: stop, takeProfit1: t1 } = setup;
    const complete = [a, b, stop, t1].every(isNum);
    const ordered = complete && ((stop > b && a > t1) || (stop < a && b < t1));
    if (problems.length || !ordered || !(isNum(rr1) && rr1 >= MIN_RR_TP1)) {
      finalSetup = null;
      finalRR = { tp1: null, tp2: null };
      finalNotes = ['No pending levels yet: a trade here would not pay enough for its risk, or its levels are not clear. Wait for the trigger, then analyse a fresh screenshot.'];
    }
  }

  // Small losses, large wins: when the second target is missing or pays less than 2.5x the risk,
  // TP2 becomes a 1:3 runner (half closed at TP1, stop moved to entry, the rest runs).
  let runnerNote = null;
  const roundTo = (v, dp) => Number(v.toFixed(dp));
  const dpOf = Math.min(5, Math.max(0, ...[chart.last_price, chart.visible_price_low, chart.visible_price_high, ...Object.values(raw.setup || {})].filter(isNum).map(decimalsOf)));
  if (finalSetup && [finalSetup.entryLow, finalSetup.entryHigh, finalSetup.stopLoss, finalSetup.takeProfit1].every(isNum)) {
    const entry = (finalSetup.entryLow + finalSetup.entryHigh) / 2;
    const risk = Math.abs(entry - finalSetup.stopLoss);
    const isBuy = finalSetup.stopLoss < finalSetup.entryLow;
    const rrNow = riskReward(finalSetup);
    if (risk > 0 && (!isNum(rrNow.rr2) || rrNow.rr2 < MIN_RR_TP2 || (isBuy ? finalSetup.takeProfit2 <= finalSetup.takeProfit1 : finalSetup.takeProfit2 >= finalSetup.takeProfit1))) {
      finalSetup = { ...finalSetup, takeProfit2: roundTo(isBuy ? entry + RUNNER_RR * risk : entry - RUNNER_RR * risk, dpOf) };
      runnerNote = `Take profit 2 is a runner target at ${RUNNER_RR} times the risk. Close half at take profit 1, move the stop to entry, and let the rest run.`;
    }
    const rr = riskReward(finalSetup);
    finalRR = { tp1: rr.rr1, tp2: rr.rr2 };
  }
  if (runnerNote) finalNotes = [...finalNotes, runnerNote];

  // The percentage shown on the card.
  // BUY/SELL: how much of the evidence checklist the chart meets for that direction.
  // WAIT: how clearly the chart falls short of a tradeable setup (a setup close to the threshold gives a lower WAIT confidence).
  const setupScore = evidence.score;
  const shown = decision === 'WAIT' ? Math.round(clamp(100 - setupScore, 5, 95)) : setupScore;

  const precision = Math.min(5, Math.max(0, ...[chart.last_price, chart.visible_price_low, chart.visible_price_high, ...Object.values(raw.setup || {})].filter(isNum).map(decimalsOf)));

  return {
    status: 'completed',
    instrument,
    timeframe,
    decision,
    confidence: shown,
    report: {
      decision,
      aiDecision,
      downgradedToWait: decision === 'WAIT' && decision !== aiDecision,
      downgradeReasons: decision === 'WAIT' && decision !== aiDecision ? downgrades : [],
      instrument,
      timeframe,
      detected: {
        instrument: detectedInstrument,
        instrumentConfidence: chart.instrument_confidence || 'low',
        timeframe: detectedTimeframe,
        timeframeConfidence: chart.timeframe_confidence || 'low',
        platform: cleanText(chart.platform) || null,
      },
      confidence: {
        score: shown,
        setupScore,
        tradeThreshold: TRADE_THRESHOLD,
        checks: evidence.checks,
        penalties: evidence.penalties,
        meaning: decision === 'WAIT'
          ? `How clearly this chart falls short of a tradeable setup. The best setup on it scored ${setupScore} of the ${TRADE_THRESHOLD} needed for a BUY or SELL. It is not a probability of winning.`
          : 'How much of the TEMPOFX evidence checklist this chart meets for this direction. It is not a probability of winning.',
        calibration: 'Not yet calibrated against recorded trade outcomes. Calibration will be published once enough analysed setups have known results.',
      },
      priceAxisReadable: Boolean(chart.price_axis_readable),
      lastPrice: chart.price_axis_readable && isNum(chart.last_price) ? chart.last_price : null,
      precision,
      setup: finalSetup,
      setupIsConditional: decision === 'WAIT' && Boolean(finalSetup),
      riskReward: finalRR,
      priceNotes: finalNotes,
      summary: cleanText(raw.summary),
      reasonsFor: cleanList(raw.reasons_for, 6),
      reasonsAgainst: cleanList(raw.reasons_against, 5).concat(evidence.conflicts.filter((c) => !cleanList(raw.reasons_against, 5).includes(c))).slice(0, 6),
      market: {
        trend: (raw.market && raw.market.trend) || 'unclear',
        structure: cleanText(raw.market && raw.market.structure),
        momentum: cleanText(raw.market && raw.market.momentum),
        candles: cleanList(raw.market && raw.market.candles, 6),
        buyers: cleanText(raw.market && raw.market.buyers),
        sellers: cleanText(raw.market && raw.market.sellers),
        indicators: cleanList(raw.market && raw.market.indicators, 6),
      },
      visibleIndicators: cleanList(chart.visible_indicators, 8),
      keyLevels: Array.isArray(raw.key_levels)
        ? raw.key_levels.filter((k) => k && typeof k.note === 'string').slice(0, 8).map((k) => ({ kind: k.kind, price: chart.price_axis_readable && isNum(k.price) ? k.price : null, note: k.note.trim() }))
        : [],
      waitTrigger: cleanText(raw.wait_trigger),
      invalidation: cleanText(raw.invalidation),
      watchNext: cleanText(raw.watch_next),
      riskNotes: cleanText(raw.risk_notes),
      singleTimeframeNote: 'This report reads one screenshot. A higher-timeframe chart can confirm or contradict it.',
    },
  };
}

// Combines the checked reports from several AI engines into one final report.
// Rules: engines that disagree on direction (one BUY, one SELL) give WAIT; a BUY or SELL needs a
// majority of the engines that answered; agreement raises confidence slightly; the final levels come
// from the strongest agreeing report (already validated by buildReport).
function combineReports(results, hints = {}) {
  const ok = [];
  const failed = [];
  for (const r of results) {
    if (r.error) {
      failed.push({ engine: r.label, reason: r.error.message });
      continue;
    }
    try {
      ok.push({ ...buildReport(r.raw, hints), engine: r.label, model: r.model, ms: r.ms, review: Boolean(r.review) });
    } catch (err) {
      failed.push({ engine: r.label, reason: 'Returned an unusable answer.' });
    }
  }
  const completed = ok.filter((o) => o.status === 'completed');
  if (!completed.length) {
    const unclear = ok.find((o) => o.status === 'needs_clearer_image');
    if (unclear) return { ...unclear, engines: ok.map(engineSummary), failedEngines: failed };
    const first = results.find((r) => r.error);
    const err = new Error(first ? first.error.message : 'No analysis engine returned a result.');
    err.retryable = Boolean(first && first.error.retryable);
    throw err;
  }

  const engines = ok.map(engineSummary);
  const votes = { BUY: completed.filter((o) => o.decision === 'BUY'), SELL: completed.filter((o) => o.decision === 'SELL'), WAIT: completed.filter((o) => o.decision === 'WAIT') };
  const n = completed.length;
  // Among answers for the same direction: the stronger evidence wins; when the evidence is close (within 5 points),
  // the setup that pays more for the same risk (smaller loss, bigger win) is chosen.
  const rrOf = (o) => (o.report && o.report.riskReward && isNum(o.report.riskReward.tp1) ? o.report.riskReward.tp1 : 0);
  const best = (list) => list.slice().sort((a, b) => {
    const d = (b.report.confidence.setupScore || 0) - (a.report.confidence.setupScore || 0);
    return Math.abs(d) > 5 ? d : rrOf(b) - rrOf(a) || d;
  })[0];
  const avg = (list) => Math.round(list.reduce((s, o) => s + o.confidence, 0) / list.length);

  let chosen;
  let decision;
  let confidence;
  let leanAgreement = null;
  const reasons = [];
  if (votes.BUY.length && votes.SELL.length) {
    chosen = best(completed);
    decision = 'WAIT';
    confidence = Math.max(50, Math.min(80, avg(completed)));
    reasons.push('The two analyses disagree: one sees a BUY and the other a SELL.');
  } else {
    const dir = votes.BUY.length ? 'BUY' : votes.SELL.length ? 'SELL' : null;
    if (dir && votes[dir].length > n / 2) {
      chosen = best(votes[dir]);
      decision = dir;
      // Two analyses that agree can reach 90; a single analysis is capped at 80.
      confidence = Math.min(votes[dir].length >= 2 ? MAX_SCORE : SINGLE_CHECK_MAX, avg(votes[dir]) + (votes[dir].length === n && n > 1 ? 3 : 0));
    } else if (dir) {
      // An analysis that leaned the same way but whose own levels failed a check (target too close, a level off the
      // chart) still sees the same trade: it agrees on direction, and the levels that passed every check are used.
      const leaners = votes.WAIT.filter((o) => o.report && o.report.downgradedToWait && o.report.aiDecision === dir);
      const against = votes.WAIT.filter((o) => o.report && o.report.downgradedToWait && ['BUY', 'SELL'].includes(o.report.aiDecision) && o.report.aiDecision !== dir);
      if (!against.length && votes[dir].length + leaners.length > n / 2) {
        chosen = best(votes[dir]);
        decision = dir;
        // Agreement on direction, not on every level: shown a little below a full double check.
        confidence = Math.min(SINGLE_CHECK_MAX, avg(votes[dir]));
        leanAgreement = { dir, agree: votes[dir].length + leaners.length };
      } else {
        chosen = best(votes[dir]);
        decision = 'WAIT';
        confidence = avg(votes.WAIT);
        reasons.push(`Only ${votes[dir].length} of ${n} analyses see a ${dir}; the others say wait.`);
      }
    } else {
      chosen = best(votes.WAIT);
      decision = 'WAIT';
      confidence = Math.min(MAX_SCORE, avg(votes.WAIT) + (n > 1 ? 3 : 0));
    }
  }

  // Cross-check: two engines that read clearly different prices from the same screenshot means one misread it.
  if (decision !== 'WAIT') {
    const prices = votes[decision].map((o) => o.report.lastPrice).filter(isNum);
    if (prices.length > 1) {
      const lo = Math.min(...prices);
      const hi = Math.max(...prices);
      if (lo > 0 && (hi - lo) / lo > 0.004) {
        reasons.push(`The analyses read different current prices (${lo} and ${hi}) from this screenshot, so the levels cannot be trusted. Upload a sharper screenshot with the price scale visible.`);
        decision = 'WAIT';
        confidence = Math.max(50, Math.min(80, avg(completed)));
      }
    }
  }

  // One analysis alone must be very strong; otherwise TEMPOFX waits for proof rather than risk the member's money.
  if (decision !== 'WAIT' && n === 1 && confidence < SINGLE_TRADE_MIN) {
    reasons.push(`Only one analysis could check this chart, and its evidence (${confidence}) is below the ${SINGLE_TRADE_MIN} needed for a trade on a single check.`);
    decision = 'WAIT';
  }

  const report = { ...chosen.report };
  if (decision !== chosen.decision) {
    report.downgradedToWait = true;
    report.aiDecision = chosen.decision;
    report.downgradeReasons = [...reasons, ...(report.downgradeReasons || [])];
    report.setupIsConditional = Boolean(report.setup);
    const st = report.setup;
    const zone = st && isNum(st.entryLow) && isNum(st.entryHigh) ? (st.entryLow === st.entryHigh ? `${st.entryLow}` : `${st.entryLow} to ${st.entryHigh}`) : null;
    report.waitTrigger = report.waitTrigger || (zone
      ? `Watch the ${zone} area. Take the ${chosen.decision} only if a candle closes in that area in the ${chosen.decision === 'BUY' ? 'upward' : 'downward'} direction, then upload a fresh screenshot to confirm.`
      : 'Wait for the next clear candle close at a key level, then upload a fresh screenshot.');
  }
  const inst = String(chosen.instrument || '').toUpperCase();
  const closesAtWeekend = inst && !/BTC|ETH|SOL|XRP|USDT|CRYPTO|VOLATILITY|BOOM|CRASH|STEP|JUMP|^V\d|^R_/.test(inst);
  const { weekend } = require('./prompt').marketContext(hints.now || new Date());
  if (weekend && closesAtWeekend && report.setup) {
    report.priceNotes = [...(report.priceNotes || []), 'The market is closed for the weekend. These levels apply when it reopens; check the opening price first, because a gap can skip the entry.'];
  }
  report.decision = decision;
  report.confidence = { ...report.confidence, score: confidence };
  report.engines = engines;
  report.failedEngines = failed;
  const agree = completed.filter((o) => o.decision === decision).length;
  report.consensus = n > 1 ? `Double-checked: ${agree} of ${n} analyses agree on ${decision}.` : '';
  if (leanAgreement && decision === leanAgreement.dir) {
    report.consensus = `Double-checked: ${leanAgreement.agree} of ${n} analyses see a ${decision}. The levels shown are the ones that passed every safety check.`;
  }
  if (completed.some((o) => o.review)) {
    report.consensus = `${report.consensus} The first two disagreed, so a joint review re-read the chart and settled it.`.trim();
    report.jointReview = true;
  }
  // When analyses agree, their findings are combined: every distinct reason and candle reading, strongest first.
  if (decision !== 'WAIT' && votes[decision] && votes[decision].length > 1) {
    const merge = (pick, cap) => {
      const seen = new Set();
      const out = [];
      for (const o of [chosen, ...votes[decision].filter((x) => x !== chosen)]) {
        for (const item of pick(o.report) || []) {
          const key = String(item).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 40);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          out.push(item);
        }
      }
      return out.slice(0, cap);
    };
    report.reasonsFor = merge((r) => r.reasonsFor, 6);
    if (report.market) report.market = { ...report.market, candles: merge((r) => r.market && r.market.candles, 6) };
  }

  return { status: 'completed', instrument: chosen.instrument, timeframe: chosen.timeframe, decision, confidence, report, model: ok.map((o) => o.model).join(' + ') };
}

function engineSummary(o) {
  return { name: o.engine, model: o.model, decision: o.decision || null, confidence: Number.isInteger(o.confidence) ? o.confidence : null, ms: o.ms, status: o.status };
}

module.exports = { buildReport, combineReports, normalizeInstrument, normalizeTimeframe, scoreEvidence, TRADE_THRESHOLD, SINGLE_TRADE_MIN, MIN_RR_TP1, MIN_RR_TP2 };
