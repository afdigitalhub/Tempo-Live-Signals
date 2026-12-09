'use strict';

// Notifications: encryption matches the standard, only real push services are accepted,
// members manage their own devices, and only the founder can message everyone.

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const crypto = require('crypto');
const webpush = require('../server/lib/webpush');

const keys = webpush.generateKeys();
const { resetDatabase, startServer, client, waitForAnalysis } = require('./helpers');
const { sellReading, fakePng } = require('./fixtures');

function device() {
  const ecdh = crypto.createECDH('prime256v1');
  const pub = ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, pub, auth, keys: { p256dh: webpush.b64u(pub), auth: webpush.b64u(auth) } };
}

test('encryption matches the RFC 8291 example', () => {
  const out = webpush.encrypt('When I grow up, I want to be a watermelon',
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
    { asPrivate: webpush.fromB64u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: webpush.fromB64u('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.strictEqual(webpush.b64u(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('only real push services are accepted', () => {
  const push = require('../server/lib/push');
  assert.ok(push.allowedEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(push.allowedEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'));
  assert.ok(push.allowedEndpoint('https://web.push.apple.com/abc'));
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/x',
    'https://fcm.googleapis.com:8443/x', 'https://user:pw@fcm.googleapis.com/x', 'https://169.254.169.254/latest', 'file:///etc/passwd', 'nonsense']) {
    assert.strictEqual(push.allowedEndpoint(bad), false, bad);
  }
});

test('subscribe, receive an encrypted signed message, unsubscribe; founder-only broadcast', async () => {
  const received = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { received.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(req.url.includes('gone') ? 410 : 201); res.end(); });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  resetDatabase();
  const app = await startServer({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey });
  try {
    const founder = client(app.base);
    await founder.post('/api/auth/register', { displayName: 'Founder', email: 'founder@tempofx.test', password: 'StrongPass2026' });
    const member = client(app.base);
    const reg = await member.post('/api/auth/register', { displayName: 'Ama Mensah', email: 'ama@push.test', password: 'StrongPass2026' });
    assert.strictEqual(reg.status, 201);

    const cfg = await member.get('/api/push/config');
    assert.strictEqual(cfg.data.enabled, true);
    assert.strictEqual(cfg.data.publicKey, keys.publicKey);

    // Bad subscriptions are refused.
    const d = device();
    for (const sub of [{ endpoint: 'https://evil.com/x', keys: d.keys }, { endpoint: `${base}/a`, keys: { p256dh: 'abc', auth: d.keys.auth } }, { endpoint: `${base}/a`, keys: { p256dh: d.keys.p256dh, auth: 'short' } }]) {
      assert.strictEqual((await member.post('/api/push/subscribe', { subscription: sub })).status, 400);
    }
    // Signed-out visitors cannot subscribe.
    assert.strictEqual((await client(app.base).post('/api/push/subscribe', { subscription: { endpoint: `${base}/a`, keys: d.keys } })).status, 401);

    assert.strictEqual((await member.post('/api/push/subscribe', { subscription: { endpoint: `${base}/ama-phone`, keys: d.keys } })).status, 200);
    const t = await member.post('/api/push/test', {});
    assert.strictEqual(t.data.sent, 1);
    const msg = received.pop();
    assert.strictEqual(msg.headers['content-encoding'], 'aes128gcm');
    assert.match(msg.headers.authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
    const [jwt] = msg.headers.authorization.slice(8).split(', k=');
    const [hd, cl, sig] = jwt.split('.');
    const pub = webpush.fromB64u(keys.publicKey);
    const vk = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: webpush.b64u(pub.subarray(1, 33)), y: webpush.b64u(pub.subarray(33)) }, format: 'jwk' });
    assert.ok(crypto.verify('sha256', Buffer.from(`${hd}.${cl}`), { key: vk, dsaEncoding: 'ieee-p1363' }, webpush.fromB64u(sig)));
    assert.strictEqual(JSON.parse(webpush.fromB64u(cl).toString()).aud, base);
    const payload = JSON.parse(webpush.decrypt(msg.body, d.ecdh.getPrivateKey(), d.pub, d.auth));
    assert.strictEqual(payload.title, 'TEMPOFX notifications are on');
    assert.match(payload.body, /Ama/);
    assert.strictEqual(payload.url, '/dashboard');

    // Members cannot message everyone; the founder can.
    assert.strictEqual((await member.post('/api/admin/push/broadcast', { title: 'Hi', body: 'Hello all' })).status, 403);
    const tooShort = await founder.post('/api/admin/push/broadcast', { title: 'Hi', body: 'Hello all' });
    assert.strictEqual(tooShort.status, 400);
    const b = await founder.post('/api/admin/push/broadcast', { title: 'London is open', body: 'Check the app for the XAUUSD plan.', audience: 'all', url: '/analyse' });
    assert.strictEqual(b.status, 200);
    assert.deepStrictEqual(b.data, { devices: 1, sent: 1 });
    const news = JSON.parse(webpush.decrypt(received.pop().body, d.ecdh.getPrivateKey(), d.pub, d.auth));
    assert.strictEqual(news.title, 'London is open');
    assert.strictEqual(news.url, '/analyse');
    // A link to another website is never put in a notification.
    await founder.post('/api/admin/push/broadcast', { title: 'Odd link', body: 'Should open dashboard', url: '//evil.com' });
    assert.strictEqual(JSON.parse(webpush.decrypt(received.pop().body, d.ecdh.getPrivateKey(), d.pub, d.auth)).url, '/dashboard');
    const paidOnly = await founder.post('/api/admin/push/broadcast', { title: 'VIP only', body: 'For paying members', audience: 'paid' });
    assert.strictEqual(paidOnly.data.devices, 0);
    const freeOnly = await founder.post('/api/admin/push/broadcast', { title: 'Free members', body: 'Upgrade offer for free members', audience: 'free' });
    assert.strictEqual(freeOnly.data.devices, 1);
    received.pop();
    const stats = await founder.get('/api/admin/push');
    assert.strictEqual(stats.data.members, 1);
    assert.ok(stats.data.recent.length >= 1);

    // A finished signal and a comment on your post both reach the phone.
    app.setFixture(sellReading());
    const up = await member.upload('/api/analyses', fakePng());
    assert.strictEqual(up.status, 202, JSON.stringify(up.data));
    const done = await waitForAnalysis(member, up.data.analysis.id);
    for (let i = 0; i < 40 && !received.length; i++) await new Promise((r) => setTimeout(r, 50));
    const sigMsg = JSON.parse(webpush.decrypt(received.pop().body, d.ecdh.getPrivateKey(), d.pub, d.auth));
    assert.match(sigMsg.title, /SELL/);
    assert.strictEqual(sigMsg.url, `/analyse/${done.id}`);
    const post = await member.post('/api/community/posts', { topic: 'lessons', body: 'Waited for the candle to close before selling gold. Patience paid off today.' });
    assert.strictEqual(post.status, 201, JSON.stringify(post.data));
    await founder.post(`/api/community/posts/${post.data.post.id}/comments`, { body: 'Well traded. Discipline wins.' });
    for (let i = 0; i < 40 && !received.length; i++) await new Promise((r) => setTimeout(r, 50));
    const c = JSON.parse(webpush.decrypt(received.pop().body, d.ecdh.getPrivateKey(), d.pub, d.auth));
    assert.match(c.title, /commented on your post/);

    // About a day before a paid plan ends, one reminder (never twice for the same end date).
    const { Client } = require('pg');
    const db = new Client({ connectionString: require('./helpers').TEST_DB });
    await db.connect();
    await db.query("UPDATE users SET plan = 'pro', plan_until = now() + interval '20 hours' WHERE email = 'ama@push.test'");
    await db.end();
    // The reminder runs inside the server; trigger it through its test hook.
    const rem = await founder.post('/api/admin/push/run-reminders', {});
    assert.strictEqual(rem.data.reminded, 1);
    const remMsg = JSON.parse(webpush.decrypt(received.pop().body, d.ecdh.getPrivateKey(), d.pub, d.auth));
    assert.match(remMsg.title, /Pro plan ends tomorrow/);
    assert.strictEqual((await founder.post('/api/admin/push/run-reminders', {})).data.reminded, 0);

    // A device that the push service says is gone is removed.
    const d2 = device();
    await member.post('/api/push/subscribe', { subscription: { endpoint: `${base}/gone`, keys: d2.keys } });
    assert.strictEqual((await member.get('/api/push/config')).data.devices, 2);
    await member.post('/api/push/test', {});
    assert.strictEqual((await member.get('/api/push/config')).data.devices, 1);

    // Turning off removes the device.
    await member.post('/api/push/unsubscribe', { endpoint: `${base}/ama-phone` });
    assert.strictEqual((await member.get('/api/push/config')).data.devices, 0);
  } finally {
    await app.stop();
    srv.close();
  }
});
