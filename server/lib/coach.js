'use strict';

// AI Coach: reads a member's own closed journal trades, measures where they make and lose money,
// and turns those measured facts into plain coaching. Every number comes from the trades; the AI only explains them.

const db = require('../db');
const { computeStats } = require('./stats');

const LOOKBACK_DAYS = 90;
const MIN_TRADES = 5;

const r2 = (n) => Math.round(Number(n) * 100) / 100;
const MIN = 60 * 1000;

function group(rows, keyFn) {
  const map = new Map();
  for (const t of rows) {
    const k = keyFn(t);
    if (k === null || k === undefined || k === '') continue;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(t);
  }
  return [...map.entries()].map(([key, list]) => summarise(key, list)).sort((a, b) => b.net - a.net);
}

function summarise(key, list) {
  const s = computeStats(list);
  return { key, trades: s.totalTrades, wins: s.wins, losses: s.losses, winRate: s.winRate, net: r2(s.netPnl) };
}

const SESSION_NAMES = { asian: 'Asian session', london: 'London session', new_york: 'New York session', overlap: 'London and New York overlap', other: 'Other hours' };
const lotBand = (v) => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n <= 0.01 ? '0.01 lot' : n <= 0.05 ? '0.02 to 0.05 lot' : 'above 0.05 lot';
};
const hourBand = (iso) => {
  const h = new Date(iso).getUTCHours(); // Ghana time is GMT
  return h < 7 ? '00:00 to 07:00' : h < 12 ? '07:00 to 12:00' : h < 17 ? '12:00 to 17:00' : '17:00 to 24:00';
};

async function loadTrades(userId) {
  return db.many(
    `SELECT instrument, timeframe, side, session, entry_price, stop_loss, take_profit, position_size, pnl,
            opened_at, closed_at, followed_plan, mistakes, emotions, analysis_id
       FROM journal_trades
      WHERE user_id = $1 AND status = 'closed' AND pnl IS NOT NULL AND closed_at > now() - interval '${LOOKBACK_DAYS} days'
      ORDER BY closed_at ASC, created_at ASC LIMIT 400`,
    [userId]
  );
}

async function buildFacts(userId) {
  const rows = await loadTrades(userId);
  if (rows.length < MIN_TRADES) return { enough: false, count: rows.length };
  const overall = computeStats(rows);
  delete overall.equity;

  // High-impact news within an hour before or 30 minutes after the trade was opened.
  const first = new Date(rows[0].opened_at || rows[0].closed_at);
  const news = await db.many(
    `SELECT title, at FROM news_events WHERE impact = 'high' AND at BETWEEN $1 AND now() + interval '1 day'`,
    [new Date(first.getTime() - 2 * 60 * MIN).toISOString()]
  ).catch(() => []);
  const nearNews = (t) => {
    const o = new Date(t.opened_at).getTime();
    return news.some((n) => {
      const at = new Date(n.at).getTime();
      return o >= at - 60 * MIN && o <= at + 30 * MIN;
    });
  };

  // A trade opened within 30 minutes after a losing trade closed: the classic revenge pattern.
  const afterLoss = new Set();
  for (let i = 1; i < rows.length; i++) {
    const prev = rows.slice(0, i).filter((p) => Number(p.pnl) < 0 && p.closed_at && new Date(p.closed_at) <= new Date(rows[i].opened_at));
    const last = prev[prev.length - 1];
    if (last && new Date(rows[i].opened_at) - new Date(last.closed_at) <= 30 * MIN) afterLoss.add(rows[i]);
  }

  // Busy days (5 or more trades) against normal days.
  const perDay = new Map();
  rows.forEach((t) => {
    const d = new Date(t.closed_at).toISOString().slice(0, 10);
    perDay.set(d, (perDay.get(d) || 0) + 1);
  });
  const busy = (t) => perDay.get(new Date(t.closed_at).toISOString().slice(0, 10)) >= 5;

  let streak = 0;
  let worstStreak = 0;
  rows.forEach((t) => {
    streak = Number(t.pnl) < 0 ? streak + 1 : 0;
    worstStreak = Math.max(worstStreak, streak);
  });

  const yesNo = (fn, yes, no) => group(rows, (t) => (fn(t) ? yes : no));
  const mistakes = {};
  const emotions = {};
  rows.forEach((t) => {
    (t.mistakes || []).forEach((m) => { (mistakes[m] = mistakes[m] || []).push(t); });
    (t.emotions || []).forEach((e) => { (emotions[e] = emotions[e] || []).push(t); });
  });

  return {
    enough: true,
    count: rows.length,
    periodDays: LOOKBACK_DAYS,
    overall: { ...overall, netPnl: r2(overall.netPnl), worstLosingStreak: worstStreak },
    byInstrument: group(rows, (t) => t.instrument),
    bySession: group(rows, (t) => SESSION_NAMES[t.session] || null),
    byDirection: group(rows, (t) => t.side),
    byTimeframe: group(rows, (t) => t.timeframe),
    byLotSize: group(rows, (t) => lotBand(t.position_size)),
    byTimeOfDayGhana: group(rows, (t) => hourBand(t.opened_at)),
    tempofxSignal: yesNo((t) => t.analysis_id, 'Took a TEMPOFX signal', 'Own idea'),
    aroundNews: news.length ? yesNo(nearNews, 'Opened within an hour of high-impact news', 'Away from news') : [],
    afterALoss: yesNo((t) => afterLoss.has(t), 'Opened within 30 minutes after a loss', 'Normal timing'),
    busyDays: yesNo(busy, 'Days with 5 or more trades', 'Days with fewer trades'),
    stopLoss: yesNo((t) => t.stop_loss === null, 'No stop loss recorded', 'Stop loss set'),
    plan: group(rows.filter((t) => t.followed_plan !== null), (t) => (t.followed_plan ? 'Followed the plan' : 'Broke the plan')),
    mistakes: Object.entries(mistakes).map(([k, list]) => summarise(k.replace(/_/g, ' '), list)).sort((a, b) => b.trades - a.trades).slice(0, 6),
    emotions: Object.entries(emotions).map(([k, list]) => summarise(k, list)).sort((a, b) => b.trades - a.trades).slice(0, 6),
  };
}

// ---------- Plain report without AI: used when the AI is unavailable, and as the safety net ----------

const money = (n) => `${n < 0 ? '-' : '+'}$${Math.abs(n).toFixed(2)}`;

function ruleReport(f) {
  const o = f.overall;
  const leaks = [];
  const strengths = [];
  const rules = [];
  const bad = (list, key) => (list || []).find((g) => g.key === key && g.trades >= 2 && g.net < 0);
  const checks = [
    [bad(f.aroundNews, 'Opened within an hour of high-impact news'), 'Trading around big news', 'No new trades from 60 minutes before high-impact news until 15 minutes after it.'],
    [bad(f.afterALoss, 'Opened within 30 minutes after a loss'), 'Revenge trading after a loss', 'After a losing trade, wait at least 30 minutes before the next one.'],
    [bad(f.byLotSize, 'above 0.05 lot'), 'Lots that are too big', 'Use only the lot size TEMPOFX works out for your balance and 1 to 2% risk.'],
    [bad(f.busyDays, 'Days with 5 or more trades'), 'Overtrading', 'Take at most 3 trades a day.'],
    [bad(f.stopLoss, 'No stop loss recorded'), 'Trades without a stop loss', 'Never open a trade without a stop loss.'],
    [bad(f.plan, 'Broke the plan'), 'Breaking your plan', 'Before every trade, read your plan and only take setups from it.'],
  ];
  for (const [g, title, rule] of checks) {
    if (!g) continue;
    leaks.push({ title, detail: `${g.trades} trades like this, ${g.wins} won and ${g.losses} lost, for ${money(g.net)}.`, cost: money(g.net), net: g.net, rule });
  }
  // The most expensive problems first.
  leaks.sort((a, b) => a.net - b.net);
  leaks.forEach((l) => rules.push(l.rule));
  const worstSession = (f.bySession || []).filter((g) => g.trades >= 2).slice(-1)[0];
  if (worstSession && worstSession.net < 0 && worstSession.trades < f.count && leaks.length < 3) {
    leaks.push({ title: `Weak results in the ${worstSession.key}`, detail: `${worstSession.trades} trades, ${worstSession.winRate ?? 0}% won, ${money(worstSession.net)}.`, cost: money(worstSession.net) });
    rules.push(`Trade less in the ${worstSession.key} until your results there improve.`);
  }
  const best = (list) => (list || []).find((g) => g.trades >= 2 && g.net > 0);
  const bi = best(f.byInstrument);
  if (bi) strengths.push({ title: `${bi.key} is your best market`, detail: `${bi.trades} trades, ${bi.winRate ?? 0}% won, ${money(bi.net)}.` });
  const bs = best(f.bySession);
  if (bs) strengths.push({ title: `You trade best in the ${bs.key}`, detail: `${bs.trades} trades, ${bs.winRate ?? 0}% won, ${money(bs.net)}.` });
  const plan = (f.plan || []).find((g) => g.key === 'Followed the plan' && g.net > 0);
  if (plan) strengths.push({ title: 'Your plan works when you follow it', detail: `${plan.trades} trades on plan made ${money(plan.net)}.` });
  if (!rules.length) rules.push('Keep risk at 1 to 2% per trade and log every trade with your emotions.');
  return {
    headline: `${f.count} closed trades: ${o.wins} won, ${o.losses} lost, net ${money(o.netPnl)}.`,
    strengths: strengths.slice(0, 3),
    leaks: leaks.slice(0, 3).map(({ title, detail, cost }) => ({ title, detail, cost })),
    rules: rules.slice(0, 3),
    focus: leaks[0] ? `This week, fix one thing: ${leaks[0].title.toLowerCase()}.` : 'Keep doing what works and keep logging every trade.',
  };
}

// ---------- AI coaching from the measured facts ----------

const SYSTEM = `You are the TEMPOFX trading coach: a calm, honest, experienced forex mentor speaking to a trader in Ghana.
You receive FACTS measured from the trader's own closed trades (money in US dollars). Your job: find what makes them money and what loses them money, and give a short, practical coaching plan.
Rules:
- Use ONLY numbers that appear in FACTS. Never invent a number, a percentage, a trade or a pattern that FACTS do not show. Ignore groups with fewer than 2 trades.
- Plain, simple English for a non-technical reader. Short sentences. No jargon without a few words of explanation.
- Honest but encouraging. Name the real problem directly; never shame.
- Never promise profits. Never name any AI company or model.
Reply with ONLY one JSON object, no other text:
{"headline": "one sentence summary with the key numbers",
 "strengths": [{"title": "short", "detail": "one or two sentences with numbers from FACTS"}],
 "leaks": [{"title": "short", "detail": "one or two sentences with numbers from FACTS", "cost": "money lost, as written in FACTS, e.g. -$12.40"}],
 "rules": ["three concrete rules for next week, each one sentence"],
 "focus": "the single most important thing to work on this week, one sentence"}
Give 1 to 3 strengths and 1 to 3 leaks.`;

const VENDOR_RE = /\b(chat\s?gpt|gpt[-\s]?[\w.]*|openai|open\s?router|gemini|anthropic|claude)\b/gi;
const clean = (s, n) => String(s || '').replace(VENDOR_RE, 'TEMPOFX').replace(/\s+/g, ' ').trim().slice(0, n);

function parseAi(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j;
  try {
    j = JSON.parse(m[0]);
  } catch {
    return null;
  }
  const items = (list, withCost) => (Array.isArray(list) ? list : []).slice(0, 3)
    .filter((x) => x && typeof x.title === 'string' && typeof x.detail === 'string')
    .map((x) => ({ title: clean(x.title, 90), detail: clean(x.detail, 320), ...(withCost && x.cost ? { cost: clean(x.cost, 24) } : {}) }));
  const out = {
    headline: clean(j.headline, 220),
    strengths: items(j.strengths, false),
    leaks: items(j.leaks, true),
    rules: (Array.isArray(j.rules) ? j.rules : []).filter((x) => typeof x === 'string').slice(0, 3).map((x) => clean(x, 200)),
    focus: clean(j.focus, 220),
  };
  return out.headline && out.leaks.length && out.rules.length ? out : null;
}

async function writeReport(facts) {
  const fallback = ruleReport(facts);
  try {
    const { chatText } = require('../analysis/provider');
    const { text } = await chatText({ system: SYSTEM, messages: [{ role: 'user', text: `FACTS:\n${JSON.stringify(facts)}` }] }, { timeoutMs: 30000 });
    const ai = parseAi(text);
    return ai ? { ...ai, by: 'coach' } : { ...fallback, by: 'rules' };
  } catch {
    return { ...fallback, by: 'rules' };
  }
}

module.exports = { buildFacts, ruleReport, parseAi, writeReport, MIN_TRADES };
