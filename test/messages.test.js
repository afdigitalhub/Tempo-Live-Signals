'use strict';

// Messages: the founder's welcome, private chat between a member and the team, unread counts and privacy.

const test = require('node:test');
const assert = require('node:assert/strict');
const { resetDatabase, startServer, client } = require('./helpers');

const PW = 'StrongPass2026';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let srv;
let founder;
let ama;
let kojo;
let amaId;

test.before(async () => {
  resetDatabase();
  srv = await startServer();
  founder = client(srv.base);
  ama = client(srv.base);
  kojo = client(srv.base);
  await founder.post('/api/auth/register', { displayName: 'Fameye Adonle', email: 'founder@tempofx.test', password: PW });
  amaId = (await ama.post('/api/auth/register', { displayName: 'Ama Trader', email: 'ama@test.dev', password: PW })).data.user.id;
  await kojo.post('/api/auth/register', { displayName: 'Kojo Pips', email: 'kojo@test.dev', password: PW });
  await sleep(300);
});
test.after(async () => { if (srv) await srv.stop(); });

test('a new member gets one welcome message from the founder', async () => {
  assert.equal((await client(srv.base).get('/api/messages')).status, 401);
  const unread = await ama.get('/api/messages/unread');
  assert.equal(unread.data.unread, 1);
  const r = await ama.get('/api/messages');
  assert.equal(r.status, 200);
  assert.equal(r.data.contact.name, 'Fameye Adonle');
  assert.equal(r.data.messages.length, 1);
  const w = r.data.messages[0];
  assert.equal(w.fromTeam, true);
  assert.match(w.body, /^Hi Ama 👋 Welcome to TEMPOFX/);
  assert.match(w.body, /stop loss/);
  assert.equal((await ama.get('/api/messages/unread')).data.unread, 0, 'reading marks it read');
});

test('a member writes; the founder sees it in the inbox, reads and replies; the member sees the reply', async () => {
  const empty = await ama.post('/api/messages', { body: '   ' });
  assert.equal(empty.status, 400);
  const sent = await ama.post('/api/messages', { body: 'Hello boss, how do I pay for Pro?' });
  assert.equal(sent.status, 200);
  assert.equal(sent.data.message.fromTeam, false);

  assert.equal((await founder.get('/api/messages/unread')).data.unread, 1);
  const box = await founder.get('/api/admin/messages');
  assert.equal(box.status, 200);
  const t = box.data.threads.find((x) => x.member.id === amaId);
  assert.equal(t.unread, 1);
  assert.equal(t.last.body, 'Hello boss, how do I pay for Pro?');
  assert.ok(box.data.members.some((m) => m.name === 'Kojo Pips'));

  const th = await founder.get(`/api/admin/messages/${amaId}`);
  assert.equal(th.data.member.name, 'Ama Trader');
  assert.equal(th.data.messages.length, 2);
  assert.equal((await founder.get('/api/messages/unread')).data.unread, 0);

  const reply = await founder.post(`/api/admin/messages/${amaId}`, { body: 'Hi Ama, open Plans and tap Get Pro. You can pay with Mobile Money.' });
  assert.equal(reply.status, 200);
  assert.equal((await ama.get('/api/messages/unread')).data.unread, 1);
  const mine = await ama.get('/api/messages');
  assert.equal(mine.data.messages.at(-1).body, 'Hi Ama, open Plans and tap Get Pro. You can pay with Mobile Money.');
  assert.equal(mine.data.messages.at(-1).fromTeam, true);
});

test('members only ever see their own conversation, and cannot use the team inbox', async () => {
  const k = await kojo.get('/api/messages');
  assert.equal(k.data.messages.length, 1, 'only his own welcome');
  assert.ok(!k.data.messages.some((m) => /Ama|boss/.test(m.body)));
  assert.equal((await kojo.get('/api/admin/messages')).status, 403);
  assert.equal((await kojo.get(`/api/admin/messages/${amaId}`)).status, 403);
  assert.equal((await kojo.post(`/api/admin/messages/${amaId}`, { body: 'hi' })).status, 403);
});

test('long messages are refused and unknown members are not found', async () => {
  assert.equal((await ama.post('/api/messages', { body: 'x'.repeat(2001) })).status, 400);
  assert.equal((await founder.get('/api/admin/messages/00000000-0000-4000-8000-000000000000')).status, 404);
});
