'use strict';

// Starts a real TEMPOFX server against a disposable local test database.

const { spawn, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const TEST_DB = process.env.TEST_DATABASE_URL || 'postgresql://postgres:localpw@127.0.0.1:5433/tempofx_test';
const ROOT = path.join(__dirname, '..');

function resetDatabase() {
  if (!/127\.0\.0\.1|localhost/.test(TEST_DB)) throw new Error('Refusing to reset a non-local database');
  execFileSync('psql', [TEST_DB, '-q', '-c', 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'], { stdio: 'pipe' });
}

async function startServer(extraEnv = {}) {
  const port = 4100 + Math.floor(Math.random() * 800);
  const fixtureFile = path.join(os.tmpdir(), `tfx-fixture-${port}.json`);
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(port),
    DATABASE_URL: TEST_DB,
    APP_URL: `http://localhost:${port}`,
    FOUNDER_EMAIL: 'founder@tempofx.test',
    TRUST_PROXY: '1',
    AI_PROVIDER: 'test-fixture',
    AI_TEST_FIXTURE_FILE: fixtureFile,
    ...extraEnv,
  };
  execFileSync(process.execPath, ['server/migrate.js'], { cwd: ROOT, env, stdio: 'pipe' });
  // Real scheduled news (like the FOMC seed) must not change test results depending on the day the tests run.
  if (!extraEnv.KEEP_NEWS) execFileSync('psql', [TEST_DB, '-q', '-c', 'DELETE FROM news_events;'], { stdio: 'pipe' });
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) break;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    base,
    setFixture: (data) => fs.writeFileSync(fixtureFile, JSON.stringify(data)),
    stop: () => new Promise((resolve) => { child.on('exit', resolve); child.kill('SIGTERM'); }),
    stderr: () => stderr,
  };
}

// A browser-like client with its own cookie jar.
// Each client gets its own simulated network address, like separate phones.
function client(base, ip) {
  let cookie = '';
  const addr = ip || `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  async function call(method, p, { json, body, type, headers = {}, raw = false } = {}) {
    const h = { 'X-TFX-Request': '1', 'X-Forwarded-For': addr, ...headers };
    if (cookie) h.Cookie = cookie;
    let payload;
    if (json !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(json); }
    else if (body !== undefined) { h['Content-Type'] = type || 'image/png'; payload = body; }
    const res = await fetch(base + p, { method, headers: h, body: payload, redirect: 'manual' });
    const set = res.headers.get('set-cookie');
    if (set) {
      const pair = set.split(';')[0];
      cookie = pair.endsWith('=') ? '' : pair;
    }
    if (raw) return res;
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  return {
    get: (p, o) => call('GET', p, o),
    post: (p, json, o = {}) => call('POST', p, { json, ...o }),
    patch: (p, json) => call('PATCH', p, { json }),
    put: (p, json) => call('PUT', p, { json }),
    del: (p) => call('DELETE', p),
    upload: (p, buf, type) => call('POST', p, { body: buf, type }),
    raw: (method, p, o) => call(method, p, { ...o, raw: true }),
    get cookie() { return cookie; },
  };
}

async function waitForAnalysis(c, id) {
  for (let i = 0; i < 100; i++) {
    const r = await c.get(`/api/analyses/${id}`);
    if (r.data.analysis && r.data.analysis.status !== 'processing') return r.data.analysis;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error('analysis did not finish');
}

module.exports = { resetDatabase, startServer, client, waitForAnalysis, TEST_DB };
