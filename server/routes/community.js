'use strict';

// Community: members share ideas about forex trading, TEMPOFX signals, lessons that helped them, and questions.
// Every signed-in member can read, post, like and comment. The founder and admins pin and remove posts,
// and handle reports. Links and phone numbers are kept out of members' posts to protect people from scams.

const db = require('../db');
const { bad, notFound, forbidden, HttpError } = require('../lib/http');
const { requireUser, requireRole } = require('../lib/router');
const { limiter } = require('../lib/security');
const { audit, UUID_RE } = require('../lib/common');
const { storeImage } = require('./profile');
const plans = require('../lib/plans');
const push = require('../lib/push');

const TOPICS = ['forex', 'signals', 'lessons', 'questions'];
// Pairs a trade idea can be about (the Markets pairs).
const IDEA_PAIRS = ['XAUUSD', 'XAGUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'NZDUSD', 'USDCAD', 'EURJPY', 'GBPJPY', 'EURGBP', 'AUDJPY',
  'US30', 'NAS100', 'SPX500', 'GER40', 'UK100', 'USOIL', 'UKOIL', 'BTCUSD', 'ETHUSD', 'SOLUSD'];
const OUTCOMES = ['tp', 'sl', 'be'];
const REASONS = ['scam', 'spam', 'abuse', 'other'];
const PAGE = 15;
const isStaff = (u) => u.role === 'founder' || u.role === 'admin';

// Contact details and links in members' posts are the usual start of trading scams ("DM me to manage your account").
const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|me|ly|gh|co|app|xyz|link|site|online)\b|t\.me\/|wa\.me\/|@[a-z0-9_]{4,}\b)/i;
// A phone number: 9 to 13 digits in one run. Price levels ("2650 2660 2670", "1.0850") are not phone numbers.
function hasPhone(text) {
  const runs = text.match(/\+?\d[\d\s()-]{7,}\d/g) || [];
  return runs.some((run) => {
    const groups = run.split(/[\s()+-]+/).filter(Boolean);
    const digits = groups.join('').length;
    return digits >= 9 && digits <= 13 && !(groups.length > 1 && groups.every((g) => g.length === 4));
  });
}

function cleanText(v, max, what) {
  if (typeof v !== 'string') throw bad(`Write your ${what} first.`);
  const s = v.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!s) throw bad(`Write your ${what} first.`);
  if (s.length > max) throw bad(`Keep your ${what} under ${max} characters.`);
  return s;
}

function guard(user, text) {
  if (isStaff(user)) return;
  if (LINK_RE.test(text) || hasPhone(text)) {
    throw bad('To protect members from scams, links, usernames and phone numbers are not allowed in the community.');
  }
}

function author(r) {
  const u = { role: r.a_role, is_verified: r.a_verified, plan: r.a_plan, plan_until: r.a_plan_until };
  const p = plans.planOf(u);
  return {
    id: r.user_id,
    name: r.a_name,
    avatarUrl: r.a_avatar ? `/api/files/${r.a_avatar}` : null,
    isFounder: r.a_role === 'founder',
    isAdmin: r.a_role === 'admin',
    isVerified: plans.hasBlueCheck(u),
    plan: p.unlimited ? null : p.id,
  };
}

const POST_SELECT = `
  SELECT p.*, u.display_name AS a_name, u.avatar_file_id AS a_avatar, u.role AS a_role, u.is_verified AS a_verified,
         u.plan AS a_plan, u.plan_until AS a_plan_until,
         EXISTS (SELECT 1 FROM community_likes l WHERE l.post_id = p.id AND l.user_id = $1) AS liked
    FROM community_posts p JOIN users u ON u.id = p.user_id`;

function publicPost(r, me) {
  return {
    id: r.id,
    topic: r.topic,
    body: r.body,
    imageUrl: r.image_file_id ? `/api/files/${r.image_file_id}` : null,
    pinned: r.pinned,
    likes: r.like_count,
    comments: r.comment_count,
    liked: Boolean(r.liked),
    createdAt: r.created_at,
    editedAt: r.edited_at,
    idea: r.idea_direction ? { pair: r.idea_pair, direction: r.idea_direction, outcome: r.idea_outcome || null } : null,
    canMarkResult: Boolean(r.idea_direction) && r.user_id === me.id,
    author: author(r),
    canDelete: r.user_id === me.id || isStaff(me),
    canPin: isStaff(me),
  };
}

async function livePost(id) {
  if (!UUID_RE.test(id)) throw notFound('Post not found.');
  const p = await db.one('SELECT * FROM community_posts WHERE id = $1 AND deleted_at IS NULL', [id]);
  if (!p) throw notFound('This post was removed or does not exist.');
  return p;
}

function register(router) {
  router.get('/api/community/posts', requireUser, async (ctx) => {
    const topic = ctx.query.get('topic') || '';
    const ideas = ctx.query.get('ideas') === '1';
    const sort = ctx.query.get('sort') === 'top' ? 'top' : 'latest';
    const before = ctx.query.get('before') || '';
    if (topic && !TOPICS.includes(topic)) throw bad('Unknown topic.');
    if (before && Number.isNaN(Date.parse(before))) throw bad('Bad page.');
    let rows;
    if (sort === 'top') {
      const offset = Math.max(0, Math.min(500, Number(ctx.query.get('offset')) || 0));
      rows = await db.many(
        `${POST_SELECT} WHERE p.deleted_at IS NULL AND ($2 = '' OR p.topic = $2) AND (NOT $4 OR p.idea_direction IS NOT NULL) AND p.created_at > now() - interval '30 days'
          ORDER BY (p.like_count * 2 + p.comment_count) DESC, p.created_at DESC LIMIT ${PAGE + 1} OFFSET $3`,
        [ctx.user.id, topic, offset, ideas]);
    } else {
      rows = await db.many(
        `${POST_SELECT} WHERE p.deleted_at IS NULL AND ($2 = '' OR p.topic = $2) AND ($3 = '' OR p.created_at < $3::timestamptz)
          AND (NOT $4 OR p.idea_direction IS NOT NULL) AND ($3 <> '' OR $4 OR NOT p.pinned)
          ORDER BY p.created_at DESC LIMIT ${PAGE + 1}`,
        [ctx.user.id, topic, before, ideas]);
    }
    const more = rows.length > PAGE;
    rows = rows.slice(0, PAGE);
    // Pinned posts lead the first page of the latest feed.
    let pinned = [];
    if (sort === 'latest' && !before && !ideas) {
      pinned = await db.many(`${POST_SELECT} WHERE p.deleted_at IS NULL AND p.pinned AND ($2 = '' OR p.topic = $2) ORDER BY p.created_at DESC LIMIT 3`, [ctx.user.id, topic]);
    }
    const stats = await db.one(`SELECT
        (SELECT count(*) FROM community_posts WHERE deleted_at IS NULL)::int AS posts,
        (SELECT count(DISTINCT user_id) FROM community_posts WHERE deleted_at IS NULL)::int AS members,
        (SELECT count(*) FROM community_posts WHERE deleted_at IS NULL AND created_at > now() - interval '24 hours')::int AS today`);
    return {
      posts: [...pinned, ...rows].map((r) => publicPost(r, ctx.user)),
      more,
      next: more ? (sort === 'top' ? String((Number(ctx.query.get('offset')) || 0) + PAGE) : rows[rows.length - 1].created_at) : null,
      stats,
    };
  });

  router.get('/api/community/posts/:id', requireUser, async (ctx) => {
    await livePost(ctx.params.id);
    const r = await db.one(`${POST_SELECT} WHERE p.id = $2`, [ctx.user.id, ctx.params.id]);
    return { post: publicPost(r, ctx.user) };
  });

  // A chart screenshot for a post. It becomes visible to members only once it is attached to a post.
  router.post('/api/community/images', requireUser, async (ctx) => {
    limiter.hit(`community-img:${ctx.user.id}`, 20, 24 * 60 * 60 * 1000);
    const f = await storeImage(ctx, 'post');
    ctx.status = 201;
    return { imageId: f.id };
  });

  router.post('/api/community/posts', requireUser, async (ctx) => {
    const body = await ctx.json();
    if (!body.idea && !TOPICS.includes(body.topic)) throw bad('Choose a topic for your post.');
    const text = cleanText(body.body, 2000, 'post');
    guard(ctx.user, text);
    let imageId = null;
    if (body.imageId) {
      if (!UUID_RE.test(body.imageId)) throw bad('That image could not be found.');
      const f = await db.one(
        `SELECT id FROM files WHERE id = $1 AND owner_id = $2 AND purpose = 'post'
           AND NOT EXISTS (SELECT 1 FROM community_posts WHERE image_file_id = files.id)`, [body.imageId, ctx.user.id]);
      if (!f) throw bad('That image could not be used. Please add it again.');
      imageId = f.id;
    }
    let idea = null;
    if (body.idea) {
      const pair = String(body.idea.pair || '').toUpperCase();
      const direction = String(body.idea.direction || '').toUpperCase();
      if (!IDEA_PAIRS.includes(pair)) throw bad('Choose the pair for your trade idea.');
      if (!['BUY', 'SELL'].includes(direction)) throw bad('Choose BUY or SELL for your trade idea.');
      idea = { pair, direction };
    }
    limiter.hit(`community-post:${ctx.user.id}`, isStaff(ctx.user) ? 100 : 10, 24 * 60 * 60 * 1000);
    const p = await db.one(
      'INSERT INTO community_posts (user_id, topic, body, image_file_id, idea_pair, idea_direction) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [ctx.user.id, idea ? 'signals' : body.topic, text, imageId, idea ? idea.pair : null, idea ? idea.direction : null]);
    await audit(ctx, 'community.posted', { targetType: 'post', targetId: p.id });
    const r = await db.one(`${POST_SELECT} WHERE p.id = $2`, [ctx.user.id, p.id]);
    ctx.status = 201;
    return { post: publicPost(r, ctx.user) };
  });

  // The author of a trade idea marks how it ended: target hit, stop loss hit, or break-even.
  router.post('/api/community/posts/:id/result', requireUser, async (ctx) => {
    const p = await livePost(ctx.params.id);
    if (!p.idea_direction) throw bad('Only trade ideas have a result.');
    if (p.user_id !== ctx.user.id) throw forbidden('Only the member who shared this idea can mark its result.');
    const outcome = (await ctx.json()).outcome;
    if (!(outcome === null || OUTCOMES.includes(outcome))) throw bad('Choose TP, SL or break-even.');
    await db.query('UPDATE community_posts SET idea_outcome = $2 WHERE id = $1', [p.id, outcome]);
    const r = await db.one(`${POST_SELECT} WHERE p.id = $2`, [ctx.user.id, p.id]);
    return { post: publicPost(r, ctx.user) };
  });

  router.delete('/api/community/posts/:id', requireUser, async (ctx) => {
    const p = await livePost(ctx.params.id);
    if (p.user_id !== ctx.user.id && !isStaff(ctx.user)) throw forbidden('You can only delete your own posts.');
    await db.query('UPDATE community_posts SET deleted_at = now(), deleted_by = $2, pinned = false WHERE id = $1', [p.id, ctx.user.id]);
    await db.query("UPDATE community_reports SET handled_at = now(), handled_by = $2 WHERE post_id = $1 AND handled_at IS NULL", [p.id, ctx.user.id]);
    await audit(ctx, p.user_id === ctx.user.id ? 'community.post_deleted' : 'admin.community_post_removed', { targetType: 'post', targetId: p.id });
    return { ok: true };
  });

  router.post('/api/community/posts/:id/like', requireUser, async (ctx) => {
    const p = await livePost(ctx.params.id);
    const body = await ctx.json();
    if (typeof body.liked !== 'boolean') throw bad('liked must be true or false.');
    limiter.hit(`community-like:${ctx.user.id}`, 400, 60 * 60 * 1000);
    const count = await db.tx(async (c) => {
      const changed = body.liked
        ? (await c.query('INSERT INTO community_likes (post_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [p.id, ctx.user.id])).rowCount
        : -(await c.query('DELETE FROM community_likes WHERE post_id = $1 AND user_id = $2', [p.id, ctx.user.id])).rowCount;
      const r = await c.query('UPDATE community_posts SET like_count = GREATEST(0, like_count + $2) WHERE id = $1 RETURNING like_count', [p.id, changed]);
      return r.rows[0].like_count;
    });
    return { liked: body.liked, likes: count };
  });

  router.post('/api/community/posts/:id/pin', requireRole('founder', 'admin'), async (ctx) => {
    const p = await livePost(ctx.params.id);
    const body = await ctx.json();
    if (typeof body.pinned !== 'boolean') throw bad('pinned must be true or false.');
    await db.query('UPDATE community_posts SET pinned = $2 WHERE id = $1', [p.id, body.pinned]);
    await audit(ctx, body.pinned ? 'admin.community_post_pinned' : 'admin.community_post_unpinned', { targetType: 'post', targetId: p.id });
    return { pinned: body.pinned };
  });

  router.get('/api/community/posts/:id/comments', requireUser, async (ctx) => {
    const p = await livePost(ctx.params.id);
    const rows = await db.many(
      `SELECT c.*, u.display_name AS a_name, u.avatar_file_id AS a_avatar, u.role AS a_role, u.is_verified AS a_verified,
              u.plan AS a_plan, u.plan_until AS a_plan_until
         FROM community_comments c JOIN users u ON u.id = c.user_id
        WHERE c.post_id = $1 AND c.deleted_at IS NULL ORDER BY c.created_at ASC LIMIT 200`, [p.id]);
    return { comments: rows.map((r) => ({ id: r.id, body: r.body, createdAt: r.created_at, author: author(r), canDelete: r.user_id === ctx.user.id || isStaff(ctx.user) })) };
  });

  router.post('/api/community/posts/:id/comments', requireUser, async (ctx) => {
    const p = await livePost(ctx.params.id);
    const body = await ctx.json();
    const text = cleanText(body.body, 1000, 'comment');
    guard(ctx.user, text);
    limiter.hit(`community-comment:${ctx.user.id}`, isStaff(ctx.user) ? 500 : 40, 60 * 60 * 1000);
    const c = await db.tx(async (t) => {
      const row = (await t.query('INSERT INTO community_comments (post_id, user_id, body) VALUES ($1,$2,$3) RETURNING id, created_at', [p.id, ctx.user.id, text])).rows[0];
      await t.query('UPDATE community_posts SET comment_count = comment_count + 1 WHERE id = $1', [p.id]);
      return row;
    });
    const r = await db.one(
      `SELECT c.*, u.display_name AS a_name, u.avatar_file_id AS a_avatar, u.role AS a_role, u.is_verified AS a_verified, u.plan AS a_plan, u.plan_until AS a_plan_until
         FROM community_comments c JOIN users u ON u.id = c.user_id WHERE c.id = $1`, [c.id]);
    if (p.user_id !== ctx.user.id) {
      const who = String(ctx.user.display_name || 'A member').trim().split(/\s+/)[0];
      push.notify(p.user_id, { title: `${who} commented on your post`, body: text, url: `/community/${p.id}`, tag: `post-${p.id}` });
    }
    ctx.status = 201;
    return { comment: { id: r.id, body: r.body, createdAt: r.created_at, author: author(r), canDelete: true } };
  });

  router.delete('/api/community/comments/:id', requireUser, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound('Comment not found.');
    const c = await db.one('SELECT * FROM community_comments WHERE id = $1 AND deleted_at IS NULL', [ctx.params.id]);
    if (!c) throw notFound('Comment not found.');
    if (c.user_id !== ctx.user.id && !isStaff(ctx.user)) throw forbidden('You can only delete your own comments.');
    await db.tx(async (t) => {
      await t.query('UPDATE community_comments SET deleted_at = now(), deleted_by = $2 WHERE id = $1', [c.id, ctx.user.id]);
      await t.query('UPDATE community_posts SET comment_count = GREATEST(0, comment_count - 1) WHERE id = $1', [c.post_id]);
      await t.query('UPDATE community_reports SET handled_at = now(), handled_by = $2 WHERE comment_id = $1 AND handled_at IS NULL', [c.id, ctx.user.id]);
    });
    return { ok: true };
  });

  router.post('/api/community/report', requireUser, async (ctx) => {
    const body = await ctx.json();
    if (!REASONS.includes(body.reason)) throw bad('Choose a reason.');
    limiter.hit(`community-report:${ctx.user.id}`, 30, 24 * 60 * 60 * 1000);
    if (body.postId) {
      const p = await livePost(body.postId);
      await db.query('INSERT INTO community_reports (post_id, user_id, reason) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [p.id, ctx.user.id, body.reason]);
    } else if (body.commentId && UUID_RE.test(body.commentId)) {
      const c = await db.one('SELECT id FROM community_comments WHERE id = $1 AND deleted_at IS NULL', [body.commentId]);
      if (!c) throw notFound('Comment not found.');
      await db.query('INSERT INTO community_reports (comment_id, user_id, reason) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [c.id, ctx.user.id, body.reason]);
    } else throw bad('Nothing to report.');
    return { ok: true };
  });

  // Command Centre: reported posts and comments, newest first.
  router.get('/api/admin/community/reports', requireRole('founder', 'admin'), async () => {
    const rows = await db.many(
      `SELECT r.post_id, r.comment_id, min(r.created_at) AS first_at, count(*)::int AS reports, array_agg(DISTINCT r.reason) AS reasons,
              coalesce(p.body, c.body) AS body, coalesce(p.user_id, c.user_id) AS author_id, u.display_name AS author_name, coalesce(p.created_at, c.created_at) AS created_at,
              coalesce(p.id, c.post_id) AS thread_id
         FROM community_reports r
         LEFT JOIN community_posts p ON p.id = r.post_id AND p.deleted_at IS NULL
         LEFT JOIN community_comments c ON c.id = r.comment_id AND c.deleted_at IS NULL
         JOIN users u ON u.id = coalesce(p.user_id, c.user_id)
        WHERE r.handled_at IS NULL
        GROUP BY r.post_id, r.comment_id, p.body, c.body, p.user_id, c.user_id, u.display_name, p.created_at, c.created_at, p.id, c.post_id
        ORDER BY first_at DESC LIMIT 100`);
    return { reports: rows.map((r) => ({ kind: r.post_id ? 'post' : 'comment', id: r.post_id || r.comment_id, threadId: r.thread_id, body: r.body, authorName: r.author_name, authorId: r.author_id, reports: r.reports, reasons: r.reasons, createdAt: r.created_at })) };
  });

  router.post('/api/admin/community/reports/dismiss', requireRole('founder', 'admin'), async (ctx) => {
    const body = await ctx.json();
    if (!['post', 'comment'].includes(body.kind) || !UUID_RE.test(body.id || '')) throw bad('Unknown report.');
    await db.query(`UPDATE community_reports SET handled_at = now(), handled_by = $2 WHERE ${body.kind === 'post' ? 'post_id' : 'comment_id'} = $1 AND handled_at IS NULL`, [body.id, ctx.user.id]);
    return { ok: true };
  });
}

module.exports = { register, TOPICS, LINK_RE, hasPhone };
