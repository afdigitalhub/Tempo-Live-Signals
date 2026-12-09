'use strict';

// News Shield: members see upcoming high-impact news; the founder and admins manage the list.

const db = require('../db');
const { requireUser, requireRole } = require('../lib/router');
const { limiter } = require('../lib/security');
const { audit } = require('../lib/common');
const news = require('../lib/news');

function register(router) {
  router.get('/api/news', requireUser, async () => {
    const events = await news.upcoming(24 * 7);
    return { events, active: events.filter((e) => e.active) };
  });

  router.get('/api/admin/news', requireRole('founder', 'admin'), async () => {
    const rows = await db.many("SELECT * FROM news_events WHERE at > now() - interval '2 days' ORDER BY at LIMIT 200");
    return { events: rows.map((e) => news.publicEvent(e)), currencies: news.CURRENCIES };
  });

  router.post('/api/admin/news', requireRole('founder', 'admin'), async (ctx) => {
    limiter.hit(`news:${ctx.user.id}`, 60, 60 * 60 * 1000);
    const e = await news.createEvent(await ctx.json(), ctx.user.id);
    await audit(ctx, 'admin.news_added', { details: { title: e.title, currency: e.currency, at: e.at } });
    ctx.status = 201;
    return { event: news.publicEvent(e) };
  });

  router.delete('/api/admin/news/:id', requireRole('founder', 'admin'), async (ctx) => {
    if (!/^[0-9a-f-]{36}$/i.test(ctx.params.id)) return { ok: true };
    const e = await db.one('DELETE FROM news_events WHERE id = $1 RETURNING title, at', [ctx.params.id]);
    if (e) await audit(ctx, 'admin.news_removed', { details: { title: e.title, at: e.at } });
    return { ok: true };
  });
}

module.exports = { register };
