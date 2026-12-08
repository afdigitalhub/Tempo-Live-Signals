'use strict';

// The TEMPOFX "brain": sends one chart image to every connected AI engine at the same time
// (Google Gemini, OpenAI ChatGPT, Anthropic Claude) and returns each engine's structured reading.
// validate.js then checks every reading and combines them into one report.
// API keys live only on the server (environment variables) and are never sent to the browser.

const config = require('../config');
const { SYSTEM_PROMPT, REPORT_TOOL, userPrompt } = require('./prompt');

class AnalysisError extends Error {
  constructor(message, { retryable = false } = {}) {
    super(message);
    this.retryable = retryable;
  }
}

const SCHEMA = REPORT_TOOL.input_schema;
const JSON_INSTRUCTION = 'Instead of calling a tool, return the report as a single JSON object.';

function stripFences(text) {
  return String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
}

function parseJsonObject(text) {
  try {
    const obj = JSON.parse(stripFences(text));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('not an object');
    return obj;
  } catch {
    throw new AnalysisError('The analysis service returned an incomplete answer. Please try again.', { retryable: true });
  }
}

async function post(url, headers, body, timeoutMs) {
  try {
    return await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new AnalysisError('The analysis service did not respond in time. Please try again.', { retryable: true });
  }
}

function commonError(engine, status, text) {
  console.error(JSON.stringify({ level: 'error', msg: 'AI provider error', engine: engine.id, status, body: String(text).slice(0, 500) }));
  if (/location is not supported|not available in your country|unsupported_country/i.test(text)) return new AnalysisError(`${engine.label} is not available from the server location.`);
  if (/ACCESS_TOKEN_TYPE_UNSUPPORTED/.test(text)) return new AnalysisError(`${engine.label} did not accept this key type. The founder needs a new key.`);
  if ((status === 400 && /api key not valid|API_KEY_INVALID|invalid_api_key/i.test(text)) || status === 401 || status === 403) {
    return new AnalysisError(`${engine.label} rejected the server key. The founder needs to check it.`);
  }
  if (status === 404) return new AnalysisError(`${engine.label}: the model name is not available. The founder needs to check it.`);
  if (status === 429) return new AnalysisError('The analysis service has reached its limit for now. Please try again in a few minutes.', { retryable: true });
  if (status === 529 || status >= 500) return new AnalysisError('The analysis service is busy right now. Please try again in a minute.', { retryable: true });
  return new AnalysisError('The analysis service could not process this image.');
}

// ---------- Google Gemini ----------
// Google accepts the JSON format setting under different names over time; the working one is remembered.
const GEMINI_FORMATS = [
  (gc) => ({ ...gc, responseMimeType: 'application/json', responseJsonSchema: SCHEMA }),
  (gc) => ({ ...gc, responseFormat: { text: { mimeType: 'application/json', schema: SCHEMA } } }),
  (gc) => ({ ...gc, responseMimeType: 'application/json' }), // schema given in the prompt instead
];
const geminiState = { format: 0, thinking: true };

function isFormatRejection(status, text) {
  return status === 400 && /unknown name|invalid json payload|cannot find field|invalid value at 'generation_config|responseFormat|responseJsonSchema|response_format|response_json_schema/i.test(text) && !/thinking/i.test(text);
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
  return parseJsonObject(parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join(''));
}

async function geminiRequest(engine, parts, timeoutMs) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(engine.model)}:generateContent`;
  for (let i = geminiState.format; i < GEMINI_FORMATS.length; i++) {
    const gc = { temperature: 0, maxOutputTokens: 8192 };
    // Faster answers: ask Gemini to think briefly. Dropped automatically if the model does not support it.
    if (geminiState.thinking) gc.thinkingConfig = { thinkingLevel: 'low' };
    const fmtParts = i === 2 ? [...parts, { text: `Return ONLY a JSON object that follows this JSON Schema exactly:\n${JSON.stringify(SCHEMA)}` }] : parts;
    const res = await post(url, { 'x-goog-api-key': engine.apiKey, 'content-type': 'application/json' }, {
      systemInstruction: { parts: [{ text: `${SYSTEM_PROMPT}\n\n${JSON_INSTRUCTION}` }] },
      contents: [{ role: 'user', parts: fmtParts }],
      generationConfig: GEMINI_FORMATS[i](gc),
    }, timeoutMs);
    if (res.ok) {
      geminiState.format = i;
      return parseGeminiJson(await res.json());
    }
    const text = await res.text().catch(() => '');
    if (res.status === 400 && geminiState.thinking && /thinking/i.test(text)) {
      geminiState.thinking = false;
      i -= 1; // retry the same format without the thinking setting
      continue;
    }
    if (isFormatRejection(res.status, text) && i < GEMINI_FORMATS.length - 1) {
      console.error(JSON.stringify({ level: 'warn', msg: 'Gemini format rejected, trying next', format: i }));
      continue;
    }
    throw commonError(engine, res.status, text);
  }
  throw new AnalysisError('The analysis service could not process this image.');
}

// ---------- OpenAI (ChatGPT) ----------
async function openaiAnalyse(engine, { image, mime, hints }, timeoutMs) {
  const res = await post('https://api.openai.com/v1/chat/completions', { authorization: `Bearer ${engine.apiKey}`, 'content-type': 'application/json' }, {
    model: engine.model,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: `${SYSTEM_PROMPT}\n\n${JSON_INSTRUCTION} It must follow this JSON Schema exactly:\n${JSON.stringify(SCHEMA)}` },
      { role: 'user', content: [
        { type: 'text', text: userPrompt(hints) },
        { type: 'image_url', image_url: { url: `data:${mime};base64,${image.toString('base64')}`, detail: 'high' } },
      ] },
    ],
  }, timeoutMs);
  if (!res.ok) throw commonError(engine, res.status, await res.text().catch(() => ''));
  const data = await res.json();
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  if (!msg || msg.refusal) throw new AnalysisError('This image could not be analysed. Please upload a normal chart screenshot.');
  return parseJsonObject(msg.content);
}

// ---------- Anthropic (Claude) ----------
async function anthropicAnalyse(engine, { image, mime, hints }, timeoutMs) {
  const res = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': engine.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, {
    model: engine.model,
    max_tokens: 3000,
    system: SYSTEM_PROMPT,
    tools: [REPORT_TOOL],
    tool_choice: { type: 'tool', name: REPORT_TOOL.name },
    messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: mime, data: image.toString('base64') } },
      { type: 'text', text: userPrompt(hints) },
    ] }],
  }, timeoutMs);
  if (!res.ok) throw commonError(engine, res.status, await res.text().catch(() => ''));
  const data = await res.json();
  const block = (data.content || []).find((c) => c.type === 'tool_use' && c.name === REPORT_TOOL.name);
  if (!block || !block.input) throw new AnalysisError('The analysis service returned an incomplete answer. Please try again.', { retryable: true });
  return block.input;
}

async function runEngine(engine, args, timeoutMs) {
  if (engine.provider === 'gemini') {
    return geminiRequest(engine, [{ inlineData: { mimeType: args.mime, data: args.image.toString('base64') } }, { text: userPrompt(args.hints) }], timeoutMs);
  }
  if (engine.provider === 'openai') return openaiAnalyse(engine, args, timeoutMs);
  if (engine.provider === 'anthropic') return anthropicAnalyse(engine, args, timeoutMs);
  throw new AnalysisError('Unknown analysis engine.');
}

// Test-only engines: readings written to a file by the automated tests. Refuses to run outside NODE_ENV=test.
function testFixtureResults() {
  if (!config.isTest || !process.env.AI_TEST_FIXTURE_FILE) throw new AnalysisError('Analysis engine is misconfigured.');
  const data = JSON.parse(require('fs').readFileSync(process.env.AI_TEST_FIXTURE_FILE, 'utf8'));
  const list = Array.isArray(data.__engines) ? data.__engines : [data];
  return list.map((d, i) => (d.__error
    ? { engine: `test-${i + 1}`, label: `Test engine ${i + 1}`, error: new AnalysisError(d.__error, { retryable: Boolean(d.__retryable) }) }
    : { engine: `test-${i + 1}`, label: `Test engine ${i + 1}`, model: 'test-fixture', raw: d, ms: 5 }));
}

// Runs every connected engine in parallel. Each result is { engine, label, model, raw, ms } or { engine, label, error }.
// A failed engine is retried once when the failure is temporary.
async function analyseAll(args, { timeoutMs = 45_000 } = {}) {
  if (config.ai.provider === 'test-fixture') return testFixtureResults();
  const engines = config.ai.engines;
  if (!engines.length) throw new AnalysisError('The analysis engine is not connected yet.');
  return Promise.all(engines.map(async (engine) => {
    const started = Date.now();
    try {
      let raw;
      try {
        raw = await runEngine(engine, args, timeoutMs);
      } catch (err) {
        if (!(err instanceof AnalysisError) || !err.retryable) throw err;
        await new Promise((r) => setTimeout(r, 1500));
        raw = await runEngine(engine, args, timeoutMs);
      }
      return { engine: engine.id, label: engine.label, model: engine.model, raw, ms: Date.now() - started };
    } catch (err) {
      return { engine: engine.id, label: engine.label, error: err instanceof AnalysisError ? err : new AnalysisError('The analysis could not be completed. Please try again.') };
    }
  }));
}

// A tiny text-only request made at start-up for each engine, so the founder console shows whether every key works.
async function probe() {
  const results = [];
  for (const engine of config.ai.engines) {
    const started = Date.now();
    try {
      if (engine.provider === 'gemini') {
        // A tiny "are you there?" request: proves the key and model work without a full analysis.
        const res = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(engine.model)}:generateContent`,
          { 'x-goog-api-key': engine.apiKey, 'content-type': 'application/json' },
          { contents: [{ role: 'user', parts: [{ text: 'Reply with the single word OK.' }] }], generationConfig: { maxOutputTokens: 20, thinkingConfig: { thinkingLevel: 'minimal' } } }, 30_000);
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          if (!(res.status === 400 && /thinking/i.test(text))) throw commonError(engine, res.status, text);
        }
        results.push({ engine: engine.id, label: engine.label, model: engine.model, ok: true, ms: Date.now() - started });
      } else {
        results.push({ engine: engine.id, label: engine.label, model: engine.model, ok: true, note: 'checked on first analysis' });
      }
    } catch (err) {
      results.push({ engine: engine.id, label: engine.label, model: engine.model, ok: false, reason: err.message });
    }
  }
  return { ok: results.length > 0 && results.every((r) => r.ok), engines: results, provider: config.ai.provider, model: config.ai.model, reason: (results.find((r) => !r.ok) || {}).reason };
}

module.exports = {
  analyseAll,
  AnalysisError,
  probe,
  parseGeminiJson,
  _resetGeminiFormat: () => { geminiState.format = 0; geminiState.thinking = true; },
};
