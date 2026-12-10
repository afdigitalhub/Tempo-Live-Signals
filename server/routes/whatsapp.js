'use strict';

// Meta delivers WhatsApp messages for the TEMPOFX number here.

const { HttpError, bad } = require('../lib/http');
const bot = require('../lib/whatsapp-bot');

function register(router) {
  // Meta checks the address once when it is saved in the Meta dashboard.
  router.get('/api/whatsapp/webhook', async (ctx) => {
    const challenge = bot.verifyChallenge(ctx.query);
    if (!challenge) throw new HttpError(403, 'forbidden', 'Verification failed.');
    ctx.file = { type: 'text/plain; charset=utf-8', data: Buffer.from(challenge) };
  });

  // Every message is signed by Meta. The answer is sent separately, so Meta is told "received" at once.
  router.post('/api/whatsapp/webhook', async (ctx) => {
    if (!bot.configured()) throw new HttpError(404, 'not_found', 'Not found.');
    const raw = await ctx.raw(256 * 1024);
    if (!bot.validSignature(raw, ctx.req.headers['x-hub-signature-256'])) throw new HttpError(401, 'bad_signature', 'Invalid signature.');
    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      throw bad('Invalid JSON.');
    }
    bot.handlePayload(body).catch(() => {});
    return { ok: true };
  });
}

module.exports = { register };
