'use strict';

// Sends one chart image to the vision model and returns its structured reading.
// Supported providers: "gemini" (Google, free tier available) and "anthropic" (Claude vision).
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

// ---------- Google Gemini ----------
// Google has used more than one name for the "answer in this JSON format" setting.
// We try the current one first and fall back automatically, remembering whichever works.
const GEMINI_FORMATS = [
  (gc, schema) => ({ ...gc, responseFormat: { text: { mimeType: 'application/json', schema } } }),
  (gc, schema) => ({ ...gc, responseMimeType: 'application/json', responseJsonSchema: schema }),
  (gc) => ({ ...gc, responseMimeType: 'application/json' }), // schema given in the prompt instead
];
let geminiFormat = 0;

function isFormatRejection(status, text) {
  return status === 400 && /unknown name|invalid json payload|cannot find field|responseFormat|responseJsonSchema|response_format|response_json_schema/i.test(text);
}

function parseGeminiJson(data) {
  const cand = data && data.candidates && data.candidates[0];
  if (!cand) {
    const blocked = data && data.promptFeedback && data.promptFeedback.blockReason;
    throw new AnalysisError(blocked ? 'This image could not be analysed. Please upload a normal chart screenshot.' : 'The analysis service returned an empty answer. Please try again.', { retryable: !blocked });
  }
  if (cand.finishReason === 'SAFETY' || cand.finishReason === 'PROHIBITED_CONTENT') {
    throw new AnalysisError('This image could not be analysed. Please upload a normal chart screenshot.');
  }
  const parts = (cand.content && cand.content.parts) || [];
  let text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try {
    const obj = JSON.parse(text);
    if (!obj || typeof obj !== 'object') throw new Error('not an object');
    return obj;
  } catch {
    throw new AnalysisError('The analysis service returned an incomplete answer. Please try again.', { retryable: true });
  }
}

async function geminiRequest(parts, { timeoutMs = 90_000 } = {}) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.ai.model)}:generateContent`;
  const schema = REPORT_TOOL.input_schema;
  const baseConfig = { temperature: 0, maxOutputTokens: 8192 };
  for (let i = geminiFormat; i < GEMINI_FORMATS.length; i++) {
    const fmtParts = i === 2
      ? [...parts, { text: `Return ONLY a JSON object that follows this JSON Schema exactly:\n${JSON.stringify(schema)}` }]
      : parts;
    const body = {
      systemInstruction: { parts: [{ text: `${SYSTEM_PROMPT}\n\nInstead of calling a tool, return the report as a single JSON object.` }] },
      contents: [{ role: 'user', parts: fmtParts }],
      generationConfig: GEMINI_FORMATS[i](baseConfig, schema),
    };
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'x-goog-api-key': config.ai.apiKey, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new AnalysisError('The analysis service did not respond in time. Please try again.', { retryable: true });
    }
    if (res.ok) {
      geminiFormat = i;
      return parseGeminiJson(await res.json());
    }
    const text = await res.text().catch(() => '');
    if (isFormatRejection(res.status, text) && i < GEMINI_FORMATS.length - 1) {
      console.error(JSON.stringify({ level: 'warn', msg: 'Gemini format rejected, trying next', format: i, body: text.slice(0, 300) }));
      continue;
    }
    console.error(JSON.stringify({ level: 'error', msg: 'AI provider error', provider: 'gemini', status: res.status, body: text.slice(0, 500) }));
    if (/location is not supported|not available in your country/i.test(text)) throw new AnalysisError('The analysis service is not available from the server location. The founder needs to check the setup.');
    if (res.status === 400 && /api key not valid|API_KEY_INVALID/i.test(text)) throw new AnalysisError('The analysis service rejected the server key. The founder needs to check AI_API_KEY.');
    if (/ACCESS_TOKEN_TYPE_UNSUPPORTED/.test(text)) throw new AnalysisError('Google did not accept this key type yet (ACCESS_TOKEN_TYPE_UNSUPPORTED). The founder needs a new key from Google AI Studio.');
    if (res.status === 401 || res.status === 403) throw new AnalysisError('The analysis service rejected the server key. The founder needs to check AI_API_KEY.');
    if (res.status === 404) throw new AnalysisError('The analysis model is not available. The founder needs to check AI_MODEL.');
    if (res.status === 429) throw new AnalysisError('The analysis service has reached its limit for now. Please try again in a few minutes.', { retryable: true });
    if (res.status >= 500) throw new AnalysisError('The analysis service is busy right now. Please try again in a minute.', { retryable: true });
    throw new AnalysisError('The analysis service could not process this image.');
  }
  throw new AnalysisError('The analysis service could not process this image.');
}

async function geminiAnalyse({ image, mime, hints }) {
  const raw = await geminiRequest([
    { inlineData: { mimeType: mime, data: image.toString('base64') } },
    { text: userPrompt(hints) },
  ]);
  return { raw, model: config.ai.model };
}

// A tiny request made when the server starts, so the founder console and logs show at once
// whether the key and model work. It sends no image and no member data.
async function probe() {
  const { provider, apiKey } = config.ai;
  if (!apiKey || !['gemini', 'anthropic'].includes(provider)) return { ok: false, reason: 'not configured' };
  try {
    if (provider === 'gemini') {
      const r = await geminiRequest([{ text: 'Connection test: no image is attached. Set readable to false, decision to WAIT, and keep every other field empty, false or null.' }], { timeoutMs: 45_000 });
      return { ok: r.readable === false || typeof r.readable === 'boolean', provider, model: config.ai.model, format: geminiFormat };
    }
    return { ok: true, provider, model: config.ai.model, note: 'not probed' };
  } catch (err) {
    return { ok: false, provider, model: config.ai.model, reason: err.message };
  }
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
  if (provider === 'gemini' && apiKey) return geminiAnalyse(args);
  if (provider === 'anthropic' && apiKey) return anthropicAnalyse(args);
  throw new AnalysisError('The analysis engine is not connected yet.');
}

module.exports = { analyseImage, AnalysisError, probe, parseGeminiJson, _resetGeminiFormat: () => { geminiFormat = 0; } };
