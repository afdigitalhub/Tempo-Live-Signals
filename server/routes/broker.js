'use strict';

const config = require('../config');
const db = require('../db');
const { HttpError, bad, forbidden } = require('../lib/http');
const { requireUser } = require('../lib/router');
const { limiter } = require('../lib/security');
const { audit, getConfig } = require('../lib/common');
const metaapi = require('../broker/metaapi');
const { cashflows, closedTrades, sessionOf } = require('../broker/sync');

// Live readings are cached for a few seconds so many open tabs do not overload the broker connection.
const liveCache = new Map();
const LIVE_TTL_MS = 4000;
const syncing = new Map(); // account id -> running import, so parallel requests share one import

async function canUse(user) {
  if (!config.metaapi.token) return false;
  if (user.role === 'founder') return true;
  return (await getConfig('broker_access', 'founder')) === 'all';
}

async function guard(ctx) {
  if (!(await canUse(ctx.user))) throw forbidden('Broker connection is not available for this account yet.');
}

const loadAccount = (userId) => db.one('SELECT * FROM broker_accounts WHERE user_id = $1', [userId]);

function publicAccount(a) {
  return a && {
    login: a.login, server: a.server, state: a.state, connectionStatus: a.connection_status,
    currency: a.currency, lastSyncAt: a.last_sync_at, lastError: a.last_error, connectedAt: a.created_at,
  };
}

const lastDeployTry = new Map();

async function refreshStatus(acc) {
  try {
    const s = await metaapi.getAccount(acc.external_id);
    if (!s) return acc;
    let lastError = null;
    // Ask MetaApi to start the connection, at most once every 5 minutes, and keep its answer for the dashboard.
    if (s.state === 'UNDEPLOYED' && Date.now() - (lastDeployTry.get(acc.id) || 0) > 5 * 60_000) {
      lastDeployTry.set(acc.id, Date.now());
      try {
        await metaapi.deploy(acc.external_id);
      } catch (err) {
        lastError = /top up/i.test(err.message)
          ? 'MetaApi needs credit on your MetaApi account before it can connect to Exness (their 7-day trial or a top-up). TEMPOFX will connect automatically once that is done.'
          : err.message;
      }
    } else if (s.state === 'UNDEPLOYED') {
      lastError = acc.last_error;
    }
    return db.one(
      'UPDATE broker_accounts SET state = $2, connection_status = $3, region = COALESCE($4, region), last_error = $5, updated_at = now() WHERE id = $1 RETURNING *',
      [acc.id, s.state, s.connectionStatus, s.region, lastError]
    );
  } catch {
    return acc;
  }
}

// Downloads new deals, stores them, and writes closed trades into the journal.
function syncAccount(acc) {
  if (syncing.has(acc.id)) return syncing.get(acc.id);
  const run = doSync(acc).finally(() => syncing.delete(acc.id));
  syncing.set(acc.id, run);
  return run;
}

async function doSync(acc) {
  try {
    const from = acc.last_sync_at ? new Date(new Date(acc.last_sync_at).getTime() - 3 * 86400_000) : new Date('2010-01-01T00:00:00Z');
    const to = new Date(Date.now() + 3600_000);
    const deals = await metaapi.dealsBetween(acc.region, acc.external_id, from, to);
    if (!deals) return { connected: false };
    for (const d of deals) {
      await db.query(
        `INSERT INTO broker_deals (account_id, deal_id, user_id, type, entry_type, symbol, volume, price, profit, commission, swap, position_id, comment, time)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (account_id, deal_id) DO UPDATE SET profit = EXCLUDED.profit, commission = EXCLUDED.commission, swap = EXCLUDED.swap`,
        [acc.id, String(d.id), acc.user_id, d.type, d.entryType || null, d.symbol || null, d.volume ?? null, d.price ?? null,
          d.profit || 0, d.commission || 0, d.swap || 0, d.positionId ? String(d.positionId) : null, d.comment || null, d.time]
      );
    }
    // Rebuild journal entries for every position touched by these deals.
    const touched = [...new Set(deals.map((d) => d.positionId).filter(Boolean).map(String))];
    let imported = 0;
    if (touched.length) {
      const all = await db.many('SELECT * FROM broker_deals WHERE account_id = $1 AND position_id = ANY($2)', [acc.id, touched]);
      for (const t of closedTrades(all)) {
        await db.query(
          `INSERT INTO journal_trades (user_id, source, broker_position_id, instrument, side, entry_price, exit_price, position_size, pnl, status, opened_at, closed_at, session)
           VALUES ($1,'broker',$2,$3,$4,$5,$6,$7,$8,'closed',$9,$10,$11)
           ON CONFLICT (user_id, broker_position_id) WHERE broker_position_id IS NOT NULL
           DO UPDATE SET exit_price = EXCLUDED.exit_price, pnl = EXCLUDED.pnl, closed_at = EXCLUDED.closed_at, updated_at = now()`,
          [acc.user_id, t.positionId, t.instrument, t.side, t.entryPrice, t.exitPrice, t.volume, t.pnl, t.openedAt, t.closedAt, sessionOf(t.openedAt)]
        );
        imported += 1;
      }
    }
    await db.query('UPDATE broker_accounts SET last_sync_at = now(), last_error = NULL, updated_at = now() WHERE id = $1', [acc.id]);
    return { connected: true, deals: deals.length, trades: imported };
  } catch (err) {
    await db.query('UPDATE broker_accounts SET last_error = $2, updated_at = now() WHERE id = $1', [acc.id, err.message]);
    throw err;
  }
}

function register(router) {
  router.get('/api/broker', requireUser, async (ctx) => {
    const available = await canUse(ctx.user);
    let acc = available ? await loadAccount(ctx.user.id) : null;
    if (acc && acc.connection_status !== 'CONNECTED') acc = await refreshStatus(acc);
    return { available, configured: Boolean(config.metaapi.token), account: publicAccount(acc) };
  });

  router.post('/api/broker/connect', requireUser, guard, async (ctx) => {
    limiter.hit(`broker-connect:${ctx.user.id}`, 5, 60 * 60 * 1000);
    const body = await ctx.json();
    const login = String(body.login || '').trim();
    const server = String(body.server || '').trim();
    const password = typeof body.investorPassword === 'string' ? body.investorPassword : '';
    const errors = {};
    if (!/^\d{4,15}$/.test(login)) errors.login = 'Enter your MT5 account number (digits only).';
    if (!/^[A-Za-z0-9._\- ]{3,60}$/.test(server)) errors.server = 'Enter the server name exactly as shown in MT5, for example Exness-MT5Real8.';
    if (password.length < 4 || password.length > 64) errors.investorPassword = 'Enter the investor (read-only) password.';
    if (Object.keys(errors).length) throw bad('Please fix the highlighted fields.', { fields: errors });
    if (await loadAccount(ctx.user.id)) throw bad('An account is already connected. Disconnect it first to connect another one.');

    const created = await metaapi.createAccount({ login, password, server, name: `TEMPOFX ${login}` });
    const acc = await db.one(
      `INSERT INTO broker_accounts (user_id, external_id, login, server, region, state) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [ctx.user.id, created.id, login, server, config.metaapi.region, created.state || null]
    );
    await audit(ctx, 'broker.connected', { targetType: 'broker_account', targetId: acc.id, details: { login, server } });
    ctx.status = 201;
    return { account: publicAccount(acc) };
  });

  router.get('/api/broker/live', requireUser, guard, async (ctx) => {
    let acc = await loadAccount(ctx.user.id);
    if (!acc) throw new HttpError(404, 'not_connected', 'No broker account is connected.');
    const cached = liveCache.get(acc.id);
    if (cached && Date.now() - cached.at < LIVE_TTL_MS) return cached.data;

    const [info, pos] = await Promise.all([metaapi.accountInformation(acc.region, acc.external_id), metaapi.positions(acc.region, acc.external_id)]);
    if (!info) {
      acc = await refreshStatus(acc);
      return { status: 'connecting', account: publicAccount(acc) };
    }
    if (info.currency && info.currency !== acc.currency) {
      await db.query('UPDATE broker_accounts SET currency = $2, connection_status = $3 WHERE id = $1', [acc.id, info.currency, 'CONNECTED']);
    }
    const positions = (pos || []).map((p) => ({
      id: String(p.id), symbol: p.symbol, side: p.type === 'POSITION_TYPE_SELL' ? 'SELL' : 'BUY', volume: p.volume,
      openPrice: p.openPrice, currentPrice: p.currentPrice, stopLoss: p.stopLoss ?? null, takeProfit: p.takeProfit ?? null,
      profit: Math.round(((p.unrealizedProfit ?? p.profit ?? 0) + (p.swap || 0) + (p.commission || 0)) * 100) / 100,
      openedAt: p.time,
    }));
    const data = {
      status: 'live',
      updatedAt: new Date().toISOString(),
      account: {
        login: info.login || acc.login, server: info.server || acc.server, broker: info.broker || null, name: info.name || null,
        currency: info.currency, balance: info.balance, equity: info.equity, margin: info.margin, freeMargin: info.freeMargin,
        marginLevel: info.marginLevel ?? null, leverage: info.leverage, credit: info.credit || 0,
        floating: Math.round(((info.equity ?? 0) - (info.balance ?? 0) - (info.credit || 0)) * 100) / 100,
        type: info.type || null,
      },
      positions,
    };
    liveCache.set(acc.id, { at: Date.now(), data });
    // Keep history fresh in the background (at most every 5 minutes).
    if (!acc.last_sync_at || Date.now() - new Date(acc.last_sync_at).getTime() > 5 * 60_000) syncAccount(acc).catch(() => {});
    return data;
  });

  router.post('/api/broker/sync', requireUser, guard, async (ctx) => {
    limiter.hit(`broker-sync:${ctx.user.id}`, 20, 60 * 60 * 1000);
    const acc = await loadAccount(ctx.user.id);
    if (!acc) throw new HttpError(404, 'not_connected', 'No broker account is connected.');
    const r = await syncAccount(acc);
    if (r.connected === false) return { ok: false, message: 'The account is still connecting to Exness. History will import automatically once it is connected.' };
    return { ok: true, ...r };
  });

  router.get('/api/broker/summary', requireUser, guard, async (ctx) => {
    const acc = await loadAccount(ctx.user.id);
    if (!acc) return { connected: false };
    const deals = await db.many("SELECT type, profit, time, comment FROM broker_deals WHERE account_id = $1 AND type = 'DEAL_TYPE_BALANCE' ORDER BY time DESC", [acc.id]);
    return {
      connected: true,
      currency: acc.currency,
      lastSyncAt: acc.last_sync_at,
      cash: cashflows(deals),
      operations: deals.slice(0, 20).map((d) => ({ kind: Number(d.profit) >= 0 ? 'deposit' : 'withdrawal', amount: Math.abs(Number(d.profit)), at: d.time, comment: d.comment })),
    };
  });

  router.delete('/api/broker', requireUser, async (ctx) => {
    const acc = await loadAccount(ctx.user.id);
    if (!acc) return { ok: true };
    if (config.metaapi.token) await metaapi.removeAccount(acc.external_id).catch((err) => console.error(JSON.stringify({ level: 'error', msg: 'MetaApi remove failed', error: err.message })));
    await db.query('DELETE FROM broker_accounts WHERE id = $1', [acc.id]);
    liveCache.delete(acc.id);
    await audit(ctx, 'broker.disconnected', { targetType: 'broker_account', targetId: acc.id, details: { login: acc.login } });
    return { ok: true };
  });
}

module.exports = { register, syncAccount };
