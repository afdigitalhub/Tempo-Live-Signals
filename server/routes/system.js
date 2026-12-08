'use strict';

const config = require('../config');
const db = require('../db');
const { requireUser } = require('../lib/router');
const { getConfig } = require('../lib/common');

function register(router) {
  // Public health check used by Render. Reveals nothing sensitive.
  router.get('/api/health', async (ctx) => {
    const t0 = Date.now();
    try {
      await db.query('SELECT 1');
      return { ok: true, database: 'ok', latencyMs: Date.now() - t0, version: config.version };
    } catch {
      ctx.status = 503;
      return { ok: false, database: 'unavailable', version: config.version };
    }
  });

  // Public settings the sign-up page needs.
  router.get('/api/public/config', async () => ({
    registrationsOpen: (await getConfig('registrations_open', true)) === true,
  }));

  // Service status shown inside the app so nothing is ever silently faked.
  router.get('/api/status', requireUser, async () => ({ services: config.services(), version: config.version }));
}

module.exports = { register };
