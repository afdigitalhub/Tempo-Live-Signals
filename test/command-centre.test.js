'use strict';

// Command centre: online status, paid verification (founder only), verification settings,
// and the sign-up tour video served with byte ranges.

const test = require('node:test');
const assert = require('node:assert/strict');
const { resetDatabase, startServer, client } = require('./helpers');

const PW = 'StrongPass2026';
let srv;
let founder;
let member;
let memberId;

test.before(async () => {
  resetDatabase();
  srv = await startServer();
  founder = client(srv.base);
  member = client(srv.base);
  await founder.post('/api/auth/register', { displayName: 'TEMPOFX', email: 'founder@tempofx.test', password: PW });
  memberId = (await member.post('/api/auth/register', { displayName: 'Ama Trader', email: 'ama@test.dev', password: PW })).data.user.id;
});
test.after(async () => { if (srv) await srv.stop(); });

test('a member who is using the app shows as online', async () => {
  assert.equal((await member.get('/api/presence')).status, 200);
  assert.equal((await client(srv.base).get('/api/presence')).status, 401);
  const online = (await founder.get('/api/admin/users?filter=online')).data.users;
  const ama = online.find((u) => u.id === memberId);
  assert.ok(ama && ama.online, 'Ama appears in the online list');
  assert.ok((await founder.get('/api/admin/overview')).data.counts.onlineNow >= 2);
  assert.equal((await founder.get('/api/admin/users?filter=nonsense')).status, 400);
});

test('only the founder can give or remove the blue check', async () => {
  assert.equal((await member.post(`/api/admin/users/${memberId}/verify`, { verified: true })).status, 403, 'members cannot verify themselves');
  assert.equal((await member.get('/api/auth/me')).data.user.isVerified, false);

  const ok = await founder.post(`/api/admin/users/${memberId}/verify`, { verified: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.isVerified, true);
  assert.ok(ok.data.user.verifiedAt);
  assert.equal((await member.get('/api/auth/me')).data.user.isVerified, true, 'the member now has the blue check');
  assert.equal((await member.get('/api/auth/me')).data.user.isFounder, false, 'verification never makes anyone founder');
  assert.equal((await founder.get('/api/admin/users?filter=verified')).data.users.some((u) => u.id === memberId), true);

  // An admin cannot verify people: only the founder can.
  const kofi = client(srv.base);
  const kofiId = (await kofi.post('/api/auth/register', { displayName: 'Kofi Admin', email: 'kofi@test.dev', password: PW })).data.user.id;
  await founder.post(`/api/admin/users/${kofiId}/role`, { role: 'admin' });
  assert.equal((await kofi.post(`/api/admin/users/${memberId}/verify`, { verified: false })).status, 403);

  const me = (await founder.get('/api/auth/me')).data.user;
  assert.equal((await founder.post(`/api/admin/users/${me.id}/verify`, { verified: false })).status, 403, 'the founder is always verified');
  assert.equal((await founder.post(`/api/admin/users/${memberId}/verify`, { verified: 'yes' })).status, 400);

  await founder.post(`/api/admin/users/${memberId}/verify`, { verified: false });
  assert.equal((await member.get('/api/auth/me')).data.user.isVerified, false);
  const log = (await founder.get('/api/admin/audit')).data.entries.map((e) => e.action);
  assert.ok(log.includes('admin.user_verified') && log.includes('admin.user_unverified'), 'verification is recorded in the audit log');
});

test('members see the verification price in the founder\'s currency and WhatsApp link', async () => {
  assert.deepEqual((await member.get('/api/verification')).data, { price: 120, currency: 'GHS', whatsapp: '' });
  assert.equal((await founder.put('/api/admin/config', { verification_whatsapp: 'call me' })).status, 400);
  assert.equal((await founder.put('/api/admin/config', { verification_currency: 'BTC' })).status, 400);
  assert.equal((await member.put('/api/admin/config', { verification_price: 1 })).status, 403);
  const r = await founder.put('/api/admin/config', { verification_whatsapp: '+233 24 123 4567', verification_price: 10, verification_currency: 'USD' });
  assert.equal(r.status, 200);
  assert.deepEqual((await member.get('/api/verification')).data, { price: 10, currency: 'USD', whatsapp: '+233241234567' });
});

test('the tour video is served in pieces so phones can play it', async () => {
  const full = await fetch(`${srv.base}/media/tempofx-intro.mp4`, { method: 'HEAD' });
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-type'), 'video/mp4');
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  const part = await fetch(`${srv.base}/media/tempofx-intro.mp4`, { headers: { Range: 'bytes=0-99' } });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
  assert.match(part.headers.get('content-range'), /^bytes 0-99\/\d+$/);
  const bad = await fetch(`${srv.base}/media/tempofx-intro.mp4`, { headers: { Range: 'bytes=999999999-' } });
  assert.equal(bad.status, 416);
});
