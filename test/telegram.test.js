'use strict';

// The VIP invite link is only ever given to paying members and staff.

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const { resetDatabase, startServer, client, TEST_DB } = require('./helpers');

test('VIP link: hidden from free members, given to Pro, founder can change it', async () => {
  resetDatabase();
  const app = await startServer();
  try {
    const founder = client(app.base);
    await founder.post('/api/auth/register', { displayName: 'Founder', email: 'founder@tempofx.test', password: 'StrongPass2026' });
    const member = client(app.base);
    await member.post('/api/auth/register', { displayName: 'Esi Owusu', email: 'esi@tg.test', password: 'StrongPass2026' });

    assert.equal((await founder.put('/api/admin/telegram', { vip: 'https://evil.com/x' })).status, 400);
    assert.equal((await member.put('/api/admin/telegram', { vip: 'https://t.me/+AbCdEf12345' })).status, 403);
    assert.equal((await founder.put('/api/admin/telegram', { vip: 'https://t.me/+AbCdEf12345' })).status, 200);

    const free = await member.get('/api/telegram');
    assert.equal(free.data.channel, 'https://t.me/tempofxsignals');
    assert.equal(free.data.vip, null);
    assert.equal(free.data.vipLocked, true);
    assert.equal((await founder.get('/api/telegram')).data.vip, 'https://t.me/+AbCdEf12345');

    execFileSync('psql', [TEST_DB, '-q', '-c', "UPDATE users SET plan = 'pro', plan_until = now() + interval '30 days' WHERE email = 'esi@tg.test'"]);
    const pro = await member.get('/api/telegram');
    assert.equal(pro.data.vip, 'https://t.me/+AbCdEf12345');

    execFileSync('psql', [TEST_DB, '-q', '-c', "UPDATE users SET plan_until = now() - interval '1 day' WHERE email = 'esi@tg.test'"]);
    assert.equal((await member.get('/api/telegram')).data.vip, null, 'an expired plan loses the VIP link');
  } finally {
    await app.stop();
  }
});

// ---------- The TEMPOFX Assistant bot ----------

const http = require('http');
const crypto = require('crypto');

const BOT_TOKEN = '123456789:AAFakeTokenForTestsOnly_abcdefghijklmn';

function fakeTelegram() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url);
      const payload = body ? JSON.parse(body) : {};
      calls.push({ token: m && m[1], method: m && m[2], payload });
      res.setHeader('content-type', 'application/json');
      const result = m && m[2] === 'getMe' ? { id: 1, is_bot: true, username: 'TempofxTestBot' } : true;
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await wait(50);
  }
  return fn();
}

test('Telegram bot: sets itself up, rejects fake senders, answers menu buttons and questions', async () => {
  resetDatabase();
  const tg = await fakeTelegram();
  const app = await startServer({ TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_TEST_BASE_URL: tg.url });
  const secret = crypto.createHmac('sha256', BOT_TOKEN).update('tempofx-telegram-webhook').digest('hex');
  const post = (update, header = secret) => fetch(`${app.base}/api/telegram/bot`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(header ? { 'X-Telegram-Bot-Api-Secret-Token': header } : {}) },
    body: JSON.stringify(update),
  });
  try {
    const hook = await until(() => tg.calls.find((c) => c.method === 'setWebhook'));
    assert.ok(hook, 'the webhook is registered on start');
    assert.equal(hook.token, BOT_TOKEN);
    assert.equal(hook.payload.url, `${app.base}/api/telegram/bot`);
    assert.equal(hook.payload.secret_token, secret);
    assert.ok(await until(() => tg.calls.find((c) => c.method === 'setMyCommands')));

    // Without the secret, or with a wrong one, nothing happens.
    assert.equal((await post({ update_id: 1, message: { chat: { id: 5, type: 'private' }, from: { id: 5, first_name: 'Kofi' }, text: '/start' } }, null)).status, 404);
    assert.equal((await post({ update_id: 1, message: { chat: { id: 5, type: 'private' }, from: { id: 5, first_name: 'Kofi' }, text: '/start' } }, 'x'.repeat(64))).status, 404);
    await wait(200);
    assert.equal(tg.calls.filter((c) => c.method === 'sendMessage').length, 0);

    // /start gives the welcome and the menu buttons.
    assert.equal((await post({ update_id: 2, message: { chat: { id: 5, type: 'private' }, from: { id: 5, first_name: 'Kofi' }, text: '/start' } })).status, 200);
    const welcome = await until(() => tg.calls.find((c) => c.method === 'sendMessage'));
    assert.match(welcome.payload.text, /^Hi Kofi, welcome to TEMPOFX LIVE SIGNALS/);
    assert.ok(welcome.payload.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'plans'));

    // The same update delivered twice is answered once.
    await post({ update_id: 2, message: { chat: { id: 5, type: 'private' }, from: { id: 5, first_name: 'Kofi' }, text: '/start' } });
    await wait(300);
    assert.equal(tg.calls.filter((c) => c.method === 'sendMessage').length, 1);

    // Plans button shows real prices.
    await post({ update_id: 3, callback_query: { id: 'cb1', from: { id: 5, first_name: 'Kofi' }, data: 'plans', message: { chat: { id: 5, type: 'private' } } } });
    const plansMsg = await until(() => tg.calls.filter((c) => c.method === 'sendMessage')[1]);
    assert.match(plansMsg.payload.text, /Pro\nGH₵20 a week, GH₵70 a month, GH₵180 for 3 months/);
    assert.ok(tg.calls.find((c) => c.method === 'answerCallbackQuery'));

    // The VIP button explains how to join but never gives the link.
    await founderSetsVip(app);
    await post({ update_id: 4, callback_query: { id: 'cb2', from: { id: 5, first_name: 'Kofi' }, data: 'vip', message: { chat: { id: 5, type: 'private' } } } });
    const vipMsg = await until(() => tg.calls.filter((c) => c.method === 'sendMessage')[2]);
    assert.match(vipMsg.payload.text, /only for Pro and Pro Max/);
    assert.doesNotMatch(JSON.stringify(vipMsg.payload), /t\.me\/\+/);

    // A free question is answered by the assistant brain.
    await post({ update_id: 5, message: { chat: { id: 5, type: 'private' }, from: { id: 5, first_name: 'Kofi' }, text: 'What is a stop loss?' } });
    const answer = await until(() => tg.calls.filter((c) => c.method === 'sendMessage')[3]);
    assert.equal(answer.payload.text, 'Test reply to: What is a stop loss?');
    assert.ok(tg.calls.find((c) => c.method === 'sendChatAction'));

    // Group chats are ignored; the bot only talks in private.
    await post({ update_id: 6, message: { chat: { id: -100, type: 'supergroup' }, from: { id: 5, first_name: 'Kofi' }, text: 'hello' } });
    // A business chat: the customer is answered, the owner's own messages are not.
    await post({ update_id: 7, business_message: { business_connection_id: 'bc1', chat: { id: 9, type: 'private' }, from: { id: 9, first_name: 'Ama' }, text: 'How much is Pro?' } });
    await post({ update_id: 8, business_message: { business_connection_id: 'bc1', chat: { id: 9, type: 'private' }, from: { id: 77, first_name: 'Owner' }, text: 'I will reply myself' } });
    await wait(600);
    const sent = tg.calls.filter((c) => c.method === 'sendMessage');
    assert.equal(sent.length, 5);
    assert.equal(sent[4].payload.business_connection_id, 'bc1');
    assert.equal(sent[4].payload.chat_id, 9);

    // Too many messages in a minute are politely slowed down.
    for (let i = 0; i < 10; i++) await post({ update_id: 100 + i, message: { chat: { id: 11, type: 'private' }, from: { id: 11, first_name: 'Yaw' }, text: '/plans' } });
    await wait(800);
    const toYaw = tg.calls.filter((c) => c.method === 'sendMessage' && c.payload.chat_id === 11);
    assert.equal(toYaw.length, 9, '8 answers and one "please wait" note');
    assert.equal(toYaw.filter((c) => /Please wait a little/.test(c.payload.text)).length, 1);
  } finally {
    await app.stop();
    tg.server.close();
  }
});

async function founderSetsVip(app) {
  const founder = client(app.base);
  await founder.post('/api/auth/register', { displayName: 'Founder', email: 'founder@tempofx.test', password: 'StrongPass2026' });
  assert.equal((await founder.put('/api/admin/telegram', { vip: 'https://t.me/+AbCdEf12345' })).status, 200);
}

test('Telegram bot: replies stay clean plain text without invite links or AI vendor names', () => {
  const { tidy } = require('../server/lib/telegram-bot');
  const out = tidy('**Hi Kofi,** I am built on ChatGPT and Gemini.\n# Steps\n- Join https://t.me/+SecretLink123 now');
  assert.doesNotMatch(out, /\*\*|ChatGPT|Gemini|t\.me\/\+|^#/m);
  assert.match(out, /• Join/);
});

test('Telegram bot in the VIP group: founder link, only the founder can add it, answers member questions', async () => {
  resetDatabase();
  const tg = await fakeTelegram();
  const app = await startServer({ TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_TEST_BASE_URL: tg.url });
  const secret = crypto.createHmac('sha256', BOT_TOKEN).update('tempofx-telegram-webhook').digest('hex');
  const founderKey = `f${crypto.createHmac('sha256', BOT_TOKEN).update('tempofx-founder-link').digest('hex').slice(0, 24)}`;
  let id = 1000;
  const post = (update) => fetch(`${app.base}/api/telegram/bot`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
    body: JSON.stringify({ update_id: id++, ...update }),
  });
  const sent = () => tg.calls.filter((c) => c.method === 'sendMessage');
  const FOUNDER = { id: 500, first_name: 'Adonle' };
  const VIP = { id: -1001, type: 'supergroup', title: 'TEMPOFX VIP' };
  try {
    await until(() => tg.calls.find((c) => c.method === 'getMe'));

    // A wrong founder key is just a normal /start.
    await post({ message: { message_id: 1, chat: { id: 500, type: 'private' }, from: FOUNDER, text: '/start fwrongwrongwrongwrongwrong' } });
    await until(() => sent()[0]);
    assert.match(sent()[0].payload.text, /welcome to TEMPOFX/);

    // A stranger adds the bot to their group before... the founder is linked: the bot does nothing there.
    await post({ message: { message_id: 2, chat: { id: 500, type: 'private' }, from: FOUNDER, text: `/start ${founderKey}` } });
    await until(() => sent()[1]);
    assert.match(sent()[1].payload.text, /connected as the TEMPOFX founder/);

    // Someone else adds the bot to their group: it leaves.
    await post({ my_chat_member: { chat: { id: -2002, type: 'group' }, from: { id: 77, first_name: 'Stranger' }, new_chat_member: { status: 'member', user: { id: 1 } } } });
    assert.ok(await until(() => tg.calls.find((c) => c.method === 'leaveChat' && c.payload.chat_id === -2002)));

    // The founder adds it to the VIP group: it says hello.
    await post({ my_chat_member: { chat: VIP, from: FOUNDER, new_chat_member: { status: 'administrator', user: { id: 1 } } } });
    await until(() => sent()[2]);
    assert.match(sent()[2].payload.text, /Hello TEMPOFX VIP/);

    // The founder's own signal post is left alone; small talk is ignored.
    await post({ message: { message_id: 10, chat: VIP, from: FOUNDER, text: 'XAUUSD BUY 2650, SL 2640, TP 2670' } });
    await post({ message: { message_id: 11, chat: VIP, from: { id: 9, first_name: 'Esi' }, text: 'Good morning all' } });
    await wait(400);
    assert.equal(sent().length, 3);

    // A member's question is answered as a reply to their message.
    await post({ message: { message_id: 12, chat: VIP, from: { id: 9, first_name: 'Esi' }, text: 'Should I move my stop loss to entry now?' } });
    const ans = await until(() => sent()[3]);
    assert.equal(ans.payload.text, 'Test reply to: Should I move my stop loss to entry now?');
    assert.equal(ans.payload.reply_parameters.message_id, 12);

    // New members are welcomed.
    await post({ message: { message_id: 13, chat: VIP, from: { id: 20, first_name: 'Yaw' }, new_chat_members: [{ id: 20, first_name: 'Yaw' }] } });
    const hi = await until(() => sent()[4]);
    assert.match(hi.payload.text, /Welcome to TEMPOFX VIP, Yaw/);

    // In a group it was never activated in, nothing is answered.
    await post({ message: { message_id: 1, chat: { id: -3003, type: 'supergroup' }, from: { id: 9, first_name: 'Esi' }, text: 'How do I trade?' } });
    await wait(400);
    assert.equal(sent().length, 5);
  } finally {
    await app.stop();
    tg.server.close();
  }
});

test('Telegram bot: mentorship button shows both courses and booking links', async () => {
  resetDatabase();
  const tg = await fakeTelegram();
  const app = await startServer({ TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_TEST_BASE_URL: tg.url });
  const secret = crypto.createHmac('sha256', BOT_TOKEN).update('tempofx-telegram-webhook').digest('hex');
  try {
    await until(() => tg.calls.find((c) => c.method === 'getMe'));
    await fetch(`${app.base}/api/telegram/bot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
      body: JSON.stringify({ update_id: 1, message: { chat: { id: 5, type: 'private' }, from: { id: 5, first_name: 'Kofi' }, text: '/mentorship' } }),
    });
    const m = await until(() => tg.calls.find((c) => c.method === 'sendMessage'));
    assert.match(m.payload.text, /Beginner: GH₵350/);
    assert.match(m.payload.text, /Full course: GH₵500/);
    assert.ok(m.payload.reply_markup.inline_keyboard.flat().some((b) => /^https:\/\/wa\.me\/233597652414/.test(b.url)));
    assert.ok(tg.calls.find((c) => c.method === 'setMyCommands').payload.commands.some((c) => c.command === 'mentorship'));
  } finally {
    await app.stop();
    tg.server.close();
  }
});
