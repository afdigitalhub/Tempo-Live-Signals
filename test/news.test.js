'use strict';

// News Shield: which markets news moves, signals turn to WAIT around it, and only staff manage the list.

const test = require('node:test');
const assert = require('node:assert/strict');
const news = require('../server/lib/news');
const { resetDatabase, startServer, client, waitForAnalysis } = require('./helpers');
const { sellReading, fakePng } = require('./fixtures');

test('US news moves USD pairs, gold, US indices and crypto; not synthetic indices', () => {
  const usd = { currency: 'USD' };
  for (const i of ['EURUSD', 'XAUUSD', 'US30', 'NAS100', 'BTCUSD', 'USDJPY']) assert.ok(news.affects(usd, i), i);
  for (const i of ['EURGBP', 'Volatility 75 Index', 'Boom 1000 Index']) assert.ok(!news.affects(usd, i), i);
  assert.ok(news.affects({ currency: 'EUR' }, 'EURGBP'));
  assert.ok(news.affects({ currency: 'EUR' }, 'GER40'));
  assert.ok(news.affects({ currency: 'USD' }, null), 'an unknown instrument is protected too');
});

test('a BUY or SELL becomes WAIT while the shield is on, with the plan for after the news', () => {
  const at = new Date(Date.now() + 10 * 60000);
  const ev = news.publicEvent({ id: 'x', title: 'FOMC rate decision', currency: 'USD', impact: 'high', at, before_min: 60, after_min: 90 });
  assert.equal(ev.active, true);
  const out = news.applyShield({ status: 'completed', decision: 'SELL', report: { decision: 'SELL', downgradeReasons: [] } }, [ev]);
  assert.equal(out.decision, 'WAIT');
  assert.equal(out.report.downgradedToWait, true);
  assert.match(out.report.downgradeReasons[0], /News Shield: FOMC rate decision \(USD\)/);
  assert.match(out.report.waitTrigger, /fresh chart/);
  const wait = news.applyShield({ status: 'completed', decision: 'WAIT', report: { decision: 'WAIT' } }, [ev]);
  assert.match(wait.report.priceNotes[0], /News Shield/);
});

test('News Shield end to end: staff add news, members see it, signals during it say WAIT', async () => {
  resetDatabase();
  const app = await startServer();
  try {
    const founder = client(app.base);
    await founder.post('/api/auth/register', { displayName: 'Founder', email: 'founder@tempofx.test', password: 'StrongPass2026' });
    const member = client(app.base);
    await member.post('/api/auth/register', { displayName: 'Kofi Mensah', email: 'kofi@news.test', password: 'StrongPass2026' });

    // Members cannot add or remove news.
    const soon = new Date(Date.now() + 10 * 60000).toISOString();
    assert.equal((await member.post('/api/admin/news', { title: 'Fake', currency: 'USD', at: soon })).status, 403);
    // Bad input is refused with a clear message.
    assert.equal((await founder.post('/api/admin/news', { title: 'NFP', currency: 'XYZ', at: soon })).status, 400);
    assert.equal((await founder.post('/api/admin/news', { title: 'NFP', currency: 'USD', at: 'not a date' })).status, 400);

    const add = await founder.post('/api/admin/news', { title: 'US jobs report (NFP)', currency: 'USD', impact: 'high', at: soon });
    assert.equal(add.status, 201, JSON.stringify(add.data));
    const list = await member.get('/api/news');
    assert.ok(list.data.events.some((e) => e.title === 'US jobs report (NFP)' && e.active));
    assert.equal(list.data.active.length >= 1, true);

    // A SELL on EURUSD during the shield is shown as WAIT with the reason.
    app.setFixture(sellReading());
    const up = await member.upload('/api/analyses', fakePng());
    const done = await waitForAnalysis(member, up.data.analysis.id);
    assert.equal(done.decision, 'WAIT');
    assert.ok(done.report.downgradeReasons.some((m) => m.includes('News Shield')));
    assert.ok(done.report.newsShield);

    // Removing the news lifts the shield (all scheduled news is removed here, because the real FOMC may be on right now).
    for (const e of (await founder.get('/api/admin/news')).data.events) await founder.del(`/api/admin/news/${e.id}`);
    app.setFixture(sellReading());
    const up2 = await member.upload('/api/analyses', fakePng());
    const done2 = await waitForAnalysis(member, up2.data.analysis.id);
    assert.equal(done2.decision, 'SELL');
  } finally {
    await app.stop();
  }
});
