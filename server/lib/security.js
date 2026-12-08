'use strict';

const config = require('../config');
const { HttpError } = require('./http');

// Content Security Policy: only our own scripts run. Fonts come from Google Fonts.
// TradingView hosts are allowed only so the live chart widget can load (script + its iframe).
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://s3.tradingview.com",
  "style-src 'self' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-src https://*.tradingview.com https://*.tradingview-widget.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function securityHeaders(res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

function clientIp(req) {
  if (config.trustProxy) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress || 'unknown';
}

// Blocks cross-site requests that try to change data.
// Browsers cannot add the custom header cross-site without a CORS preflight, which this server never approves.
function checkCsrf(req) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
  if (req.headers['x-tfx-request'] !== '1') throw new HttpError(403, 'csrf', 'Request blocked for your security. Please refresh the page.');
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    let ok = false;
    try {
      const o = new URL(origin);
      ok = o.host === host || o.origin === new URL(config.appUrl).origin;
    } catch {
      ok = false;
    }
    if (!ok) throw new HttpError(403, 'csrf', 'Cross-site request blocked.');
  }
}

// Simple in-memory rate limiter (one server instance). Fixed window per key.
class RateLimiter {
  constructor() {
    this.buckets = new Map();
    this.timer = setInterval(() => this.sweep(), 60_000);
    this.timer.unref();
  }
  hit(key, limit, windowMs) {
    const now = Date.now();
    let b = this.buckets.get(key);
    if (!b || b.reset <= now) {
      b = { count: 0, reset: now + windowMs };
      this.buckets.set(key, b);
    }
    b.count += 1;
    if (b.count > limit) {
      const retry = Math.ceil((b.reset - now) / 1000);
      throw new HttpError(429, 'rate_limited', `Too many attempts. Please wait ${retry > 90 ? Math.ceil(retry / 60) + ' minutes' : retry + ' seconds'} and try again.`, { retryAfter: retry });
    }
  }
  sweep() {
    const now = Date.now();
    for (const [k, b] of this.buckets) if (b.reset <= now) this.buckets.delete(k);
  }
  reset() {
    this.buckets.clear();
  }
}

const limiter = new RateLimiter();

module.exports = { securityHeaders, clientIp, checkCsrf, limiter, CSP };
