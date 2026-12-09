'use strict';

// Notifications: members allow them on each device; the founder can message all members.

const db = require('../db');
const config = require('../config');
const { bad } = require('../lib/http');
const { requireUser, requireRole } = require('../lib/router');
const { limiter } = require('../lib/security');
const { audit } = require('../lib/common');
const push = require('../lib/push');
const { fromB64u } = require('../lib/webpush');

const MAX_DEVICES = 10;

function deviceName(ua) {
  const s = String(ua || '');
  const os = /Android/i.test(s) ? 'Android' : /iPhone|iPad/i.test(s) ? 'iPhone' : /Windows/i.test(s) ? 'Windows' : /Mac OS/i.test(s) ? 'Mac' : /Linux/i.test(s) ? 'Linux' : 'Device';
  const br = /Edg\//.test(s) ? 'Edge' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
}

function readSubscription(body) {
  const sub = body && body.subscription;
  const endpoint = sub && typeof sub.endpoint === 'string' ? sub.endpoint.trim() : '';
  const p256dh = sub && sub.keys && typeof sub.keys.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
  const auth = sub && sub.keys && typeof sub.keys.auth === 'string' ? sub.keys.auth.trim() : '';
  if (!endpoint || endpoint.length > 1000 || !push.allowedEndpoint(endpoint)) throw bad('This device cannot receive notifications.');
  const b64 = /^[A-Za-z0-9_-]+={0,2}$/;
  if (!b64.test(p256dh) || !b64.test(auth)) throw bad('This device cannot receive notifications.');
  const pub = fromB64u(p256dh);
  if (pub.length !== 65 || pub[0] !== 4 || fromB64u(auth).length !== 16) throw bad('This device cannot receive notifications.');
  return { endpoint, p256dh, auth };
}

function register(router) {
  router.get('/api/push/config', requireUser, async (ctx) => {
    const n = await db.one('SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id = $1', [ctx.user.id]);
    return { enabled: push.configured(), publicKey: push.configured() ? config.push.publicKey : null, devices: n.n };
  });

  router.post('/api/push/subscribe', requireUser, async (ctx) => {
    limiter.hit(`push-sub:${ctx.user.id}`, 20, 60 * 60 * 1000);
    if (!push.configured()) throw bad('Notifications are not switched on yet.');
    const s = readSubscription(await ctx.json());
    // The same device moves to whoever is signed in on it now.
    await db.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, device) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
         device = EXCLUDED.device, fail_count = 0, created_at = now()`,
      [ctx.user.id, s.endpoint, s.p256dh, s.auth, deviceName(ctx.req.headers['user-agent'])]);
    await db.query(
      `DELETE FROM push_subscriptions WHERE user_id = $1 AND id NOT IN
         (SELECT id FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${MAX_DEVICES})`, [ctx.user.id]);
    await audit(ctx, 'push.enabled', { details: { device: deviceName(ctx.req.headers['user-agent']) } });
    return { ok: true };
  });

  router.post('/api/push/unsubscribe', requireUser, async (ctx) => {
    limiter.hit(`push-sub:${ctx.user.id}`, 20, 60 * 60 * 1000);
    const body = await ctx.json();
    const endpoint = body && typeof body.endpoint === 'string' ? body.endpoint.slice(0, 1000) : '';
    if (endpoint) await db.query('DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2', [ctx.user.id, endpoint]);
    else await db.query('DELETE FROM push_subscriptions WHERE user_id = $1', [ctx.user.id]);
    return { ok: true };
  });

  router.post('/api/push/test', requireUser, async (ctx) => {
    limiter.hit(`push-test:${ctx.user.id}`, 5, 60 * 60 * 1000);
    const first = String(ctx.user.display_name || '').trim().split(/\s+/)[0] || 'trader';
    const sent = await push.toUser(ctx.user.id, { title: 'TEMPOFX notifications are on', body: `You're all set, ${first}. Signals, payments and replies will reach you here.`, url: '/dashboard', tag: 'test' });
    return { sent };
  });

  // Founder: send one message to members' phones.
  router.get('/api/admin/push', requireRole('founder', 'admin'), async () => {
    const r = await db.one(
      `SELECT count(*)::int AS devices, count(DISTINCT s.user_id)::int AS members,
              count(DISTINCT s.user_id) FILTER (WHERE u.plan IN ('pro','promax') AND u.plan_until > now())::int AS paid
         FROM push_subscriptions s JOIN users u ON u.id = s.user_id WHERE u.status = 'active'`);
    const last = await db.many("SELECT created_at, details FROM audit_logs WHERE action = 'admin.push_broadcast' ORDER BY created_at DESC LIMIT 5");
    return { enabled: push.configured(), ...r, recent: last.map((l) => ({ at: l.created_at, ...(l.details || {}) })) };
  });

  // Tests only: runs the plan reminder check now instead of waiting for the half-hourly timer.
  if (config.isTest) {
    router.post('/api/admin/push/run-reminders', requireRole('founder'), async () => ({ reminded: await push.remindEndingPlans() }));
  }

  router.post('/api/admin/push/broadcast', requireRole('founder'), async (ctx) => {
    limiter.hit(`push-broadcast:${ctx.user.id}`, 6, 24 * 60 * 60 * 1000);
    if (!push.configured()) throw bad('Notifications are not switched on yet.');
    const body = await ctx.json();
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const text = typeof body.body === 'string' ? body.body.trim() : '';
    const audience = ['all', 'paid', 'free'].includes(body.audience) ? body.audience : 'all';
    const url = typeof body.url === 'string' && /^\/[a-z0-9/_-]*$/i.test(body.url) ? body.url : '/dashboard';
    if (title.length < 3 || title.length > 60) throw bad('Title: 3 to 60 characters.');
    if (text.length < 3 || text.length > 180) throw bad('Message: 3 to 180 characters.');
    const r = await push.broadcast({ title, body: text, url, tag: 'news' }, audience);
    await audit(ctx, 'admin.push_broadcast', { details: { title, body: text, audience, devices: r.devices, sent: r.sent } });
    return r;
  });
}

module.exports = { register, deviceName };
