'use strict';

const referrals = require('../lib/referrals');

const crypto = require('crypto');
const config = require('../config');
const db = require('../db');
const { bad, HttpError, unauthorized, forbidden } = require('../lib/http');
const { requireUser } = require('../lib/router');
const { limiter } = require('../lib/security');
const { hashPassword, verifyPassword, dummyVerify, passwordProblem } = require('../lib/passwords');
const sessions = require('../lib/sessions');
const { audit, publicUser, EMAIL_RE, normEmail, str, getConfig } = require('../lib/common');
const { sendEmail } = require('../lib/email');
const bot = require('../lib/telegram-bot');

const LOCK_AFTER = 8;
const LOCK_MINUTES = 15;
const RESET_MINUTES = 60;

async function createResetToken(userId, createdBy) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query('UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [userId]);
  await db.query(
    `INSERT INTO password_resets (user_id, token_hash, created_by, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
    [userId, sessions.sha256(token), createdBy, RESET_MINUTES]
  );
  return `${config.appUrl.replace(/\/$/, '')}/reset-password#token=${token}`;
}

function register(router) {
  router.post('/api/auth/register', async (ctx) => {
    limiter.hit(`register:${ctx.ip}`, 10, 60 * 60 * 1000);
    const body = await ctx.json();
    const email = normEmail(body.email);
    const displayName = str(body.displayName, 60);
    const password = body.password;

    const errors = {};
    if (!EMAIL_RE.test(email)) errors.email = 'Enter a valid email address.';
    if (!displayName || displayName.length < 2) errors.displayName = 'Enter your name (2 to 60 characters).';
    const pw = passwordProblem(password);
    if (pw) errors.password = pw;
    if (Object.keys(errors).length) throw bad('Please fix the highlighted fields.', { fields: errors });

    const isFounderEmail = Boolean(config.founderEmail) && email === config.founderEmail;
    // The founder's email (FOUNDER_EMAIL, set only on the server) becomes the founder account automatically.
    // Only one founder can ever exist (database rule), and an email can only be registered once.
    if (isFounderEmail) {
      const existingFounder = await db.one("SELECT id FROM users WHERE role = 'founder'");
      if (existingFounder) throw bad('An account with this email already exists. Try signing in.', { fields: { email: 'Already registered.' } });
    } else if ((await getConfig('registrations_open', true)) !== true) {
      throw new HttpError(403, 'registrations_closed', 'New registrations are paused at the moment. Please check back soon.');
    }

    const existing = await db.one('SELECT id FROM users WHERE lower(email) = $1', [email]);
    if (existing) throw bad('An account with this email already exists. Try signing in.', { fields: { email: 'Already registered.' } });

    const hash = await hashPassword(password);
    // Invited by a member: remember who, and give the new member a small welcome bonus.
    const code = referrals.cleanCode(body.ref);
    const inviter = code && !isFounderEmail ? await db.one("SELECT id FROM users WHERE referral_code = $1 AND status = 'active'", [code]) : null;
    let user;
    try {
      user = await db.one(
        `INSERT INTO users (email, password_hash, display_name, role, is_verified, last_login_at, referred_by, bonus_analyses)
         VALUES ($1, $2, $3, $4, $5, now(), $6, $7) RETURNING *`,
        [email, hash, displayName, isFounderEmail ? 'founder' : 'user', isFounderEmail, inviter ? inviter.id : null, inviter ? referrals.FRIEND_BONUS : 0]
      );
    } catch (err) {
      if (err.code === '23505') throw bad('An account with this email already exists. Try signing in.', { fields: { email: 'Already registered.' } });
      throw err;
    }
    ctx.headers['Set-Cookie'] = await sessions.createSession(user.id, ctx.req, ctx.ip);
    await audit(ctx, isFounderEmail ? 'auth.founder_registered' : 'auth.registered', { actorId: user.id, targetType: 'user', targetId: user.id, details: inviter ? { invitedBy: inviter.id } : {} });
    if (!isFounderEmail) {
      require('./messages').welcome(user).catch((err) => console.error('welcome message failed:', err.message));
      db.one('SELECT count(*)::int AS n FROM users').then((r) => bot.notifyFounder(
        `🎉 New TEMPOFX member\n\nName: ${user.display_name}\nEmail: ${user.email}${inviter ? '\nInvited by a member' : ''}\n\nTotal accounts: ${r ? r.n : '?'}`
      )).catch(() => {});
    }
    ctx.status = 201;
    return { user: publicUser(user) };
  });

  router.post('/api/auth/login', async (ctx) => {
    limiter.hit(`login-ip:${ctx.ip}`, 30, 15 * 60 * 1000);
    const body = await ctx.json();
    const email = normEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) throw bad('Enter your email and password.');
    limiter.hit(`login-email:${email}`, 12, 15 * 60 * 1000);

    const user = await db.one('SELECT * FROM users WHERE lower(email) = $1', [email]);
    const fail = new HttpError(401, 'invalid_credentials', 'Email or password is incorrect.');
    if (!user) {
      await dummyVerify(password);
      throw fail;
    }
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      throw new HttpError(429, 'locked', `Too many failed attempts. This account is locked for ${LOCK_MINUTES} minutes for your safety.`);
    }
    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      const failed = user.failed_logins + 1;
      const lock = failed >= LOCK_AFTER;
      await db.query(
        `UPDATE users SET failed_logins = $2, locked_until = CASE WHEN $3 THEN now() + make_interval(mins => $4) ELSE locked_until END WHERE id = $1`,
        [user.id, lock ? 0 : failed, lock, LOCK_MINUTES]
      );
      await audit(ctx, lock ? 'auth.account_locked' : 'auth.login_failed', { actorId: user.id, targetType: 'user', targetId: user.id });
      throw fail;
    }
    if (user.status !== 'active') throw forbidden('This account is suspended. Please contact TEMPOFX support.');
    // Recognise the founder's email at sign-in too, in case the account was created before the founder email was set.
    if (config.founderEmail && email === config.founderEmail && user.role !== 'founder') {
      const existingFounder = await db.one("SELECT id FROM users WHERE role = 'founder'");
      if (!existingFounder) {
        await db.query("UPDATE users SET role = 'founder', is_verified = true WHERE id = $1", [user.id]);
        await audit(ctx, 'auth.founder_recognised', { actorId: user.id, targetType: 'user', targetId: user.id });
      }
    }
    const updated = await db.one(
      'UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1 RETURNING *',
      [user.id]
    );
    ctx.headers['Set-Cookie'] = await sessions.createSession(user.id, ctx.req, ctx.ip);
    await audit(ctx, 'auth.login', { actorId: user.id, targetType: 'user', targetId: user.id });
    return { user: publicUser(updated) };
  });

  router.post('/api/auth/logout', async (ctx) => {
    if (ctx.sessionId) await sessions.destroySession(ctx.sessionId);
    ctx.headers['Set-Cookie'] = sessions.clearCookie();
    return { ok: true };
  });

  router.get('/api/auth/me', async (ctx) => {
    if (!ctx.user) throw unauthorized();
    return { user: publicUser(ctx.user) };
  });

  router.post('/api/auth/forgot', async (ctx) => {
    limiter.hit(`forgot-ip:${ctx.ip}`, 5, 60 * 60 * 1000);
    const body = await ctx.json();
    const email = normEmail(body.email);
    if (!EMAIL_RE.test(email)) throw bad('Enter a valid email address.');
    const emailConfigured = config.services().email.configured;
    const user = await db.one("SELECT id, display_name FROM users WHERE lower(email) = $1 AND status = 'active'", [email]);
    if (user && emailConfigured) {
      const link = await createResetToken(user.id, null);
      await sendEmail({
        to: email,
        subject: 'Reset your TEMPOFX LIVE SIGNALS password',
        text: `Hello ${user.display_name},\n\nUse this link within ${RESET_MINUTES} minutes to set a new password:\n${link}\n\nIf you did not ask for this, ignore this email. Your password stays the same.`,
      });
      await audit(ctx, 'auth.reset_requested', { actorId: user.id, targetType: 'user', targetId: user.id });
    } else if (user) {
      // No email service: the request goes to the Command Centre, where the founder sends a secure link.
      await db.query('INSERT INTO password_help_requests (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id]);
      await audit(ctx, 'auth.password_help_requested', { actorId: user.id, targetType: 'user', targetId: user.id });
    }
    // Same answer whether or not the email exists.
    return { ok: true, emailConfigured };
  });

  router.post('/api/auth/reset', async (ctx) => {
    limiter.hit(`reset-ip:${ctx.ip}`, 20, 60 * 60 * 1000);
    const body = await ctx.json();
    const token = typeof body.token === 'string' ? body.token : '';
    const pw = passwordProblem(body.password);
    if (pw) throw bad(pw, { fields: { password: pw } });
    if (!token || token.length > 100) throw bad('This reset link is invalid or has expired.');
    const reset = await db.one(
      'SELECT * FROM password_resets WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()',
      [sessions.sha256(token)]
    );
    if (!reset) throw bad('This reset link is invalid or has expired. Please request a new one.');
    const hash = await hashPassword(body.password);
    await db.tx(async (c) => {
      await c.query('UPDATE password_resets SET used_at = now() WHERE id = $1', [reset.id]);
      await c.query('UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = $1', [reset.user_id, hash]);
      await c.query('DELETE FROM sessions WHERE user_id = $1', [reset.user_id]);
    });
    await audit(ctx, 'auth.password_reset', { actorId: reset.user_id, targetType: 'user', targetId: reset.user_id });
    return { ok: true };
  });

  router.post('/api/account/password', requireUser, async (ctx) => {
    limiter.hit(`pwchange:${ctx.user.id}`, 10, 60 * 60 * 1000);
    const body = await ctx.json();
    const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    if (!(await verifyPassword(current, ctx.user.password_hash))) {
      throw bad('Your current password is incorrect.', { fields: { currentPassword: 'Incorrect password.' } });
    }
    const pw = passwordProblem(body.newPassword);
    if (pw) throw bad(pw, { fields: { newPassword: pw } });
    const hash = await hashPassword(body.newPassword);
    await db.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [ctx.user.id, hash]);
    await sessions.destroyUserSessions(ctx.user.id, ctx.sessionId);
    await audit(ctx, 'account.password_changed', { targetType: 'user', targetId: ctx.user.id });
    return { ok: true };
  });

  router.get('/api/account/sessions', requireUser, async (ctx) => {
    const rows = await db.many(
      'SELECT id, ip, user_agent, created_at, last_seen_at FROM sessions WHERE user_id = $1 AND expires_at > now() ORDER BY last_seen_at DESC',
      [ctx.user.id]
    );
    return { sessions: rows.map((s) => ({ id: s.id, ip: s.ip, userAgent: s.user_agent, createdAt: s.created_at, lastSeenAt: s.last_seen_at, current: s.id === ctx.sessionId })) };
  });

  router.post('/api/account/sessions/revoke-others', requireUser, async (ctx) => {
    await sessions.destroyUserSessions(ctx.user.id, ctx.sessionId);
    await audit(ctx, 'account.sessions_revoked', { targetType: 'user', targetId: ctx.user.id });
    return { ok: true };
  });
}

module.exports = { register, createResetToken };
