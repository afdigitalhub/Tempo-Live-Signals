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
  (gc, schema) => ({ ...gc, responseMimeType: 'application/json', responseJsonSchema: schema }),
  (gc, schema) => ({ ...gc, responseFormat: { text: { mimeType: 'application/json', schema } } }),
  (gc) => ({ ...gc, responseMimeType: 'application/json' }), // schema given in the prompt instead
];
const geminiState = { format: 0, thinking: true };

// Google models tried in order of preference. The brain checks them regularly and uses the fastest
// one that is answering, so a slow or busy model never blocks analyses.
const GEMINI_CANDIDATES = ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite'];
const modelHealth = new Map(); // model -> { ok, ms, at }

function geminiModelsFor(engine) {
  // Preference order = quality order (the configured model first, the lighter "lite" model last).
  const list = [...new Set([engine.model, ...GEMINI_CANDIDATES])];
  const healthy = list.filter((m) => modelHealth.get(m)?.ok);
  const fastest = healthy.length ? Math.min(...healthy.map((m) => modelHealth.get(m).ms)) : 0;
  // A stronger model is preferred unless it is clearly slower (more than 4 seconds behind the fastest).
  const preferred = healthy.filter((m) => modelHealth.get(m).ms <= fastest + 4000);
  const slower = healthy.filter((m) => !preferred.includes(m));
  const unknown = list.filter((m) => !modelHealth.has(m));
  const failing = list.filter((m) => modelHealth.has(m) && !modelHealth.get(m).ok);
  return [...preferred, ...slower, ...unknown, ...failing];
}

async function pingGemini(engine, model, timeoutMs = 15_000) {
  const started = Date.now();
  try {
    const res = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': engine.apiKey, 'content-type': 'application/json' },
      { contents: [{ role: 'user', parts: [{ text: 'Reply with the single word OK.' }] }], generationConfig: { maxOutputTokens: 20 } }, timeoutMs);
    const text = res.ok ? '' : await res.text().catch(() => '');
    const ok = res.ok;
    modelHealth.set(model, { ok, ms: Date.now() - started, at: Date.now(), status: res.status, reason: ok ? null : String(text).slice(0, 120) });
    return { model, ok, ms: Date.now() - started, status: res.status, text };
  } catch (err) {
    modelHealth.set(model, { ok: false, ms: Date.now() - started, at: Date.now(), reason: 'timeout' });
    return { model, ok: false, ms: Date.now() - started, reason: 'timeout' };
  }
}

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

async function geminiRequest(engine, parts, timeoutMs, model = engine.model, task = null) {
  const system = task ? task.system : SYSTEM_PROMPT;
  const schema = task ? task.schema : SCHEMA;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  for (let i = geminiState.format; i < GEMINI_FORMATS.length; i++) {
    const gc = { temperature: 0, maxOutputTokens: 8192 };
    // Faster answers: ask Gemini to think briefly. Dropped automatically if the model does not support it.
    if (geminiState.thinking) gc.thinkingConfig = { thinkingLevel: 'low' };
    const fmtParts = i === 2 ? [...parts, { text: `Return ONLY a JSON object that follows this JSON Schema exactly:\n${JSON.stringify(schema)}` }] : parts;
    const res = await post(url, { 'x-goog-api-key': engine.apiKey, 'content-type': 'application/json' }, {
      systemInstruction: { parts: [{ text: `${system}\n\n${JSON_INSTRUCTION}` }] },
      contents: [{ role: 'user', parts: fmtParts }],
      generationConfig: GEMINI_FORMATS[i](gc, schema),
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
    const parts = [{ inlineData: { mimeType: args.mime, data: args.image.toString('base64') } }, { text: userPrompt(args.hints) }];
    const models = geminiModelsFor(engine).slice(0, 2);
    let lastErr;
    for (const model of models) {
      try {
        const raw = await geminiRequest(engine, parts, timeoutMs, model);
        args.usedModel = model;
        return raw;
      } catch (err) {
        lastErr = err;
        // Switch to the next model only when this one is stuck, busy or unavailable.
        const switchable = err instanceof AnalysisError && (err.retryable || /model name/.test(err.message));
        modelHealth.set(model, { ok: false, ms: timeoutMs, at: Date.now(), reason: err.message });
        if (!switchable) throw err;
      }
    }
    throw lastErr;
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
async function analyseAll(args, { timeoutMs = 35_000 } = {}) {
  if (config.ai.provider === 'test-fixture') return testFixtureResults();
  const engines = config.ai.engines;
  if (!engines.length) throw new AnalysisError('The analysis engine is not connected yet.');
  return Promise.all(engines.map(async (engine) => {
    const started = Date.now();
    try {
      const engineArgs = { ...args };
      let raw;
      try {
        raw = await runEngine(engine, engineArgs, timeoutMs);
      } catch (err) {
        if (engine.provider === 'gemini' || !(err instanceof AnalysisError) || !err.retryable) throw err;
        await new Promise((r) => setTimeout(r, 1500));
        raw = await runEngine(engine, engineArgs, timeoutMs);
      }
      return { engine: engine.id, label: engine.label, model: engineArgs.usedModel || engine.model, raw, ms: Date.now() - started };
    } catch (err) {
      return { engine: engine.id, label: engine.label, error: err instanceof AnalysisError ? err : new AnalysisError('The analysis could not be completed. Please try again.') };
    }
  }));
}

// Reads an image for another task (for example an MT5 account screenshot) and returns one JSON object.
// Engines are tried one after another; the first good answer is used.
async function extractStructured({ image, mime, system, schema, text }, { timeoutMs = 35_000 } = {}) {
  if (config.ai.provider === 'test-fixture') {
    if (!config.isTest || !process.env.AI_TEST_FIXTURE_FILE) throw new AnalysisError('Analysis engine is misconfigured.');
    const data = JSON.parse(require('fs').readFileSync(process.env.AI_TEST_FIXTURE_FILE, 'utf8'));
    if (data.__error) throw new AnalysisError(data.__error, { retryable: Boolean(data.__retryable) });
    return { raw: data.__account || data, model: 'test-fixture' };
  }
  const engines = config.ai.engines;
  if (!engines.length) throw new AnalysisError('The analysis engine is not connected yet.');
  const task = { system, schema };
  let lastErr;
  for (const engine of engines) {
    try {
      if (engine.provider === 'gemini') {
        const parts = [{ inlineData: { mimeType: mime, data: image.toString('base64') } }, { text }];
        for (const model of geminiModelsFor(engine).slice(0, 2)) {
          try {
            return { raw: await geminiRequest(engine, parts, timeoutMs, model, task), model };
          } catch (err) {
            lastErr = err;
            if (!(err instanceof AnalysisError) || !(err.retryable || /model name/.test(err.message))) throw err;
            modelHealth.set(model, { ok: false, ms: timeoutMs, at: Date.now(), reason: err.message });
          }
        }
        continue;
      }
      if (engine.provider === 'openai') {
        const res = await post('https://api.openai.com/v1/chat/completions', { authorization: `Bearer ${engine.apiKey}`, 'content-type': 'application/json' }, {
          model: engine.model,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: `${system}\n\n${JSON_INSTRUCTION} It must follow this JSON Schema exactly:\n${JSON.stringify(schema)}` },
            { role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: `data:${mime};base64,${image.toString('base64')}`, detail: 'high' } }] },
          ],
        }, timeoutMs);
        if (!res.ok) throw commonError(engine, res.status, await res.text().catch(() => ''));
        const data = await res.json();
        return { raw: parseJsonObject(data.choices[0].message.content), model: engine.model };
      }
      if (engine.provider === 'anthropic') {
        const tool = { name: 'report', description: 'Return the reading.', input_schema: schema };
        const res = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': engine.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, {
          model: engine.model, max_tokens: 3000, system, tools: [tool], tool_choice: { type: 'tool', name: 'report' },
          messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mime, data: image.toString('base64') } }, { type: 'text', text }] }],
        }, timeoutMs);
        if (!res.ok) throw commonError(engine, res.status, await res.text().catch(() => ''));
        const data = await res.json();
        const block = (data.content || []).find((c) => c.type === 'tool_use');
        if (!block) throw new AnalysisError('The analysis service returned an incomplete answer. Please try again.', { retryable: true });
        return { raw: block.input, model: engine.model };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof AnalysisError ? lastErr : new AnalysisError('The screenshot could not be read. Please try again.');
}

// ---------- Text chat (the in-app TEMPOFX Assistant) ----------
// messages: [{ role: 'user' | 'assistant', text }]. Returns the reply text.
async function chatText({ system, messages }, { timeoutMs = 25_000 } = {}) {
  if (config.ai.provider === 'test-fixture') {
    if (!config.isTest) throw new AnalysisError('Assistant is misconfigured.');
    const last = messages[messages.length - 1].text;
    return { text: `Test reply to: ${last}`, model: 'test-fixture' };
  }
  const engines = config.ai.engines;
  if (!engines.length) throw new AnalysisError('The assistant is not connected yet.');
  let lastErr;
  for (const engine of engines) {
    try {
      if (engine.provider === 'gemini') {
        for (const model of geminiModelsFor(engine).slice(0, 2)) {
          const body = {
            systemInstruction: { parts: [{ text: system }] },
            contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] })),
            generationConfig: { maxOutputTokens: 1500, temperature: 0.5, ...(geminiState.thinking ? { thinkingConfig: { thinkingLevel: 'low' } } : {}) },
          };
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
          let res = await post(url, { 'x-goog-api-key': engine.apiKey, 'content-type': 'application/json' }, body, timeoutMs);
          if (!res.ok) {
            const t = await res.text().catch(() => '');
            if (res.status === 400 && /thinking/i.test(t)) {
              geminiState.thinking = false;
              delete body.generationConfig.thinkingConfig;
              res = await post(url, { 'x-goog-api-key': engine.apiKey, 'content-type': 'application/json' }, body, timeoutMs);
              if (!res.ok) { lastErr = commonError(engine, res.status, await res.text().catch(() => '')); continue; }
            } else {
              lastErr = commonError(engine, res.status, t);
              if (lastErr.retryable || res.status === 404) continue;
              throw lastErr;
            }
          }
          const data = await res.json();
          const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
          const text = parts.filter((x) => typeof x.text === 'string' && !x.thought).map((x) => x.text).join('').trim();
          if (text) return { text, model };
          lastErr = new AnalysisError('The assistant could not answer that. Please rephrase.', { retryable: true });
        }
        continue;
      }
      if (engine.provider === 'openai') {
        const res = await post('https://api.openai.com/v1/chat/completions', { authorization: `Bearer ${engine.apiKey}`, 'content-type': 'application/json' }, {
          model: engine.model,
          messages: [{ role: 'system', content: system }, ...messages.map((m) => ({ role: m.role, content: m.text }))],
        }, timeoutMs);
        if (!res.ok) throw commonError(engine, res.status, await res.text().catch(() => ''));
        const data = await res.json();
        return { text: String(data.choices[0].message.content || '').trim(), model: engine.model };
      }
      if (engine.provider === 'anthropic') {
        const res = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': engine.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, {
          model: engine.model, max_tokens: 1200, system,
          messages: messages.map((m) => ({ role: m.role, content: m.text })),
        }, timeoutMs);
        if (!res.ok) throw commonError(engine, res.status, await res.text().catch(() => ''));
        const data = await res.json();
        return { text: (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim(), model: engine.model };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof AnalysisError ? lastErr : new AnalysisError('The assistant is busy right now. Please try again in a minute.', { retryable: true });
}

// A tiny text-only request made at start-up for each engine, so the founder console shows whether every key works.
async function probe() {
  const results = [];
  for (const engine of config.ai.engines) {
    const started = Date.now();
    try {
      if (engine.provider === 'gemini') {
        // Tiny "are you there?" requests to every candidate model at once; the fastest working one is used.
        const pings = await Promise.all([...new Set([engine.model, ...GEMINI_CANDIDATES])].map((m) => pingGemini(engine, m)));
        const working = pings.filter((p) => p.ok).sort((a, b) => a.ms - b.ms);
        if (!working.length) {
          const keyProblem = pings.find((p) => p.status === 400 || p.status === 401 || p.status === 403);
          throw keyProblem ? commonError(engine, keyProblem.status, keyProblem.text) : new AnalysisError('Google did not answer the connection check. It may be busy; analyses will retry automatically.');
        }
        const chosen = geminiModelsFor(engine)[0];
        const chosenPing = pings.find((p) => p.model === chosen) || working[0];
        results.push({ engine: engine.id, label: engine.label, model: chosenPing.model, ok: true, ms: chosenPing.ms, models: pings.map((p) => ({ model: p.model, ok: p.ok, ms: p.ms })) });
      } else {
        results.push({ engine: engine.id, label: engine.label, model: engine.model, ok: true, note: 'checked on first analysis' });
      }
    } catch (err) {
      results.push({ engine: engine.id, label: engine.label, model: engine.model, ok: false, reason: err.message });
    }
  }
  return { ok: results.length > 0 && results.every((r) => r.ok), engines: results, provider: config.ai.provider, model: config.ai.model, reason: (results.find((r) => !r.ok) || {}).reason };
}

// Re-check the models every 30 minutes so the brain keeps using the fastest one.
let healthTimer = null;
function startHealthChecks(onResult) {
  if (healthTimer || !config.ai.engines.length || config.isTest) return;
  const run = () => probe().then(onResult).catch(() => {});
  healthTimer = setInterval(run, 30 * 60 * 1000);
  healthTimer.unref();
  return run();
}

module.exports = {
  analyseAll,
  chatText,
  extractStructured,
  startHealthChecks,
  modelHealth,
  AnalysisError,
  probe,
  parseGeminiJson,
  _resetGeminiFormat: () => { geminiState.format = 0; geminiState.thinking = true; modelHealth.clear(); },
};
