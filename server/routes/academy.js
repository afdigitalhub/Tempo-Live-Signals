'use strict';

// Academy progress: which lessons a member has finished. The lessons themselves are static pages.

const db = require('../db');
const { bad } = require('../lib/http');
const { requireUser } = require('../lib/router');

const LESSON_RE = /^[a-z0-9-]{2,60}$/;

function register(router) {
  router.get('/api/academy/progress', requireUser, async (ctx) => {
    const rows = await db.many('SELECT lesson_id, completed_at FROM academy_progress WHERE user_id = $1 ORDER BY completed_at', [ctx.user.id]);
    return { completed: rows.map((r) => r.lesson_id) };
  });

  router.post('/api/academy/progress/:lesson', requireUser, async (ctx) => {
    const lesson = ctx.params.lesson;
    if (!LESSON_RE.test(lesson)) throw bad('Unknown lesson.');
    const body = await ctx.json();
    if (body.done === false) {
      await db.query('DELETE FROM academy_progress WHERE user_id = $1 AND lesson_id = $2', [ctx.user.id, lesson]);
    } else {
      await db.query('INSERT INTO academy_progress (user_id, lesson_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [ctx.user.id, lesson]);
    }
    const count = await db.one('SELECT count(*)::int AS n FROM academy_progress WHERE user_id = $1', [ctx.user.id]);
    return { ok: true, completedCount: count.n };
  });
}

module.exports = { register };
