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

async function post(url, headers, body, timeoutMs, cancel = null) {
  try {
    const signal = cancel ? AbortSignal.any([AbortSignal.timeout(timeoutMs), cancel]) : AbortSignal.timeout(timeoutMs);
    return await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  } catch {
    if (cancel && cancel.aborted) {
      const c = new AnalysisError('Cancelled: another model answered first.', { retryable: true });
      c.cancelled = true;
      throw c;
    }
    const e = new AnalysisError('The analysis service did not respond in time. Please try again.', { retryable: true });
    e.timeout = true;
    throw e;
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
  if (status === 402 || /insufficient_quota|credit_balance_exhausted|billing_hard_limit|credit balance is too low|insufficient credits/i.test(text)) {
    const e = new AnalysisError(`${engine.label} has no credit left. The founder needs to top it up.`);
    e.noCredit = true;
    return e;
  }
  if (status === 429) {
    const e = new AnalysisError('The analysis service has reached its limit for now. Please try again in a few minutes.', { retryable: true });
    e.quota = /quota|per day|PerDay|exceeded/i.test(text);
    return e;
  }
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
// Most charts are read in 4 to 8 seconds; after this long a second model is started on the same chart and the first good answer wins.
const HEDGE_MS = Number(process.env.AI_HEDGE_MS) || 3000;

// Google models tried in order of preference. The brain checks them regularly and uses the fastest
// one that is answering, so a slow or busy model never blocks analyses.
const GEMINI_CANDIDATES = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3-flash-preview', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const modelHealth = new Map(); // model -> { ok, answerMs, at, failedAt, exhaustedUntil, missing }

// Which models are used up for today or unavailable is kept in the database, so a restart (or the free
// server waking from sleep) does not forget it and waste a member's upload on a model that cannot answer.
let saveTimer = null;
function saveModelHealth() {
  if (config.isTest || saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    const keep = {};
    for (const [m, hl] of modelHealth) {
      if (hl.missing || (hl.exhaustedUntil && hl.exhaustedUntil > Date.now()) || hl.answerMs) {
        keep[m] = { missing: hl.missing || undefined, exhaustedUntil: hl.exhaustedUntil || undefined, answerMs: hl.answerMs || undefined };
      }
    }
    try {
      await require('../db').query(
        "INSERT INTO app_config (key, value) VALUES ('ai_model_health', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
        [JSON.stringify(keep)]);
    } catch { /* best effort */ }
  }, 1000);
  if (saveTimer.unref) saveTimer.unref();
}
async function loadModelHealth() {
  try {
    const row = await require('../db').one("SELECT value FROM app_config WHERE key = 'ai_model_health'");
    if (row && row.value && typeof row.value === 'object') {
      for (const [m, hl] of Object.entries(row.value)) modelHealth.set(m, { ...hl });
    }
  } catch { /* first start or no table yet */ }
}

// Google resets free daily allowances at midnight Pacific time.
function nextQuotaReset(now = Date.now()) {
  const pt = new Date(new Date(now).toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  const msToMidnight = (24 * 60 - (pt.getHours() * 60 + pt.getMinutes())) * 60000 - pt.getSeconds() * 1000;
  return now + msToMidnight + 60000;
}
const usable = (m) => {
  const hl = modelHealth.get(m);
  if (!hl) return true;
  if (hl.missing) return false;
  if (hl.exhaustedUntil && hl.exhaustedUntil > Date.now()) return false;
  return true;
};

function geminiModelsFor(engine, { preferLight = false } = {}) {
  // Preference order = quality order (the configured model first, the lighter "lite" models last).
  let list = [...new Set([engine.model, ...GEMINI_CANDIDATES])].filter(usable);
  if (preferLight) list = [...list.filter((m) => /lite/.test(m)), ...list.filter((m) => !/lite/.test(m))];
  // Speed first: members expect an answer in 5 to 10 seconds. A model measured within the last 6 hours
  // is "fast" if it answers in under 9 seconds. Fast models go first (strongest first), then models
  // not measured recently, then slow ones. The backup started after HEDGE_MS is the fastest known model.
  const FRESH = 6 * 60 * 60 * 1000;
  const speed = (m) => {
    const hl = modelHealth.get(m);
    return hl && hl.answerMs && (!hl.at || Date.now() - hl.at < FRESH) ? hl.answerMs : null;
  };
  const struggling = list.filter((m) => modelHealth.get(m) && modelHealth.get(m).failedAt && Date.now() - modelHealth.get(m).failedAt < 10 * 60 * 1000);
  const ok = list.filter((m) => !struggling.includes(m));
  const fast = ok.filter((m) => speed(m) !== null && speed(m) <= 9000);
  const unknown = ok.filter((m) => speed(m) === null);
  const slow = ok.filter((m) => speed(m) !== null && speed(m) > 9000).sort((a, b) => speed(a) - speed(b));
  const order = [...fast, ...unknown, ...slow, ...struggling];
  // Put the quickest known model second, so the backup that starts after a few seconds answers fast.
  const quickest = fast.slice().sort((a, b) => speed(a) - speed(b))[0];
  if (quickest && order[0] !== quickest && order.length > 2) {
    order.splice(order.indexOf(quickest), 1);
    order.splice(1, 0, quickest);
  }
  return order;
}

function allModelsExhausted(engine) {
  const list = [...new Set([engine.model, ...GEMINI_CANDIDATES])];
  const resets = list.map((m) => modelHealth.get(m)).filter((h) => h && h.exhaustedUntil && h.exhaustedUntil > Date.now()).map((h) => h.exhaustedUntil);
  return list.filter(usable).length === 0 && resets.length ? Math.min(...resets) : null;
}

function noteModelError(model, err) {
  const hl = modelHealth.get(model) || {};
  if (err && err.quota) modelHealth.set(model, { ...hl, exhaustedUntil: nextQuotaReset(), reason: 'Free daily limit reached' });
  else if (err && /model name/.test(err.message)) modelHealth.set(model, { ...hl, missing: true, reason: 'Not available to this key' });
  else modelHealth.set(model, { ...hl, failedAt: Date.now(), reason: err ? err.message : 'failed' });
  saveModelHealth();
}
function noteModelSuccess(model, ms) {
  const hl = modelHealth.get(model) || {};
  modelHealth.set(model, { ...hl, ok: true, answerMs: hl.answerMs ? Math.round(hl.answerMs * 0.6 + ms * 0.4) : ms, failedAt: null, exhaustedUntil: null, at: Date.now() });
  saveModelHealth();
}

async function pingGemini(engine, model, timeoutMs = 15_000) {
  // Reads the model's details: confirms the key works and the model exists, without using any of the daily allowance.
  const started = Date.now();
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`,
      { headers: { 'x-goog-api-key': engine.apiKey }, signal: AbortSignal.timeout(timeoutMs) });
    const text = res.ok ? '' : await res.text().catch(() => '');
    const hl = modelHealth.get(model) || {};
    if (res.status === 404) modelHealth.set(model, { ...hl, missing: true, reason: 'Not available to this key' });
    else if (res.ok) modelHealth.set(model, { ...hl, ok: true, at: Date.now() });
    return { model, ok: res.ok, ms: Date.now() - started, status: res.status, text };
  } catch {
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

async function geminiRequest(engine, parts, timeoutMs, model = engine.model, task = null, cancel = null) {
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
    }, timeoutMs, cancel);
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

// Starts one model and reports how it went, so several can run side by side and the slower one can be cancelled.
function startRun(run, model) {
  const ctrl = new AbortController();
  const started = Date.now();
  const p = run(model, ctrl.signal).then(
    (out) => ({ model, ok: true, out, ms: Date.now() - started }),
    (err) => ({ model, ok: false, err }));
  return { model, ctrl, p, started };
}

// The first answer that works wins; if every one fails, all their errors are returned.
function firstSuccess(runs) {
  return new Promise((resolve) => {
    let left = runs.length;
    const fails = [];
    runs.forEach((r) => r.p.then((res) => {
      if (res.ok) return resolve(res);
      fails.push(res);
      left -= 1;
      if (left === 0) resolve({ ok: false, fails });
    }));
  });
}

// Tries the best usable Google model, moving on instantly when one is out of today's allowance or missing,
// and at most once when one is slow or busy.
// Speed: with hedgeMs, if the first model has not answered in that time, the next model starts on the same
// chart at the same moment and whichever answers first is used (the slower one is cancelled). Most charts
// answer well inside that time, so the extra request is only made for the slow ones.
async function withGeminiModels(engine, run, { preferLight = false, hedgeMs = 0 } = {}) {
  let lastErr;
  let slowTries = 0;
  const order = geminiModelsFor(engine, { preferLight });
  let next = 0;
  while (next < order.length) {
    const runs = [startRun(run, order[next])];
    next += 1;
    let result;
    if (hedgeMs && next < order.length) {
      let timer;
      const hedge = new Promise((r) => { timer = setTimeout(() => r('hedge'), hedgeMs); });
      result = await Promise.race([runs[0].p, hedge]);
      clearTimeout(timer);
      if (result === 'hedge') {
        runs.push(startRun(run, order[next]));
        next += 1;
        console.log(JSON.stringify({ level: 'info', msg: 'second model started for a slow chart', first: runs[0].model, second: runs[1].model }));
        result = await firstSuccess(runs);
      }
    } else {
      result = await runs[0].p;
    }
    if (result.ok) {
      for (const r of runs) {
        if (r.model === result.model) continue;
        r.ctrl.abort();
        // The model that lost the race is remembered as slow, so the next chart starts on the faster one.
        const hl = modelHealth.get(r.model) || {};
        const waited = Date.now() - r.started;
        modelHealth.set(r.model, { ...hl, answerMs: Math.max(hl.answerMs || 0, waited), at: Date.now() });
      }
      noteModelSuccess(result.model, result.ms);
      return result.out;
    }
    const fails = result.fails || [result];
    let stop = null;
    for (const f of fails) {
      const err = f.err;
      lastErr = err;
      if (!(err instanceof AnalysisError)) throw err;
      noteModelError(f.model, err);
      if (err.quota || /model name/.test(err.message)) continue;
      // A model that says "busy" answers in a second or two, so the next one is tried at once.
      // A model that hangs until the time limit is allowed once, so a member never waits more than about a minute.
      if (err.retryable && !err.timeout) continue;
      if (err.timeout && slowTries < 1) { slowTries += 1; continue; }
      stop = stop || err;
    }
    if (stop) throw stop;
  }
  const reset = allModelsExhausted(engine);
  if (reset) {
    const at = new Date(reset).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
    const e = new AnalysisError(`TEMPOFX has used today's free AI allowance. It refreshes at ${at} GMT. Please try again then.`, { retryable: false });
    e.dailyLimit = true;
    throw e;
  }
  throw lastErr || new AnalysisError('The analysis service is busy right now. Please try again in a minute.', { retryable: true });
}

// ---------- OpenAI (ChatGPT) ----------
// GPT-5 models think before answering; "low" keeps answers fast and cheap. Older models get no extra field.
const oaExtra = (engine) => {
  const m = String(engine.model).replace(/^openai\//, '');
  if (!/^(gpt-5|o\d)/.test(m)) return {};
  const effort = gptEffort.get(engine.id) || 'minimal';
  return engine.via === 'openrouter' ? { reasoning: { effort } } : { reasoning_effort: effort };
};
// GPT-5 thinks before answering; "minimal" answers fastest. If a service refuses it, "low" is used instead.
const gptEffort = new Map();
const oaUrl = (engine) => `${engine.baseUrl || 'https://api.openai.com/v1'}/chat/completions`;
const oaHeaders = (engine) => ({
  authorization: `Bearer ${engine.apiKey}`, 'content-type': 'application/json',
  ...(engine.via === 'openrouter' ? { 'http-referer': config.appUrl || 'https://tempo-live-signals.onrender.com', 'x-title': 'TEMPOFX LIVE SIGNALS' } : {}),
});

async function openaiAnalyse(engine, args, timeoutMs) {
  try {
    return await openaiAnalyseOnce(engine, args, timeoutMs);
  } catch (err) {
    if (err && err.effortRejected && gptEffort.get(engine.id) !== 'low') {
      gptEffort.set(engine.id, 'low');
      return openaiAnalyseOnce(engine, args, timeoutMs);
    }
    throw err;
  }
}
async function openaiAnalyseOnce(engine, { image, mime, hints }, timeoutMs) {
  const res = await post(oaUrl(engine), oaHeaders(engine), {
    model: engine.model,
    ...oaExtra(engine),
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: `${SYSTEM_PROMPT}\n\n${JSON_INSTRUCTION} It must follow this JSON Schema exactly:\n${JSON.stringify(SCHEMA)}` },
      { role: 'user', content: [
        { type: 'text', text: userPrompt(hints) },
        { type: 'image_url', image_url: { url: `data:${mime};base64,${image.toString('base64')}`, detail: 'high' } },
      ] },
    ],
  }, timeoutMs);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status === 400 && /reasoning|effort|minimal/i.test(text)) {
      const e = new AnalysisError('retry with a different thinking setting');
      e.effortRejected = true;
      throw e;
    }
    throw commonError(engine, res.status, text);
  }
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
    return withGeminiModels(engine, async (model, cancel) => {
      const raw = await geminiRequest(engine, parts, timeoutMs, model, null, cancel);
      args.usedModel = model;
      return raw;
    }, { hedgeMs: HEDGE_MS });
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
  // Speed: as soon as one engine has a good answer, the others get a short grace period to agree
  // (WAIT_CHECK_MS for a WAIT, TRADE_CHECK_MS for a trade). A late engine is left out of that chart's result.
  // The second engine usually answers 10 to 14 seconds in. A first WAIT now waits for it (up to WAIT_CHECK_MS),
  // so a trade the other engine sees is never lost just because it was a few seconds slower.
  const WAIT_CHECK_MS = Number(process.env.AI_WAIT_CHECK_MS) || 16000;
  const TRADE_CHECK_MS = Number(process.env.AI_TRADE_CHECK_MS) || 22000;
  const t0 = Date.now();
  // An engine whose account is out of credit is skipped for 10 minutes instead of slowing every chart.
  const active = engines.filter((e) => !(engineCooldown.get(e.id) > Date.now()));
  const use = active.length ? active : engines;
  const runs = use.map((engine) => runOne(engine));
  const engines_ = use;
  if (runs.length === 1) return Promise.all(runs);
  const results = new Array(runs.length).fill(null);
  return new Promise((resolve) => {
    let timer = null;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      console.log(JSON.stringify({ level: 'info', msg: 'chart answered', ms: Date.now() - t0, engines: results.map((r, i) => (r ? `${r.engine}:${r.error ? 'error' : r.ms}` : `${engines_[i].id}:late`)) }));
      resolve(results.map((r, i) => r || { engine: engines_[i].id, label: engines_[i].label, error: new AnalysisError('This engine was still reading when the others had answered.'), late: true }));
    };
    runs.forEach((p, i) => p.then((r) => {
      if (finished) {
        // Measured so the founder can see how far behind a slow engine was.
        if (!config.isTest) console.log(JSON.stringify({ level: 'info', msg: 'late engine finished', engine: r.engine, ok: !r.error, ms: r.ms || Date.now() - t0 }));
        return;
      }
      results[i] = r;
      if (results.every(Boolean)) return finish();
      if (!r.error && !timer) {
        // A WAIT can go out quickly. A BUY or SELL moves money, so it waits for the second opinion
        // (up to TRADE_CHECK_MS) before it is shown: a trade is never published on one analysis if the other can still answer.
        const isTrade = r.raw && (r.raw.decision === 'BUY' || r.raw.decision === 'SELL');
        const elapsed = Date.now() - t0;
        const wait = Math.max(0, (isTrade ? TRADE_CHECK_MS : WAIT_CHECK_MS) - elapsed);
        timer = setTimeout(finish, wait);
      }
    }));
  });

  function runOne(engine) {
    return runEngineSafe(engine);
  }
  async function runEngineSafe(engine) {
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
      if (err && err.noCredit) engineCooldown.set(engine.id, Date.now() + 10 * 60 * 1000);
      return { engine: engine.id, label: engine.label, error: err instanceof AnalysisError ? err : new AnalysisError('The analysis could not be completed. Please try again.') };
    }
  }
}
const engineCooldown = new Map();

// Joint review: when the engines disagree, one engine reads the chart again with both opinions in front of it
// and acts as the deciding vote. Fastest healthy engine first; the other is the fallback.
async function reviewChart(args, review, { timeoutMs = 16_000 } = {}) {
  if (config.ai.provider === 'test-fixture') {
    if (!config.isTest || !process.env.AI_TEST_FIXTURE_FILE) return null;
    const data = JSON.parse(require('fs').readFileSync(process.env.AI_TEST_FIXTURE_FILE, 'utf8'));
    return data.__review ? { engine: 'review', label: 'Joint review', model: 'test-fixture', raw: data.__review, ms: 5, review: true } : null;
  }
  const engines = config.ai.engines.filter((e) => !(engineCooldown.get(e.id) > Date.now()));
  // The deciding vote goes to the strongest model: the full GPT-4.1 (not the mini) when GPT is connected, then Gemini.
  const strong = (e) => {
    if (e.provider !== 'openai') return e;
    const viaRouter = /openrouter/i.test(e.baseUrl || '') || /^openai\//.test(e.model || '');
    return { ...e, model: process.env.AI_REVIEW_MODEL || (viaRouter ? 'openai/gpt-4.1' : 'gpt-4.1') };
  };
  const ordered = [...engines.filter((e) => e.provider === 'openai').map(strong), ...engines.filter((e) => e.provider !== 'openai')];
  const started = Date.now();
  for (const engine of ordered) {
    const left = timeoutMs - (Date.now() - started);
    if (left < 4000) break;
    try {
      const engineArgs = { ...args, hints: { ...(args.hints || {}), review } };
      const raw = await runEngine(engine, engineArgs, left);
      return { engine: 'review', label: 'Joint review', model: engineArgs.usedModel || engine.model, raw, ms: Date.now() - started, review: true };
    } catch (err) {
      if (err && err.noCredit) engineCooldown.set(engine.id, Date.now() + 10 * 60 * 1000);
    }
  }
  return null;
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
        return await withGeminiModels(engine, async (model, cancel) => ({ raw: await geminiRequest(engine, parts, timeoutMs, model, task, cancel), model }), { hedgeMs: HEDGE_MS });
      }
      if (engine.provider === 'openai') {
        const res = await post(oaUrl(engine), oaHeaders(engine), {
          model: engine.model,
          ...oaExtra(engine),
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
        return await withGeminiModels(engine, async (model) => {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
          const body = {
            systemInstruction: { parts: [{ text: system }] },
            contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] })),
            generationConfig: { maxOutputTokens: 1500, temperature: 0.5, ...(geminiState.thinking ? { thinkingConfig: { thinkingLevel: 'low' } } : {}) },
          };
          const headers = { 'x-goog-api-key': engine.apiKey, 'content-type': 'application/json' };
          let res = await post(url, headers, body, timeoutMs);
          if (!res.ok) {
            const t = await res.text().catch(() => '');
            if (!(res.status === 400 && /thinking/i.test(t))) throw commonError(engine, res.status, t);
            geminiState.thinking = false;
            delete body.generationConfig.thinkingConfig;
            res = await post(url, headers, body, timeoutMs);
            if (!res.ok) throw commonError(engine, res.status, await res.text().catch(() => ''));
          }
          const data = await res.json();
          const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
          const text = parts.filter((x) => typeof x.text === 'string' && !x.thought).map((x) => x.text).join('').trim();
          if (!text) throw new AnalysisError('The assistant could not answer that. Please rephrase.', { retryable: true });
          return { text, model };
        }, { preferLight: true });
      }
      if (engine.provider === 'openai') {
        const res = await post(oaUrl(engine), oaHeaders(engine), {
          model: engine.model,
          ...oaExtra(engine),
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

// A free check (model details only) at start-up and every 30 minutes, so the Command Centre shows whether every key works.
async function probe() {
  const results = [];
  for (const engine of config.ai.engines) {
    const started = Date.now();
    try {
      if (engine.provider === 'gemini') {
        // Tiny "are you there?" requests to every candidate model at once; the fastest working one is used.
        const pings = await Promise.all([...new Set([engine.model, ...GEMINI_CANDIDATES])].map((m) => pingGemini(engine, m)));
        const reset = allModelsExhausted(engine);
        if (reset) throw new AnalysisError(`The free daily AI allowance is used up. It refreshes at ${new Date(reset).toISOString().slice(11, 16)} GMT. A paid Google key removes this limit.`);
        const working = pings.filter((p) => p.ok).sort((a, b) => a.ms - b.ms);
        if (!working.length) {
          const keyProblem = pings.find((p) => p.status === 400 || p.status === 401 || p.status === 403);
          throw keyProblem ? commonError(engine, keyProblem.status, keyProblem.text) : new AnalysisError('Google did not answer the connection check. It may be busy; analyses will retry automatically.');
        }
        const chosen = geminiModelsFor(engine)[0] || working[0].model;
        const chosenPing = pings.find((p) => p.model === chosen) || working[0];
        const outOfToday = pings.filter((p) => { const hl = modelHealth.get(p.model); return hl && hl.exhaustedUntil && hl.exhaustedUntil > Date.now(); }).length;
        results.push({ engine: engine.id, label: engine.label, model: chosenPing.model, ok: true, ms: (modelHealth.get(chosenPing.model) || {}).answerMs || null,
          note: outOfToday ? `${outOfToday} of ${pings.filter((p) => p.ok).length} models have used today's free allowance` : null,
          models: pings.map((p) => ({ model: p.model, ok: p.ok })) });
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
  const run = () => loadModelHealth().then(probe).then(onResult).catch(() => {});
  healthTimer = setInterval(run, 30 * 60 * 1000);
  healthTimer.unref();
  return run();
}

module.exports = {
  reviewChart,
  analyseAll,
  chatText,
  extractStructured,
  startHealthChecks,
  modelHealth,
  AnalysisError,
  probe,
  parseGeminiJson,
  _setModelHealth: (obj) => { modelHealth.clear(); for (const [m, v] of Object.entries(obj)) modelHealth.set(m, v); },
  _geminiOrder: (engine) => geminiModelsFor(engine),
  _resetGeminiFormat: () => { geminiState.format = 0; geminiState.thinking = true; modelHealth.clear(); engineCooldown.clear(); gptEffort.clear(); },
};
