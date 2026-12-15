'use strict';

// Daily engagement: visit streaks, the daily gold poll, the weekly leaderboard and Trader of the week,
// the morning brief and a friendly check-in for members who have been away.
// Ghana time is GMT, so a "day" here is a UTC day.

const db = require('../db');
const { bad } = require('../lib/http');
const { requireUser } = require('../lib/router');
const { limiter } = require('../lib/security');
const plans = require('../lib/plans');
const push = require('../lib/push');
const bot = require('../lib/telegram-bot');

const STREAK_REWARD_EVERY = 7;
const MIN_VOTES_TO_WIN = 3;
const DAY = 24 * 60 * 60 * 1000;

const iso = (d) => d.toISOString().slice(0, 10);
const asDate = (s) => new Date(`${s}T00:00:00Z`);
const addDays = (s, n) => iso(new Date(asDate(s).getTime() + n * DAY));
const weekday = (s) => asDate(s).getUTCDay(); // 0 Sunday … 6 Saturday
const isWeekend = (s) => weekday(s) === 0 || weekday(s) === 6;
const today = (now = new Date()) => iso(now);
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'there';
const dayName = (s) => asDate(s).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
const dayLabel = (s) => asDate(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const hhmm = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;

function nextWeekday(s) {
  let d = addDays(s, 1);
  while (isWeekend(d)) d = addDays(d, 1);
  return d;
}
// The poll members can vote on now: the next trading day, whose candle has not opened yet.
const openPollDay = (now = new Date()) => nextWeekday(today(now));
// Monday of the week that holds `s`.
const mondayOf = (s) => addDays(s, -((weekday(s) + 6) % 7));

// ---- Streaks

// Days in a row the member opened TEMPOFX. Weekends never break a streak: markets are closed.
async function streakOf(userId, now = new Date()) {
  const rows = await db.many('SELECT day::text AS day FROM user_days WHERE user_id = $1 AND day <= $2 ORDER BY day DESC LIMIT 400', [userId, today(now)]);
  const have = new Set(rows.map((r) => r.day));
  let d = today(now);
  if (!have.has(d)) d = addDays(d, -1); // not opened yet today: yesterday's streak still counts
  let n = 0;
  for (let i = 0; i < 400; i += 1) {
    if (have.has(d)) n += 1;
    else if (!isWeekend(d)) break;
    d = addDays(d, -1);
  }
  return n;
}

async function checkin(user, now = new Date()) {
  const fresh = await db.one('INSERT INTO user_days (user_id, day) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING day', [user.id, today(now)]);
  const streak = await streakOf(user.id, now);
  let rewarded = false;
  if (fresh && streak > 0 && streak % STREAK_REWARD_EVERY === 0 && !plans.isStaff(user)) {
    await db.query('UPDATE users SET bonus_analyses = bonus_analyses + 1 WHERE id = $1', [user.id]);
    rewarded = true;
  }
  return { streak, rewarded, rewardEvery: STREAK_REWARD_EVERY };
}

// ---- Gold poll

async function pollCounts(day) {
  return db.one(
    `SELECT count(*) FILTER (WHERE choice = 'up')::int AS up, count(*) FILTER (WHERE choice = 'down')::int AS down, count(*)::int AS total
       FROM gold_votes WHERE day = $1`, [day]);
}

async function leaderboard(weekStart, limit = 5) {
  return db.many(
    `SELECT u.id, u.display_name, u.avatar_file_id,
            count(*) FILTER (WHERE v.choice = p.result)::int AS correct, count(*)::int AS votes,
            max(v.created_at) AS last_vote
       FROM gold_votes v
       JOIN gold_polls p ON p.day = v.day AND p.result IN ('up', 'down')
       JOIN users u ON u.id = v.user_id AND u.role = 'user' AND u.status = 'active'
      WHERE v.day >= $1 AND v.day < $1::date + 7
      GROUP BY u.id
      ORDER BY correct DESC, (count(*) FILTER (WHERE v.choice = p.result))::float / count(*) DESC, last_vote ASC
      LIMIT $2`, [weekStart, limit]);
}

const person = (r) => ({ id: r.id, name: r.display_name, avatarUrl: r.avatar_file_id ? `/api/files/${r.avatar_file_id}` : null });

async function todayFor(user, now = new Date()) {
  const day = openPollDay(now);
  const [streak, counts, mine, last, champ, news] = await Promise.all([
    streakOf(user.id, now),
    pollCounts(day),
    db.one('SELECT choice FROM gold_votes WHERE day = $1 AND user_id = $2', [day, user.id]),
    db.one(
      `SELECT p.day::text AS day, p.result, v.choice AS mine,
              (SELECT count(*) FILTER (WHERE choice = p.result)::int FROM gold_votes x WHERE x.day = p.day) AS right_votes,
              (SELECT count(*)::int FROM gold_votes x WHERE x.day = p.day) AS votes
         FROM gold_polls p LEFT JOIN gold_votes v ON v.day = p.day AND v.user_id = $1
        WHERE p.result IS NOT NULL ORDER BY p.day DESC LIMIT 1`, [user.id]),
    db.one(
      `SELECT a.week_start::text AS week_start, a.correct, a.votes, u.id, u.display_name, u.avatar_file_id
         FROM weekly_awards a JOIN users u ON u.id = a.user_id ORDER BY a.week_start DESC LIMIT 1`),
    db.one(
      `SELECT title, currency, at FROM news_events WHERE impact = 'high' AND at > $1 AND at < $1::timestamptz + interval '7 days'
        ORDER BY at LIMIT 1`, [now]),
  ]);
  const week = mondayOf(today(now));
  const board = await leaderboard(week);
  return {
    streak: { days: streak, rewardEvery: STREAK_REWARD_EVERY, nextRewardIn: STREAK_REWARD_EVERY - (streak % STREAK_REWARD_EVERY) },
    poll: {
      day, dayName: dayName(day), label: dayLabel(day), closesAt: asDate(day).toISOString(),
      up: counts.up, down: counts.down, total: counts.total, myVote: mine ? mine.choice : null,
    },
    last: last ? {
      day: last.day, label: dayLabel(last.day), result: last.result, myVote: last.mine || null,
      right: last.mine ? last.mine === last.result : null,
      rightPct: last.votes ? Math.round((last.right_votes / last.votes) * 100) : null,
    } : null,
    leaderboard: board.map((r) => ({ ...person(r), correct: r.correct, votes: r.votes, me: r.id === user.id })),
    champion: champ ? { ...person(champ), weekOf: dayLabel(champ.week_start), correct: champ.correct, votes: champ.votes } : null,
    nextNews: news ? { title: news.title, currency: news.currency, at: news.at } : null,
  };
}

async function vote(user, choice, now = new Date()) {
  if (!['up', 'down'].includes(choice)) throw bad('Choose UP or DOWN.');
  const day = openPollDay(now);
  await db.query('INSERT INTO gold_polls (day) VALUES ($1) ON CONFLICT DO NOTHING', [day]);
  await db.query(
    `INSERT INTO gold_votes (day, user_id, choice) VALUES ($1, $2, $3)
     ON CONFLICT (day, user_id) DO UPDATE SET choice = EXCLUDED.choice, created_at = now()`, [day, user.id, choice]);
  return day;
}

// ---- Gold daily candles (open and close per UTC day), from free public sources.

async function fetchText(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 TEMPOFX' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally { clearTimeout(t); }
}

async function goldCandles() {
  const out = new Map();
  if (process.env.NODE_ENV === 'test') return out; // tests pass their own candles
  try {
    const csv = await fetchText('https://stooq.com/q/d/l/?s=xauusd&i=d');
    for (const line of csv.trim().split('\n').slice(1)) {
      const [date, open, high, low, close] = line.split(',');
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number(open) > 0 && Number(close) > 0) out.set(date, { open: Number(open), high: Number(high) || null, low: Number(low) || null, close: Number(close) });
    }
  } catch (err) {
    console.error(JSON.stringify({ level: 'warn', msg: 'gold prices (stooq) failed', error: err.message }));
  }
  if (out.size) return out;
  try {
    const j = JSON.parse(await fetchText('https://query1.finance.yahoo.com/v8/finance/chart/GC=F?range=1mo&interval=1d'));
    const r = j.chart.result[0];
    r.timestamp.forEach((ts, i) => {
      const q = r.indicators.quote[0];
      if (q.open[i] > 0 && q.close[i] > 0) out.set(iso(new Date(ts * 1000)), { open: q.open[i], high: q.high[i] || null, low: q.low[i] || null, close: q.close[i] });
    });
  } catch (err) {
    console.error(JSON.stringify({ level: 'warn', msg: 'gold prices (yahoo) failed', error: err.message }));
  }
  return out;
}

async function resolvePolls(now = new Date(), candles = null) {
  // A day's candle is complete an hour after it ends.
  const due = await db.many(
    `SELECT day::text AS day FROM gold_polls WHERE result IS NULL AND day + 1 + interval '1 hour' <= $1 AND day > $1::date - 21
      ORDER BY day`, [now]);
  if (!due.length) return 0;
  const prices = candles || await goldCandles();
  let n = 0;
  for (const { day } of due) {
    const c = prices.get(day);
    if (!c) continue;
    const result = c.close > c.open ? 'up' : c.close < c.open ? 'down' : 'flat';
    const row = await db.one(
      `UPDATE gold_polls SET open_price = $2, close_price = $3, result = $4, resolved_at = now()
        WHERE day = $1 AND result IS NULL RETURNING day`, [day, c.open, c.close, result]);
    if (!row) continue;
    n += 1;
    const voters = await db.many('SELECT user_id, choice FROM gold_votes WHERE day = $1', [day]);
    const word = result === 'up' ? 'went UP 📈' : result === 'down' ? 'went DOWN 📉' : 'closed flat';
    for (const v of voters) {
      const right = v.choice === result;
      push.notify(v.user_id, {
        title: right ? `✅ You called it! Gold ${word}` : `Gold ${word} on ${dayName(day)}`,
        body: right ? 'Nice read. Keep your streak going: vote on the next day now.' : 'Not this time. Vote on the next day and climb the weekly leaderboard.',
        url: '/markets', tag: 'gold-poll',
      });
    }
  }
  return n;
}

// ---- Once-a-day jobs

async function claim(key) {
  return Boolean(await db.one('INSERT INTO job_runs (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key', [key]));
}

async function morningBrief(now = new Date()) {
  const d = today(now);
  if (isWeekend(d) || now.getUTCHours() < 7 || now.getUTCHours() >= 11) return false;
  if (!(await claim(`brief:${d}`))) return false;
  const events = await db.many(
    `SELECT title, currency, at, impact FROM news_events WHERE impact IN ('high', 'medium') AND at >= $1::date AND at < $1::date + 1 ORDER BY at`, [d]);
  const news = events.length
    ? `${events.length === 1 ? 'News today' : `${events.length} news today`}: ${events[0].title} (${events[0].impact} impact) at ${hhmm(new Date(events[0].at))} GMT${events.length > 1 ? ' and more' : ''}.`
    : 'No important news today.';
  await push.broadcast({
    title: 'Good morning ☀️ Your TEMPOFX market brief',
    body: `${news} London opens at 08:00, New York at 13:00 GMT. Vote in today's gold poll 📊`,
    url: '/markets', tag: 'brief', ttl: 4 * 3600,
  });
  return true;
}

async function nudges(now = new Date()) {
  const d = today(now);
  if (now.getUTCHours() < 10 || !(await claim(`nudge:${d}`))) return 0;
  const f = await db.one("SELECT id FROM users WHERE role = 'founder' ORDER BY created_at LIMIT 1");
  if (!f) return 0;
  const away = await db.many(
    `SELECT u.id, u.display_name FROM users u
      WHERE u.role = 'user' AND u.status = 'active'
        AND (u.nudged_at IS NULL OR u.nudged_at < now() - interval '7 days')
        AND coalesce((SELECT max(day) FROM user_days x WHERE x.user_id = u.id), u.created_at::date) BETWEEN $1::date - 14 AND $1::date - 3
      LIMIT 300`, [d]);
  for (const u of away) {
    await db.query(
      `INSERT INTO messages (member_id, sender_id, from_team, body, kind) VALUES ($1, $2, true, $3, 'nudge')`,
      [u.id, f.id, `Hi ${firstName(u.display_name)} 👋 It's Fameye. The markets have been moving these last few days. Come vote in today's gold poll and upload a chart to see what TEMPOFX finds. If anything is unclear, reply here and I'll help you 🙏`]);
    await db.query('UPDATE users SET nudged_at = now() WHERE id = $1', [u.id]);
    push.notify(u.id, { title: 'Fameye from TEMPOFX', body: 'The markets have been moving. Come see today\'s gold poll 📊', url: '/messages', tag: 'dm' });
  }
  return away.length;
}

// Saturday onwards: the best predictor of the week that just ended wins a free week of Pro.
async function weeklyAward(now = new Date()) {
  const d = today(now);
  const wd = weekday(d);
  if (!(wd === 6 || wd === 0 || wd === 1) || (wd === 6 && now.getUTCHours() < 6)) return null;
  const weekStart = wd === 1 ? addDays(d, -7) : mondayOf(d);
  const pending = await db.one(
    `SELECT count(*)::int AS n FROM gold_polls WHERE day >= $1 AND day < $1::date + 5 AND result IS NULL AND day + 1 + interval '1 hour' <= now()
        AND EXISTS (SELECT 1 FROM gold_votes v WHERE v.day = gold_polls.day)`, [weekStart]);
  if (pending.n && wd !== 1) return null; // wait for Friday's result
  if (!(await claim(`award:${weekStart}`))) return null;
  const [top] = await leaderboard(weekStart, 1);
  if (!top || top.votes < MIN_VOTES_TO_WIN || top.correct < 1) {
    await db.query('INSERT INTO weekly_awards (week_start, user_id, correct, votes) VALUES ($1, NULL, 0, 0) ON CONFLICT DO NOTHING', [weekStart]);
    return null;
  }
  const u = await db.one('SELECT * FROM users WHERE id = $1', [top.id]);
  const planId = plans.planOf(u).id === 'promax' ? 'promax' : 'pro';
  await db.query('UPDATE users SET plan = $2, plan_until = $3, updated_at = now() WHERE id = $1', [u.id, planId, plans.extendUntil(u, planId, 'week')]);
  await db.query('INSERT INTO weekly_awards (week_start, user_id, correct, votes) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [weekStart, u.id, top.correct, top.votes]);
  const f = await db.one("SELECT id FROM users WHERE role = 'founder' ORDER BY created_at LIMIT 1");
  const prize = planId === 'promax' ? '1 extra week of Pro Max' : '1 free week of Pro';
  if (f) {
    await db.query(`INSERT INTO messages (member_id, sender_id, from_team, body, kind) VALUES ($1, $2, true, $3, 'award')`,
      [u.id, f.id, `🏆 Congratulations ${firstName(u.display_name)}! You are TEMPOFX Trader of the week. You called gold right ${top.correct} out of ${top.votes} times, the best of all members. I've added ${prize} to your account. Keep it up 🔥 Fameye`]);
  }
  push.notify(u.id, { title: '🏆 You are Trader of the week!', body: `You won ${prize}. Open TEMPOFX to see it.`, url: '/messages', tag: 'award' });
  bot.notifyFounder(`🏆 Trader of the week: ${u.display_name}\n\nGold poll: ${top.correct} right out of ${top.votes}. They got ${prize} automatically.\n\nAnnounce it in your channel and Status to motivate everyone 🔥`);
  return { userId: u.id, correct: top.correct, votes: top.votes };
}

async function tick(now = new Date()) {
  const jobs = [
    ['gold poll results', () => resolvePolls(now)],
    ['morning brief', () => morningBrief(now)],
    ['check-in messages', () => nudges(now)],
    ['trader of the week', () => weeklyAward(now)],
    ['telegram channel post', () => require('../lib/telegram-posts').tick(now)],
  ];
  for (const [name, run] of jobs) {
    await run().catch((err) => console.error(JSON.stringify({ level: 'error', msg: `${name} failed`, error: err.message })));
  }
}

function register(router) {
  router.post('/api/engage/checkin', requireUser, async (ctx) => checkin(ctx.user));
  router.get('/api/engage/today', requireUser, async (ctx) => todayFor(ctx.user));
  router.post('/api/engage/vote', requireUser, async (ctx) => {
    limiter.hit(`vote:${ctx.user.id}`, 30, 60 * 60 * 1000);
    await vote(ctx.user, (await ctx.json()).choice);
    return todayFor(ctx.user);
  });
}

module.exports = { register, tick, goldCandles, checkin, streakOf, todayFor, vote, resolvePolls, morningBrief, nudges, weeklyAward, openPollDay, nextWeekday, mondayOf };
