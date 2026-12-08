'use strict';

// Free account sync from MT5 screenshots: upload → the AI reads it → the trader confirms → dashboard and journal update.

const crypto = require('crypto');
const config = require('../config');
const db = require('../db');
const { HttpError, bad, notFound } = require('../lib/http');
const { requireUser } = require('../lib/router');
const { limiter } = require('../lib/security');
const { audit, UUID_RE } = require('../lib/common');
const { storeImage } = require('./profile');
const { extractStructured, AnalysisError } = require('../analysis/provider');
const { SYSTEM_PROMPT, ACCOUNT_SCHEMA, USER_TEXT } = require('../analysis/account-prompt');
const { normalizeInstrument } = require('../analysis/validate');
const { sessionOf } = require('../broker/sync');
const metaapi = require('../broker/metaapi');

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const n = (v) => (isNum(v) ? v : null);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);

// MT5 shows times like "2026.12.08 14:32:10" (server time; Exness servers run on UTC).
function parseMt5Time(s) {
  if (typeof s !== 'string') return null;
  const m = s.trim().match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)));
  return Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000 ? null : d.toISOString();
}

// Cleans the AI reading into the snapshot TEMPOFX stores, with warnings when numbers do not add up.
function normalizeReading(raw) {
  const a = raw.account || {};
  const s = raw.summary || {};
  const screen = ['trade', 'history'].includes(raw.screen) ? raw.screen : 'other';
  const positions = (Array.isArray(raw.positions) ? raw.positions : [])
    .filter((p) => p && p.symbol && ['BUY', 'SELL'].includes(p.side) && isNum(p.profit))
    .slice(0, 100)
    .map((p) => ({
      symbol: normalizeInstrument(p.symbol) || String(p.symbol).toUpperCase().slice(0, 12), side: p.side, volume: n(p.volume),
      openPrice: n(p.open_price), currentPrice: n(p.current_price), stopLoss: n(p.stop_loss) || null, takeProfit: n(p.take_profit) || null,
      profit: r2(p.profit), openTime: parseMt5Time(p.open_time),
    }));
  const closedTrades = (Array.isArray(raw.closed_trades) ? raw.closed_trades : [])
    .filter((t) => t && t.symbol && ['BUY', 'SELL'].includes(t.side) && isNum(t.profit))
    .slice(0, 200)
    .map((t) => ({
      symbol: normalizeInstrument(t.symbol) || String(t.symbol).toUpperCase().slice(0, 12), side: t.side, volume: n(t.volume),
      openPrice: n(t.open_price), closePrice: n(t.close_price), profit: r2(t.profit),
      openTime: parseMt5Time(t.open_time), closeTime: parseMt5Time(t.close_time),
    }));
  const data = {
    screen,
    account: {
      login: a.login ? String(a.login).replace(/[^0-9]/g, '').slice(0, 15) || null : null,
      currency: typeof a.currency === 'string' && /^[A-Za-z]{3}$/.test(a.currency.trim()) ? a.currency.trim().toUpperCase() : null,
      balance: r2(a.balance), equity: r2(a.equity), margin: r2(a.margin), freeMargin: r2(a.free_margin), marginLevel: r2(a.margin_level),
    },
    positions,
    summary: {
      profit: r2(s.profit), deposit: isNum(s.deposit) ? r2(Math.abs(s.deposit)) : null, withdrawal: isNum(s.withdrawal) ? r2(Math.abs(s.withdrawal)) : null,
      credit: r2(s.credit), swap: r2(s.swap), commission: r2(s.commission), balance: r2(s.balance), period: typeof s.period === 'string' ? s.period.slice(0, 60) : null,
    },
    closedTrades,
    note: typeof raw.note === 'string' ? raw.note.slice(0, 400) : '',
    warnings: [],
  };
  if (screen === 'trade' && isNum(data.account.balance) && isNum(data.account.equity)) {
    const open = positions.reduce((sum, p) => sum + (p.profit || 0), 0);
    const diff = Math.abs(data.account.balance + open - data.account.equity);
    if (diff > Math.max(1, Math.abs(data.account.equity) * 0.01)) {
      data.warnings.push('Equity does not equal balance plus the open trades\' profit. Some numbers may be misread or a trade is off-screen. Please check before saving.');
    }
  }
  if (screen === 'other') data.warnings.push('This does not look like the MT5 Trade or History screen.');
  if (screen === 'trade' && !isNum(data.account.balance)) data.warnings.push('The balance could not be read.');
  return data;
}

const tradeKey = (t) => 'ss:' + crypto.createHash('sha1').update([t.symbol, t.side, t.volume, t.openTime, t.closeTime, t.profit].join('|')).digest('hex').slice(0, 24);

function publicSnapshot(row) {
  return row && { id: row.id, status: row.status, screen: row.screen, data: row.data, imageUrl: row.file_id ? `/api/files/${row.file_id}` : null, createdAt: row.created_at, confirmedAt: row.confirmed_at };
}

function register(router) {
  router.post('/api/account-sync', requireUser, async (ctx) => {
    if (!config.services().ai.configured) throw new HttpError(503, 'engine_offline', 'The reading engine is not connected yet.');
    limiter.hit(`account-sync:${ctx.user.id}`, 40, 24 * 60 * 60 * 1000);
    const file = await storeImage(ctx, 'account');
    const img = await db.one('SELECT data, mime FROM files WHERE id = $1', [file.id]);
    let result;
    try {
      result = await extractStructured({ image: img.data, mime: img.mime, system: SYSTEM_PROMPT, schema: ACCOUNT_SCHEMA, text: USER_TEXT });
    } catch (err) {
      await db.query('DELETE FROM files WHERE id = $1', [file.id]);
      throw new HttpError(502, 'read_failed', err instanceof AnalysisError ? err.message : 'The screenshot could not be read. Please try again.');
    }
    const data = normalizeReading(result.raw || {});
    const row = await db.one(
      'INSERT INTO account_snapshots (user_id, file_id, screen, data) VALUES ($1,$2,$3,$4) RETURNING *',
      [ctx.user.id, file.id, data.screen, data]
    );
    await audit(ctx, 'account_sync.read', { targetType: 'account_snapshot', targetId: row.id, details: { screen: data.screen } });
    ctx.status = 201;
    return { snapshot: publicSnapshot(row) };
  });

  // Saves the reading (with any numbers the trader corrected) and imports closed trades into the journal.
  router.post('/api/account-sync/:id/confirm', requireUser, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    const row = await db.one("SELECT * FROM account_snapshots WHERE id = $1 AND user_id = $2 AND status = 'pending'", [ctx.params.id, ctx.user.id]);
    if (!row) throw notFound('This reading was not found or was already saved.');
    const body = await ctx.json();
    const data = row.data;
    const fix = (obj, key, v) => {
      if (v === undefined) return;
      if (v === null || v === '') { obj[key] = null; return; }
      const x = Number(v);
      if (!Number.isFinite(x)) throw bad(`Enter a valid number for ${key}.`);
      obj[key] = Math.round(x * 100) / 100;
    };
    const acc = body.account || {};
    ['balance', 'equity', 'margin', 'freeMargin', 'marginLevel'].forEach((k) => fix(data.account, k, acc[k]));
    const sum = body.summary || {};
    ['deposit', 'withdrawal', 'profit', 'balance'].forEach((k) => fix(data.summary, k, sum[k]));
    if (data.summary.withdrawal !== null) data.summary.withdrawal = Math.abs(data.summary.withdrawal);
    if (data.summary.deposit !== null) data.summary.deposit = Math.abs(data.summary.deposit);

    let imported = 0;
    await db.tx(async (c) => {
      for (const t of data.closedTrades) {
        const closedAt = t.closeTime || new Date().toISOString();
        const r = await c.query(
          `INSERT INTO journal_trades (user_id, source, broker_position_id, instrument, side, entry_price, exit_price, position_size, pnl, status, opened_at, closed_at, session)
           VALUES ($1,'screenshot',$2,$3,$4,$5,$6,$7,$8,'closed',$9,$10,$11)
           ON CONFLICT (user_id, broker_position_id) WHERE broker_position_id IS NOT NULL DO NOTHING`,
          [ctx.user.id, tradeKey(t), t.symbol, t.side, t.openPrice ?? t.closePrice ?? 0, t.closePrice, t.volume, t.profit, t.openTime || closedAt, closedAt, t.openTime ? sessionOf(t.openTime) : null]
        );
        imported += r.rowCount;
      }
      await c.query("UPDATE account_snapshots SET status = 'confirmed', data = $3, confirmed_at = now() WHERE id = $1 AND user_id = $2", [row.id, ctx.user.id, data]);
    });

    // The founder chose screenshots instead of the paid MetaApi connection: remove an unused, never-connected MetaApi account.
    const broker = await db.one('SELECT * FROM broker_accounts WHERE user_id = $1', [ctx.user.id]);
    if (broker && broker.provider === 'metaapi' && broker.connection_status !== 'CONNECTED' && broker.state !== 'DEPLOYED') {
      if (config.metaapi.token && broker.external_id) await metaapi.removeAccount(broker.external_id).catch(() => {});
      await db.query('DELETE FROM broker_accounts WHERE id = $1', [broker.id]);
    }
    await audit(ctx, 'account_sync.confirmed', { targetType: 'account_snapshot', targetId: row.id, details: { screen: row.screen, imported } });
    return { ok: true, imported };
  });

  router.delete('/api/account-sync/:id', requireUser, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    const row = await db.one("UPDATE account_snapshots SET status = 'discarded' WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING file_id", [ctx.params.id, ctx.user.id]);
    if (!row) throw notFound();
    return { ok: true };
  });

  // Latest saved account picture: balance and open trades from the last Trade screenshot,
  // deposits and withdrawals from the last History screenshot.
  router.get('/api/account-sync/latest', requireUser, async (ctx) => {
    const [trade, history, count] = await Promise.all([
      db.one("SELECT * FROM account_snapshots WHERE user_id = $1 AND status = 'confirmed' AND screen = 'trade' ORDER BY created_at DESC LIMIT 1", [ctx.user.id]),
      db.one("SELECT * FROM account_snapshots WHERE user_id = $1 AND status = 'confirmed' AND screen = 'history' ORDER BY created_at DESC LIMIT 1", [ctx.user.id]),
      db.one("SELECT count(*)::int AS n FROM account_snapshots WHERE user_id = $1 AND status = 'confirmed'", [ctx.user.id]),
    ]);
    return { trade: publicSnapshot(trade), history: publicSnapshot(history), saved: count.n };
  });
}

module.exports = { register, normalizeReading, parseMt5Time };
