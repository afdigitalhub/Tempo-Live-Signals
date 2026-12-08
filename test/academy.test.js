'use strict';

// Academy: lesson content is complete and consistent, and progress is private to each member.

const test = require('node:test');
const assert = require('node:assert/strict');
const { resetDatabase, startServer, client } = require('./helpers');

test('every lesson is complete: unique ids, real diagrams, valid quiz answers', async () => {
  const { MODULES, LESSONS } = await import('../public/js/academy/lessons.js');
  const { FIGS } = await import('../public/js/academy/figures.js');
  assert.equal(MODULES.length, 6);
  const ids = LESSONS.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length, 'lesson ids are unique');
  for (const l of LESSONS) {
    assert.match(l.id, /^[a-z0-9-]{2,60}$/);
    assert.ok(l.minutes > 0 && l.blocks.length > 0, l.id);
    for (const b of l.blocks) {
      if (b.fig) {
        assert.ok(FIGS[b.fig], `${l.id}: figure ${b.fig} exists`);
        const svg = FIGS[b.fig]();
        assert.match(svg, /^<svg[\s\S]*<\/svg>$/);
        assert.doesNotMatch(svg, /NaN|style=/, `${l.id}: ${b.fig} draws cleanly without inline styles`);
      }
      if (b.quiz) for (const q of b.quiz) {
        assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length, `${l.id}: answer in range`);
        assert.ok(q.why, `${l.id}: every question explains its answer`);
      }
    }
  }
});

let srv;
test.before(async () => { resetDatabase(); srv = await startServer(); });
test.after(async () => { if (srv) await srv.stop(); });

test('progress is saved per member and can be undone', async () => {
  const a = client(srv.base);
  const b = client(srv.base);
  await a.post('/api/auth/register', { displayName: 'Ama', email: 'ama@test.dev', password: 'StrongPass2026' });
  await b.post('/api/auth/register', { displayName: 'Kofi', email: 'kofi@test.dev', password: 'StrongPass2026' });
  assert.deepEqual((await a.get('/api/academy/progress')).data.completed, []);
  assert.equal((await a.post('/api/academy/progress/engulfing', { done: true })).data.completedCount, 1);
  assert.equal((await a.post('/api/academy/progress/engulfing', { done: true })).data.completedCount, 1, 'marking twice counts once');
  await a.post('/api/academy/progress/doji', {});
  assert.deepEqual((await a.get('/api/academy/progress')).data.completed, ['engulfing', 'doji']);
  assert.deepEqual((await b.get('/api/academy/progress')).data.completed, [], 'another member sees only their own progress');
  await a.post('/api/academy/progress/doji', { done: false });
  assert.deepEqual((await a.get('/api/academy/progress')).data.completed, ['engulfing']);
  assert.equal((await a.post('/api/academy/progress/Bad_Id!', {})).status, 400);
  assert.equal((await client(srv.base).get('/api/academy/progress')).status, 401, 'signed-out visitors cannot read progress');
});
