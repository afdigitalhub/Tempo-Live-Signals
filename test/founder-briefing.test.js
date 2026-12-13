'use strict';

// The Telegram assistant knows the members only when the founder talks to it one-to-one,
// and it gives session hours that follow daylight saving.

const test = require('node:test');
const assert = require('node:assert/strict');
const { resetDatabase, startServer, client, TEST_DB } = require('./helpers');

process.env.DATABASE_URL = TEST_DB;
const bot = require('../server/lib/telegram-bot');

const PW = 'StrongPass2026';
let srv;

test.before(async () => {
  resetDatabase();
  srv = await startServer();
  await client(srv.base).post('/api/auth/register', { displayName: 'Fameye Adonle', email: 'founder@tempofx.test', password: PW });
  await client(srv.base).post('/api/auth/register', { displayName: 'Klent Afari', email: 'klent@test.dev', password: PW });
});
test.after(async () => { if (srv) await srv.stop(); });

test('the founder briefing lists members with their plan and usage, without the founder', async () => {
  const text = await bot.founderBriefing(new Date());
  assert.match(text, /Members right now: 1 /);
  assert.match(text, /Klent Afari \(klent@test\.dev\): joined .*plan free, 0 analyses/);
  assert.doesNotMatch(text, /founder@tempofx\.test/);
});

test('session hours follow winter and summer time', () => {
  assert.match(bot.sessionHours(new Date('2026-12-13T12:00:00Z')), /London 08:00 to 17:00, New York 13:00 to 22:00/);
  assert.match(bot.sessionHours(new Date('2026-07-13T12:00:00Z')), /London 07:00 to 16:00, New York 12:00 to 21:00/);
});
