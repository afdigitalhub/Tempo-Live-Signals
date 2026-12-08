'use strict';

// MetaApi (https://metaapi.cloud): a cloud service that connects to an MT5 account.
// TEMPOFX uses it READ-ONLY with the account's investor password: it can read balance, open trades
// and history, but it cannot place, change or close trades.

const crypto = require('crypto');
const config = require('../config');
const { HttpError } = require('../lib/http');

const PROVISIONING = config.metaapi.testBaseUrl ? `${config.metaapi.testBaseUrl}/prov` : 'https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai';
const clientHost = (region) => (config.metaapi.testBaseUrl ? `${config.metaapi.testBaseUrl}/client/${region || 'london'}` : `https://mt-client-api-v1.${region || 'london'}.agiliumtrade.ai`);

class BrokerError extends HttpError {
  constructor(message, status = 502) {
    super(status, 'broker', message);
  }
}

async function call(method, url, { body, headers = {}, timeoutMs = 30_000 } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { 'auth-token': config.metaapi.token, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new BrokerError('The broker connection service did not respond. Please try again in a moment.', 504);
  }
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text, retryAfter: Number(res.headers.get('retry-after')) || 5 };
}

function explain(r, fallback) {
  const msg = (r.json && (r.json.message || (r.json.error && r.json.error.message))) || '';
  console.error(JSON.stringify({ level: 'error', msg: 'MetaApi error', status: r.status, body: String(r.text).slice(0, 400) }));
  if (r.status === 401) return new BrokerError('The broker connection key was rejected. The founder needs to check METAAPI_TOKEN.', 502);
  if (r.status === 403) return new BrokerError(msg ? `MetaApi: ${msg.replace(/\s*\([0-9a-f]{32}\)$/, '')}` : 'The broker connection service refused this request (account limit or permissions).', 502);
  if (r.status === 400 || r.status === 422) return new BrokerError(msg ? `The broker rejected these details: ${msg}` : 'The broker rejected these details. Check the account number and server name.', 400);
  if (r.status === 429) return new BrokerError('The broker connection service is busy. Please try again in a minute.', 503);
  return new BrokerError(fallback, 502);
}

// Adds the account to MetaApi and starts its cloud connection. Retries while MetaApi reports "still processing" (202).
async function createAccount({ login, password, server, name }) {
  const txn = crypto.randomBytes(16).toString('hex');
  const body = { name, login, password, server, platform: 'mt5', magic: 0, manualTrades: true, region: config.metaapi.region, application: 'MetaApi' };
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = await call('POST', `${PROVISIONING}/users/current/accounts`, { body, headers: { 'transaction-id': txn }, timeoutMs: 60_000 });
    if (r.status === 201 || r.status === 200) return { id: r.json.id, state: r.json.state };
    if (r.status === 202) {
      await new Promise((res) => setTimeout(res, Math.min(15, r.retryAfter) * 1000));
      continue;
    }
    throw explain(r, 'The Exness account could not be connected.');
  }
  throw new BrokerError('Connecting is taking longer than usual. Please check again in a few minutes.', 504);
}

async function getAccount(id) {
  const r = await call('GET', `${PROVISIONING}/users/current/accounts/${encodeURIComponent(id)}`);
  if (r.status === 200) return { state: r.json.state, connectionStatus: r.json.connectionStatus, region: r.json.region || config.metaapi.region };
  if (r.status === 404) return null;
  throw explain(r, 'Could not read the connection status.');
}

async function deploy(id) {
  const r = await call('POST', `${PROVISIONING}/users/current/accounts/${encodeURIComponent(id)}/deploy`);
  if (r.status >= 300 && r.status !== 404) throw explain(r, 'Could not start the account connection.');
}

async function removeAccount(id) {
  const r = await call('DELETE', `${PROVISIONING}/users/current/accounts/${encodeURIComponent(id)}`);
  if (r.status >= 300 && r.status !== 404) throw explain(r, 'Could not remove the account from the connection service.');
}

async function clientGet(region, id, path) {
  const r = await call('GET', `${clientHost(region)}/users/current/accounts/${encodeURIComponent(id)}${path}`, { timeoutMs: 20_000 });
  if (r.status === 200) return r.json;
  if (r.status === 404 || r.status === 409 || r.status === 504) return null; // not connected to the broker yet
  throw explain(r, 'Could not read the account from the broker.');
}

const accountInformation = (region, id) => clientGet(region, id, '/account-information');
const positions = (region, id) => clientGet(region, id, '/positions');

// All deals between two dates, following pages of 1000.
async function dealsBetween(region, id, from, to) {
  const out = [];
  for (let offset = 0; offset < 50_000; offset += 1000) {
    const page = await clientGet(region, id, `/history-deals/time/${encodeURIComponent(from.toISOString())}/${encodeURIComponent(to.toISOString())}?offset=${offset}&limit=1000`);
    if (!page) return out.length ? out : null;
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

module.exports = { createAccount, getAccount, deploy, removeAccount, accountInformation, positions, dealsBetween, BrokerError, PROVISIONING, clientHost };
