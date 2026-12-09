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

test('verification happens inside the app: pay, submit, founder approves or declines', async () => {
  // Closed until the founder sets where payments go.
  const start = (await member.get('/api/verification')).data;
  assert.deepEqual({ price: start.price, currency: start.currency, payTo: start.payTo, request: start.request }, { price: 120, currency: 'GHS', payTo: { number: '', name: '' }, request: null });
  assert.equal((await member.post('/api/verification/request', { payerName: 'Ama Mensah', paymentRef: '54123456789' })).status, 400);

  assert.equal((await founder.put('/api/admin/config', { verification_pay_number: 'call me' })).status, 400);
  assert.equal((await founder.put('/api/admin/config', { verification_currency: 'BTC' })).status, 400);
  assert.equal((await member.put('/api/admin/config', { verification_price: 1 })).status, 403);
  assert.equal((await founder.put('/api/admin/config', { verification_pay_number: '024 123 4567', verification_pay_name: 'TEMPOFX Ltd' })).status, 200);
  assert.deepEqual((await member.get('/api/verification')).data.payTo, { number: '0241234567', name: 'TEMPOFX Ltd' });

  const missing = await member.post('/api/verification/request', { payerName: '', paymentRef: '' });
  assert.equal(missing.status, 400);
  assert.ok(missing.data.error.details.fields.paymentRef && missing.data.error.details.fields.payerName);

  const sent = await member.post('/api/verification/request', { payerName: 'Ama Mensah', paymentRef: '54123456789' });
  assert.equal(sent.status, 200);
  assert.equal(sent.data.request.status, 'pending');
  assert.equal((await member.post('/api/verification/request', { payerName: 'Ama Mensah', paymentRef: '54123456789' })).status, 400, 'one request at a time');
  assert.equal((await member.get('/api/admin/verification-requests')).status, 403, 'members cannot see requests');
  assert.equal((await founder.get('/api/admin/overview')).data.counts.pendingVerifications, 1);

  const list = (await founder.get('/api/admin/verification-requests')).data.requests;
  assert.equal(list.length, 1);
  assert.equal(list[0].paymentRef, '54123456789');
  assert.equal(list[0].user.email, 'ama@test.dev');
  assert.equal(list[0].amount, 120);

  // Decline first: the member sees why and can send again.
  assert.equal((await founder.post(`/api/admin/verification-requests/${list[0].id}`, { decision: 'decline', note: 'Payment not found.' })).status, 200);
  const declined = (await member.get('/api/verification')).data.request;
  assert.equal(declined.status, 'declined');
  assert.equal(declined.note, 'Payment not found.');
  assert.equal((await founder.post(`/api/admin/verification-requests/${list[0].id}`, { decision: 'approve' })).status, 404, 'a handled request cannot be handled again');

  await member.post('/api/verification/request', { payerName: 'Ama Mensah', paymentRef: '54123456790' });
  const again = (await founder.get('/api/admin/verification-requests')).data.requests[0];
  assert.equal((await founder.post(`/api/admin/verification-requests/${again.id}`, { decision: 'maybe' })).status, 400);
  assert.equal((await founder.post(`/api/admin/verification-requests/${again.id}`, { decision: 'approve' })).status, 200);
  const me = (await member.get('/api/auth/me')).data.user;
  assert.equal(me.isVerified, true, 'approval gives the blue check');
  assert.equal(me.isFounder, false);
  assert.equal((await member.post('/api/verification/request', { payerName: 'Ama', paymentRef: '99999999' })).status, 400, 'already verified');
  assert.equal((await founder.get('/api/admin/verification-requests?status=approved')).data.requests.length, 1);
  const log = (await founder.get('/api/admin/audit')).data.entries.map((e) => e.action);
  assert.ok(log.includes('verification.requested') && log.includes('admin.verification_declined'));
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

test('every member sees the founder with the blue check and online status, and profile photos', async () => {
  await founder.get('/api/presence');
  const f = (await member.get('/api/founder')).data.founder;
  assert.equal(f.displayName, 'TEMPOFX');
  assert.equal(f.isVerified, true);
  assert.equal(f.online, true);
  assert.equal(f.email, undefined, 'the founder\'s email is never shared');
  // Profile photos are visible to members; other files stay private.
  const { fakePng } = require('./fixtures');
  const up = await founder.upload('/api/profile/avatar', fakePng());
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const photo = (await member.get('/api/founder')).data.founder.avatarUrl;
  assert.ok(photo);
  assert.equal((await member.raw('GET', photo)).status, 200, 'members can see the founder\'s photo');
  assert.equal((await client(srv.base).raw('GET', photo)).status, 401, 'signed-out visitors cannot');
});

test('the assistant answers members and checks its input', async () => {
  const ok = await member.post('/api/assistant', { messages: [{ role: 'user', text: 'What does WAIT mean?' }] });
  assert.equal(ok.status, 200);
  assert.match(ok.data.reply, /What does WAIT mean\?/);
  const convo = await member.post('/api/assistant', { messages: [{ role: 'assistant', text: 'Hi' }, { role: 'user', text: 'Thanks' }] });
  assert.equal(convo.status, 200, 'a greeting from the assistant first is fine');
  assert.equal((await member.post('/api/assistant', { messages: [] })).status, 400);
  assert.equal((await member.post('/api/assistant', { messages: [{ role: 'user', text: '   ' }] })).status, 400);
  assert.equal((await member.post('/api/assistant', { messages: [{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }] })).status, 400);
  assert.equal((await client(srv.base).post('/api/assistant', { messages: [{ role: 'user', text: 'hi' }] })).status, 401);
});

test('forgot password without email: the request reaches the Command Centre and the link works', async () => {
  const visitor = client(srv.base);
  const same = await visitor.post('/api/auth/forgot', { email: 'nobody@test.dev' });
  const real = await visitor.post('/api/auth/forgot', { email: 'ama@test.dev' });
  assert.deepEqual(same.data, real.data, 'the answer never reveals whether an account exists');
  await visitor.post('/api/auth/forgot', { email: 'ama@test.dev' });
  assert.equal((await member.get('/api/admin/password-help')).status, 403, 'members cannot see requests');
  const list = (await founder.get('/api/admin/password-help')).data.requests;
  assert.equal(list.length, 1, 'asking twice makes one request');
  assert.equal(list[0].user.email, 'ama@test.dev');
  assert.equal((await founder.get('/api/admin/overview')).data.counts.passwordHelp, 1);
  const made = await founder.post(`/api/admin/password-help/${list[0].id}/link`);
  assert.equal(made.status, 200);
  assert.equal(made.data.email, 'ama@test.dev');
  const token = made.data.link.split('#token=')[1];
  assert.equal((await visitor.post('/api/auth/reset', { token, password: 'BrandNewPass2027' })).status, 200);
  assert.equal((await client(srv.base).post('/api/auth/login', { email: 'ama@test.dev', password: 'BrandNewPass2027' })).status, 200, 'the new password works');
  assert.equal((await founder.post(`/api/admin/password-help/${list[0].id}/link`)).status, 404, 'a request is handled once');
  assert.equal((await founder.get('/api/admin/password-help')).data.requests.length, 0);
});
