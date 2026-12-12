'use strict';

const config = require('../config');
const db = require('../db');
const plans = require('../lib/plans');
const { sessionOf } = require('../broker/sync');
const { HttpError, bad, notFound } = require('../lib/http');
const { requireUser, requireRole } = require('../lib/router');
const { audit, UUID_RE, getConfig } = require('../lib/common');
const { limiter } = require('../lib/security');
const { storeImage } = require('./profile');
const { analyseAll, reviewChart, AnalysisError } = require('../analysis/provider');
const { combineReports, normalizeInstrument, normalizeTimeframe } = require('../analysis/validate');
const push = require('../lib/push');
const news = require('../lib/news');

const MAX_CONCURRENT = 4;
let running = 0;
const queue = [];

// Pro Max (and staff) charts go to the front of the line when the engine is busy; everyone else in order.
function schedule(job, priority = false) {
  return new Promise((resolve) => {
    const run = async () => {
      running += 1;
      try {
        resolve(await job());
      } catch (err) {
        console.error(JSON.stringify({ level: 'error', msg: 'analysis job failed', error: err.message }));
        resolve(null);
      } finally {
        running -= 1;
        const next = queue.shift();
        if (next) next.run();
      }
    };
    if (running < MAX_CONCURRENT) run();
    else if (priority) {
      const at = queue.findIndex((q) => !q.priority);
      queue.splice(at < 0 ? queue.length : at, 0, { run, priority });
    } else queue.push({ run, priority });
  });
}

async function processAnalysis(id) {
  const started = Date.now();
  const row = await db.one(
    `SELECT a.id, a.user_id, a.user_instrument, a.user_timeframe, f.data, f.mime
       FROM analyses a JOIN files f ON f.id = a.file_id WHERE a.id = $1`,
    [id]
  );
  if (!row) return;
  const hints = { instrument: row.user_instrument || null, timeframe: row.user_timeframe || null, news: await news.promptContext().catch(() => '') };
  try {
    // All connected AI engines read the chart at the same time; their checked answers are combined.
    const results = await analyseAll({ image: row.data, mime: row.mime, hints });
    // Joint review: when the analyses disagree, one reads the chart again with both opinions and casts the deciding vote.
    const review = disagreement(results);
    if (review && Date.now() - started < 28_000) {
      const extra = await reviewChart({ image: row.data, mime: row.mime, hints }, review).catch(() => null);
      if (extra) results.push(extra);
    }
    // News Shield: no new BUY or SELL on a market that high-impact news is about to move.
    let out = combineReports(results, hints);
    if (out.status === 'completed') out = news.applyShield(out, await news.activeFor(out.instrument).catch(() => []));
    await db.query(
      `UPDATE analyses SET status = $2, instrument = $3, timeframe = $4, decision = $5, confidence = $6, report = $7,
              model = $8, duration_ms = $9, completed_at = now() WHERE id = $1`,
      [id, out.status, out.instrument, out.timeframe, out.decision || null, Number.isInteger(out.confidence) ? out.confidence : null, out.report, out.model || null, Date.now() - started]
    );
    if (out.status === 'completed') {
      const what = [out.instrument, out.timeframe].filter(Boolean).join(' ');
      const call = out.decision ? String(out.decision).toUpperCase() : 'READY';
      push.notify(row.user_id, {
        title: `${what || 'Your chart'}: ${call}${Number.isInteger(out.confidence) ? ` (${out.confidence}%)` : ''}`,
        body: call === 'WAIT' ? 'No clean entry right now. Open TEMPOFX to see why and what to wait for.' : 'Your signal is ready: entry, stop loss and two targets. Tap to open.',
        url: `/analyse/${id}`, tag: `analysis-${id}`, urgent: true, ttl: 3600,
      });
    }
  } catch (err) {
    const known = err instanceof AnalysisError || err.retryable !== undefined;
    const message = known ? err.message : 'The analysis could not be completed. Please try again.';
    if (!known) console.error(JSON.stringify({ level: 'error', msg: 'analysis failed', id, error: err.message }));
    await db.query(`UPDATE analyses SET status = 'failed', error = $2, duration_ms = $3, completed_at = now() WHERE id = $1`, [id, message, Date.now() - started]);
  }
}

// Members see the analysis only: the names of the outside AI services stay private.
const VENDOR_RE = /\b(?:Google Gemini|OpenAI ChatGPT|Anthropic Claude|OpenRouter|OpenAI|ChatGPT|Gemini|Claude|GPT(?:-[\w.-]+)?|gemini-[\w.-]+)\b/gi;
function brandSafe(v, key) {
  if (typeof v === 'string') {
    return v.replace(/Analysed by [^.]*\./g, '').replace(VENDOR_RE, 'the analysis').replace(/(the analysis)(?:,? (?:and )?the analysis)+/gi, '$1').replace(/^the analysis/, 'The analysis').trim();
  }
  if (Array.isArray(v)) return v.map((x) => brandSafe(x, key));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === 'model') continue;
      out[k] = brandSafe(x, k);
    }
    if (key === 'engines' || key === 'failedEngines') return out;
    return out;
  }
  return v;
}
function publicReport(report) {
  if (!report) return null;
  const r = brandSafe(report);
  const letters = 'ABCDEF';
  if (Array.isArray(r.engines)) r.engines = r.engines.map((e, i) => ({ ...e, name: `Engine ${letters[i] || i + 1}` }));
  if (Array.isArray(r.failedEngines)) r.failedEngines = r.failedEngines.map((e, i) => ({ ...e, engine: `Engine ${letters[(r.engines || []).length + i] || i + 1}` }));
  return r;
}

function serialize(a) {
  return {
    id: a.id,
    status: a.status,
    instrument: a.instrument,
    timeframe: a.timeframe,
    decision: a.decision,
    confidence: a.confidence,
    report: publicReport(a.report),
    error: a.error ? brandSafe(a.error) : null,
    imageUrl: a.file_id ? `/api/files/${a.file_id}` : null,
    durationMs: a.duration_ms,
    createdAt: a.created_at,
    completedAt: a.completed_at,
    outcome: a.outcome,
  };
}

// Analyses allowed by the member's plan. Failed analyses and unclear screenshots never count. Free is a fixed trial; paid plans are per 24 hours.
async function quota(user) {
  const p = plans.planOf(user);
  const total = !p.unlimited && p.rules.analyses.per === 'total';
  const { n } = await db.one(
    `SELECT count(*)::int AS n FROM analyses WHERE user_id = $1 AND status NOT IN ('failed', 'needs_clearer_image') AND ($2 OR created_at > now() - interval '24 hours')`,
    [user.id, total]
  );
  if (p.unlimited) return { used: n, limit: null, remaining: null, per: 'day', plan: p.id, unlimited: true };
  const limit = p.rules.analyses.limit + (total ? Number(user.bonus_analyses) || 0 : 0);
  return { used: n, limit, remaining: Math.max(0, limit - n), per: p.rules.analyses.per, plan: p.id, unlimited: false };
}

function limitError(q) {
  if (q.per === 'total') {
    return new HttpError(402, 'plan_limit', `You have used your ${q.limit} free analyses. Upgrade to Pro for 15 analyses every day, or invite friends to earn free Pro days.`, { upgrade: true, plan: q.plan });
  }
  const next = q.plan === 'pro' ? ' Pro Max gives you 40 a day.' : '';
  return new HttpError(429, 'daily_limit', `You have used all ${q.limit} analyses for the last 24 hours. Your limit refreshes gradually over the next day.${next}`, { upgrade: q.plan === 'pro', plan: q.plan });
}

function parseHints(get) {
  const rawI = (get('instrument') || '').trim();
  const rawT = (get('timeframe') || '').trim();
  const instrument = rawI ? normalizeInstrument(rawI) : null;
  const timeframe = rawT ? normalizeTimeframe(rawT) : null;
  if (rawI && !instrument) throw bad('Instrument should look like EURUSD, XAUUSD or BTCUSD.');
  if (rawT && !/^(M\d{1,3}|H\d{1,2}|D1|W1|MN)$/.test(timeframe || '')) throw bad('Timeframe should look like M5, M15, H1, H4 or D1.');
  return { instrument, timeframe };
}

// Two or more analyses that answered with different decisions: a short brief of each, for the joint review.
function disagreement(results) {
  const good = results.filter((r) => r && !r.error && r.raw && r.raw.readable !== false && ['BUY', 'SELL', 'WAIT'].includes(r.raw.decision));
  if (good.length < 2 || new Set(good.map((r) => r.raw.decision)).size < 2) return null;
  const list = (a, n) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, n).map((x) => x.slice(0, 160)) : []);
  const fmt = (v) => (typeof v === 'number' ? v : 'none');
  return good.map((r, i) => {
    const s = r.raw.setup || {};
    return `Analyst ${String.fromCharCode(65 + i)} says ${r.raw.decision}: "${String(r.raw.summary || '').slice(0, 200)}" For: ${list(r.raw.reasons_for, 3).join('; ') || 'none'}. Against: ${list(r.raw.reasons_against, 2).join('; ') || 'none'}. Candles: ${list(r.raw.market && r.raw.market.candles, 3).join('; ') || 'none'}. Setup: entry ${fmt(s.entry_low)}-${fmt(s.entry_high)}, stop ${fmt(s.stop_loss)}, TP1 ${fmt(s.take_profit_1)}.`;
  }).join(' ');
}

function register(router) {
  router.get('/api/analyses/quota', requireUser, async (ctx) => ({ ...(await quota(ctx.user)), engine: config.services().ai }));

  router.post('/api/analyses', requireUser, async (ctx) => {
    if (!config.services().ai.configured) {
      throw new HttpError(503, 'engine_offline', 'The analysis engine is not connected yet. No analysis was run and nothing was charged to your daily limit.');
    }
    const hints = parseHints((k) => ctx.query.get(k));
    const q = await quota(ctx.user);
    if (q.remaining === 0) throw limitError(q);
    // Unclear screenshots don't use up the plan, so cap uploads per hour to keep the engine fair for everyone.
    if (!q.unlimited) limiter.hit(`analyse:${ctx.user.id}`, 20, 60 * 60 * 1000);
    const file = await storeImage(ctx, 'analysis');
    if (file.width && file.height && (file.width < 300 || file.height < 200)) {
      await db.query('DELETE FROM files WHERE id = $1', [file.id]);
      throw bad('This image is too small to read candles. Please upload a full chart screenshot.');
    }
    const a = await db.one(
      `INSERT INTO analyses (user_id, file_id, user_instrument, user_timeframe, instrument, timeframe) VALUES ($1,$2,$3,$4,$3,$4) RETURNING *`,
      [ctx.user.id, file.id, hints.instrument, hints.timeframe]
    );
    await audit(ctx, 'analysis.started', { targetType: 'analysis', targetId: a.id });
    schedule(() => processAnalysis(a.id), plans.atLeast(ctx.user, 'promax'));
    ctx.status = 202;
    return { analysis: serialize(a) };
  });

  router.post('/api/analyses/:id/rerun', requireUser, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    if (!config.services().ai.configured) throw new HttpError(503, 'engine_offline', 'The analysis engine is not connected yet.');
    const body = await ctx.json();
    const hints = parseHints((k) => (typeof body[k] === 'string' ? body[k] : ''));
    const prev = await db.one('SELECT file_id FROM analyses WHERE id = $1 AND user_id = $2', [ctx.params.id, ctx.user.id]);
    if (!prev || !prev.file_id) throw notFound('Analysis not found.');
    const q = await quota(ctx.user);
    if (q.remaining === 0) throw limitError(q);
    const a = await db.one(
      `INSERT INTO analyses (user_id, file_id, user_instrument, user_timeframe, instrument, timeframe) VALUES ($1,$2,$3,$4,$3,$4) RETURNING *`,
      [ctx.user.id, prev.file_id, hints.instrument, hints.timeframe]
    );
    await audit(ctx, 'analysis.rerun', { targetType: 'analysis', targetId: a.id, details: { from: ctx.params.id } });
    schedule(() => processAnalysis(a.id), plans.atLeast(ctx.user, 'promax'));
    ctx.status = 202;
    return { analysis: serialize(a) };
  });

  router.get('/api/analyses', requireUser, async (ctx) => {
    const page = Math.max(1, Math.min(500, Number(ctx.query.get('page')) || 1));
    const size = 20;
    const rows = await db.many(
      `SELECT id, file_id, status, instrument, timeframe, decision, confidence, error, duration_ms, created_at, completed_at, outcome,
              count(*) OVER()::int AS total
         FROM analyses WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [ctx.user.id, size, (page - 1) * size]
    );
    return { analyses: rows.map(serialize), total: rows[0] ? rows[0].total : 0, page, pageSize: size };
  });

  // Pro: how the member's own TEMPOFX signals played out, by pair, timeframe, session and confidence.
  router.get('/api/analyses/report', requireUser, async (ctx) => {
    if (!plans.atLeast(ctx.user, 'pro')) throw new HttpError(402, 'plan_required', 'The signal performance report is part of Pro and Pro Max.', { upgrade: true });
    const rows = await db.many(
      `SELECT instrument, timeframe, decision, confidence, outcome, created_at FROM analyses
        WHERE user_id = $1 AND status = 'completed' AND decision IN ('BUY', 'SELL')`, [ctx.user.id]);
    const band = (c) => (c >= 80 ? '80% and above' : c >= 70 ? '70% to 79%' : 'Below 70%');
    const SESSIONS = { asian: 'Asian session', london: 'London session', overlap: 'London and New York overlap', new_york: 'New York session', other: 'Late New York' };
    const group = (keyOf) => {
      const m = new Map();
      for (const r of rows) {
        const k = keyOf(r);
        if (!k) continue;
        const g = m.get(k) || { key: k, signals: 0, wins: 0, losses: 0, notTriggered: 0 };
        g.signals += 1;
        if (r.outcome === 'tp1' || r.outcome === 'tp2') g.wins += 1;
        else if (r.outcome === 'sl') g.losses += 1;
        else if (r.outcome === 'not_triggered') g.notTriggered += 1;
        m.set(k, g);
      }
      return [...m.values()]
        .map((g) => ({ ...g, hitRate: g.wins + g.losses ? Math.round((g.wins / (g.wins + g.losses)) * 100) : null }))
        .sort((x, y) => y.signals - x.signals);
    };
    const all = group(() => 'All signals')[0] || { key: 'All signals', signals: 0, wins: 0, losses: 0, notTriggered: 0, hitRate: null };
    return {
      overall: all,
      tp2: rows.filter((r) => r.outcome === 'tp2').length,
      byInstrument: group((r) => r.instrument || 'Unknown'),
      byTimeframe: group((r) => r.timeframe || 'Unknown'),
      bySession: group((r) => SESSIONS[sessionOf(r.created_at)]),
      byConfidence: group((r) => band(r.confidence || 0)),
      byDecision: group((r) => r.decision),
    };
  });

  router.get('/api/analyses/:id', requireUser, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    const a = await db.one('SELECT * FROM analyses WHERE id = $1 AND user_id = $2', [ctx.params.id, ctx.user.id]);
    if (!a) throw notFound('Analysis not found.');
    return { analysis: serialize(a) };
  });

  router.post('/api/analyses/:id/outcome', requireUser, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    const body = await ctx.json();
    if (!['tp1', 'tp2', 'sl', 'not_triggered', 'skipped', null].includes(body.outcome)) throw bad('Choose a valid outcome.');
    const a = await db.one(
      `UPDATE analyses SET outcome = $3 WHERE id = $1 AND user_id = $2 AND status = 'completed' AND decision IN ('BUY','SELL') RETURNING *`,
      [ctx.params.id, ctx.user.id, body.outcome]
    );
    if (!a) throw notFound('Only completed BUY or SELL analyses can record an outcome.');
    // A signal the founder shared on Telegram gets its result posted under it.
    require('../lib/telegram-posts').postResult(a).catch(() => {});
    return { analysis: serialize(a) };
  });

  // The founder or an admin shares one of their BUY or SELL analyses to the Telegram channel or VIP group.
  router.get('/api/analyses/:id/telegram', requireRole('founder', 'admin'), async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    return { posted: await require('../lib/telegram-posts').postedTo(ctx.params.id) };
  });
  router.post('/api/analyses/:id/telegram', requireRole('founder', 'admin'), async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    const where = (await ctx.json()).where === 'vip' ? 'vip' : 'channel';
    const a = await db.one("SELECT * FROM analyses WHERE id = $1 AND user_id = $2 AND status = 'completed' AND decision IN ('BUY','SELL')", [ctx.params.id, ctx.user.id]);
    if (!a) throw notFound('Only your own completed BUY or SELL analyses can be posted.');
    const tp = require('../lib/telegram-posts');
    try {
      await tp.postSignal(a, where);
    } catch (err) {
      throw bad(/chat not found|not enough rights|administrator|CHAT_WRITE|forbidden/i.test(err.message)
        ? 'The bot cannot post there yet. Make TempofxSignalsBot an admin with "Post messages" in your channel, then try again.'
        : `Telegram did not accept the post: ${err.message.replace(/^Telegram \w+ failed: /, '')}`);
    }
    await audit(ctx, 'telegram.signal_posted', { targetType: 'analysis', targetId: a.id, details: { where } });
    return { posted: await tp.postedTo(a.id) };
  });

  router.delete('/api/analyses/:id', requireUser, async (ctx) => {
    if (!UUID_RE.test(ctx.params.id)) throw notFound();
    const a = await db.one('DELETE FROM analyses WHERE id = $1 AND user_id = $2 RETURNING file_id', [ctx.params.id, ctx.user.id]);
    if (!a) throw notFound('Analysis not found.');
    if (a.file_id) {
      await db.query(
        `DELETE FROM files f WHERE f.id = $1 AND f.owner_id = $2
           AND NOT EXISTS (SELECT 1 FROM analyses x WHERE x.file_id = f.id)
           AND NOT EXISTS (SELECT 1 FROM journal_trades j WHERE j.before_file_id = f.id OR j.after_file_id = f.id)`,
        [a.file_id, ctx.user.id]
      );
    }
    await audit(ctx, 'analysis.deleted', { targetType: 'analysis', targetId: ctx.params.id });
    return { ok: true };
  });
}

// After a restart, any analysis left mid-way is marked failed so it never spins forever.
async function recoverStale() {
  await db.query(
    `UPDATE analyses SET status = 'failed', error = 'The server restarted during this analysis. Please run it again.', completed_at = now()
      WHERE status = 'processing' AND created_at < now() - interval '3 minutes'`
  );
}

function idle() {
  return running === 0 && queue.length === 0;
}

module.exports = { brandSafeForTest: (r) => publicReport(r), register, recoverStale, idle, processAnalysis };
