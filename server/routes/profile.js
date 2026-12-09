'use strict';

const crypto = require('crypto');
const config = require('../config');
const db = require('../db');
const { bad, notFound } = require('../lib/http');
const { requireUser } = require('../lib/router');
const { limiter } = require('../lib/security');
const { audit, publicUser, str, isTimezone, UUID_RE } = require('../lib/common');
const { sniff } = require('../lib/images');

const EXPERIENCE = ['beginner', 'intermediate', 'advanced', 'professional'];
const CURRENCIES = ['USD', 'EUR', 'GBP', 'GHS', 'NGN', 'ZAR', 'KES', 'JPY', 'CAD', 'AUD'];

// Stores an uploaded image privately for its owner. Shared by avatars, analyses and journal.
async function storeImage(ctx, purpose) {
  limiter.hit(`upload:${ctx.user.id}`, 60, 60 * 60 * 1000);
  const buf = await ctx.raw(config.limits.uploadBytes);
  if (!buf.length) throw bad('No image received.');
  const info = sniff(buf);
  if (!info) throw bad('Only PNG, JPEG or WebP images are accepted.');
  if (info.width && info.height && (info.width > 12000 || info.height > 12000)) throw bad('Image dimensions are too large.');
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const row = await db.one(
    `INSERT INTO files (owner_id, purpose, mime, size_bytes, width, height, sha256, data)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, mime, size_bytes, width, height, created_at`,
    [ctx.user.id, purpose, info.mime, buf.length, info.width || null, info.height || null, sha, buf]
  );
  return row;
}

function register(router) {
  // Keeps the member's online status fresh while the app is open (the session check updates it).
  router.get('/api/presence', requireUser, async () => ({ ok: true }));

  // In-app verification: price, where to pay, and the member's latest request.
  async function verificationInfo(userId) {
    const rows = await db.many("SELECT key, value FROM app_config WHERE key IN ('verification_price', 'verification_currency', 'verification_pay_number', 'verification_pay_name')");
    const c = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const last = await db.one('SELECT id, status, payment_ref, note, created_at, decided_at FROM verification_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [userId]);
    return {
      price: c.verification_price ?? 120,
      currency: require('../config').services().payments.configured ? 'GHS' : c.verification_currency || 'GHS',
      payTo: { number: c.verification_pay_number || '', name: c.verification_pay_name || '' },
      payOnline: require('../config').services().payments.configured,
      request: last ? { id: last.id, status: last.status, paymentRef: last.payment_ref, note: last.note, createdAt: last.created_at, decidedAt: last.decided_at } : null,
    };
  }
  router.get('/api/verification', requireUser, async (ctx) => verificationInfo(ctx.user.id));

  router.post('/api/verification/request', requireUser, async (ctx) => {
    if (ctx.user.is_verified) throw bad('Your account is already verified.');
    const body = await ctx.json();
    const paymentRef = str(body.paymentRef, 60);
    const payerName = str(body.payerName, 60);
    const errors = {};
    if (!paymentRef || paymentRef.length < 4) errors.paymentRef = 'Enter the transaction ID from your payment message.';
    if (!payerName || payerName.length < 2) errors.payerName = 'Enter the name the payment was sent from.';
    if (Object.keys(errors).length) throw bad('Please check the highlighted fields.', { fields: errors });
    const info = await verificationInfo(ctx.user.id);
    if (!info.payTo.number) throw bad('Verification is not open yet. Please check again soon.');
    const pending = await db.one("SELECT id FROM verification_requests WHERE user_id = $1 AND status = 'pending'", [ctx.user.id]);
    if (pending) throw bad('Your request is already being reviewed.');
    await db.query(
      'INSERT INTO verification_requests (user_id, payment_ref, payer_name, amount, currency) VALUES ($1, $2, $3, $4, $5)',
      [ctx.user.id, paymentRef, payerName, info.price, info.currency]
    );
    await audit(ctx, 'verification.requested', { details: { paymentRef } });
    return verificationInfo(ctx.user.id);
  });

  router.get('/api/profile', requireUser, async (ctx) => ({ user: publicUser(ctx.user), options: { currencies: CURRENCIES, experience: EXPERIENCE } }));

  router.patch('/api/profile', requireUser, async (ctx) => {
    const body = await ctx.json();
    // Only these fields can ever be changed by a user. Role, verification and email are not editable here.
    const allowed = ['displayName', 'timezone', 'baseCurrency', 'defaultRiskPct', 'experienceLevel', 'bio'];
    const blocked = Object.keys(body).filter((k) => !allowed.includes(k));
    if (blocked.length) {
      await audit(ctx, 'profile.blocked_fields', { details: { fields: blocked.slice(0, 10) } });
      throw bad('Some of these details cannot be changed here.', { fields: Object.fromEntries(blocked.map((k) => [k, 'Not editable.'])) });
    }
    const sets = [];
    const vals = [ctx.user.id];
    const errors = {};
    const set = (col, v) => {
      vals.push(v);
      sets.push(`${col} = $${vals.length}`);
    };
    if ('displayName' in body) {
      const v = str(body.displayName, 60);
      if (!v || v.length < 2) errors.displayName = 'Enter 2 to 60 characters.';
      else set('display_name', v);
    }
    if ('timezone' in body) {
      if (!isTimezone(body.timezone)) errors.timezone = 'Choose a valid time zone.';
      else set('timezone', body.timezone);
    }
    if ('baseCurrency' in body) {
      if (!CURRENCIES.includes(body.baseCurrency)) errors.baseCurrency = 'Choose a supported currency.';
      else set('base_currency', body.baseCurrency);
    }
    if ('defaultRiskPct' in body) {
      const n = Number(body.defaultRiskPct);
      if (!Number.isFinite(n) || n <= 0 || n > 10) errors.defaultRiskPct = 'Risk per trade must be between 0.01% and 10%.';
      else set('default_risk_pct', Math.round(n * 100) / 100);
    }
    if ('experienceLevel' in body) {
      if (!EXPERIENCE.includes(body.experienceLevel)) errors.experienceLevel = 'Choose a level.';
      else set('experience_level', body.experienceLevel);
    }
    if ('bio' in body) {
      const v = typeof body.bio === 'string' ? body.bio.trim() : null;
      if (v === null || v.length > 280) errors.bio = 'Keep it under 280 characters.';
      else set('bio', v);
    }
    if (Object.keys(errors).length) throw bad('Please fix the highlighted fields.', { fields: errors });
    if (!sets.length) return { user: publicUser(ctx.user) };
    const user = await db.one(`UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, vals);
    await audit(ctx, 'profile.updated', { targetType: 'user', targetId: ctx.user.id, details: { fields: Object.keys(body) } });
    return { user: publicUser(user) };
  });

  router.post('/api/profile/avatar', requireUser, async (ctx) => {
    const file = await storeImage(ctx, 'avatar');
    const old = ctx.user.avatar_file_id;
    const user = await db.one('UPDATE users SET avatar_file_id = $2, updated_at = now() WHERE id = $1 RETURNING *', [ctx.user.id, file.id]);
    if (old) await db.query('DELETE FROM files WHERE id = $1 AND owner_id = $2', [old, ctx.user.id]);
    await audit(ctx, 'profile.avatar_updated', { targetType: 'file', targetId: file.id });
    return { user: publicUser(user) };
  });

  router.delete('/api/profile/avatar', requireUser, async (ctx) => {
    const old = ctx.user.avatar_file_id;
    const user = await db.one('UPDATE users SET avatar_file_id = NULL, updated_at = now() WHERE id = $1 RETURNING *', [ctx.user.id]);
    if (old) await db.query('DELETE FROM files WHERE id = $1 AND owner_id = $2', [old, ctx.user.id]);
    return { user: publicUser(user) };
  });

  // Private files: only the owner can ever download them.
  router.get('/api/files/:id', requireUser, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    // Your own files, anyone's current profile photo, or a picture in a live community post.
    // Analyses, journals and account screenshots stay private to their owner.
    const f = await db.one(
      `SELECT mime, data FROM files WHERE id = $1
          AND (owner_id = $2
            OR (purpose = 'avatar' AND EXISTS (SELECT 1 FROM users WHERE avatar_file_id = files.id))
            OR (purpose = 'post' AND EXISTS (SELECT 1 FROM community_posts p WHERE p.image_file_id = files.id AND p.deleted_at IS NULL)))`,
      [ctx.params.id, ctx.user.id]);
    if (!f) throw notFound();
    ctx.file = { type: f.mime, data: f.data };
  });

  router.get('/api/activity', requireUser, async (ctx) => {
    const rows = await db.many(
      'SELECT action, created_at FROM audit_logs WHERE actor_id = $1 ORDER BY created_at DESC LIMIT 20',
      [ctx.user.id]
    );
    return { activity: rows.map((r) => ({ action: r.action, at: r.created_at })) };
  });
}

module.exports = { register, storeImage, CURRENCIES };
