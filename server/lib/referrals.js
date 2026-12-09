'use strict';

// Referral programme rules, in one place.

const crypto = require('crypto');
const db = require('../db');
const plans = require('./plans');

const REWARD_DAYS = 7;
const FRIEND_BONUS = 2;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, so codes are easy to read out

function newCode(name) {
  const base = String(name || 'TFX').normalize('NFKD').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 5) || 'TFX';
  const bytes = crypto.randomBytes(4);
  let tail = '';
  for (const b of bytes) tail += ALPHABET[b % ALPHABET.length];
  return `${base}${tail}`;
}

// Every member gets a code the first time they need it.
async function ensureCode(user) {
  if (user.referral_code) return user.referral_code;
  for (let i = 0; i < 5; i++) {
    const code = newCode(user.display_name);
    try {
      const r = await db.one('UPDATE users SET referral_code = $2 WHERE id = $1 AND referral_code IS NULL RETURNING referral_code', [user.id, code]);
      if (r) return r.referral_code;
      return (await db.one('SELECT referral_code FROM users WHERE id = $1', [user.id])).referral_code;
    } catch (err) {
      if (err.code !== '23505') throw err;
    }
  }
  throw new Error('Could not create an invite code.');
}

const cleanCode = (v) => (typeof v === 'string' && /^[A-Za-z0-9]{4,16}$/.test(v.trim()) ? v.trim().toUpperCase() : null);

// Called inside the payment transaction when a paid plan is applied: rewards the inviter once per friend.
async function rewardInviter(client, buyer, paymentRef) {
  if (!buyer.referred_by || buyer.referral_rewarded_at) return null;
  const inviter = (await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [buyer.referred_by])).rows[0];
  await client.query('UPDATE users SET referral_rewarded_at = now() WHERE id = $1', [buyer.id]);
  if (!inviter || inviter.status !== 'active') return null;
  let plan = 'pro';
  if (!plans.isStaff(inviter)) {
    const cur = plans.planOf(inviter);
    plan = cur.id === 'free' ? 'pro' : cur.id;
    const base = cur.id === plan && cur.until ? new Date(cur.until).getTime() : Date.now();
    await client.query('UPDATE users SET plan = $2, plan_until = $3 WHERE id = $1', [inviter.id, plan, new Date(base + REWARD_DAYS * 86400000)]);
  }
  await client.query(
    'INSERT INTO referral_rewards (referrer_id, referred_id, payment_ref, days, plan) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (referred_id) DO NOTHING',
    [inviter.id, buyer.id, paymentRef, plans.isStaff(inviter) ? 0 : REWARD_DAYS, plan]);
  return { inviterId: inviter.id, days: REWARD_DAYS };
}

module.exports = { REWARD_DAYS, FRIEND_BONUS, ensureCode, cleanCode, rewardInviter, newCode };
