'use strict';

// Messages: a private chat between each member and the TEMPOFX team (founder and admins).
// New members get a welcome message from the founder. Each side gets a phone notification for new messages,
// and the founder also gets a Telegram alert when a member writes.

const db = require('../db');
const { bad, notFound } = require('../lib/http');
const { requireUser, requireRole } = require('../lib/router');
const { limiter } = require('../lib/security');
const { audit, UUID_RE } = require('../lib/common');
const push = require('../lib/push');
const bot = require('../lib/telegram-bot');

const MAX = 2000;
const isStaff = (u) => u.role === 'founder' || u.role === 'admin';
const fileUrl = (id) => (id ? `/api/files/${id}` : null);
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';

function welcomeText(name) {
  return `Hi ${firstName(name)} 👋 Welcome to TEMPOFX LIVE SIGNALS. I'm Fameye, the founder, and I'm glad you're here.

Here's how to start:
1. Tap Analyse and upload a screenshot of your chart. H1 or H4 works best.
2. In seconds you get BUY, SELL or WAIT, with the entry, stop loss and two targets.
3. Record your trades in the Journal. The AI Coach then shows you what to improve.

Always use a stop loss and risk only 1 to 2% of your balance per trade.

If you have any question, reply here. I read every message.`;
}

function cleanBody(v) {
  if (typeof v !== 'string') throw bad('Write your message first.');
  const s = v.replace(/\r/g, '').replace(/\n{4,}/g, '\n\n\n').trim();
  if (!s) throw bad('Write your message first.');
  if (s.length > MAX) throw bad(`Keep your message under ${MAX} characters.`);
  return s;
}

function shape(r) {
  return { id: r.id, fromTeam: r.from_team, body: r.body, createdAt: r.created_at, readAt: r.read_at, senderName: r.sender_name || null };
}

async function founder() {
  return db.one("SELECT id, display_name, avatar_file_id FROM users WHERE role = 'founder' ORDER BY created_at LIMIT 1");
}

// Sends the founder's welcome once per member. Safe to call again.
async function welcome(member) {
  const f = await founder();
  if (!f || f.id === member.id) return false;
  const row = await db.one(
    `INSERT INTO messages (member_id, sender_id, from_team, body, kind) VALUES ($1, $2, true, $3, 'welcome')
     ON CONFLICT DO NOTHING RETURNING id`,
    [member.id, f.id, welcomeText(member.display_name)]
  );
  if (row) push.notify(member.id, { title: 'Welcome to TEMPOFX 👋', body: 'Fameye, the founder, sent you a message. Tap to read it.', url: '/messages', tag: 'dm' });
  return Boolean(row);
}

// Members who joined in the last 30 days and never got the welcome (for example, before this feature).
async function welcomeRecent() {
  const rows = await db.many(
    `SELECT u.id, u.display_name FROM users u
      WHERE u.role = 'user' AND u.status = 'active' AND u.created_at > now() - interval '30 days'
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.member_id = u.id AND m.kind = 'welcome')`
  );
  let n = 0;
  for (const r of rows) if (await welcome(r)) n += 1;
  return n;
}

async function thread(memberId) {
  const rows = await db.many(
    `SELECT m.*, s.display_name AS sender_name FROM messages m LEFT JOIN users s ON s.id = m.sender_id
      WHERE m.member_id = $1 ORDER BY m.created_at DESC LIMIT 200`,
    [memberId]
  );
  return rows.reverse().map(shape);
}

function register(router) {
  // ---- Members ----
  router.get('/api/messages/unread', requireUser, async (ctx) => {
    if (isStaff(ctx.user)) {
      const r = await db.one('SELECT count(*)::int AS n FROM messages WHERE NOT from_team AND read_at IS NULL');
      return { unread: r.n };
    }
    const r = await db.one('SELECT count(*)::int AS n FROM messages WHERE member_id = $1 AND from_team AND read_at IS NULL', [ctx.user.id]);
    return { unread: r.n };
  });

  router.get('/api/messages', requireUser, async (ctx) => {
    if (isStaff(ctx.user)) return { team: true };
    await db.query('UPDATE messages SET read_at = now() WHERE member_id = $1 AND from_team AND read_at IS NULL', [ctx.user.id]);
    const f = await founder();
    return {
      team: false,
      contact: f ? { name: f.display_name, avatarUrl: fileUrl(f.avatar_file_id), role: 'Founder, TEMPOFX' } : null,
      messages: await thread(ctx.user.id),
    };
  });

  router.post('/api/messages', requireUser, async (ctx) => {
    if (isStaff(ctx.user)) throw bad('Open a member\'s conversation to reply.');
    limiter.hit(`dm:${ctx.user.id}`, 30, 60 * 60 * 1000);
    const body = cleanBody((await ctx.json()).body);
    const row = await db.one(
      'INSERT INTO messages (member_id, sender_id, from_team, body) VALUES ($1, $1, false, $2) RETURNING *',
      [ctx.user.id, body]
    );
    const staff = await db.many("SELECT id FROM users WHERE role IN ('founder', 'admin') AND status = 'active'");
    const preview = body.length > 120 ? `${body.slice(0, 117)}...` : body;
    staff.forEach((s) => push.notify(s.id, { title: `Message from ${ctx.user.display_name}`, body: preview, url: `/messages/${ctx.user.id}`, tag: `dm-${ctx.user.id}` }));
    bot.notifyFounder(`💬 New message on TEMPOFX\n\nFrom: ${ctx.user.display_name}\n\n${preview}\n\nReply here:\n${bot.appUrl()}/messages/${ctx.user.id}`);
    return { message: shape({ ...row, sender_name: ctx.user.display_name }) };
  });

  // ---- Founder and admins ----
  router.get('/api/admin/messages', requireRole('founder', 'admin'), async () => {
    const rows = await db.many(
      `SELECT u.id, u.display_name, u.avatar_file_id, u.plan, u.created_at AS joined_at,
              last.body AS last_body, last.from_team AS last_from_team, last.created_at AS last_at,
              (SELECT count(*)::int FROM messages x WHERE x.member_id = u.id AND NOT x.from_team AND x.read_at IS NULL) AS unread
         FROM users u
         JOIN LATERAL (SELECT body, from_team, created_at FROM messages m WHERE m.member_id = u.id ORDER BY created_at DESC LIMIT 1) last ON true
        WHERE u.role = 'user'
        ORDER BY (SELECT count(*) FROM messages x WHERE x.member_id = u.id AND NOT x.from_team AND x.read_at IS NULL) > 0 DESC, last.created_at DESC
        LIMIT 300`
    );
    const members = await db.many(
      `SELECT id, display_name, avatar_file_id, created_at FROM users
        WHERE role = 'user' AND status = 'active' ORDER BY created_at DESC LIMIT 300`
    );
    return {
      threads: rows.map((r) => ({
        member: { id: r.id, name: r.display_name, avatarUrl: fileUrl(r.avatar_file_id), plan: r.plan, joinedAt: r.joined_at },
        last: { body: r.last_body, fromTeam: r.last_from_team, at: r.last_at },
        unread: r.unread,
      })),
      members: members.map((m) => ({ id: m.id, name: m.display_name, avatarUrl: fileUrl(m.avatar_file_id), joinedAt: m.created_at })),
    };
  });

  router.get('/api/admin/messages/:id', requireRole('founder', 'admin'), async (ctx) => {
    const id = ctx.params.id;
    if (!UUID_RE.test(id)) throw notFound('Member not found.');
    const m = await db.one("SELECT id, display_name, email, avatar_file_id, plan, plan_until, created_at FROM users WHERE id = $1 AND role = 'user'", [id]);
    if (!m) throw notFound('Member not found.');
    await db.query('UPDATE messages SET read_at = now() WHERE member_id = $1 AND NOT from_team AND read_at IS NULL', [id]);
    return {
      member: { id: m.id, name: m.display_name, email: m.email, avatarUrl: fileUrl(m.avatar_file_id), plan: m.plan, planUntil: m.plan_until, joinedAt: m.created_at },
      messages: await thread(id),
    };
  });

  router.post('/api/admin/messages/:id', requireRole('founder', 'admin'), async (ctx) => {
    const id = ctx.params.id;
    if (!UUID_RE.test(id)) throw notFound('Member not found.');
    const m = await db.one("SELECT id, display_name FROM users WHERE id = $1 AND role = 'user'", [id]);
    if (!m) throw notFound('Member not found.');
    limiter.hit(`dm-team:${ctx.user.id}`, 300, 60 * 60 * 1000);
    const body = cleanBody((await ctx.json()).body);
    const row = await db.one(
      'INSERT INTO messages (member_id, sender_id, from_team, body) VALUES ($1, $2, true, $3) RETURNING *',
      [id, ctx.user.id, body]
    );
    await audit(ctx, 'message.sent', { targetType: 'user', targetId: id });
    const preview = body.length > 120 ? `${body.slice(0, 117)}...` : body;
    push.notify(id, { title: `${ctx.user.display_name} from TEMPOFX`, body: preview, url: '/messages', tag: 'dm' });
    return { message: shape({ ...row, sender_name: ctx.user.display_name }) };
  });
}

module.exports = { register, welcome, welcomeRecent, welcomeText };
