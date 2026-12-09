'use strict';

// Sends notifications to members' phones and computers. Never throws: a failed notification never breaks
// a payment, an analysis or a comment. Dead devices are removed automatically.

const config = require('../config');
const db = require('../db');
const webpush = require('./webpush');

// Only the real push services of Chrome/Android, Firefox, Edge/Windows and Safari/Apple are accepted,
// so nobody can make the server call an address of their choice.
const PUSH_HOSTS = [/(^|\.)fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/];

let keys = null;
function vapid() {
  if (keys) return keys;
  const { publicKey, privateKey } = config.push;
  if (!publicKey || !privateKey) return null;
  try {
    keys = { publicKey, key: webpush.signingKey(publicKey, privateKey) };
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'push keys invalid', error: err.message }));
    return null;
  }
  return keys;
}

const configured = () => Boolean(vapid());

function allowedEndpoint(endpoint) {
  let u;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (config.isTest && u.protocol === 'http:' && u.hostname === '127.0.0.1') return true;
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.some((re) => re.test(u.hostname));
}

function clip(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

async function deliver(sub, message) {
  const k = vapid();
  if (!k || !allowedEndpoint(sub.endpoint)) return 'skipped';
  const body = webpush.encrypt(JSON.stringify(message), sub.p256dh, sub.auth);
  try {
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: webpush.vapidHeader(sub.endpoint, k, config.push.subject),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(message.ttl || 86400),
        Urgency: message.urgent ? 'high' : 'normal',
        ...(message.topic ? { Topic: message.topic } : {}),
      },
      body,
    });
    if (res.status === 404 || res.status === 410) {
      await db.query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
      return 'gone';
    }
    if (!res.ok) throw new Error(`push service answered ${res.status}`);
    await db.query('UPDATE push_subscriptions SET last_sent_at = now(), fail_count = 0 WHERE id = $1', [sub.id]);
    return 'sent';
  } catch (err) {
    await db.query('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = $1', [sub.id]).catch(() => {});
    await db.query('DELETE FROM push_subscriptions WHERE id = $1 AND fail_count >= 8', [sub.id]).catch(() => {});
    if (!config.isTest) console.error(JSON.stringify({ level: 'warn', msg: 'push failed', error: err.message }));
    return 'failed';
  }
}

function shape({ title, body, url = '/', tag, urgent, ttl }) {
  const safeUrl = typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') ? url.slice(0, 200) : '/';
  return { title: clip(title, 70), body: clip(body, 200), url: safeUrl, tag: tag ? clip(tag, 60) : undefined, urgent: Boolean(urgent), ttl };
}

// Sends to every device of one member. Returns how many devices got it.
async function toUser(userId, message) {
  try {
    if (!configured() || !userId) return 0;
    const subs = await db.many('SELECT * FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', [userId]);
    const results = await Promise.all(subs.map((s) => deliver(s, shape(message))));
    return results.filter((r) => r === 'sent').length;
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'push toUser failed', error: err.message }));
    return 0;
  }
}

// Fire and forget: used inside payments, analyses and comments so they never wait for a phone.
function notify(userId, message) {
  toUser(userId, message).catch(() => {});
}

// Founder messages to members. audience: all | free | paid.
async function broadcast(message, audience = 'all') {
  if (!configured()) return { devices: 0, sent: 0 };
  const where = audience === 'paid'
    ? "AND u.plan IN ('pro','promax') AND u.plan_until > now()"
    : audience === 'free' ? "AND NOT (u.plan IN ('pro','promax') AND coalesce(u.plan_until, now()) > now()) AND u.role = 'user'" : '';
  const subs = await db.many(`SELECT s.* FROM push_subscriptions s JOIN users u ON u.id = s.user_id WHERE u.status = 'active' ${where} LIMIT 20000`);
  const msg = shape(message);
  let sent = 0;
  for (let i = 0; i < subs.length; i += 50) {
    const r = await Promise.all(subs.slice(i, i + 50).map((s) => deliver(s, msg)));
    sent += r.filter((x) => x === 'sent').length;
  }
  return { devices: subs.length, sent };
}

// About a day before a paid plan ends, one reminder per end date.
async function remindEndingPlans() {
  if (!configured()) return 0;
  const rows = await db.many(
    `UPDATE users SET plan_reminded_until = plan_until
      WHERE plan IN ('pro','promax') AND status = 'active' AND role = 'user'
        AND plan_until > now() AND plan_until < now() + interval '26 hours'
        AND plan_reminded_until IS DISTINCT FROM plan_until
        AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = users.id)
      RETURNING id, plan, plan_until`);
  for (const u of rows) {
    const name = u.plan === 'promax' ? 'Pro Max' : 'Pro';
    await toUser(u.id, { title: `Your ${name} plan ends tomorrow`, body: `Renew now to keep your daily signals. Renewing adds time on top, so you lose nothing.`, url: '/plans', tag: 'plan-reminder' });
  }
  return rows.length;
}

// About 30 minutes before a high-impact event, once per event.
async function alertNews() {
  if (!configured()) return 0;
  const due = await db.many(
    `UPDATE news_events SET alerted_at = now()
      WHERE impact = 'high' AND alerted_at IS NULL AND at BETWEEN now() + interval '20 minutes' AND now() + interval '40 minutes'
      RETURNING title, currency, at, before_min, after_min`);
  // When the spike is over: the post-news window opens.
  const open = await db.many(
    `UPDATE news_events SET post_alerted_at = now()
      WHERE impact = 'high' AND post_alerted_at IS NULL
        AND now() >= at + make_interval(mins => spike_min) AND now() < at + make_interval(mins => after_min) - interval '10 minutes'
      RETURNING title, currency, at, after_min`);
  const hm = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  for (const e of open) {
    const until = new Date(new Date(e.at).getTime() + e.after_min * 60000);
    await broadcast({ title: `${e.title}: post-news setups are open`, body: `The spike is settling. Analyse a fresh chart now: TEMPOFX looks for the move the market chose. Use half your normal lot until ${hm(until)} GMT.`, url: '/analyse', tag: 'news', urgent: true, ttl: 1800 });
  }
  for (const e of due) {
    const at = new Date(e.at);
    const t = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    await broadcast({ title: `News Shield: ${e.title} at ${t(at)} GMT`, body: `High-impact ${e.currency} news. No new ${e.currency === 'ALL' ? '' : `${e.currency}, gold and index `}trades before it or during the spike. TEMPOFX will tell you when post-news setups open.`, url: '/dashboard', tag: 'news', urgent: true, ttl: 3600 });
  }
  return due.length + open.length;
}

module.exports = { alertNews, remindEndingPlans, configured, allowedEndpoint, toUser, notify, broadcast, PUSH_HOSTS };
