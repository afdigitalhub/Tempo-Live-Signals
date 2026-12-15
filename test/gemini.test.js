'use strict';

// Checks the AI brain's connections with simulated Google / OpenAI replies (no real network calls).

process.env.NODE_ENV = 'test';
process.env.AI_API_KEY = 'AQ.Ab8-test-only-not-real';
process.env.AI_PROVIDER = '';
process.env.AI_MODEL = 'claude-sonnet-5-5'; // wrong provider on purpose: must be ignored
process.env.OPENAI_API_KEY = 'sk-proj-test-only';
process.env.AI_HEDGE_MS = '200';
process.env.AI_WAIT_CHECK_MS = '1000';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:localpw@127.0.0.1:5433/tempofx_test';

const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../server/config');
const provider = require('../server/analysis/provider');
const { combineReports } = require('../server/analysis/validate');
const { sellReading } = require('./fixtures');

const realFetch = global.fetch;
let calls = [];
function mockFetch(handler) {
  calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, method: (opts && opts.method) || 'GET', body: opts && opts.body ? JSON.parse(opts.body) : null, headers: (opts && opts.headers) || {} });
    const r = handler(url, calls.length);
    return { ok: r.status === 200, status: r.status, json: async () => r.json, text: async () => (typeof r.text === 'string' ? r.text : JSON.stringify(r.json || {})) };
  };
}
const geminiAnswer = (obj) => ({ status: 200, json: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(obj) }] } }] } });
const openaiAnswer = (obj) => ({ status: 200, json: { choices: [{ message: { content: JSON.stringify(obj) } }] } });
const isGemini = (url) => url.includes('generativelanguage');
const args = { image: Buffer.from('fake-image'), mime: 'image/png', hints: {} };

test.afterEach(() => {
  global.fetch = realFetch;
  provider._resetGeminiFormat();
});

test('every key becomes an engine of the brain, with the right model names', () => {
  assert.deepEqual(config.ai.engines.map((e) => [e.provider, e.model]), [['gemini', 'gemini-3.5-flash'], ['openai', 'gpt-5-mini']]);
  assert.deepEqual(config.services().ai.engines, ['Google Gemini', 'OpenAI ChatGPT']);
});

test('all engines read the chart at the same time, each with the image and instructions', async () => {
  mockFetch((url) => (isGemini(url) ? geminiAnswer(sellReading()) : openaiAnswer(sellReading())));
  const results = await provider.analyseAll(args);
  assert.equal(results.length, 2);
  assert.ok(results.every((r) => r.raw && r.raw.decision === 'SELL'));
  const g = calls.find((c) => isGemini(c.url));
  assert.match(g.url, /models\/gemini-3\.5-flash:generateContent$/);
  assert.equal(g.headers['x-goog-api-key'], 'AQ.Ab8-test-only-not-real');
  assert.equal(g.body.contents[0].parts[0].inlineData.data, Buffer.from('fake-image').toString('base64'));
  assert.equal(g.body.generationConfig.responseMimeType, 'application/json');
  assert.equal(g.body.generationConfig.thinkingConfig.thinkingLevel, 'low');
  const o = calls.find((c) => c.url.includes('openai'));
  assert.equal(o.headers.authorization, 'Bearer sk-proj-test-only');
  assert.equal(o.body.model, 'gpt-5-mini');
  assert.equal(o.body.reasoning_effort, 'minimal');
  assert.match(o.body.messages[1].content[1].image_url.url, /^data:image\/png;base64,/);
});

test('if Gemini rejects the thinking setting, it is dropped and retried automatically', async () => {
  mockFetch((url) => {
    if (!isGemini(url)) return openaiAnswer(sellReading());
    const geminiCalls = calls.filter((c) => isGemini(c.url)).length;
    return geminiCalls === 1 ? { status: 400, text: 'Unknown name "thinkingConfig": thinking is not supported for this model' } : geminiAnswer(sellReading());
  });
  const results = await provider.analyseAll(args);
  const gCalls = calls.filter((c) => isGemini(c.url));
  assert.equal(gCalls.length, 2);
  assert.equal(gCalls[1].body.generationConfig.thinkingConfig, undefined);
  assert.equal(results.find((r) => r.engine === 'gemini').raw.decision, 'SELL');
});

test('if Gemini rejects a JSON format, the next one is tried and remembered', async () => {
  mockFetch((url) => {
    if (!isGemini(url)) return openaiAnswer(sellReading());
    const g = calls.filter((c) => isGemini(c.url)).length;
    return g === 1 ? { status: 400, text: 'Invalid JSON payload received. Unknown name "responseJsonSchema"' } : geminiAnswer(sellReading());
  });
  await provider.analyseAll(args);
  const g = calls.filter((c) => isGemini(c.url));
  assert.ok(g[1].body.generationConfig.responseFormat);
  calls.length = 0;
  await provider.analyseAll(args);
  assert.ok(calls.filter((c) => isGemini(c.url))[0].body.generationConfig.responseFormat, 'remembers the working format');
});

test('JSON wrapped in code fences and thinking parts are handled', async () => {
  mockFetch((url) => (isGemini(url)
    ? { status: 200, json: { candidates: [{ content: { parts: [{ text: 'thinking...', thought: true }, { text: '```json\n' + JSON.stringify(sellReading()) + '\n```' }] } }] } }
    : openaiAnswer(sellReading())));
  const results = await provider.analyseAll(args);
  assert.equal(results.find((r) => r.engine === 'gemini').raw.decision, 'SELL');
});

test('one engine failing does not stop the others', async () => {
  mockFetch((url) => (isGemini(url) ? geminiAnswer(sellReading()) : { status: 401, text: '{"error":{"code":"invalid_api_key"}}' }));
  const results = await provider.analyseAll(args);
  assert.equal(results.find((r) => r.engine === 'gemini').raw.decision, 'SELL');
  assert.match(results.find((r) => r.engine === 'openai').error.message, /rejected the server key/);
  const out = combineReports(results);
  assert.equal(out.decision, 'SELL');
  assert.equal(out.report.failedEngines.length, 1);
});

test('errors become clear messages', async () => {
  const cases = [
    [{ status: 429, text: 'RESOURCE_EXHAUSTED' }, /reached its limit/],
    [{ status: 404, text: 'model not found' }, /model name/],
    [{ status: 401, text: 'ACCESS_TOKEN_TYPE_UNSUPPORTED' }, /key type/],
    [{ status: 200, json: { candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] } }, /could not be analysed/],
  ];
  for (const [resp, re] of cases) {
    mockFetch(() => resp);
    const results = await provider.analyseAll(args);
    assert.match(results.find((r) => r.engine === 'gemini').error.message, re);
    provider._resetGeminiFormat();
  }
});

test('the regular check only reads model details: it never uses the daily allowance', async () => {
  mockFetch((url) => (url.includes(':generateContent') ? geminiAnswer({ text: 'OK' }) : { status: 200, json: { name: 'models/x' } }));
  const r = await provider.probe();
  assert.equal(r.engines[0].engine, 'gemini');
  assert.equal(r.engines[0].ok, true);
  const gem = calls.filter((c) => isGemini(c.url));
  assert.ok(gem.length >= 2, 'several Google models are checked');
  assert.ok(gem.every((c) => c.method === 'GET' && !c.url.includes(':generateContent')), 'no request that counts against the allowance');
});

test('when a model uses up its free daily allowance, the next one answers straight away', async () => {
  const quota = { status: 429, text: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 20. Generate content requests per day limit exceeded on Free Tier.' };
  mockFetch((url) => {
    if (!isGemini(url)) return openaiAnswer(sellReading());
    if (url.includes('gemini-3.5-flash') || url.includes('gemini-3.8-flash')) return quota;
    return geminiAnswer(sellReading());
  });
  const g = (await provider.analyseAll(args)).find((r) => r.engine === 'gemini');
  assert.equal(g.raw.decision, 'SELL');
  assert.ok(!['gemini-3.5-flash', 'gemini-3.8-flash'].includes(g.model), 'an unused model answered');
  // The used-up models are skipped next time, without even asking.
  calls.length = 0;
  await provider.analyseAll(args);
  assert.ok(!calls.some((c) => /gemini-3\.5-flash:|gemini-3\.8-flash:/.test(c.url)));
});

test('models that say "busy" are skipped at once until one answers', async () => {
  let n = 0;
  mockFetch((url) => {
    if (!isGemini(url)) return openaiAnswer(sellReading());
    n += 1;
    return n <= 3 ? { status: 503, text: 'This model is currently experiencing high demand.' } : geminiAnswer(sellReading());
  });
  const g = (await provider.analyseAll(args)).find((r) => r.engine === 'gemini');
  assert.equal(g.raw.decision, 'SELL', 'the fourth model answered');
  assert.equal(n, 4);
});

test('when every model is out of today\'s allowance, members are told when it refreshes', async () => {
  mockFetch((url) => (isGemini(url) ? { status: 429, text: 'Quota exceeded: requests per day' } : openaiAnswer(sellReading())));
  const g = (await provider.analyseAll(args)).find((r) => r.engine === 'gemini');
  assert.match(g.error.message, /used today's free AI allowance\. It refreshes at \d\d:\d\d GMT/);
  const r = await provider.probe();
  assert.equal(r.engines.find((e) => e.engine === 'gemini').ok, false);
  assert.match(r.engines.find((e) => e.engine === 'gemini').reason, /free daily AI allowance is used up/);
});

test('the brain uses the fastest working Google model and skips a stuck one', async () => {
  // gemini-3.5-flash is "stuck" (busy), gemini-3.8-flash answers.
  mockFetch((url) => {
    if (!isGemini(url)) return openaiAnswer(sellReading());
    if (url.includes('gemini-3.5-flash')) return { status: 503, text: 'overloaded' };
    return url.includes('gemini-3.8-flash') ? geminiAnswer(sellReading()) : { status: 404, text: 'not found' };
  });
  const results = await provider.analyseAll(args);
  const g = results.find((r) => r.engine === 'gemini');
  assert.equal(g.raw.decision, 'SELL');
  assert.equal(g.model, 'gemini-3.8-flash');
  // Next analysis goes straight to the healthy model.
  calls.length = 0;
  await provider.analyseAll(args);
  assert.match(calls.find((c) => isGemini(c.url)).url, /gemini-3\.8-flash/);
});

// ---------- Combining engines ----------
const tag = (label, raw) => ({ engine: label, label, model: label, raw, ms: 10 });

test('two engines agreeing on SELL raise confidence slightly', () => {
  const out = combineReports([tag('A', sellReading()), tag('B', sellReading())]);
  assert.equal(out.decision, 'SELL');
  const single = combineReports([tag('A', sellReading())]);
  assert.ok(out.confidence <= 90, `two agreeing analyses show at most 90 (got ${out.confidence})`);
  assert.ok(single.confidence <= 80, `one analysis alone shows at most 80 (got ${single.confidence})`);
  assert.ok(out.confidence > single.confidence);
  assert.equal(out.report.consensus, 'Double-checked: 2 of 2 analyses agree on SELL.');
});

test('engines that disagree on direction give WAIT', () => {
  const buy = sellReading({ top: { decision: 'BUY' }, setup: { entry_low: 1.0760, entry_high: 1.0770, stop_loss: 1.0740, take_profit_1: 1.0820, take_profit_2: 1.0860 } });
  const out = combineReports([tag('A', sellReading()), tag('B', buy)]);
  assert.equal(out.decision, 'WAIT');
  assert.ok(out.report.downgradeReasons[0].includes('disagree'));
});

test('a single SELL against a WAIT gives WAIT (a trade needs the majority)', () => {
  const wait = sellReading({ top: { decision: 'WAIT' } });
  const out = combineReports([tag('A', sellReading()), tag('B', wait)]);
  assert.equal(out.decision, 'WAIT');
});

test('a SELL plus an analysis that also saw a SELL but whose target was too close gives SELL with the checked levels', () => {
  const tooClose = sellReading({ setup: { take_profit_1: 1.0850, take_profit_2: 1.0840 } });
  const out = combineReports([tag('A', sellReading()), tag('B', tooClose)]);
  assert.equal(out.decision, 'SELL');
  assert.equal(out.report.setup.takeProfit1, 1.0812, 'the levels that passed the checks are used');
  assert.match(out.report.consensus, /2 of 2 analyses see a SELL/);
  assert.ok(out.confidence <= 80);
});

test('a SELL against an analysis that leaned BUY still gives WAIT', () => {
  const buyTooClose = sellReading({ top: { decision: 'BUY' }, setup: { entry_low: 1.0866, entry_high: 1.0870, stop_loss: 1.0840, take_profit_1: 1.0880, take_profit_2: 1.0890 } });
  const out = combineReports([tag('A', sellReading()), tag('B', buyTooClose)]);
  assert.equal(out.decision, 'WAIT');
});

test('three engines: two SELL and one WAIT gives SELL', () => {
  const wait = sellReading({ top: { decision: 'WAIT' } });
  const out = combineReports([tag('A', sellReading()), tag('B', sellReading()), tag('C', wait)]);
  assert.equal(out.decision, 'SELL');
  assert.equal(out.report.consensus, 'Double-checked: 2 of 3 analyses agree on SELL.');
});

test('if every engine fails, the real reason is reported', () => {
  const { AnalysisError } = provider;
  assert.throws(() => combineReports([{ engine: 'A', label: 'A', error: new AnalysisError('The analysis service is busy right now.', { retryable: true }) }]), /busy/);
});

test('a slow chart is sent to a second model, the first answer wins and the slow one is cancelled', async () => {
  let aborted = false;
  global.fetch = async (url, opts) => {
    if (!isGemini(url)) return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(sellReading()) } }] }), text: async () => '' };
    if (/gemini-3\.5-flash:/.test(url)) {
      // The preferred model hangs; it must be cancelled when the second model answers.
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve({ ok: true, status: 200, json: async () => geminiAnswer(sellReading()).json, text: async () => '' }), 5000);
        opts.signal.addEventListener('abort', () => { clearTimeout(t); aborted = true; reject(new Error('aborted')); });
      });
    }
    return { ok: true, status: 200, json: async () => geminiAnswer(sellReading()).json, text: async () => '' };
  };
  const started = Date.now();
  const results = await provider.analyseAll(args);
  const g = results.find((r) => r.engine === 'gemini');
  assert.ok(g.raw && g.raw.decision === 'SELL');
  assert.notEqual(g.model, 'gemini-3.5-flash', 'the faster second model answered');
  assert.ok(Date.now() - started < 2000, 'no waiting for the slow model');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(aborted, true, 'the slow request was cancelled');
  assert.ok(provider.modelHealth.get('gemini-3.5-flash').answerMs >= 150, 'the slow model is remembered as slow');
});

test('a chart that answers quickly uses one request only', async () => {
  mockFetch((url) => (isGemini(url) ? geminiAnswer(sellReading()) : openaiAnswer(sellReading())));
  await provider.analyseAll(args);
  assert.equal(calls.filter((c) => isGemini(c.url)).length, 1);
});

test('speed: a slow engine never holds the answer back; an engine out of credit is skipped', async () => {
  // GPT is slow (3 s); Gemini answers at once. The result comes after the short grace period, not after GPT.
  {
    calls = [];
    global.fetch = async (url, opts) => {
      calls.push({ url });
      if (url.includes('openai')) await new Promise((r) => setTimeout(r, 3000));
      const r = isGemini(url) ? geminiAnswer(sellReading()) : openaiAnswer(sellReading());
      return { ok: true, status: 200, json: async () => r.json, text: async () => JSON.stringify(r.json) };
    };
  }
  // A SELL waits for the slow second opinion, so a trade is double-checked.
  let t = Date.now();
  let results = await provider.analyseAll(args);
  let took = Date.now() - t;
  assert.ok(took >= 2900 && took < 4500, `a trade waits for the second analysis (${took} ms)`);
  assert.equal(combineReports(results).report.consensus, 'Double-checked: 2 of 2 analyses agree on SELL.');
  // A WAIT waits for the other engine only up to the WAIT check time (1 s in tests), then the slow engine is left out.
  const waitReading = sellReading({ top: { decision: 'WAIT' } });
  global.fetch = async (url) => {
    calls.push({ url });
    if (url.includes('openai')) await new Promise((r) => setTimeout(r, 3000));
    const r = isGemini(url) ? geminiAnswer(waitReading) : openaiAnswer(waitReading);
    return { ok: true, status: 200, json: async () => r.json, text: async () => JSON.stringify(r.json) };
  };
  t = Date.now();
  results = await provider.analyseAll(args);
  took = Date.now() - t;
  assert.ok(took < 1500, `a WAIT answers in ${took} ms`);
  assert.ok(results.find((r) => r.engine === 'openai').late);

  // OpenAI out of credit: reported plainly, not retried, then skipped so it costs no time.
  mockFetch((url) => (isGemini(url) ? geminiAnswer(sellReading()) : { status: 429, text: '{"error":{"type":"insufficient_quota","code":"credit_balance_exhausted"}}' }));
  const r1 = await provider.analyseAll(args);
  assert.match(r1.find((r) => r.engine === 'openai').error.message, /no credit left/);
  assert.equal(calls.filter((c) => c.url.includes('openai')).length, 1, 'not retried');
  mockFetch((url) => (isGemini(url) ? geminiAnswer(sellReading()) : openaiAnswer(sellReading())));
  const r2 = await provider.analyseAll(args);
  assert.equal(calls.filter((c) => c.url.includes('openai')).length, 0, 'skipped while out of credit');
  assert.equal(r2.length, 1);
});

test('fastest known Gemini model goes first, the quickest one is the backup; unknown before slow', () => {
  const engine = config.ai.engines.find((e) => e.provider === 'gemini');
  provider._setModelHealth({
    'gemini-3.5-flash': { answerMs: 16000, at: Date.now() },
    'gemini-3.8-flash': { answerMs: 22000, at: Date.now() },
    'gemini-3-flash-preview': { answerMs: 6000, at: Date.now() },
    'gemini-3.5-flash-lite': { answerMs: 2500, at: Date.now() },
  });
  const order = provider._geminiOrder(engine);
  assert.equal(order[0], 'gemini-3-flash-preview');
  assert.equal(order[1], 'gemini-3.5-flash-lite');
  assert.ok(order.indexOf('gemini-3.7-flash') < order.indexOf('gemini-3.5-flash'), 'unknown before slow');
  assert.equal(order[order.length - 1], 'gemini-3.8-flash');
});

test('if GPT refuses the quickest thinking setting, it retries once with low', async () => {
  let n = 0;
  mockFetch((url) => {
    if (isGemini(url)) return geminiAnswer(sellReading());
    n += 1;
    return n === 1 ? { status: 400, text: '{"error":{"message":"Unsupported value: \'minimal\' for reasoning_effort"}}' } : openaiAnswer(sellReading());
  });
  const results = await provider.analyseAll(args);
  const oCalls = calls.filter((c) => c.url.includes('openai'));
  assert.equal(oCalls.length, 2);
  assert.equal(oCalls[1].body.reasoning_effort, 'low');
  assert.equal(results.find((r) => r.engine === 'openai').raw.decision, 'SELL');
});

test('a weaker single analysis waits for a second opinion', () => {
  const weaker = sellReading({ evidence: { momentum_supports: false, indicators_support: false, room_to_target: false } });
  const single = combineReports([tag('A', weaker)]);
  if (single.decision === 'WAIT') assert.ok(single.report.downgradeReasons.length > 0);
  assert.ok(single.decision === 'WAIT' || single.confidence >= require('../server/analysis/validate').SINGLE_TRADE_MIN, `a single-check trade needs the single-check minimum (got ${single.confidence})`);
});
