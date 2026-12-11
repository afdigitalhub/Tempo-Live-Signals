'use strict';

// Engagement: streaks and their reward, the gold poll, results, leaderboard, Trader of the week,
// check-in messages, and trade ideas in the Community.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');
const { resetDatabase, startServer, client, TEST_DB } = require('./helpers');

process.env.DATABASE_URL = TEST_DB;
const engage = require('../server/routes/engage');

const PW = 'StrongPass2026';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let srv;
let db;
let founder;
let ama;
let kojo;
let amaId;
let kojoId;

test.before(async () => {
  resetDatabase();
  srv = await startServer();
  db = new Client({ connectionString: TEST_DB });
  await db.connect();
  founder = client(srv.base);
  ama = client(srv.base);
  kojo = client(srv.base);
  await founder.post('/api/auth/register', { displayName: 'Fameye Adonle', email: 'founder@tempofx.test', password: PW });
  amaId = (await ama.post('/api/auth/register', { displayName: 'Ama Trader', email: 'ama@test.dev', password: PW })).data.user.id;
  kojoId = (await kojo.post('/api/auth/register', { displayName: 'Kojo Pips', email: 'kojo@test.dev', password: PW })).data.user.id;
  await sleep(200);
});
test.after(async () => { if (db) await db.end(); if (srv) await srv.stop(); });

test('poll days: the next trading day, skipping weekends', () => {
  assert.equal(engage.openPollDay(new Date('2026-12-10T15:00:00Z')), '2026-12-11', 'Thursday → Friday');
  assert.equal(engage.openPollDay(new Date('2026-12-11T20:00:00Z')), '2026-12-14', 'Friday → Monday');
  assert.equal(engage.openPollDay(new Date('2026-12-13T09:00:00Z')), '2026-12-14', 'Sunday → Monday');
  assert.equal(engage.mondayOf('2026-12-11'), '2026-12-07');
});

test('daily check-in builds a streak; weekends never break it; every 7th day adds a bonus analysis', async () => {
  const first = await ama.post('/api/engage/checkin', {});
  assert.equal(first.status, 200);
  assert.equal(first.data.streak, 1);
  assert.equal(first.data.rewarded, false);
  assert.equal((await ama.post('/api/engage/checkin', {})).data.streak, 1, 'twice a day counts once');

  // Kojo opened the app on the 6 trading days before today (weekend days skipped are fine).
  const now = new Date();
  let d = new Date(now); let added = 0;
  while (added < 6) {
    d = new Date(d.getTime() - 86400000);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    await db.query('INSERT INTO user_days (user_id, day) VALUES ($1, $2)', [kojoId, d.toISOString().slice(0, 10)]);
    added += 1;
  }
  const before = (await db.query('SELECT bonus_analyses FROM users WHERE id = $1', [kojoId])).rows[0].bonus_analyses;
  const r = await kojo.post('/api/engage/checkin', {});
  const isWeekendToday = now.getUTCDay() === 0 || now.getUTCDay() === 6;
  assert.equal(r.data.streak, 7);
  assert.equal(r.data.rewarded, true);
  assert.equal((await db.query('SELECT bonus_analyses FROM users WHERE id = $1', [kojoId])).rows[0].bonus_analyses, before + 1);
  assert.equal((await kojo.post('/api/engage/checkin', {})).data.rewarded, false, 'one reward per day');
  assert.ok(isWeekendToday || r.data.streak === 7);
});

test('members vote UP or DOWN on the next trading day and can change their mind', async () => {
  const t0 = await ama.get('/api/engage/today');
  assert.equal(t0.status, 200);
  assert.equal(t0.data.poll.myVote, null);
  assert.equal(t0.data.poll.day, engage.openPollDay());
  assert.equal((await ama.post('/api/engage/vote', { choice: 'sideways' })).status, 400);
  const v = await ama.post('/api/engage/vote', { choice: 'down' });
  assert.equal(v.data.poll.myVote, 'down');
  const v2 = await ama.post('/api/engage/vote', { choice: 'up' });
  assert.equal(v2.data.poll.myVote, 'up');
  assert.equal(v2.data.poll.up, 1);
  assert.equal(v2.data.poll.total, 1);
  assert.equal((await client(srv.base).get('/api/engage/today')).status, 401);
});

test('results come from the gold daily candle; the leaderboard and Trader of the week follow', async () => {
  // A finished week: Mon 7 – Fri 11 Dec 2026. Ama is right 4 of 5, Kojo 2 of 5.
  const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
  const moves = ['up', 'down', 'up', 'up', 'down'];
  const amaVotes = ['up', 'down', 'up', 'up', 'up'];
  const kojoVotes = ['down', 'down', 'down', 'up', 'up'];
  for (let i = 0; i < 5; i += 1) {
    await db.query('INSERT INTO gold_polls (day) VALUES ($1) ON CONFLICT DO NOTHING', [days[i]]);
    await db.query('INSERT INTO gold_votes (day, user_id, choice) VALUES ($1, $2, $3)', [days[i], amaId, amaVotes[i]]);
    await db.query('INSERT INTO gold_votes (day, user_id, choice) VALUES ($1, $2, $3)', [days[i], kojoId, kojoVotes[i]]);
  }
  const candles = new Map(days.map((d, i) => [d, moves[i] === 'up' ? { open: 4200, close: 4230 } : { open: 4230, close: 4190 }]));
  const resolved = await engage.resolvePolls(new Date('2026-12-12T08:00:00Z'), candles);
  assert.equal(resolved, 5);
  const p = (await db.query("SELECT result, open_price FROM gold_polls WHERE day = '2026-12-08'")).rows[0];
  assert.equal(p.result, 'down');
  assert.equal(Number(p.open_price), 4230);
  assert.equal(await engage.resolvePolls(new Date('2026-12-12T08:00:00Z'), candles), 0, 'resolved once');

  const award = await engage.weeklyAward(new Date('2026-12-12T09:00:00Z'));
  assert.equal(award.userId, amaId);
  assert.deepEqual([award.correct, award.votes], [4, 5]);
  const u = (await db.query('SELECT plan, plan_until FROM users WHERE id = $1', [amaId])).rows[0];
  assert.equal(u.plan, 'pro');
  assert.ok(new Date(u.plan_until) > new Date(Date.now() + 6 * 86400000));
  assert.equal(await engage.weeklyAward(new Date('2026-12-12T10:00:00Z')), null, 'one winner per week');
  const msg = (await ama.get('/api/messages')).data.messages.find((m) => /Trader of the week/.test(m.body));
  assert.ok(msg, 'the winner gets a message');

  const t = (await kojo.get('/api/engage/today')).data;
  assert.equal(t.champion.name, 'Ama Trader');
  assert.equal(t.champion.correct, 4);
});

test('members away for 3 days get one friendly check-in message', async () => {
  const away = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
  await db.query('DELETE FROM user_days WHERE user_id = $1', [kojoId]);
  await db.query('INSERT INTO user_days (user_id, day) VALUES ($1, $2)', [kojoId, away]);
  const noon = new Date(); noon.setUTCHours(12, 0, 0, 0);
  const n = await engage.nudges(noon);
  assert.ok(n >= 1);
  const msgs = (await kojo.get('/api/messages')).data.messages;
  assert.ok(msgs.some((m) => /markets have been moving/.test(m.body)));
  await db.query("DELETE FROM job_runs WHERE key LIKE 'nudge:%'");
  assert.equal(await engage.nudges(noon), 0, 'not again within a week');
});

test('trade ideas: pair and direction on a post, a filter, and only the author marks the result', async () => {
  const bad = await ama.post('/api/community/posts', { body: 'Gold looks heavy', idea: { pair: 'GOLDX', direction: 'SELL' } });
  assert.equal(bad.status, 400);
  const r = await ama.post('/api/community/posts', { body: 'Gold rejected 4,250 twice on H1. Selling to 4,200.', idea: { pair: 'xauusd', direction: 'sell' } });
  assert.equal(r.status, 201);
  assert.deepEqual(r.data.post.idea, { pair: 'XAUUSD', direction: 'SELL', outcome: null });
  assert.equal(r.data.post.canMarkResult, true);
  await kojo.post('/api/community/posts', { topic: 'questions', body: 'Which session is best for gold?' });
  const feed = (await kojo.get('/api/community/posts?ideas=1')).data.posts;
  assert.equal(feed.length, 1);
  assert.equal(feed[0].canMarkResult, false);
  assert.equal((await kojo.post(`/api/community/posts/${r.data.post.id}/result`, { outcome: 'sl' })).status, 403);
  const done = await ama.post(`/api/community/posts/${r.data.post.id}/result`, { outcome: 'tp' });
  assert.equal(done.data.post.idea.outcome, 'tp');
  assert.equal((await ama.post(`/api/community/posts/${r.data.post.id}/result`, { outcome: 'moon' })).status, 400);
});
