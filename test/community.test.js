'use strict';

// Community: posting, pictures, likes, replies, times, privacy, anti-scam rules, reports and moderation.

const test = require('node:test');
const assert = require('node:assert/strict');
const { resetDatabase, startServer, client } = require('./helpers');

const PW = 'StrongPass2026';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let srv;
let founder;
let ama;
let kojo;
let post;

test.before(async () => {
  resetDatabase();
  srv = await startServer();
  founder = client(srv.base);
  ama = client(srv.base);
  kojo = client(srv.base);
  await founder.post('/api/auth/register', { displayName: 'TEMPOFX', email: 'founder@tempofx.test', password: PW });
  await ama.post('/api/auth/register', { displayName: 'Ama Trader', email: 'ama@test.dev', password: PW });
  await kojo.post('/api/auth/register', { displayName: 'Kojo Pips', email: 'kojo@test.dev', password: PW });
});
test.after(async () => { if (srv) await srv.stop(); });

test('only signed-in members can see the community', async () => {
  assert.equal((await client(srv.base).get('/api/community/posts')).status, 401);
  const r = await ama.get('/api/community/posts');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.posts, []);
  assert.deepEqual(r.data.stats, { posts: 0, members: 0, today: 0 });
});

test('a member posts with a chart picture; everyone sees it with author, badges and time', async () => {
  const img = await ama.upload('/api/community/images', PNG, 'image/png');
  assert.equal(img.status, 201);
  const r = await ama.post('/api/community/posts', { topic: 'lessons', body: 'Waited for the H1 close before selling gold at 3769.5 - 3771.0. Patience paid.\n\nRisked 1% only.', imageId: img.data.imageId });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  post = r.data.post;
  assert.equal(post.author.name, 'Ama Trader');
  assert.ok(post.createdAt);
  const feed = (await kojo.get('/api/community/posts')).data;
  assert.equal(feed.posts.length, 1);
  assert.equal(feed.posts[0].canDelete, false, 'Kojo cannot delete a post by Ama');
  assert.equal((await kojo.raw('GET', feed.posts[0].imageUrl)).status, 200, 'post pictures are visible to members');
  assert.deepEqual(feed.stats, { posts: 1, members: 1, today: 1 });
  // A picture can only be used once, by its owner.
  assert.equal((await kojo.post('/api/community/posts', { topic: 'forex', body: 'mine now', imageId: img.data.imageId })).status, 400);
});

test('links, usernames and phone numbers are blocked for members, prices are fine', async () => {
  for (const body of ['Join my VIP t.me/fxking', 'DM 0597652414 for account management', 'Check www.getrich.com', 'Message @fxboss01']) {
    const r = await kojo.post('/api/community/posts', { topic: 'forex', body });
    assert.equal(r.status, 400, body);
  }
  assert.equal((await kojo.post('/api/community/posts', { topic: 'forex', body: 'EURUSD 1.0850 then 1.0870, gold 2650 2660 2670' })).status, 201);
  assert.equal((await kojo.post('/api/community/posts', { topic: 'nonsense', body: 'x' })).status, 400);
  assert.equal((await kojo.post('/api/community/posts', { topic: 'forex', body: '   ' })).status, 400);
  assert.equal((await founder.post('/api/community/posts', { topic: 'signals', body: 'Join our Telegram: t.me/tempofx' })).status, 201, 'the founder can share official links');
});

test('likes and replies are counted once and kept in order', async () => {
  assert.equal((await kojo.post(`/api/community/posts/${post.id}/like`, { liked: true })).data.likes, 1);
  assert.equal((await kojo.post(`/api/community/posts/${post.id}/like`, { liked: true })).data.likes, 1, 'liking twice counts once');
  assert.equal((await founder.post(`/api/community/posts/${post.id}/like`, { liked: true })).data.likes, 2);
  assert.equal((await kojo.post(`/api/community/posts/${post.id}/like`, { liked: false })).data.likes, 1);
  const c1 = await kojo.post(`/api/community/posts/${post.id}/comments`, { body: 'Great discipline!' });
  assert.equal(c1.status, 201);
  await founder.post(`/api/community/posts/${post.id}/comments`, { body: 'This is how TEMPOFX traders win.' });
  const list = (await ama.get(`/api/community/posts/${post.id}/comments`)).data.comments;
  assert.deepEqual(list.map((c) => c.author.name), ['Kojo Pips', 'TEMPOFX']);
  assert.equal(list[1].author.isFounder, true);
  assert.equal(list[1].author.isVerified, true);
  const p = (await ama.get(`/api/community/posts/${post.id}`)).data.post;
  assert.deepEqual([p.likes, p.comments, p.liked], [1, 2, false]);
  assert.equal((await ama.del(`/api/community/comments/${c1.data.comment.id}`)).status, 403, 'only the author or staff delete a reply');
  assert.equal((await kojo.del(`/api/community/comments/${c1.data.comment.id}`)).status, 200);
  assert.equal((await ama.get(`/api/community/posts/${post.id}`)).data.post.comments, 1);
});

test('topics, top sort and the pinned post', async () => {
  const lessons = (await ama.get('/api/community/posts?topic=lessons')).data.posts;
  assert.ok(lessons.every((x) => x.topic === 'lessons'));
  assert.equal((await ama.get('/api/community/posts?sort=top')).data.posts[0].id, post.id, 'the most liked post leads Top');
  assert.equal((await ama.post(`/api/community/posts/${post.id}/pin`, { pinned: true })).status, 403);
  assert.equal((await founder.post(`/api/community/posts/${post.id}/pin`, { pinned: true })).status, 200);
  const latest = (await kojo.get('/api/community/posts')).data.posts;
  assert.equal(latest[0].id, post.id);
  assert.equal(latest[0].pinned, true);
  assert.equal(latest.filter((x) => x.id === post.id).length, 1, 'a pinned post is not shown twice');
});

test('reports reach the Command Centre; the founder removes or keeps', async () => {
  const bad = (await kojo.post('/api/community/posts', { topic: 'forex', body: 'Send me money and I double it guaranteed' })).data.post;
  assert.equal((await ama.post('/api/community/report', { postId: bad.id, reason: 'scam' })).status, 200);
  assert.equal((await ama.post('/api/community/report', { postId: bad.id, reason: 'scam' })).status, 200, 'reporting twice is harmless');
  assert.equal((await ama.get('/api/admin/community/reports')).status, 403);
  const reps = (await founder.get('/api/admin/community/reports')).data.reports;
  assert.equal(reps.length, 1);
  assert.deepEqual([reps[0].kind, reps[0].reports, reps[0].reasons], ['post', 1, ['scam']]);
  assert.equal((await founder.get('/api/admin/overview')).data.counts.communityReports, 1);
  assert.equal((await founder.del(`/api/community/posts/${bad.id}`)).status, 200);
  assert.equal((await founder.get('/api/admin/community/reports')).data.reports.length, 0);
  assert.equal((await ama.get(`/api/community/posts/${bad.id}`)).status, 404);
  assert.equal((await ama.del(`/api/community/posts/${post.id}`)).status, 200, 'members delete their own posts');
  assert.equal((await kojo.get('/api/community/posts')).data.posts.some((x) => x.id === post.id), false);
});
