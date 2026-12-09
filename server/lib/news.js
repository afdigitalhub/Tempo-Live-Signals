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

function publicEvent(e, now = new Date()) {
  const w = windowOf(e);
  return {
    id: e.id, title: e.title, currency: e.currency, impact: e.impact, at: e.at, note: e.note || null,
    shieldFrom: w.from, shieldUntil: w.until, active: now >= w.from && now <= w.until, source: e.source,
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
  const e = events[0];
  const until = new Date(e.shieldUntil);
  const at = new Date(e.at);
  const msg = `News Shield: ${e.title} (${e.currency}) at ${hhmm(at)}. High-impact news can jump price past any stop loss, so no new trades until ${hhmm(until)}.`;
  const report = { ...out.report, newsShield: { title: e.title, currency: e.currency, at: e.at, until: e.shieldUntil } };
  if (out.decision === 'BUY' || out.decision === 'SELL') {
    report.downgradeReasons = [msg, ...(report.downgradeReasons || [])];
    report.waitTrigger = `After ${hhmm(until)}, analyse a fresh chart. Only take this ${out.decision} if price is still respecting the entry zone once the news has settled.`;
    report.decision = 'WAIT';
    report.downgradedToWait = true;
    report.aiDecision = report.aiDecision || out.decision;
    return { ...out, decision: 'WAIT', report };
  }
  report.priceNotes = [msg, ...(report.priceNotes || [])];
  return { ...out, report };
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
    `INSERT INTO news_events (title, currency, impact, at, before_min, after_min, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (title, at) DO UPDATE SET currency = EXCLUDED.currency, impact = EXCLUDED.impact,
       before_min = EXCLUDED.before_min, after_min = EXCLUDED.after_min, note = EXCLUDED.note
     RETURNING *`,
    [title, currency, impact, at, before, after, typeof input.note === 'string' ? input.note.trim().slice(0, 200) || null : null, userId]);
}

module.exports = { CURRENCIES, currenciesOf, affects, upcoming, activeFor, applyShield, createEvent, publicEvent, windowOf, hhmm };
