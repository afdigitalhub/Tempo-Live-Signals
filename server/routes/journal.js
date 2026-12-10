'use strict';

const db = require('../db');
const { bad, notFound } = require('../lib/http');
const { requireUser } = require('../lib/router');
const { audit, UUID_RE, str } = require('../lib/common');
const { computeStats } = require('../lib/stats');
const { storeImage } = require('./profile');
const { normalizeInstrument } = require('../analysis/validate');
const coach = require('../lib/coach');
const plans = require('../lib/plans');
const { limiter } = require('../lib/security');

const SESSIONS = ['asian', 'london', 'new_york', 'overlap', 'other'];
const TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];
const EMOTIONS = ['calm', 'confident', 'patient', 'focused', 'anxious', 'fearful', 'greedy', 'impatient', 'frustrated', 'revenge', 'bored', 'euphoric'];
const MISTAKES = ['no_stop_loss', 'moved_stop_loss', 'oversized', 'early_entry', 'late_entry', 'early_exit', 'chased_price', 'against_trend', 'ignored_plan', 'overtraded', 'revenge_trade', 'news_ignored'];

function serialize(t) {
  return {
    id: t.id, source: t.source, instrument: t.instrument, timeframe: t.timeframe, side: t.side, strategy: t.strategy, session: t.session,
    entryPrice: t.entry_price, stopLoss: t.stop_loss, takeProfit: t.take_profit, positionSize: t.position_size, riskPct: t.risk_pct,
    exitPrice: t.exit_price, pnl: t.pnl, status: t.status, openedAt: t.opened_at, closedAt: t.closed_at,
    emotions: t.emotions, mistakes: t.mistakes, lessons: t.lessons, notes: t.notes, followedPlan: t.followed_plan,
    beforeImage: t.before_file_id ? `/api/files/${t.before_file_id}` : null, afterImage: t.after_file_id ? `/api/files/${t.after_file_id}` : null,
    beforeFileId: t.before_file_id, afterFileId: t.after_file_id, analysisId: t.analysis_id,
    plannedRR: t.stop_loss !== null && t.take_profit !== null && Math.abs(t.entry_price - t.stop_loss) > 0
      ? Math.round((Math.abs(t.take_profit - t.entry_price) / Math.abs(t.entry_price - t.stop_loss)) * 100) / 100 : null,
  };
}

const optNum = (v, field, errors, { min = -Infinity, max = Infinity } = {}) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) {
    errors[field] = 'Enter a valid number.';
    return null;
  }
  return n;
};
const optDate = (v, field, errors) => {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) {
    errors[field] = 'Enter a valid date and time.';
    return null;
  }
  return d.toISOString();
};
const pick = (list, allowed) => (Array.isArray(list) ? [...new Set(list.filter((x) => allowed.includes(x)))] : []);

// Validates a trade from the form. Broker-imported trades keep their prices and result; only notes can change.
async function validateTrade(body, { partial = false, existing = null } = {}) {
  const errors = {};
  const out = {};
  const has = (k) => !partial || k in body;
  const brokerLocked = existing && existing.source === 'broker';

  if (!brokerLocked) {
    if (has('instrument')) {
      const inst = normalizeInstrument(String(body.instrument || ''));
      if (!inst) errors.instrument = 'Enter an instrument like XAUUSD or EURUSD.';
      else out.instrument = inst;
    }
    if (has('side')) {
      if (!['BUY', 'SELL'].includes(body.side)) errors.side = 'Choose BUY or SELL.';
      else out.side = body.side;
    }
    if (has('entryPrice')) {
      const n = optNum(body.entryPrice, 'entryPrice', errors, { min: 0 });
      if (n === null && !errors.entryPrice) errors.entryPrice = 'Enter the entry price.';
      else out.entry_price = n;
    }
    if (has('stopLoss')) out.stop_loss = optNum(body.stopLoss, 'stopLoss', errors, { min: 0 });
    if (has('takeProfit')) out.take_profit = optNum(body.takeProfit, 'takeProfit', errors, { min: 0 });
    if (has('positionSize')) out.position_size = optNum(body.positionSize, 'positionSize', errors, { min: 0, max: 1e9 });
    if (has('exitPrice')) out.exit_price = optNum(body.exitPrice, 'exitPrice', errors, { min: 0 });
    if (has('pnl')) out.pnl = optNum(body.pnl, 'pnl', errors, { min: -1e9, max: 1e9 });
    if (has('openedAt')) out.opened_at = optDate(body.openedAt, 'openedAt', errors) || new Date().toISOString();
    if (has('closedAt')) out.closed_at = optDate(body.closedAt, 'closedAt', errors);
  }
  if (has('riskPct')) out.risk_pct = optNum(body.riskPct, 'riskPct', errors, { min: 0, max: 100 });
  if (has('timeframe')) {
    if (body.timeframe && !TIMEFRAMES.includes(body.timeframe)) errors.timeframe = 'Choose a timeframe.';
    else out.timeframe = body.timeframe || null;
  }
  if (has('session')) {
    if (body.session && !SESSIONS.includes(body.session)) errors.session = 'Choose a session.';
    else out.session = body.session || null;
  }
  if (has('strategy')) out.strategy = body.strategy ? str(String(body.strategy), 60) : null;
  if (has('emotions')) out.emotions = pick(body.emotions, EMOTIONS);
  if (has('mistakes')) out.mistakes = pick(body.mistakes, MISTAKES);
  if (has('lessons')) out.lessons = typeof body.lessons === 'string' ? body.lessons.trim().slice(0, 2000) : '';
  if (has('notes')) out.notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 2000) : '';
  if (has('followedPlan')) out.followed_plan = body.followedPlan === null || body.followedPlan === undefined ? null : Boolean(body.followedPlan);
  for (const k of ['beforeFileId', 'afterFileId']) {
    if (has(k)) {
      const v = body[k];
      if (v && !UUID_RE.test(v)) errors[k] = 'Invalid screenshot.';
      else out[k === 'beforeFileId' ? 'before_file_id' : 'after_file_id'] = v || null;
    }
  }
  if (Object.keys(errors).length) throw bad('Please fix the highlighted fields.', { fields: errors });

  if (!brokerLocked) {
    const closing = out.exit_price !== undefined ? out.exit_price : existing ? existing.exit_price : null;
    const pnl = out.pnl !== undefined ? out.pnl : existing ? existing.pnl : null;
    out.status = closing !== null || pnl !== null ? 'closed' : 'open';
    if (out.status === 'closed' && (out.closed_at === null || out.closed_at === undefined) && !(existing && existing.closed_at)) out.closed_at = new Date().toISOString();
    if (out.status === 'closed' && pnl === null) throw bad('Enter the profit or loss of the closed trade.', { fields: { pnl: 'Required when the trade is closed.' } });
  }
  return out;
}

async function ownsFiles(userId, out) {
  for (const k of ['before_file_id', 'after_file_id']) {
    if (out[k]) {
      const f = await db.one('SELECT id FROM files WHERE id = $1 AND owner_id = $2', [out[k], userId]);
      if (!f) throw bad('That screenshot was not found.');
    }
  }
}

function filters(q, userId) {
  const where = ['user_id = $1'];
  const vals = [userId];
  const add = (sql, v) => { vals.push(v); where.push(sql.replace('?', `$${vals.length}`)); };
  if (q.get('instrument')) add('instrument = ?', q.get('instrument').toUpperCase());
  if (q.get('side') && ['BUY', 'SELL'].includes(q.get('side'))) add('side = ?', q.get('side'));
  if (q.get('status') && ['open', 'closed'].includes(q.get('status'))) add('status = ?', q.get('status'));
  if (q.get('result') === 'win') where.push('pnl > 0');
  if (q.get('result') === 'loss') where.push('pnl < 0');
  if (q.get('strategy')) add('strategy = ?', q.get('strategy'));
  if (q.get('source') && ['manual', 'broker', 'screenshot'].includes(q.get('source'))) add('source = ?', q.get('source'));
  if (q.get('from') && !Number.isNaN(Date.parse(q.get('from')))) add('opened_at >= ?', new Date(q.get('from')).toISOString());
  if (q.get('to') && !Number.isNaN(Date.parse(q.get('to')))) add('opened_at < ?', new Date(q.get('to')).toISOString());
  return { where: where.join(' AND '), vals };
}

function groupStats(rows, keyFn) {
  const groups = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (k === null || k === undefined || k === '') continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return [...groups.entries()].map(([key, list]) => {
    const s = computeStats(list);
    return { key, trades: s.totalTrades, winRate: s.winRate, netPnl: s.netPnl, profitFactor: s.profitFactor };
  }).sort((a, b) => b.trades - a.trades);
}

function periodStats(rows, unit) {
  const fmt = (d) => {
    const dt = new Date(d);
    if (unit === 'day') return dt.toISOString().slice(0, 10);
    if (unit === 'month') return dt.toISOString().slice(0, 7);
    const day = (dt.getUTCDay() + 6) % 7; // Monday start
    const monday = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() - day));
    return monday.toISOString().slice(0, 10);
  };
  return groupStats(rows, (r) => fmt(r.closed_at)).sort((a, b) => (a.key < b.key ? 1 : -1)).slice(0, 12);
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = Array.isArray(v) ? v.join('; ') : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function register(router) {
  // AI Coach: how often a member can ask for a fresh report.
  const coachEveryMs = (u) => (plans.isStaff(u) ? 10 * 60 * 1000 : plans.atLeast(u, 'pro') ? 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000);
  async function coachState(user) {
    const last = await db.one('SELECT report, trade_count, created_at FROM coach_reports WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [user.id]);
    const closed = await db.one("SELECT count(*)::int AS n FROM journal_trades WHERE user_id = $1 AND status = 'closed' AND pnl IS NOT NULL AND closed_at > now() - interval '90 days'", [user.id]);
    const nextAt = last ? new Date(new Date(last.created_at).getTime() + coachEveryMs(user)) : null;
    return {
      report: last ? last.report : null,
      tradeCount: last ? last.trade_count : 0,
      createdAt: last ? last.created_at : null,
      closedTrades: closed.n,
      minTrades: coach.MIN_TRADES,
      nextAt: nextAt && nextAt > new Date() ? nextAt.toISOString() : null,
      canRefresh: closed.n >= coach.MIN_TRADES && (!nextAt || nextAt <= new Date()),
      refreshEvery: plans.isStaff(user) ? 'staff' : plans.atLeast(user, 'pro') ? 'daily' : 'weekly',
    };
  }
  router.get('/api/coach', requireUser, async (ctx) => coachState(ctx.user));
  router.post('/api/coach', requireUser, async (ctx) => {
    limiter.hit(`coach:${ctx.user.id}`, 6, 60 * 60 * 1000);
    const state = await coachState(ctx.user);
    if (state.closedTrades < coach.MIN_TRADES) throw bad(`Log at least ${coach.MIN_TRADES} closed trades first. You have ${state.closedTrades}.`);
    if (!state.canRefresh) throw bad(`Your next coaching report is ready from ${new Date(state.nextAt).toUTCString().slice(0, 22)} GMT.${state.refreshEvery === 'weekly' ? ' Pro members get a fresh report every day.' : ''}`);
    const facts = await coach.buildFacts(ctx.user.id);
    if (!facts.enough) throw bad(`Log at least ${coach.MIN_TRADES} closed trades first.`);
    const report = await coach.writeReport(facts);
    await db.query('INSERT INTO coach_reports (user_id, trade_count, report) VALUES ($1, $2, $3)', [ctx.user.id, facts.count, JSON.stringify(report)]);
    await audit(ctx, 'coach.report', { details: { trades: facts.count, by: report.by } });
    return coachState(ctx.user);
  });

  router.get('/api/journal/options', requireUser, async () => ({ sessions: SESSIONS, timeframes: TIMEFRAMES, emotions: EMOTIONS, mistakes: MISTAKES }));

  router.get('/api/journal', requireUser, async (ctx) => {
    const { where, vals } = filters(ctx.query, ctx.user.id);
    const page = Math.max(1, Math.min(1000, Number(ctx.query.get('page')) || 1));
    const size = 30;
    vals.push(size, (page - 1) * size);
    const rows = await db.many(
      `SELECT *, count(*) OVER()::int AS total FROM journal_trades WHERE ${where}
        ORDER BY COALESCE(closed_at, opened_at) DESC, created_at DESC LIMIT $${vals.length - 1} OFFSET $${vals.length}`,
      vals
    );
    const strategies = await db.many('SELECT DISTINCT strategy FROM journal_trades WHERE user_id = $1 AND strategy IS NOT NULL ORDER BY strategy', [ctx.user.id]);
    const instruments = await db.many('SELECT DISTINCT instrument FROM journal_trades WHERE user_id = $1 ORDER BY instrument', [ctx.user.id]);
    return {
      trades: rows.map(serialize), total: rows[0] ? rows[0].total : 0, page, pageSize: size,
      strategies: strategies.map((s) => s.strategy), instruments: instruments.map((i) => i.instrument),
    };
  });

  router.get('/api/journal/stats', requireUser, async (ctx) => {
    const { where, vals } = filters(ctx.query, ctx.user.id);
    const rows = await db.many(
      `SELECT pnl, entry_price, stop_loss, take_profit, closed_at, opened_at, instrument, session, timeframe, strategy, followed_plan, mistakes
         FROM journal_trades WHERE ${where} AND status = 'closed' AND pnl IS NOT NULL ORDER BY closed_at ASC, created_at ASC`,
      vals
    );
    const overall = computeStats(rows);
    const withPlan = rows.filter((r) => r.followed_plan !== null);
    const mistakeCounts = {};
    rows.forEach((r) => (r.mistakes || []).forEach((m) => { mistakeCounts[m] = (mistakeCounts[m] || 0) + 1; }));
    return {
      overall,
      byInstrument: groupStats(rows, (r) => r.instrument),
      bySession: groupStats(rows, (r) => r.session),
      byTimeframe: groupStats(rows, (r) => r.timeframe),
      byStrategy: groupStats(rows, (r) => r.strategy),
      daily: periodStats(rows, 'day'),
      weekly: periodStats(rows, 'week'),
      monthly: periodStats(rows, 'month'),
      discipline: {
        recorded: withPlan.length,
        followedPlanPct: withPlan.length ? Math.round((withPlan.filter((r) => r.followed_plan).length / withPlan.length) * 1000) / 10 : null,
        followedPlanStats: computeStats(withPlan.filter((r) => r.followed_plan)).netPnl,
        brokePlanStats: computeStats(withPlan.filter((r) => !r.followed_plan)).netPnl,
        topMistakes: Object.entries(mistakeCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([key, count]) => ({ key, count })),
      },
    };
  });

  router.get('/api/journal/export', requireUser, async (ctx) => {
    const { where, vals } = filters(ctx.query, ctx.user.id);
    const rows = await db.many(`SELECT * FROM journal_trades WHERE ${where} ORDER BY opened_at ASC`, vals);
    const cols = ['opened_at', 'closed_at', 'source', 'instrument', 'timeframe', 'side', 'strategy', 'session', 'entry_price', 'stop_loss', 'take_profit', 'exit_price', 'position_size', 'risk_pct', 'pnl', 'status', 'followed_plan', 'emotions', 'mistakes', 'lessons', 'notes'];
    const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c] instanceof Date ? r[c].toISOString() : r[c])).join(','))].join('\n');
    ctx.file = { type: 'text/csv; charset=utf-8', data: Buffer.from('﻿' + csv, 'utf8') };
    ctx.headers['Content-Disposition'] = `attachment; filename="tempofx-journal-${new Date().toISOString().slice(0, 10)}.csv"`;
  });

  router.post('/api/journal/screenshot', requireUser, async (ctx) => {
    const purpose = ctx.query.get('kind') === 'after' ? 'journal_after' : 'journal_before';
    const f = await storeImage(ctx, purpose);
    ctx.status = 201;
    return { fileId: f.id, url: `/api/files/${f.id}` };
  });

  router.post('/api/journal', requireUser, async (ctx) => {
    const body = await ctx.json();
    const out = await validateTrade(body);
    await ownsFiles(ctx.user.id, out);
    const cols = Object.keys(out);
    const t = await db.one(
      `INSERT INTO journal_trades (user_id, source, ${cols.join(', ')}) VALUES ($1, 'manual', ${cols.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING *`,
      [ctx.user.id, ...cols.map((c) => out[c])]
    );
    await audit(ctx, 'journal.trade_added', { targetType: 'journal_trade', targetId: t.id });
    ctx.status = 201;
    return { trade: serialize(t) };
  });

  router.get('/api/journal/:id', requireUser, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    const t = await db.one('SELECT * FROM journal_trades WHERE id = $1 AND user_id = $2', [ctx.params.id, ctx.user.id]);
    if (!t) throw notFound('Trade not found.');
    return { trade: serialize(t) };
  });

  router.patch('/api/journal/:id', requireUser, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    const existing = await db.one('SELECT * FROM journal_trades WHERE id = $1 AND user_id = $2', [ctx.params.id, ctx.user.id]);
    if (!existing) throw notFound('Trade not found.');
    const body = await ctx.json();
    const out = await validateTrade(body, { partial: true, existing });
    await ownsFiles(ctx.user.id, out);
    const cols = Object.keys(out);
    if (!cols.length) return { trade: serialize(existing) };
    const t = await db.one(
      `UPDATE journal_trades SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')}, updated_at = now() WHERE id = $1 AND user_id = $2 RETURNING *`,
      [ctx.params.id, ctx.user.id, ...cols.map((c) => out[c])]
    );
    await audit(ctx, 'journal.trade_updated', { targetType: 'journal_trade', targetId: t.id });
    return { trade: serialize(t) };
  });

  router.delete('/api/journal/:id', requireUser, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    const t = await db.one('DELETE FROM journal_trades WHERE id = $1 AND user_id = $2 RETURNING id', [ctx.params.id, ctx.user.id]);
    if (!t) throw notFound('Trade not found.');
    await audit(ctx, 'journal.trade_deleted', { targetType: 'journal_trade', targetId: t.id });
    return { ok: true };
  });
}

module.exports = { register, EMOTIONS, MISTAKES };
