'use strict';

// Sends one chart image to the vision model and returns its structured reading.
// Supported provider: "anthropic" (Claude vision via the Anthropic Messages API).
// The API key lives only on the server (environment variable AI_API_KEY).

const config = require('../config');
const { SYSTEM_PROMPT, REPORT_TOOL, userPrompt } = require('./prompt');

class AnalysisError extends Error {
  constructor(message, { retryable = false } = {}) {
    super(message);
    this.retryable = retryable;
  }
}

async function anthropicAnalyse({ image, mime, hints }) {
  const body = {
    model: config.ai.model,
    max_tokens: 3000,
    temperature: 0,
    system: SYSTEM_PROMPT,
    tools: [REPORT_TOOL],
    tool_choice: { type: 'tool', name: REPORT_TOOL.name },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mime, data: image.toString('base64') } },
          { type: 'text', text: userPrompt(hints) },
        ],
      },
    ],
  };
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': config.ai.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  } catch (err) {
    throw new AnalysisError('The analysis service did not respond in time. Please try again.', { retryable: true });
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.error(JSON.stringify({ level: 'error', msg: 'AI provider error', status: res.status, body: text.slice(0, 500) }));
    if (res.status === 401 || res.status === 403) throw new AnalysisError('The analysis service rejected the server key. The founder needs to check AI_API_KEY.');
    if (res.status === 429 || res.status === 529 || res.status >= 500) throw new AnalysisError('The analysis service is busy right now. Please try again in a minute.', { retryable: true });
    throw new AnalysisError('The analysis service could not process this image.');
  }
  const data = await res.json();
  const block = (data.content || []).find((c) => c.type === 'tool_use' && c.name === REPORT_TOOL.name);
  if (!block || !block.input) throw new AnalysisError('The analysis service returned an incomplete answer. Please try again.', { retryable: true });
  return { raw: block.input, model: data.model || config.ai.model };
}

// Test-only provider: returns a reading the automated test suite wrote to a file.
// It refuses to run unless NODE_ENV is "test", so it can never answer real users.
function testFixture() {
  if (!config.isTest || !process.env.AI_TEST_FIXTURE_FILE) throw new AnalysisError('Analysis engine is misconfigured.');
  const data = JSON.parse(require('fs').readFileSync(process.env.AI_TEST_FIXTURE_FILE, 'utf8'));
  if (data.__error) throw new AnalysisError(data.__error, { retryable: Boolean(data.__retryable) });
  return { raw: data, model: 'test-fixture' };
}

async function analyseImage(args) {
  const { provider, apiKey } = config.ai;
  if (provider === 'test-fixture') return testFixture();
  if (provider === 'anthropic' && apiKey) return anthropicAnalyse(args);
  throw new AnalysisError('The analysis engine is not connected yet.');
}

module.exports = { analyseImage, AnalysisError };
