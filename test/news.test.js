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

test('news phases: before and spike block trades; after the spike the signal stands with half-lot rules', () => {
  const base = Date.now();
  const mk = (offsetMin) => news.publicEvent({ id: 'f', title: 'FOMC rate decision and press conference', currency: 'USD', impact: 'high', at: new Date(base - offsetMin * 60000), before_min: 60, after_min: 90, spike_min: 45 });
  const sell = () => ({ status: 'completed', decision: 'SELL', report: { decision: 'SELL', downgradeReasons: [] } });
  const before = mk(-20);
  assert.equal(before.phase, 'before');
  assert.equal(news.applyShield(sell(), [before]).decision, 'WAIT');
  const spike = mk(10);
  assert.equal(spike.phase, 'spike');
  const s = news.applyShield(sell(), [spike]);
  assert.equal(s.decision, 'WAIT');
  assert.match(s.report.downgradeReasons[0], /still spiking/);
  const post = mk(60);
  assert.equal(post.phase, 'post');
  const p = news.applyShield(sell(), [post]);
  assert.equal(p.decision, 'SELL', 'after the spike the post-news trade is allowed');
  assert.match(p.report.priceNotes[0], /half your normal lot/);
  // Another event still before or spiking blocks, even if one is in its post phase.
  assert.equal(news.applyShield(sell(), [post, before]).decision, 'WAIT');
});

test('the AI is told about just-released news and how to trade the post-news move', () => {
  const { userPrompt } = require('../server/analysis/prompt');
  const p = userPrompt({ instrument: 'XAUUSD', news: 'High-impact USD news (FOMC) was released 50 minutes ago. Trade only in the direction price chose after the release.' }, new Date('2026-12-09T19:50:00Z'));
  assert.match(p, /News: High-impact USD news \(FOMC\) was released 50 minutes ago/);
});
