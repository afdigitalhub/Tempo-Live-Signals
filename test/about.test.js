'use strict';

// About page: readable without an account; only the founder can edit it; only the founder's photo is public.

const test = require('node:test');
const assert = require('node:assert/strict');
const { resetDatabase, startServer, client } = require('./helpers');

const PW = 'StrongPass2026';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let srv;
let founder;
let member;

test.before(async () => {
  resetDatabase();
  srv = await startServer();
  founder = client(srv.base);
  member = client(srv.base);
  await founder.post('/api/auth/register', { displayName: 'TEMPOFX', email: 'founder@tempofx.test', password: PW });
  await member.post('/api/auth/register', { displayName: 'Ama Trader', email: 'ama@test.dev', password: PW });
});
test.after(async () => { if (srv) await srv.stop(); });

test('anyone can read the About page, with the founder story and roles', async () => {
  const r = await client(srv.base).get('/api/public/about');
  assert.equal(r.status, 200);
  assert.equal(r.data.about.name, 'Adonle Fameye');
  assert.match(r.data.about.roles, /Forex trader.*Web and app developer.*Affiliate marketer.*Author/);
  assert.equal(r.data.photoUrl, null, 'no photo until the founder adds one');
  assert.equal((await client(srv.base).get('/api/public/founder-photo')).status, 404);
});

test('the founder photo is public; other photos stay private', async () => {
  const up = await founder.upload('/api/profile/avatar', PNG, 'image/png');
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const r = await client(srv.base).get('/api/public/about');
  assert.match(r.data.photoUrl, /^\/api\/public\/founder-photo\?v=/);
  const img = await client(srv.base).raw('GET', '/api/public/founder-photo');
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  const memberPhoto = (await member.upload('/api/profile/avatar', PNG, 'image/png')).data.user.avatarUrl;
  assert.equal((await client(srv.base).get(memberPhoto)).status, 401, 'member photos need sign-in');
});

test('only the founder edits the About page, and bad links are refused', async () => {
  assert.equal((await member.put('/api/admin/about', { name: 'Hacker' })).status, 403);
  assert.equal((await client(srv.base).put('/api/admin/about', { name: 'Hacker' })).status, 401);
  const ok = await founder.put('/api/admin/about', { headline: 'Trade with a plan.', telegram: 'https://t.me/tempofx', whatsapp: '+233 59 765 2414' });
  assert.equal(ok.status, 200);
  const a = (await client(srv.base).get('/api/public/about')).data.about;
  assert.deepEqual([a.headline, a.telegram, a.whatsapp, a.name], ['Trade with a plan.', 'https://t.me/tempofx', '233597652414', 'Adonle Fameye']);
  assert.equal((await founder.put('/api/admin/about', { telegram: 'javascript:alert(1)' })).status, 400);
  assert.equal((await founder.put('/api/admin/about', { instagram: 'https://evil.example/x' })).status, 400);
  assert.equal((await founder.put('/api/admin/about', { name: '' })).status, 400);
});
