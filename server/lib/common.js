'use strict';

const db = require('../db');
const plans = require('./plans');

async function audit(ctx, action, { targetType = null, targetId = null, details = {}, actorId } = {}) {
  try {
    await db.query(
      'INSERT INTO audit_logs (actor_id, action, target_type, target_id, ip, details) VALUES ($1,$2,$3,$4,$5,$6)',
      [actorId !== undefined ? actorId : ctx.user ? ctx.user.id : null, action, targetType, targetId ? String(targetId) : null, ctx.ip, details]
    );
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'audit write failed', action, error: err.message }));
  }
}

// The only shape of a user ever sent to the browser.
function publicUser(u) {
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    role: u.role,
    isFounder: u.role === 'founder',
    isAdmin: u.role === 'founder' || u.role === 'admin',
    isVerified: plans.hasBlueCheck(u),
    plan: plans.planOf(u).id,
    planUntil: plans.planOf(u).until,
    unlimited: plans.isStaff(u),
    timezone: u.timezone,
    baseCurrency: u.base_currency,
    defaultRiskPct: u.default_risk_pct,
    experienceLevel: u.experience_level,
    bio: u.bio,
    avatarUrl: u.avatar_file_id ? `/api/files/${u.avatar_file_id}` : null,
    createdAt: u.created_at,
    lastLoginAt: u.last_login_at,
  };
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normEmail(v) {
  return typeof v === 'string' ? v.trim().toLowerCase() : '';
}

function str(v, max) {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\s+/g, ' ');
  return s.length > max ? null : s;
}

let tzSet;
function isTimezone(tz) {
  if (!tzSet) tzSet = new Set(Intl.supportedValuesOf('timeZone').concat(['UTC']));
  return typeof tz === 'string' && tzSet.has(tz);
}

async function getConfig(key, fallback) {
  const row = await db.one('SELECT value FROM app_config WHERE key = $1', [key]);
  return row ? row.value : fallback;
}

module.exports = { audit, publicUser, EMAIL_RE, UUID_RE, normEmail, str, isTimezone, getConfig };
