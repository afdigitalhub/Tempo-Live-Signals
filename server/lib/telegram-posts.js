'use strict';

// What the TEMPOFX bot posts by itself in the founder's Telegram channel (and the VIP group):
// - a morning brief on weekdays: today's big news, session times, gold's last day, a tip, new members welcomed
// - Saturday: a short weekly wrap; Sunday evening: the week ahead
// - signals the founder chooses to share from the app, and their results under the same post.
// It never invents a signal: a signal is posted only when the founder taps Post on a TEMPOFX analysis.

const db = require('../db');
const bot = require('./telegram-bot');

const DAY = 24 * 60 * 60 * 1000;
const iso = (d) => d.toISOString().slice(0, 10);
const hhmm = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
const longDay = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const shortDay = (d) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const num = (n, dp = 2) => Number(n).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const DISCLAIMER = '⚠️ Trading involves risk. Always use a stop loss and risk only 1 to 2% per trade.';

const TIPS = [
  'A candle pattern only matters at a key level. A hammer in the middle of nowhere means nothing.',
  'Wait for the candle to close before you enter. Many patterns disappear before the close.',
  'Check H4 for the trend, then use H1 or M15 for your entry. Trade with the bigger trend.',
  'Never move your stop loss further away. Your first stop loss was your plan.',
  'Close half at TP1 and move your stop loss to entry. Then the trade cannot hurt you.',
  'After 2 losses in a day, stop. Revenge trading turns small losses into big ones.',
  'Risk the same small amount on every trade. Consistency beats one big win.',
  'No trade is also a position. If the setup is not clear, wait.',
  'Do not trade 30 minutes before or after CPI, NFP or FOMC. Spreads widen and price jumps.',
  'Write every trade in your journal. The mistakes you repeat are where your money goes.',
  'The London and New York overlap (13:00 to 16:00 GMT) is when gold and the majors move most.',
  'A bearish engulfing at resistance is stronger than one in the middle of a range.',
  'Support that breaks often becomes resistance. Watch for the retest.',
  'If you need to watch every tick, your lot size is too big.',
  'Take profit is part of the plan. Greed turns winners into losers.',
  'Trade fewer pairs and learn how they move. Gold behaves differently from EURUSD.',
  'Your edge shows over 30 or more trades, not in one day. Judge your results by the month.',
  'Asian session ranges are often broken at the London open. Mark the Asian high and low.',
  'A pin bar with a long wick shows rejection. The longer the wick at a key level, the stronger the signal.',
  'Protect your capital first. You cannot trade tomorrow with money you lost today.',
];
const tipOf = (d) => TIPS[Math.floor(d.getTime() / DAY) % TIPS.length];

async function getConf(key) {
  const r = await db.one('SELECT value FROM app_config WHERE key = $1', [key]);
  return r ? r.value : null;
}

// The public channel: the one the bot was added to, else the TEMPOFX channel by its name.
async function channelChat() {
  const id = await getConf('telegram_channel_id');
  return id ? String(id) : '@tempofxsignals';
}
async function vipChat() {
  const g = await getConf('telegram_groups');
  return Array.isArray(g) && g.length ? String(g[0]) : null;
}

async function claim(key) {
  return Boolean(await db.one('INSERT INTO job_runs (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key', [key]));
}

async function postText(chatId, text, opts = {}) {
  return bot.send(chatId, text.slice(0, 4000), opts);
}

// ---- New channel members, welcomed by first name in the next post.

async function recordJoin(chatId, user) {
  if (!user || user.is_bot) return;
  const name = String(user.first_name || '').replace(/[\u0000-\u001f\u007f<>@]/g, '').trim().slice(0, 30);
  if (!name) return;
  await db.query(
    `INSERT INTO telegram_joins (chat_id, user_id, first_name) VALUES ($1, $2, $3)
     ON CONFLICT (chat_id, user_id) DO NOTHING`, [String(chatId), user.id, name]);
}

async function welcomeLine(chatId) {
  const rows = await db.many(
    `UPDATE telegram_joins SET welcomed = true WHERE chat_id = $1 AND NOT welcomed AND joined_at > now() - interval '7 days'
      RETURNING first_name`, [String(chatId)]);
  if (!rows.length) return null;
  const names = rows.map((r) => r.first_name);
  const shown = names.slice(0, 8).join(', ') + (names.length > 8 ? ` and ${names.length - 8} more` : '');
  return `👋 Welcome to our newest traders: ${shown}. Glad to have you here!`;
}

// ---- Data for the posts

async function newsBetween(from, to) {
  return db.many(
    `SELECT title, currency, at, impact FROM news_events WHERE impact IN ('high', 'medium') AND at >= $1 AND at < $2 ORDER BY at LIMIT 12`, [from, to]);
}

async function lastGoldDay(now) {
  try {
    const { goldCandles } = require('../routes/engage');
    const c = await goldCandles();
    const days = [...c.keys()].filter((d) => d < iso(now)).sort();
    if (!days.length) return null;
    const day = days[days.length - 1];
    const prev = days.length > 1 ? c.get(days[days.length - 2]) : null;
    const k = c.get(day);
    const change = prev ? ((k.close - prev.close) / prev.close) * 100 : ((k.close - k.open) / k.open) * 100;
    return { day, ...k, change, week: weekChange(c, now) };
  } catch {
    return null;
  }
}

function weekChange(c, now) {
  const d = new Date(now);
  const back = (d.getUTCDay() + 6) % 7; // days since Monday
  const monday = iso(new Date(d.getTime() - back * DAY));
  const days = [...c.keys()].filter((x) => x >= monday && x < iso(now)).sort();
  if (!days.length) return null;
  const first = c.get(days[0]);
  const last = c.get(days[days.length - 1]);
  return { open: first.open, close: last.close, pct: ((last.close - first.open) / first.open) * 100 };
}

function goldLine(g) {
  if (!g) return null;
  const sign = g.change >= 0 ? '+' : '';
  const range = g.high && g.low ? ` · range ${num(g.low)} to ${num(g.high)}` : '';
  return `🥇 Gold on ${shortDay(new Date(`${g.day}T00:00:00Z`))}: closed at ${num(g.close)} (${sign}${g.change.toFixed(2)}%)${range}`;
}

// ---- The posts

async function morningPost(now = new Date()) {
  const start = new Date(`${iso(now)}T00:00:00Z`);
  const news = await newsBetween(start, new Date(start.getTime() + DAY));
  const g = await lastGoldDay(now);
  const chat = await channelChat();
  const lines = [
    `☀️ Good morning, traders! ${longDay(now)}`,
    '',
    news.length
      ? `📰 News today (GMT):\n${news.map((n) => `• ${hhmm(new Date(n.at))} ${n.currency} ${n.title}${n.impact === 'high' ? ' 🔴 high impact' : ' 🟠 medium impact'}`).join('\n')}\nNo new trades 30 minutes before and after these.`
      : '📰 No important news today.',
    '',
    '🕗 Sessions (GMT): London opens 08:00 · New York 13:00 · Busiest hours 13:00 to 16:00',
    goldLine(g),
    '',
    `💡 Tip of the day: ${tipOf(now)}`,
    '',
    '📊 Vote in today\'s gold poll and get your own chart analysis free:',
    `👉 ${bot.appUrl()}`,
  ];
  const welcome = await welcomeLine(chat);
  if (welcome) lines.push('', welcome);
  lines.push('', DISCLAIMER);
  return { chat, text: lines.filter((l) => l !== null).join('\n') };
}

async function weeklyWrap(now = new Date()) {
  const g = await lastGoldDay(now);
  const champ = await db.one(
    `SELECT a.correct, a.votes, u.display_name FROM weekly_awards a JOIN users u ON u.id = a.user_id
      ORDER BY a.week_start DESC LIMIT 1`);
  const chat = await channelChat();
  const w = g && g.week;
  const lines = [
    '📅 Weekly wrap: markets are closed for the weekend',
    '',
    w ? `🥇 Gold this week: ${num(w.open)} → ${num(w.close)} (${w.pct >= 0 ? '+' : ''}${w.pct.toFixed(2)}%)` : null,
    champ ? `🏆 Trader of the week on TEMPOFX: ${champ.display_name} (${champ.correct} of ${champ.votes} gold calls right). Congratulations!` : null,
    '',
    '📚 Weekend homework: mark the key levels on gold and your favourite pair on H4 and Daily, so you are ready for Monday.',
    `💡 ${tipOf(now)}`,
    '',
    `🏆 New week, new chance: vote on Monday's gold candle in the app. The best predictor wins 1 free week of Pro.\n👉 ${bot.appUrl()}`,
  ];
  const welcome = await welcomeLine(chat);
  if (welcome) lines.push('', welcome);
  return { chat, text: lines.filter((l) => l !== null).join('\n') };
}

async function weekAhead(now = new Date()) {
  const from = new Date(`${iso(new Date(now.getTime() + DAY))}T00:00:00Z`);
  const news = await newsBetween(from, new Date(from.getTime() + 5 * DAY));
  const chat = await channelChat();
  const lines = [
    '🗓️ The week ahead',
    '',
    news.length
      ? `Big news this week (GMT):\n${news.slice(0, 8).map((n) => `• ${shortDay(new Date(n.at))} ${hhmm(new Date(n.at))} ${n.currency} ${n.title}${n.impact === 'high' ? ' 🔴' : ' 🟠'}`).join('\n')}`
      : 'No high-impact news on the calendar yet for this week.',
    '',
    '🔔 Forex opens tonight at about 22:00 GMT. Mondays often start slowly: let the market show its direction first.',
    '',
    `📊 Get your plan ready: upload your chart and get BUY, SELL or WAIT with entry, stop loss and targets.\n👉 ${bot.appUrl()}`,
    '',
    DISCLAIMER,
  ];
  return { chat, text: lines.join('\n') };
}

// Called every 10 minutes. Each post goes out once.
async function tick(now = new Date()) {
  if (!bot.configured()) return null;
  const d = iso(now);
  const wd = now.getUTCDay();
  const h = now.getUTCHours();
  let job = null;
  if (wd >= 1 && wd <= 5 && h >= 6 && h < 9) job = ['tg-morning', morningPost];
  else if (wd === 6 && h >= 9 && h < 13) job = ['tg-wrap', weeklyWrap];
  else if (wd === 0 && h >= 17 && h < 21) job = ['tg-ahead', weekAhead];
  if (!job || !(await claim(`${job[0]}:${d}`))) return null;
  const { chat, text } = await job[1](now);
  try {
    await postText(chat, text);
    return job[0];
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'telegram channel post failed', error: err.message }));
    // Try again on the next run (for example once the founder makes the bot an admin); tell him only once a day.
    await db.query('DELETE FROM job_runs WHERE key = $1', [`${job[0]}:${d}`]);
    if (await claim(`tg-fail-notice:${d}`)) {
      bot.notifyFounder('⚠️ I could not post today\'s message in your Telegram channel. Please make me an admin there: open the channel › Admins › Add admin › TempofxSignalsBot › allow "Post messages". I will post it as soon as I can.');
    }
    return null;
  }
}

// ---- Signals the founder shares from the app

function signalText(a) {
  const r = a.report || {};
  const s = r.setup || {};
  const dp = (v) => (v >= 100 ? 2 : v >= 10 ? 3 : 5);
  const p = (v) => (Number.isFinite(v) ? num(v, dp(v)) : '–');
  const entry = s.entryLow && s.entryHigh && s.entryLow !== s.entryHigh ? `${p(s.entryLow)} to ${p(s.entryHigh)}` : p(s.entryLow || s.entryHigh);
  const why = String(r.summary || '').split(/(?<=\.)\s/).slice(0, 2).join(' ').slice(0, 280);
  return [
    `📊 TEMPOFX SIGNAL · ${a.instrument || 'Chart'}${a.timeframe ? ` (${a.timeframe})` : ''}`,
    '',
    `${a.decision === 'BUY' ? '🟢 BUY' : '🔴 SELL'}`,
    `Entry: ${entry}`,
    `Stop loss: ${p(s.stopLoss)}`,
    `TP1: ${p(s.takeProfit1)}${Number.isFinite(s.takeProfit2) ? `\nTP2: ${p(s.takeProfit2)}` : ''}`,
    Number.isFinite(a.confidence) ? `Confidence: ${a.confidence}%` : null,
    why ? `\n📝 ${why}` : null,
    '',
    '✅ Close half at TP1 and move your stop loss to entry.',
    DISCLAIMER,
    '',
    `Get your own analysis 👉 ${bot.appUrl()}`,
  ].filter((l) => l !== null).join('\n');
}

const RESULT_TEXT = {
  tp1: '✅ TP1 hit! Half closed, stop loss to entry. The rest runs risk-free.',
  tp2: '🎯 TP2 hit! Full target reached.',
  sl: '❌ Stop loss hit. Losses are part of trading: the stop loss kept it small. On to the next one.',
  not_triggered: '⏸️ Entry was not reached. No trade, no loss.',
};

async function postSignal(a, where) {
  if (!bot.configured()) throw new Error('The Telegram bot is not connected.');
  const chat = where === 'vip' ? await vipChat() : await channelChat();
  if (!chat) throw new Error('The bot is not in your VIP group yet.');
  const msg = await postText(chat, signalText(a));
  await db.query(
    `INSERT INTO telegram_posts (analysis_id, chat_id, message_id) VALUES ($1, $2, $3)
     ON CONFLICT (analysis_id, chat_id) DO UPDATE SET message_id = EXCLUDED.message_id, outcome = NULL`, [a.id, chat, msg.message_id]);
  return { chat };
}

// When the founder records how a shared signal ended, the result is posted under it, once per result.
async function postResult(a) {
  if (!bot.configured() || !RESULT_TEXT[a.outcome]) return;
  const rows = await db.many('SELECT chat_id, message_id FROM telegram_posts WHERE analysis_id = $1 AND outcome IS DISTINCT FROM $2', [a.id, a.outcome]);
  for (const r of rows) {
    try {
      await bot.send(r.chat_id, `${a.instrument || ''} ${a.decision}: ${RESULT_TEXT[a.outcome]}`.trim(), { replyTo: Number(r.message_id) });
      await db.query('UPDATE telegram_posts SET outcome = $3 WHERE analysis_id = $1 AND chat_id = $2', [a.id, r.chat_id, a.outcome]);
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'telegram result post failed', error: err.message }));
    }
  }
}

async function postedTo(analysisId) {
  const rows = await db.many('SELECT chat_id FROM telegram_posts WHERE analysis_id = $1', [analysisId]);
  const vip = await vipChat();
  return { channel: rows.some((r) => r.chat_id !== vip), vip: Boolean(vip) && rows.some((r) => r.chat_id === vip) };
}

module.exports = { tick, morningPost, weeklyWrap, weekAhead, signalText, postSignal, postResult, postedTo, recordJoin, channelChat, TIPS };
