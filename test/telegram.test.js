'use strict';

// The VIP invite link is only ever given to paying members and staff.

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const { resetDatabase, startServer, client, TEST_DB } = require('./helpers');

test('VIP link: hidden from free members, given to Pro, founder can change it', async () => {
  resetDatabase();
  const app = await startServer();
  try {
    const founder = client(app.base);
    await founder.post('/api/auth/register', { displayName: 'Founder', email: 'founder@tempofx.test', password: 'StrongPass2026' });
    const member = client(app.base);
    await member.post('/api/auth/register', { displayName: 'Esi Owusu', email: 'esi@tg.test', password: 'StrongPass2026' });

    assert.equal((await founder.put('/api/admin/telegram', { vip: 'https://evil.com/x' })).status, 400);
    assert.equal((await member.put('/api/admin/telegram', { vip: 'https://t.me/+AbCdEf12345' })).status, 403);
    assert.equal((await founder.put('/api/admin/telegram', { vip: 'https://t.me/+AbCdEf12345' })).status, 200);

    const free = await member.get('/api/telegram');
    assert.equal(free.data.channel, 'https://t.me/tempofxsignals');
    assert.equal(free.data.vip, null);
    assert.equal(free.data.vipLocked, true);
    assert.equal((await founder.get('/api/telegram')).data.vip, 'https://t.me/+AbCdEf12345');

    execFileSync('psql', [TEST_DB, '-q', '-c', "UPDATE users SET plan = 'pro', plan_until = now() + interval '30 days' WHERE email = 'esi@tg.test'"]);
    const pro = await member.get('/api/telegram');
    assert.equal(pro.data.vip, 'https://t.me/+AbCdEf12345');

    execFileSync('psql', [TEST_DB, '-q', '-c', "UPDATE users SET plan_until = now() - interval '1 day' WHERE email = 'esi@tg.test'"]);
    assert.equal((await member.get('/api/telegram')).data.vip, null, 'an expired plan loses the VIP link');
  } finally {
    await app.stop();
  }
});
