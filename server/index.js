'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');
const { Router } = require('./lib/router');
const { HttpError, readBody, readJson, sendJson, parseCookies } = require('./lib/http');
const { securityHeaders, clientIp, checkCsrf, limiter } = require('./lib/security');
const sessions = require('./lib/sessions');

const router = new Router();
require('./routes/system').register(router);
require('./routes/auth').register(router);
require('./routes/profile').register(router);
require('./routes/dashboard').register(router);
require('./routes/analyses').register(router);
require('./routes/broker').register(router);
require('./routes/journal').register(router);
require('./routes/account-sync').register(router);
require('./routes/academy').register(router);
require('./routes/assistant').register(router);
require('./routes/plans').register(router);
require('./routes/markets').register(router);
require('./routes/about').register(router);
require('./routes/community').register(router);
require('./routes/messages').register(router);
require('./routes/engage').register(router);
require('./routes/invite').register(router);
require('./routes/push').register(router);
require('./routes/news').register(router);
require('./routes/telegram').register(router);
require('./routes/whatsapp').register(router);
require('./routes/admin').register(router);

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

function log(entry) {
  if (config.isTest) return;
  console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  let file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return false;
  let stat;
  try {
    stat = fs.statSync(file);
    if (!stat.isFile()) throw new Error('not a file');
  } catch {
    // App routes (no file extension) load the single-page app.
    if (path.extname(rel)) return false;
    file = path.join(PUBLIC_DIR, 'index.html');
    stat = fs.statSync(file);
  }
  const etag = `"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
  const headers = {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    ETag: etag,
    'Cache-Control': file.includes(`${path.sep}icons${path.sep}`) || file.includes(`${path.sep}media${path.sep}`) ? 'public, max-age=86400' : 'no-cache',
    'Accept-Ranges': 'bytes',
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }
  // Byte ranges, so videos can start quickly and be skipped through (iPhones require this).
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : stat.size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : stat.size - 1;
    start = Math.max(0, start);
    end = Math.min(end, stat.size - 1);
    if (start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return true;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    headers['Content-Length'] = end - start + 1;
    res.writeHead(206, headers);
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(file, { start, end }).pipe(res);
    return true;
  }
  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') res.end();
  else fs.createReadStream(file).pipe(res);
  return true;
}

async function handleApi(req, res, url, ctxBase) {
  const found = router.match(req.method, url.pathname);
  if (!found) throw new HttpError(404, 'not_found', 'Not found.');
  if (found.methodNotAllowed) throw new HttpError(405, 'method_not_allowed', 'Method not allowed.');

  // Paystack's and Telegram's servers call their webhooks directly; each is protected by its own secret instead.
  if (!['/api/paystack/webhook', '/api/telegram/bot', '/api/whatsapp/webhook'].includes(url.pathname)) checkCsrf(req);
  limiter.hit(`api:${ctxBase.ip}`, 600, 60 * 1000);

  const cookies = parseCookies(req.headers.cookie);
  const auth = await sessions.loadSession(cookies);
  const ctx = {
    ...ctxBase,
    req,
    res,
    params: found.params,
    query: url.searchParams,
    user: auth ? auth.user : null,
    sessionId: auth ? auth.sessionId : null,
    status: 200,
    headers: {},
    file: null,
    json: () => readJson(req, config.limits.jsonBytes),
    raw: (limit) => readBody(req, limit),
  };
  if (ctx.user) limiter.hit(`user:${ctx.user.id}`, 600, 60 * 1000);

  let body;
  for (const handler of found.route.handlers) {
    body = await handler(ctx);
    if (body !== undefined || ctx.file) break;
  }
  ctxBase.userId = ctx.user ? ctx.user.id : null;
  if (ctx.file) {
    res.writeHead(200, {
      'Content-Type': ctx.file.type,
      'Content-Length': ctx.file.data.length,
      'Cache-Control': 'private, max-age=300',
      'Content-Disposition': 'inline',
      ...ctx.headers,
    });
    res.end(ctx.file.data);
    return 200;
  }
  sendJson(res, ctx.status, body === undefined ? { ok: true } : body, ctx.headers);
  return ctx.status;
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const requestId = crypto.randomBytes(6).toString('hex');
  const ctxBase = { ip: clientIp(req), requestId, userId: null };
  securityHeaders(res);
  res.setHeader('X-Request-Id', requestId);
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    sendJson(res, 400, { error: { code: 'bad_request', message: 'Bad request.' } });
    return;
  }
  let status = 200;
  try {
    if (url.pathname.startsWith('/api/')) {
      status = await handleApi(req, res, url, ctxBase);
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      if (!serveStatic(req, res, url.pathname)) {
        status = 404;
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
      }
      return;
    } else {
      throw new HttpError(405, 'method_not_allowed', 'Method not allowed.');
    }
  } catch (err) {
    if (err instanceof HttpError) {
      status = err.status;
      const headers = err.details && err.details.retryAfter ? { 'Retry-After': String(err.details.retryAfter) } : {};
      sendJson(res, err.status, { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } }, headers);
    } else {
      status = 500;
      console.error(JSON.stringify({ level: 'error', requestId, msg: err.message, stack: config.isProd ? undefined : err.stack }));
      if (!res.headersSent) {
        sendJson(res, 500, { error: { code: 'server_error', message: `Something went wrong on our side. Reference: ${requestId}` } });
      } else {
        res.end();
      }
    }
  } finally {
    if (url && url.pathname.startsWith('/api/')) {
      log({ level: 'info', id: requestId, method: req.method, path: url.pathname, status, ms: Date.now() - started, user: ctxBase.userId });
    }
  }
});

server.requestTimeout = 60_000;
server.headersTimeout = 20_000;

function start() {
  const problems = config.validate();
  if (problems.length) {
    console.error(JSON.stringify({ level: 'fatal', msg: 'Configuration problem', problems }));
    process.exit(1);
  }
  setInterval(() => {
    require('./routes/plans').reconcilePending().catch((err) => console.error(JSON.stringify({ level: 'error', msg: 'reconcilePending failed', error: err.message })));
  }, 3 * 60 * 1000).unref();
  // 30 minutes before high-impact news, every member with notifications gets a warning.
  setInterval(() => {
    require('./lib/push').alertNews().catch((err) => console.error(JSON.stringify({ level: 'error', msg: 'news alerts failed', error: err.message })));
  }, 5 * 60 * 1000).unref();
  setInterval(() => {
    require('./lib/push').remindEndingPlans().catch((err) => console.error(JSON.stringify({ level: 'error', msg: 'plan reminders failed', error: err.message })));
  }, 30 * 60 * 1000).unref();
  // Gold poll results, the morning brief, check-in messages and Trader of the week.
  setInterval(() => { require('./routes/engage').tick(); }, 10 * 60 * 1000).unref();
  require('./routes/messages').welcomeRecent().catch((err) => console.error(JSON.stringify({ level: 'error', msg: 'welcomeRecent failed', error: err.message })));
  require('./routes/analyses').recoverStale().catch((err) => console.error(JSON.stringify({ level: 'error', msg: 'recoverStale failed', error: err.message })));
  return new Promise((resolve) => {
    server.listen(config.port, () => {
      log({ level: 'info', msg: 'TEMPOFX LIVE SIGNALS started', port: config.port, env: config.env, services: config.services() });
      const bot = require('./lib/telegram-bot');
      if (bot.configured() && (config.isProd || config.telegram.testBaseUrl)) bot.setup();
      if (!config.isTest && config.services().ai.configured) {
        require('./analysis/provider').startHealthChecks((r) => {
          config.aiProbe = { ...r, at: new Date().toISOString() };
          console.log(JSON.stringify({ level: r.ok ? 'info' : 'error', msg: 'analysis engine check', ...r }));
        });
      }
      resolve(server);
    });
  });
}

async function shutdown(signal) {
  log({ level: 'info', msg: 'shutting down', signal });
  server.close();
  await db.close();
  process.exit(0);
}

if (require.main === module) {
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  start();
}

module.exports = { server, start };
