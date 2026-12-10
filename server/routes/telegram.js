'use strict';

// TEMPOFX on Telegram. The free channel is for everyone; the VIP invite link is only ever sent to
// members with an active Pro or Pro Max plan (and staff), so it cannot be found in the app's code.

const db = require('../db');
const { requireUser, requireRole } = require('../lib/router');
const { bad, HttpError } = require('../lib/http');
const { audit } = require('../lib/common');
const plans = require('../lib/plans');
const bot = require('../lib/telegram-bot');

const CHANNEL = 'https://t.me/tempofxsignals';
const VIP_RE = /^https:\/\/t\.me\/\+[A-Za-z0-9_-]{8,64}$/;

async function vipLink() {
  const row = await db.one("SELECT value FROM app_config WHERE key = 'telegram_vip'");
  return row && typeof row.value === 'string' && VIP_RE.test(row.value) ? row.value : null;
}

function register(router) {
  router.get('/api/telegram', requireUser, async (ctx) => {
    const paying = plans.atLeast(ctx.user, 'pro');
    return { channel: CHANNEL, vip: paying ? await vipLink() : null, vipLocked: !paying };
  });

  // Telegram delivers messages sent to the TEMPOFX Assistant bot here. Only Telegram knows the secret header.
  // The answer is sent separately, so Telegram is told "received" at once and never retries.
  router.post('/api/telegram/bot', async (ctx) => {
    if (!bot.validSecret(ctx.req.headers['x-telegram-bot-api-secret-token'])) throw new HttpError(404, 'not_found', 'Not found.');
    const update = await ctx.json();
    bot.handleUpdate(update);
    return { ok: true };
  });

  router.put('/api/admin/telegram', requireRole('founder'), async (ctx) => {
    const body = await ctx.json();
    const link = typeof body.vip === 'string' ? body.vip.trim() : '';
    if (!VIP_RE.test(link)) throw bad('Paste the VIP invite link, like https://t.me/+AbCdEf123.');
    await db.query("INSERT INTO app_config (key, value) VALUES ('telegram_vip', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(link)]);
    await audit(ctx, 'admin.telegram_vip_changed', {});
    return { ok: true };
  });
}

module.exports = { register, vipLink, CHANNEL };
