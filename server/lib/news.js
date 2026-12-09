'use strict';

// News Shield. Around high-impact economic news, prices can jump hundreds of pips in seconds and stop losses can be
// skipped. On the markets an event moves, TEMPOFX gives no new BUY or SELL from before it until the market settles.

const db = require('../db');
const { bad } = require('./http');

const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD', 'CNY', 'ALL'];

// Which currencies an instrument moves with. Gold, silver, US indices and crypto all react to US dollar news.
function currenciesOf(instrument) {
  const s = String(instrument || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!s) return ['ALL'];
  const out = new Set();
  for (const c of CURRENCIES) if (c !== 'ALL' && s.includes(c)) out.add(c);
  if (/XAU|XAG|GOLD|SILVER|US30|DJ|DOW|NAS|NDX|US100|US500|SPX|SP500|USTEC|BTC|ETH|SOL|XRP|OIL|WTI|BRENT/.test(s)) out.add('USD');
  if (/GER|DE40|DAX|EU50|STOXX/.test(s)) out.add('EUR');
  if (/UK100|FTSE/.test(s)) out.add('GBP');
  if (/JP225|NIKKEI/.test(s)) out.add('JPY');
  if (/AUS200/.test(s)) out.add('AUD');
  // Synthetic indices (Deriv) are not moved by economic news.
  if (/VOLATILITY|BOOM|CRASH|STEP|JUMP|^R\d|^V\d/.test(s) && !out.size) return [];
  return out.size ? [...out] : ['ALL'];
}

function affects(event, instrument) {
  if (event.currency === 'ALL') return currenciesOf(instrument).length > 0;
  const cur = currenciesOf(instrument);
  return cur.includes('ALL') || cur.includes(event.currency);
}

const windowOf = (e) => ({
  from: new Date(new Date(e.at).getTime() - e.before_min * 60000),
  until: new Date(new Date(e.at).getTime() + e.after_min * 60000),
});

const hhmm = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} GMT`;

// before: no trades (nobody knows the direction). spike: no trades (price whips both ways, stops get skipped).
// post: the market has chosen a direction; TEMPOFX looks for the post-news move with half the normal lot.
function phaseOf(e, now = new Date()) {
  const at = new Date(e.at).getTime();
  const w = windowOf(e);
  const t = now.getTime();
  if (t < w.from.getTime() || t > w.until.getTime()) return null;
  if (t < at) return 'before';
  const spikeEnd = at + Math.min(e.spike_min ?? 15, e.after_min) * 60000;
  return t < spikeEnd ? 'spike' : 'post';
}

function publicEvent(e, now = new Date()) {
  const w = windowOf(e);
  const spikeEnd = new Date(new Date(e.at).getTime() + Math.min(e.spike_min ?? 15, e.after_min) * 60000);
  return {
    id: e.id, title: e.title, currency: e.currency, impact: e.impact, at: e.at, note: e.note || null,
    shieldFrom: w.from, shieldUntil: w.until, spikeUntil: spikeEnd, phase: phaseOf(e, now),
    active: now >= w.from && now <= w.until, source: e.source,
  };
}

// Events whose shield is on now or starts within `hours`.
async function upcoming(hours = 24 * 7, now = new Date()) {
  const rows = await db.many(
    `SELECT * FROM news_events
      WHERE at + make_interval(mins => after_min) >= $1 AND at <= $1::timestamptz + make_interval(hours => $2)
      ORDER BY at LIMIT 50`, [now, hours]);
  return rows.map((e) => publicEvent(e, now));
}

async function activeFor(instrument, now = new Date()) {
  const rows = await db.many(
    `SELECT * FROM news_events
      WHERE $1 BETWEEN at - make_interval(mins => before_min) AND at + make_interval(mins => after_min)
      ORDER BY impact = 'high' DESC, at`, [now]);
  return rows.filter((e) => affects(e, instrument)).map((e) => publicEvent(e, now));
}

// Turns a BUY or SELL into WAIT while the shield is on. The levels stay visible as a plan for after the news.
function applyShield(out, events) {
  if (!out || out.status !== 'completed' || !out.report || !events.length) return out;
  // The most restrictive phase wins: a "before" or "spike" event blocks even if another event is in its post phase.
  const blocking = events.filter((x) => x.phase !== 'post');
  if (!blocking.length) return postNews(out, events[0]);
  const e = blocking[0];
  const until = new Date(e.phase === 'post' ? e.shieldUntil : e.spikeUntil);
  const at = new Date(e.at);
  const msg = e.phase === 'before'
    ? `News Shield: ${e.title} (${e.currency}) at ${hhmm(at)}. Nobody knows which way it will move, so no new trades before it. Post-news setups open at ${hhmm(until)}.`
    : `News Shield: ${e.title} (${e.currency}) was released at ${hhmm(at)}. Price is still spiking both ways and stop losses can be skipped. Post-news setups open at ${hhmm(until)}.`;
  const report = { ...out.report, newsShield: { title: e.title, currency: e.currency, at: e.at, until: until.toISOString(), phase: e.phase } };
  if (out.decision === 'BUY' || out.decision === 'SELL') {
    report.downgradeReasons = [msg, ...(report.downgradeReasons || [])];
    report.waitTrigger = `From ${hhmm(until)}, analyse a fresh chart: TEMPOFX then looks for the post-news move. Only take a ${out.decision} if the market chose that direction after the news.`;
    report.decision = 'WAIT';
    report.downgradedToWait = true;
    report.aiDecision = report.aiDecision || out.decision;
    return { ...out, decision: 'WAIT', report };
  }
  report.priceNotes = [msg, ...(report.priceNotes || [])];
  return { ...out, report };
}

// After the spike: the signal stands, with the rules for trading a post-news move.
function postNews(out, e) {
  const until = new Date(e.shieldUntil);
  const report = { ...out.report, newsShield: { title: e.title, currency: e.currency, at: e.at, until: e.shieldUntil, phase: 'post' } };
  const note = `Post-news setup after ${e.title} (${e.currency}, released ${hhmm(new Date(e.at))}). Use half your normal lot until ${hhmm(until)}: spreads can still be wide and a second wave can come.`;
  report.priceNotes = [note, ...(report.priceNotes || [])];
  return { ...out, report };
}

// Context for the AI: news that was just released, so it reads the post-news move like a news trader.
async function promptContext(now = new Date()) {
  const rows = await db.many(
    `SELECT * FROM news_events WHERE $1 BETWEEN at - make_interval(mins => before_min) AND at + make_interval(mins => after_min) ORDER BY at`, [now]);
  const lines = rows.map((e) => {
    const p = phaseOf(e, now);
    const mins = Math.round((now.getTime() - new Date(e.at).getTime()) / 60000);
    if (p === 'post') return `High-impact ${e.currency} news (${e.title}) was released ${mins} minutes ago. If this chart is a market that ${e.currency} news moves: find the post-news move. Trade only in the direction price chose after the release (the side where it broke and held), enter on a pullback or retest of the post-news range, put the stop loss beyond the spike's extreme, and choose WAIT if the post-news direction is not clear.`;
    if (p === 'spike') return `High-impact ${e.currency} news (${e.title}) was released ${mins} minutes ago and price is still spiking.`;
    return `High-impact ${e.currency} news (${e.title}) is due in ${-mins} minutes.`;
  });
  return lines.join(' ');
}

async function createEvent(input, userId) {
  const title = typeof input.title === 'string' ? input.title.trim().replace(/\s+/g, ' ') : '';
  const currency = String(input.currency || '').toUpperCase();
  const impact = input.impact === 'medium' ? 'medium' : 'high';
  const at = new Date(input.at);
  const before = Number.isInteger(input.beforeMin) ? input.beforeMin : impact === 'high' ? 60 : 30;
  const after = Number.isInteger(input.afterMin) ? input.afterMin : impact === 'high' ? 60 : 30;
  const errors = [];
  if (title.length < 3 || title.length > 80) errors.push('Name the event in 3 to 80 characters.');
  if (!CURRENCIES.includes(currency)) errors.push('Choose the currency the news is about.');
  if (Number.isNaN(at.getTime())) errors.push('Choose the date and time of the news.');
  else if (at.getTime() < Date.now() - 6 * 3600000 || at.getTime() > Date.now() + 400 * 86400000) errors.push('The time must be from today up to a year ahead.');
  if (before < 0 || before > 240 || after < 0 || after > 240) errors.push('The shield can start and end up to 4 hours around the news.');
  if (errors.length) throw bad(errors[0]);
  return db.one(
    `INSERT INTO news_events (title, currency, impact, at, before_min, after_min, spike_min, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (title, at) DO UPDATE SET currency = EXCLUDED.currency, impact = EXCLUDED.impact,
       before_min = EXCLUDED.before_min, after_min = EXCLUDED.after_min, spike_min = EXCLUDED.spike_min, note = EXCLUDED.note
     RETURNING *`,
    [title, currency, impact, at, before, after, Math.min(after, /FOMC|press conference/i.test(title) ? 45 : 15), typeof input.note === 'string' ? input.note.trim().slice(0, 200) || null : null, userId]);
}

module.exports = { phaseOf, promptContext, postNews, CURRENCIES, currenciesOf, affects, upcoming, activeFor, applyShield, createEvent, publicEvent, windowOf, hhmm };
