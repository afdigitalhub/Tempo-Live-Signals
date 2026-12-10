'use strict';

// The TEMPOFX Assistant on WhatsApp, through Meta's official WhatsApp Business Platform (Cloud API).
// Same brain as the Telegram bot: menu buttons for plans, VIP and how it works, and an answer to any question.
// Meta signs every delivery with the app secret, so nobody else can post fake messages to the bot.
// The access token and app secret live only in the server's environment.

const crypto = require('crypto');
const config = require('../config');
const { limiter } = require('./security');
const brain = require('./telegram-bot');

const wa = () => config.whatsapp;
const configured = () => Boolean(wa().token && /^\d{5,25}$/.test(wa().phoneNumberId) && wa().appSecret && wa().verifyToken);
const apiBase = () => wa().testBaseUrl || 'https://graph.facebook.com';

function log(level, msg, extra = {}) {
  console[level === 'error' ? 'error' : 'log'](JSON.stringify({ level, msg, ...extra }));
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Meta's one-time check when the webhook address is saved in the Meta dashboard.
function verifyChallenge(query) {
  if (!configured()) return null;
  if (query.get('hub.mode') !== 'subscribe' || !safeEqual(query.get('hub.verify_token'), wa().verifyToken)) return null;
  const challenge = query.get('hub.challenge') || '';
  return /^[\w-]{1,100}$/.test(challenge) ? challenge : null;
}

function validSignature(raw, header) {
  if (!configured() || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const want = `sha256=${crypto.createHmac('sha256', wa().appSecret).update(raw).digest('hex')}`;
  return safeEqual(header, want);
}

async function call(payload) {
  const res = await fetch(`${apiBase()}/${wa().apiVersion}/${wa().phoneNumberId}/messages`, {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: `Bearer ${wa().token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error || {};
    throw new Error(`WhatsApp send failed: ${String(e.message || res.status).slice(0, 200)}${e.code ? ` (code ${e.code})` : ''}`);
  }
  return data;
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function sendText(to, body) {
  return call({ to, type: 'text', text: { body: clip(body, 4000), preview_url: false } });
}

function sendButtons(to, body, buttons) {
  return call({
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: clip(body, 1000) },
      action: { buttons: buttons.slice(0, 3).map(([id, title]) => ({ type: 'reply', reply: { id, title: clip(title, 20) } })) },
    },
  });
}

function sendLink(to, body) {
  return call({
    to,
    type: 'interactive',
    interactive: {
      type: 'cta_url',
      body: { text: clip(body, 1000) },
      action: { name: 'cta_url', parameters: { display_text: 'Open TEMPOFX', url: brain.appUrl() } },
    },
  });
}

const MENU = [['plans', '💎 Plans & prices'], ['mentorship', '🎓 Mentorship'], ['vip', '👑 VIP group']];

// Shows "read" and "typing…" to the person while the answer is being written.
function typing(messageId) {
  return call({ status: 'read', message_id: messageId, typing_indicator: { type: 'text' } }).catch(() => {});
}

const seen = new Set();
function firstTime(id) {
  if (seen.has(id)) return false;
  seen.add(id);
  if (seen.size > 2000) seen.delete(seen.values().next().value);
  return true;
}

function cleanName(raw) {
  const n = String(raw || '').replace(/[\u0000-\u001f\u007f<>*_~`]/g, '').trim().slice(0, 40);
  return n || 'there';
}

const GREETING_RE = /^\s*(hi+|hello+|hey+|hallo|helo|yo|menu|start|good\s+(morning|afternoon|evening|day)|morning|evening|how far|chale)\b[\s!.,👋]*$/i;

async function fixedTo(to, kind, name) {
  const fixed = await brain.fixedReply(kind, name);
  if (!fixed) return false;
  if (kind === 'start') {
    const text = fixed.text.replace('Type your question, or tap a button below.', `Type your question, or tap a button below.\n\nApp: ${brain.appUrl()}\nFree channel: ${brain.CHANNEL}`);
    await sendButtons(to, text, MENU);
  } else if (kind === 'mentorship') {
    await sendText(to, fixed.text);
  } else {
    await sendLink(to, fixed.text);
  }
  return true;
}

async function handleMessage(msg, contacts) {
  if (!msg || typeof msg.from !== 'string' || !/^\d{6,20}$/.test(msg.from)) return;
  if (!firstTime(`m:${msg.id}`)) return;
  const to = msg.from;
  const contact = Array.isArray(contacts) ? contacts.find((c) => c && c.wa_id === to) || contacts[0] : null;
  const name = cleanName(contact && contact.profile && contact.profile.name);

  try {
    limiter.hit(`wa-min:${to}`, 8, 60 * 1000);
    limiter.hit(`wa-day:${to}`, 80, 24 * 60 * 60 * 1000);
  } catch {
    if (firstTime(`limit:${to}:${new Date().toISOString().slice(0, 13)}`)) {
      await sendText(to, `${name}, you have sent many messages in a short time. Please wait a little, then ask again. You can also open TEMPOFX: ${brain.appUrl()}`);
    }
    return;
  }

  // A tap on one of the menu buttons.
  if (msg.type === 'interactive' || msg.type === 'button') {
    const id = (msg.interactive && ((msg.interactive.button_reply && msg.interactive.button_reply.id) || (msg.interactive.list_reply && msg.interactive.list_reply.id)))
      || (msg.button && msg.button.payload) || '';
    if (['plans', 'how', 'vip', 'contact', 'start', 'mentorship'].includes(id)) {
      await fixedTo(to, id, name);
      return;
    }
  }

  const text = msg.type === 'text' && msg.text && typeof msg.text.body === 'string'
    ? msg.text.body.trim().slice(0, 1500)
    : msg.caption && typeof msg.caption === 'string' ? msg.caption.trim().slice(0, 1500)
      : msg.image && typeof msg.image.caption === 'string' ? msg.image.caption.trim().slice(0, 1500) : '';

  if (!text) {
    if (msg.type === 'image') {
      await sendLink(to, `Thanks ${name}. To get a signal for a chart picture, upload it in TEMPOFX on the Analyse page. You get BUY, SELL or WAIT with the entry, stop loss and take profits in seconds.`);
    } else if (msg.type === 'audio') {
      await sendText(to, `Thanks ${name}. I can't listen to voice notes yet. Please type your question and I will answer right away.`);
    } else {
      await sendText(to, `Thanks ${name}. Please type your question and I will answer right away.`);
    }
    return;
  }

  if (GREETING_RE.test(text)) {
    await fixedTo(to, 'start', name);
    return;
  }
  const lower = text.toLowerCase();
  if (['plans', 'price', 'prices', 'vip', 'contact', 'mentorship', 'how'].includes(lower)) {
    await fixedTo(to, lower.startsWith('pri') ? 'plans' : lower, name);
    return;
  }

  typing(msg.id);
  let reply;
  try {
    reply = await brain.aiReply(`wa:${to}`, name, text, { channel: 'WhatsApp' });
  } catch (err) {
    log('error', 'whatsapp bot answer failed', { error: err.message });
    reply = `Sorry ${name}, I could not answer just now. Please try again in a minute. You can also open TEMPOFX: ${brain.appUrl()}`;
  }
  await sendText(to, reply);
}

async function handlePayload(body) {
  if (!body || body.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) return;
  for (const entry of body.entry) {
    for (const change of Array.isArray(entry && entry.changes) ? entry.changes : []) {
      const value = change && change.value;
      if (!value || !Array.isArray(value.messages)) continue;
      // Only messages to the TEMPOFX number are answered.
      if (value.metadata && value.metadata.phone_number_id && value.metadata.phone_number_id !== wa().phoneNumberId) continue;
      for (const msg of value.messages) {
        try {
          await handleMessage(msg, value.contacts);
        } catch (err) {
          log('error', 'whatsapp message failed', { error: err.message });
        }
      }
    }
  }
}

module.exports = { configured, verifyChallenge, validSignature, handlePayload };
