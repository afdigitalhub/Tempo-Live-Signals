'use strict';

// The bot in the founder's Telegram channel: signals he shares from the app, their results under the post,
// new subscribers welcomed by name, and the daily posts.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { Client } = require('pg');
const { resetDatabase, startServer, client, TEST_DB } = require('./helpers');

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = TEST_DB;

const BOT_TOKEN = '123456789:AAFakeTokenForTestsOnly_abcdefghijklmn';
const FOUNDER_TG = 777001;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await wait(50); }
  return fn();
}

function fakeTelegram() {
  const calls = [];
  let next = 500;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url);
      const payload = body ? JSON.parse(body) : {};
      calls.push({ method: m && m[2], payload });
      res.setHeader('content-type', 'application/json');
      let result = true;
      if (m && m[2] === 'getMe') result = { id: 1, is_bot: true, username: 'TempofxTestBot' };
      if (m && m[2] === 'sendMessage') { next += 1; result = { message_id: next, chat: { id: payload.chat_id } }; }
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

test('the founder posts a signal to his channel; the result follows under it; members cannot post', async () => {
  resetDatabase();
  const tg = await fakeTelegram();
  const app = await startServer({ TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_TEST_BASE_URL: tg.url });
  const db = new Client({ connectionString: TEST_DB });
  await db.connect();
  const secret = crypto.createHmac('sha256', BOT_TOKEN).update('tempofx-telegram-webhook').digest('hex');
  const hook = (update) => fetch(`${app.base}/api/telegram/bot`, { method: 'POST', headers: { 'content-type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret }, body: JSON.stringify(update) });
  try {
    const founder = client(app.base);
    const fid = (await founder.post('/api/auth/register', { displayName: 'Fameye Adonle', email: 'founder@tempofx.test', password: 'StrongPass2026' })).data.user.id;
    const member = client(app.base);
    await member.post('/api/auth/register', { displayName: 'Ama', email: 'ama@tg.test', password: 'StrongPass2026' });
    await db.query("INSERT INTO app_config (key, value) VALUES ('telegram_founder_id', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(FOUNDER_TG)]);
    await until(() => tg.calls.find((c) => c.method === 'setWebhook'));
    const webhook = tg.calls.find((c) => c.method === 'setWebhook');
    assert.ok(webhook.payload.allowed_updates.includes('chat_member'), 'the bot hears new channel subscribers');

    // The founder makes the bot an admin of his channel: it remembers the channel.
    await hook({ update_id: 10, my_chat_member: { chat: { id: -100777, type: 'channel', title: 'TEMPOFX Signals' }, from: { id: FOUNDER_TG, first_name: 'Fameye' }, new_chat_member: { status: 'administrator', user: { id: 1 } }, old_chat_member: { status: 'left', user: { id: 1 } } } });
    await wait(400);
    const conf = (await db.query("SELECT value FROM app_config WHERE key = 'telegram_channel_id'")).rows[0];
    assert.equal(Number(conf.value), -100777);

    const report = { summary: 'Price rejected a key resistance with a bearish engulfing on H1. Momentum is fading.', setup: { entryLow: 4248.5, entryHigh: 4251, stopLoss: 4262, takeProfit1: 4230, takeProfit2: 4215 } };
    const a = (await db.query(
      `INSERT INTO analyses (user_id, status, instrument, timeframe, decision, confidence, report, completed_at)
       VALUES ($1, 'completed', 'XAUUSD', 'H1', 'SELL', 78, $2, now()) RETURNING id`, [fid, report])).rows[0].id;

    assert.equal((await member.post(`/api/analyses/${a}/telegram`, { where: 'channel' })).status, 403);
    const r = await founder.post(`/api/analyses/${a}/telegram`, { where: 'channel' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.posted.channel, true);
    const post = tg.calls.filter((c) => c.method === 'sendMessage').find((c) => /TEMPOFX SIGNAL/.test(c.payload.text));
    assert.equal(post.payload.chat_id, '-100777');
    assert.match(post.payload.text, /TEMPOFX SIGNAL · XAUUSD \(H1\)/);
    assert.match(post.payload.text, /🔴 SELL/);
    assert.match(post.payload.text, /Entry: 4,248.50 to 4,251.00/);
    assert.match(post.payload.text, /Stop loss: 4,262.00/);
    assert.match(post.payload.text, /TP1: 4,230.00\nTP2: 4,215.00/);
    assert.match(post.payload.text, /Confidence: 78%/);
    assert.doesNotMatch(post.payload.text, /gemini|openai|gpt/i);
    const postedId = (await db.query('SELECT message_id FROM telegram_posts WHERE analysis_id = $1', [a])).rows[0].message_id;

    // He records TP1: the result is posted as a reply to the signal, once.
    await founder.post(`/api/analyses/${a}/outcome`, { outcome: 'tp1' });
    const result = await until(() => tg.calls.find((c) => c.method === 'sendMessage' && /TP1 hit/.test(c.payload.text)));
    assert.equal(result.payload.reply_parameters.message_id, Number(postedId));
    await founder.post(`/api/analyses/${a}/outcome`, { outcome: 'tp1' });
    await wait(300);
    assert.equal(tg.calls.filter((c) => c.method === 'sendMessage' && /TP1 hit/.test(c.payload.text)).length, 1);

    // A WAIT analysis cannot be posted.
    const w = (await db.query(`INSERT INTO analyses (user_id, status, instrument, decision, confidence, report) VALUES ($1, 'completed', 'EURUSD', 'WAIT', 40, '{}') RETURNING id`, [fid])).rows[0].id;
    assert.equal((await founder.post(`/api/analyses/${w}/telegram`, { where: 'channel' })).status, 404);

    // A new subscriber joins the channel; the next morning post welcomes them by name.
    await hook({ update_id: 11, chat_member: { chat: { id: -100777, type: 'channel' }, from: { id: 55 }, old_chat_member: { status: 'left', user: { id: 55, first_name: 'Kojo' } }, new_chat_member: { status: 'member', user: { id: 55, first_name: 'Kojo' } } } });
    await wait(400);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM telegram_joins')).rows[0].n, 1);
    const posts = require('../server/lib/telegram-posts');
    await db.query("INSERT INTO news_events (title, currency, impact, at) VALUES ('CPI y/y', 'USD', 'high', '2026-12-15T13:30:00Z')");
    const m = await posts.morningPost(new Date('2026-12-15T06:30:00Z'));
    assert.equal(m.chat, '-100777');
    assert.match(m.text, /Good morning, traders! Tuesday 15 December/);
    assert.match(m.text, /Welcome to our newest traders: Kojo/);
    assert.match(m.text, /13:30 USD CPI y\/y/);
    assert.match(m.text, /Tip of the day/);
    assert.match(m.text, /Trading involves risk/);
    const again = await posts.morningPost(new Date('2026-12-16T06:30:00Z'));
    assert.doesNotMatch(again.text, /Kojo/, 'welcomed once');
    const ahead = await posts.weekAhead(new Date('2026-12-13T18:00:00Z'));
    assert.match(ahead.text, /The week ahead/);
    const wrap = await posts.weeklyWrap(new Date('2026-12-19T10:00:00Z'));
    assert.match(wrap.text, /Weekly wrap/);
  } finally {
    await db.end();
    await app.stop();
    tg.server.close();
  }
});
