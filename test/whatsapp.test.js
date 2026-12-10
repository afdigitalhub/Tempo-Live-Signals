'use strict';

// The TEMPOFX Assistant on WhatsApp: Meta's checks, signed messages, menu buttons and answers.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const { resetDatabase, startServer } = require('./helpers');

const SECRET = 'app-secret-for-tests';
const VERIFY = 'verify-token-for-tests';

function fakeGraph() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      calls.push({ url: req.url, auth: req.headers.authorization, payload: body ? JSON.parse(body) : {} });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.out' }] }));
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

test('WhatsApp bot: Meta verification, signatures, greeting menu, buttons and answers', async () => {
  resetDatabase();
  const g = await fakeGraph();
  const app = await startServer({
    WHATSAPP_TOKEN: 'EAAtesttoken', WHATSAPP_PHONE_NUMBER_ID: '1234567890', WHATSAPP_APP_SECRET: SECRET,
    WHATSAPP_VERIFY_TOKEN: VERIFY, WHATSAPP_TEST_BASE_URL: g.url,
  });
  let n = 0;
  const deliver = (messages, { sign = true, contacts = [{ wa_id: '233241234567', profile: { name: 'Kwame Mensah' } }], phoneId = '1234567890' } = {}) => {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'w', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneId }, contacts, messages } }] }] });
    const sig = `sha256=${crypto.createHmac('sha256', sign ? SECRET : 'wrong').update(body).digest('hex')}`;
    return fetch(`${app.base}/api/whatsapp/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body });
  };
  const msg = (extra) => ({ from: '233241234567', id: `wamid.in${++n}`, timestamp: '1', ...extra });
  const sends = () => g.calls.filter((c) => c.payload.to);
  try {
    // Meta's verification check.
    const ok = await fetch(`${app.base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=12345abc`);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), '12345abc');
    assert.equal((await fetch(`${app.base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status, 403);

    // Unsigned or wrongly signed messages are refused and never answered.
    assert.equal((await deliver([msg({ type: 'text', text: { body: 'hi' } })], { sign: false })).status, 401);
    await wait(200);
    assert.equal(sends().length, 0);

    // A greeting gets the welcome with 3 buttons, greeting by first name... from the WhatsApp profile.
    assert.equal((await deliver([msg({ type: 'text', text: { body: 'Hello' } })])).status, 200);
    const welcome = await until(() => sends()[0]);
    assert.equal(welcome.auth, 'Bearer EAAtesttoken');
    assert.match(welcome.url, /\/v24\.0\/1234567890\/messages$/);
    assert.equal(welcome.payload.interactive.type, 'button');
    assert.match(welcome.payload.interactive.body.text, /^Hi Kwame Mensah, welcome to TEMPOFX/);
    assert.deepEqual(welcome.payload.interactive.action.buttons.map((b) => b.reply.id), ['plans', 'mentorship', 'vip']);

    // Tapping "Plans" shows real prices with an Open TEMPOFX button.
    await deliver([msg({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'plans', title: 'Plans' } } })]);
    const plansMsg = await until(() => sends()[1]);
    assert.equal(plansMsg.payload.interactive.type, 'cta_url');
    assert.match(plansMsg.payload.interactive.body.text, /GH₵70 a month/);

    // The same delivery repeated by Meta is answered once.
    const dup = msg({ type: 'text', text: { body: 'What is a pip?' } });
    await deliver([dup]);
    await deliver([dup]);
    const answer = await until(() => sends()[2]);
    assert.equal(answer.payload.type, 'text');
    assert.equal(answer.payload.text.body, 'Test reply to: What is a pip?');
    assert.ok(g.calls.find((c) => c.payload.status === 'read' && c.payload.typing_indicator));
    await wait(300);
    assert.equal(sends().length, 3);

    // A chart picture without words points to Analyse; messages for another number are ignored.
    await deliver([msg({ type: 'image', image: { id: 'img1' } })]);
    const pic = await until(() => sends()[3]);
    assert.match(pic.payload.interactive.body.text, /upload it in TEMPOFX/);
    await deliver([msg({ type: 'text', text: { body: 'hello' } })], { phoneId: '999' });
    await wait(300);
    assert.equal(sends().length, 4);
  } finally {
    await app.stop();
    g.server.close();
  }
});

test('WhatsApp bot: switched off without keys', async () => {
  resetDatabase();
  const app = await startServer();
  try {
    assert.equal((await fetch(`${app.base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`)).status, 403);
    assert.equal((await fetch(`${app.base}/api/whatsapp/webhook`, { method: 'POST', body: '{}' })).status, 404);
  } finally {
    await app.stop();
  }
});
