'use strict';

// A GPT key bought through OpenRouter ("sk-or-…") works as the GPT engine, next to Gemini.

process.env.NODE_ENV = 'test';
process.env.AI_API_KEY = 'AQ.Ab8-test-only-not-real';
process.env.AI_PROVIDER = '';
process.env.OPENAI_API_KEY = 'sk-proj-old-key-without-credit';
process.env.OPENROUTER_API_KEY = 'sk-or-v1-test-only';
process.env.AI_HEDGE_MS = '200';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:localpw@127.0.0.1:5433/tempofx_test';

const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../server/config');
const provider = require('../server/analysis/provider');
const { sellReading } = require('./fixtures');

test('OpenRouter becomes the GPT engine and is asked for GPT-5 mini with quick thinking', async () => {
  const gpt = config.ai.engines.find((e) => e.provider === 'openai');
  assert.equal(gpt.via, 'openrouter');
  assert.equal(gpt.model, 'openai/gpt-4.1-mini');
  assert.equal(config.ai.engines.length, 2);
  const seen = [];
  const real = global.fetch;
  global.fetch = async (url, opts) => {
    seen.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });
    const json = url.includes('generativelanguage')
      ? { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(sellReading()) }] } }] }
      : { choices: [{ message: { content: JSON.stringify(sellReading()) } }] };
    return { ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json) };
  };
  try {
    const results = await provider.analyseAll({ image: Buffer.from('x'), mime: 'image/png', hints: {} });
    assert.ok(results.every((r) => r.raw && r.raw.decision === 'SELL'));
    const o = seen.find((c) => c.url.includes('openrouter'));
    assert.equal(o.url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(o.headers.authorization, 'Bearer sk-or-v1-test-only');
    assert.equal(o.body.model, 'openai/gpt-4.1-mini');
    assert.equal(o.body.reasoning, undefined, 'a fast model that does not need a thinking setting');
    assert.ok(!seen.some((c) => c.url.includes('api.openai.com')), 'the old key is not used');
  } finally {
    global.fetch = real;
  }
});
