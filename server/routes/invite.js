'use strict';

// Invite friends: each member's link, who joined through it, and the free days earned.

const config = require('../config');
const db = require('../db');
const { notFound } = require('../lib/http');
const { requireUser, requireRole } = require('../lib/router');
const referrals = require('../lib/referrals');

const shortName = (n) => {
  const parts = String(n || '').trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0] || 'Member';
};

function register(router) {
  router.get('/api/invite', requireUser, async (ctx) => {
    const code = await referrals.ensureCode(ctx.user);
    const friends = await db.many(
      `SELECT u.display_name, u.created_at, r.created_at AS rewarded_at, r.days
         FROM users u LEFT JOIN referral_rewards r ON r.referred_id = u.id
        WHERE u.referred_by = $1 ORDER BY u.created_at DESC LIMIT 100`, [ctx.user.id]);
    const earned = await db.one('SELECT coalesce(sum(days), 0)::int AS days, count(*)::int AS paid FROM referral_rewards WHERE referrer_id = $1', [ctx.user.id]);
    return {
      code,
      link: `${config.appUrl}/register?ref=${code}`,
      rewardDays: referrals.REWARD_DAYS,
      friendBonus: referrals.FRIEND_BONUS,
      stats: { joined: friends.length, paid: earned.paid, daysEarned: earned.days },
      friends: friends.map((f) => ({ name: shortName(f.display_name), joinedAt: f.created_at, status: f.rewarded_at ? 'paid' : 'joined', rewardedAt: f.rewarded_at })),
    };
  });

  // Shown on the sign-up page: "Invited by Ama". Only a first name is shared.
  router.get('/api/public/invite/:code', async (ctx) => {
    const code = referrals.cleanCode(ctx.params.code);
    const u = code ? await db.one("SELECT display_name FROM users WHERE referral_code = $1 AND status = 'active'", [code]) : null;
    if (!u) throw notFound('This invite link is not valid.');
    return { inviter: String(u.display_name).trim().split(/\s+/)[0], friendBonus: referrals.FRIEND_BONUS };
  });

  router.get('/api/admin/referrals', requireRole('founder', 'admin'), async () => {
    const top = await db.many(
      `SELECT u.id, u.display_name, u.email,
              (SELECT count(*) FROM users f WHERE f.referred_by = u.id)::int AS joined,
              (SELECT count(*) FROM referral_rewards r WHERE r.referrer_id = u.id)::int AS paid
         FROM users u WHERE EXISTS (SELECT 1 FROM users f WHERE f.referred_by = u.id)
        ORDER BY paid DESC, joined DESC LIMIT 20`);
    const t = await db.one(`SELECT (SELECT count(*) FROM users WHERE referred_by IS NOT NULL)::int AS joined, (SELECT count(*) FROM referral_rewards)::int AS paid`);
    return { totals: t, top: top.map((r) => ({ id: r.id, name: r.display_name, email: r.email, joined: r.joined, paid: r.paid })) };
  });
}

module.exports = { register };
