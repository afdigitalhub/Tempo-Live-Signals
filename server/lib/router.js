'use strict';

const { forbidden, unauthorized } = require('./http');

class Router {
  constructor() {
    this.routes = [];
  }
  add(method, path, ...handlers) {
    const keys = [];
    const pattern = path.replace(/:([a-zA-Z]+)/g, (_, k) => {
      keys.push(k);
      return '([^/]+)';
    });
    this.routes.push({ method, regex: new RegExp(`^${pattern}$`), keys, handlers });
  }
  get(p, ...h) { this.add('GET', p, ...h); }
  post(p, ...h) { this.add('POST', p, ...h); }
  patch(p, ...h) { this.add('PATCH', p, ...h); }
  put(p, ...h) { this.add('PUT', p, ...h); }
  delete(p, ...h) { this.add('DELETE', p, ...h); }

  match(method, pathname) {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.regex.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const params = {};
      r.keys.forEach((k, i) => {
        params[k] = decodeURIComponent(m[i + 1]);
      });
      return { route: r, params };
    }
    return pathMatched ? { methodNotAllowed: true } : null;
  }
}

// Guards used by routes.
function requireUser(ctx) {
  if (!ctx.user) throw unauthorized();
}
function requireRole(...roles) {
  return (ctx) => {
    requireUser(ctx);
    if (!roles.includes(ctx.user.role)) throw forbidden();
  };
}

module.exports = { Router, requireUser, requireRole };
