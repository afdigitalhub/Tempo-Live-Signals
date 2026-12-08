'use strict';

// Checks the Google Gemini connection with simulated Google replies (no real network calls).

process.env.NODE_ENV = 'test';
process.env.AI_API_KEY = 'AIzaSyTEST-not-a-real-key';
process.env.AI_MODEL = 'claude-sonnet-5-5'; // wrong provider on purpose: must be ignored
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:localpw@127.0.0.1:5433/tempofx_test';

const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../server/config');
const provider = require('../server/analysis/provider');
const { buildReport } = require('../server/analysis/validate');
const { sellReading } = require('./fixtures');

const realFetch = global.fetch;
let calls = [];
function mockFetch(responses) {
  calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body), headers: opts.headers });
    const r = responses.shift();
    return {
      ok: r.status === 200,
      status: r.status,
      json: async () => r.json,
      text: async () => (typeof r.text === 'string' ? r.text : JSON.stringify(r.json || {})),
    };
  };
}
const answer = (obj, extra = {}) => ({ status: 200, json: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(obj) }] }, ...extra }] } });

test.afterEach(() => {
  global.fetch = realFetch;
  provider._resetGeminiFormat();
});

test('a Google key is recognised and the Claude model name is replaced with a Gemini model', () => {
  assert.equal(config.ai.provider, 'gemini');
  assert.equal(config.ai.model, 'gemini-3.5-flash');
  assert.equal(config.services().ai.configured, true);
});

test('newer Google keys starting with AQ. are recognised too', () => {
  const { execFileSync } = require('child_process');
  const out = execFileSync(process.execPath, ['-e', "console.log(require('./server/config').ai.provider)"], {
    cwd: require('path').join(__dirname, '..'),
    env: { ...process.env, AI_API_KEY: 'AQ.Ab8-test-only', AI_PROVIDER: '' },
  }).toString().trim();
  assert.equal(out, 'gemini');
});

test('Gemini receives the image, the instructions and the JSON format, and the report is validated', async () => {
  mockFetch([answer(sellReading())]);
  const r = await provider.analyseImage({ image: Buffer.from('fake-image'), mime: 'image/png', hints: {} });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /models\/gemini-3\.5-flash:generateContent$/);
  assert.equal(calls[0].headers['x-goog-api-key'], 'AIzaSyTEST-not-a-real-key');
  const parts = calls[0].body.contents[0].parts;
  assert.equal(parts[0].inlineData.mimeType, 'image/png');
  assert.equal(parts[0].inlineData.data, Buffer.from('fake-image').toString('base64'));
  assert.ok(calls[0].body.systemInstruction.parts[0].text.includes('Never invent prices'));
  assert.equal(calls[0].body.generationConfig.responseFormat.text.mimeType, 'application/json');
  const out = buildReport(r.raw);
  assert.equal(out.decision, 'SELL');
  assert.equal(out.report.riskReward.tp1, 2.07);
});

test('if Google rejects the first format, the next one is tried automatically and remembered', async () => {
  mockFetch([
    { status: 400, text: '{"error":{"code":400,"message":"Invalid JSON payload received. Unknown name \\"responseFormat\\" at \'generation_config\': Cannot find field."}}' },
    answer(sellReading()),
    answer(sellReading()),
  ]);
  await provider.analyseImage({ image: Buffer.from('x'), mime: 'image/jpeg', hints: {} });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.generationConfig.responseMimeType, 'application/json');
  assert.ok(calls[1].body.generationConfig.responseJsonSchema);
  await provider.analyseImage({ image: Buffer.from('x'), mime: 'image/jpeg', hints: {} });
  assert.equal(calls.length, 3);
  assert.ok(calls[2].body.generationConfig.responseJsonSchema, 'remembers the working format');
});

test('the last fallback puts the schema in the prompt', async () => {
  const reject = { status: 400, text: 'Invalid JSON payload received. Unknown name "responseJsonSchema"' };
  mockFetch([{ ...reject, text: 'Unknown name "responseFormat"' }, reject, answer(sellReading())]);
  await provider.analyseImage({ image: Buffer.from('x'), mime: 'image/png', hints: {} });
  assert.equal(calls.length, 3);
  const lastParts = calls[2].body.contents[0].parts;
  assert.match(lastParts[lastParts.length - 1].text, /JSON Schema/);
});

test('JSON wrapped in code fences and thinking parts are handled', async () => {
  mockFetch([{ status: 200, json: { candidates: [{ content: { parts: [{ text: 'thinking...', thought: true }, { text: '```json\n' + JSON.stringify(sellReading()) + '\n```' }] } }] } }]);
  const r = await provider.analyseImage({ image: Buffer.from('x'), mime: 'image/png', hints: {} });
  assert.equal(r.raw.decision, 'SELL');
});

test('Google errors become clear messages for the trader', async () => {
  const cases = [
    [{ status: 400, text: '{"error":{"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}' }, /rejected the server key/, false],
    [{ status: 429, text: '{"error":{"status":"RESOURCE_EXHAUSTED"}}' }, /reached its limit/, true],
    [{ status: 503, text: 'overloaded' }, /busy/, true],
    [{ status: 404, text: 'model not found' }, /AI_MODEL/, false],
    [{ status: 200, json: { candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] } }, /could not be analysed/, false],
    [{ status: 200, json: { candidates: [{ content: { parts: [{ text: 'not json at all' }] } }] } }, /incomplete answer/, true],
  ];
  for (const [resp, re, retryable] of cases) {
    mockFetch([resp]);
    await assert.rejects(provider.analyseImage({ image: Buffer.from('x'), mime: 'image/png', hints: {} }), (err) => {
      assert.match(err.message, re);
      assert.equal(err.retryable, retryable);
      return true;
    });
    provider._resetGeminiFormat();
  }
});

test('the start-up check sends no image and reports success', async () => {
  mockFetch([answer({ ...sellReading(), readable: false })]);
  const r = await provider.probe();
  assert.equal(r.ok, true);
  assert.equal(r.provider, 'gemini');
  assert.equal(calls[0].body.contents[0].parts.some((p) => p.inlineData), false);
});

test('the start-up check reports a bad key clearly', async () => {
  mockFetch([{ status: 400, text: 'API key not valid' }]);
  const r = await provider.probe();
  assert.equal(r.ok, false);
  assert.match(r.reason, /rejected the server key/);
});
