'use strict';

const crypto = require('crypto');
const config = require('../config');
const db = require('../db');
const { serializeCookie } = require('./http');

const COOKIE = config.isProd ? '__Host-tfx_sid' : 'tfx_sid';
const TOUCH_EVERY_MS = 5 * 60 * 1000;
const SEEN_EVERY_MS = 45 * 1000;
const ONLINE_WINDOW_SQL = "interval '3 minutes'";

const sha256 = (s) => crypto.createHash('sha256').update(s).digest();

async function createSession(userId, req, ip) {
  const token = crypto.randomBytes(32).toString('base64url');
  const maxAge = config.sessionDays * 86400;
  await db.query(
    `INSERT INTO sessions (user_id, token_hash, ip, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))`,
    [userId, sha256(token), ip, String(req.headers['user-agent'] || '').slice(0, 300), maxAge]
  );
  return serializeCookie(COOKIE, token, { secure: config.isProd, maxAge });
}

function clearCookie() {
  return serializeCookie(COOKIE, '', { secure: config.isProd, maxAge: 0 });
}

// Returns { session, user } for a valid session cookie, else null.
async function loadSession(cookies) {
  const token = cookies[COOKIE];
  if (!token || token.length > 100) return null;
  const row = await db.one(
    `SELECT s.id AS session_id, s.last_seen_at, u.*
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)]
  );
  if (!row) return null;
  if (row.status !== 'active') {
    await db.query('DELETE FROM sessions WHERE id = $1', [row.session_id]);
    return null;
  }
  if (Date.now() - new Date(row.last_seen_at).getTime() > TOUCH_EVERY_MS) {
    db.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [row.session_id]).catch(() => {});
  }
  // Online status: refreshed at most every 45 seconds while the member uses the app.
  if (!row.seen_at || Date.now() - new Date(row.seen_at).getTime() > SEEN_EVERY_MS) {
    db.query('UPDATE users SET seen_at = now() WHERE id = $1', [row.id]).catch(() => {});
  }
  const { session_id, last_seen_at, ...user } = row;
  return { sessionId: session_id, user };
}

async function destroySession(sessionId) {
  await db.query('DELETE FROM sessions WHERE id = $1', [sessionId]);
}

async function destroyUserSessions(userId, exceptSessionId = null) {
  await db.query('DELETE FROM sessions WHERE user_id = $1 AND ($2::uuid IS NULL OR id <> $2)', [userId, exceptSessionId]);
}

module.exports = {
  ONLINE_WINDOW_SQL, COOKIE, sha256, createSession, clearCookie, loadSession, destroySession, destroyUserSessions };
