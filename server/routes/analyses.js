'use strict';

const config = require('../config');
const db = require('../db');
const { HttpError, bad, notFound } = require('../lib/http');
const { requireUser } = require('../lib/router');
const { audit, UUID_RE, getConfig } = require('../lib/common');
const { storeImage } = require('./profile');
const { analyseImage, AnalysisError } = require('../analysis/provider');
const { buildReport, normalizeInstrument, normalizeTimeframe } = require('../analysis/validate');

const MAX_CONCURRENT = 4;
let running = 0;
const queue = [];

function schedule(job) {
  return new Promise((resolve) => {
    const run = async () => {
      running += 1;
      try {
        await job();
      } finally {
        running -= 1;
        resolve();
        const next = queue.shift();
        if (next) next();
      }
    };
    if (running < MAX_CONCURRENT) run();
    else queue.push(run);
  });
}

async function processAnalysis(id) {
  const started = Date.now();
  const row = await db.one(
    `SELECT a.id, a.user_instrument, a.user_timeframe, f.data, f.mime
       FROM analyses a JOIN files f ON f.id = a.file_id WHERE a.id = $1`,
    [id]
  );
  if (!row) return;
  const hints = { instrument: row.user_instrument || null, timeframe: row.user_timeframe || null };
  try {
    let result;
    try {
      result = await analyseImage({ image: row.data, mime: row.mime, hints });
    } catch (err) {
      if (!(err instanceof AnalysisError) || !err.retryable) throw err;
      await new Promise((r) => setTimeout(r, config.isTest ? 10 : 2500));
      result = await analyseImage({ image: row.data, mime: row.mime, hints });
    }
    const out = buildReport(result.raw, hints);
    await db.query(
      `UPDATE analyses SET status = $2, instrument = $3, timeframe = $4, decision = $5, confidence = $6, report = $7,
              model = $8, duration_ms = $9, completed_at = now() WHERE id = $1`,
      [id, out.status, out.instrument, out.timeframe, out.decision || null, Number.isInteger(out.confidence) ? out.confidence : null, out.report, result.model, Date.now() - started]
    );
  } catch (err) {
    const message = err instanceof AnalysisError ? err.message : 'The analysis could not be completed. Please try again.';
    if (!(err instanceof AnalysisError)) console.error(JSON.stringify({ level: 'error', msg: 'analysis failed', id, error: err.message }));
    await db.query(`UPDATE analyses SET status = 'failed', error = $2, duration_ms = $3, completed_at = now() WHERE id = $1`, [id, message, Date.now() - started]);
  }
}

function serialize(a) {
  return {
    id: a.id,
    status: a.status,
    instrument: a.instrument,
    timeframe: a.timeframe,
    decision: a.decision,
    confidence: a.confidence,
    report: a.report || null,
    error: a.error || null,
    imageUrl: a.file_id ? `/api/files/${a.file_id}` : null,
    durationMs: a.duration_ms,
    createdAt: a.created_at,
    completedAt: a.completed_at,
    outcome: a.outcome,
  };
}

async function quota(user) {
  const limit = Number(await getConfig('daily_analysis_limit', 20)) || 20;
  const { n } = await db.one(
    `SELECT count(*)::int AS n FROM analyses WHERE user_id = $1 AND created_at > now() - interval '24 hours' AND status <> 'failed'`,
    [user.id]
  );
  const unlimited = user.role === 'founder';
  return { used: n, limit: unlimited ? null : limit, remaining: unlimited ? null : Math.max(0, limit - n) };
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

function register(router) {
  router.get('/api/analyses/quota', requireUser, async (ctx) => ({ ...(await quota(ctx.user)), engine: config.services().ai }));

  router.post('/api/analyses', requireUser, async (ctx) => {
    if (!config.services().ai.configured) {
      throw new HttpError(503, 'engine_offline', 'The analysis engine is not connected yet. No analysis was run and nothing was charged to your daily limit.');
    }
    const hints = parseHints((k) => ctx.query.get(k));
    const q = await quota(ctx.user);
    if (q.remaining === 0) throw new HttpError(429, 'daily_limit', `You have used all ${q.limit} analyses for the last 24 hours. Your limit refreshes gradually over the next day.`);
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
    schedule(() => processAnalysis(a.id));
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
    if (q.remaining === 0) throw new HttpError(429, 'daily_limit', `You have used all ${q.limit} analyses for the last 24 hours.`);
    const a = await db.one(
      `INSERT INTO analyses (user_id, file_id, user_instrument, user_timeframe, instrument, timeframe) VALUES ($1,$2,$3,$4,$3,$4) RETURNING *`,
      [ctx.user.id, prev.file_id, hints.instrument, hints.timeframe]
    );
    await audit(ctx, 'analysis.rerun', { targetType: 'analysis', targetId: a.id, details: { from: ctx.params.id } });
    schedule(() => processAnalysis(a.id));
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
    return { analysis: serialize(a) };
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

module.exports = { register, recoverStale, idle, processAnalysis };
