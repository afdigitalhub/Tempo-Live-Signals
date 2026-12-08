'use strict';

class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const bad = (message, details) => new HttpError(400, 'bad_request', message, details);
const unauthorized = (message = 'Please sign in to continue.') => new HttpError(401, 'unauthorized', message);
const forbidden = (message = 'You do not have access to this.') => new HttpError(403, 'forbidden', message);
const notFound = (message = 'Not found.') => new HttpError(404, 'not_found', message);

function readBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > limitBytes) {
      reject(new HttpError(413, 'too_large', `Request is too large (limit ${Math.round(limitBytes / 1024)} KB).`));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limitBytes) {
        failed = true;
        reject(new HttpError(413, 'too_large', `Request is too large (limit ${Math.round(limitBytes / 1024)} KB).`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (!failed) reject(err);
    });
  });
}

async function readJson(req, limitBytes) {
  const type = String(req.headers['content-type'] || '');
  if (!type.startsWith('application/json')) throw bad('Expected JSON.');
  const buf = await readBody(req, limitBytes);
  if (!buf.length) return {};
  try {
    const value = JSON.parse(buf.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
    return value;
  } catch {
    throw bad('Invalid JSON.');
  }
}

function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k && !(k in out)) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function serializeCookie(name, value, opts = {}) {
  let s = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax`;
  if (opts.secure) s += '; Secure';
  if (opts.maxAge !== undefined) s += `; Max-Age=${Math.floor(opts.maxAge)}`;
  return s;
}

module.exports = { HttpError, bad, unauthorized, forbidden, notFound, readBody, readJson, sendJson, parseCookies, serializeCookie };
