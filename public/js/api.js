// Talks to the TEMPOFX server. Every request carries the anti-forgery header.

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(method, path, { json, body, contentType } = {}) {
  const headers = { 'X-TFX-Request': '1' };
  let payload;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(json);
  } else if (body !== undefined) {
    headers['Content-Type'] = contentType || 'application/octet-stream';
    payload = body;
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'network', 'No connection to TEMPOFX. Check your internet and try again.');
  }
  let data = null;
  const type = res.headers.get('content-type') || '';
  if (type.includes('application/json')) data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data && data.error) || {};
    if (res.status === 401 && api.onUnauthorized && !path.startsWith('/api/auth/')) api.onUnauthorized();
    throw new ApiError(res.status, e.code || 'error', e.message || `Request failed (${res.status}).`, e.details);
  }
  return data;
}

export const api = {
  onUnauthorized: null,
  get: (p) => request('GET', p),
  post: (p, json) => request('POST', p, { json: json || {} }),
  patch: (p, json) => request('PATCH', p, { json }),
  put: (p, json) => request('PUT', p, { json }),
  del: (p) => request('DELETE', p),
  upload: (p, blob) => request('POST', p, { body: blob, contentType: blob.type || 'application/octet-stream' }),
};
