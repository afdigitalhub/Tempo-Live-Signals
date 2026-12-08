'use strict';

const config = require('../config');
const db = require('../db');
const { requireUser } = require('../lib/router');
const { computeStats } = require('../lib/stats');
const { getConfig } = require('../lib/common');

function register(router) {
  router.get('/api/dashboard', requireUser, async (ctx) => {
    const uid = ctx.user.id;
    const [trades, openCount, recent, decisions, outcomes, announcement] = await Promise.all([
      db.many(
        `SELECT pnl, entry_price, stop_loss, take_profit, closed_at FROM journal_trades
          WHERE user_id = $1 AND status = 'closed' AND pnl IS NOT NULL ORDER BY closed_at ASC, created_at ASC`,
        [uid]
      ),
      db.one(`SELECT count(*)::int AS n FROM journal_trades WHERE user_id = $1 AND status = 'open'`, [uid]),
      db.many(
        `SELECT id, instrument, timeframe, status, decision, confidence, report->'setup' AS setup, report->'riskReward' AS rr, report->>'precision' AS precision, created_at
           FROM analyses WHERE user_id = $1 ORDER BY created_at DESC LIMIT 6`,
        [uid]
      ),
      db.many(`SELECT decision, count(*)::int AS n FROM analyses WHERE user_id = $1 AND status = 'completed' GROUP BY decision`, [uid]),
      db.many(`SELECT outcome, count(*)::int AS n FROM analyses WHERE user_id = $1 AND outcome IS NOT NULL GROUP BY outcome`, [uid]),
      getConfig('announcement', ''),
    ]);

    const byDecision = { BUY: 0, SELL: 0, WAIT: 0 };
    for (const d of decisions) if (d.decision in byDecision) byDecision[d.decision] = d.n;
    const byOutcome = Object.fromEntries(outcomes.map((o) => [o.outcome, o.n]));

    return {
      currency: ctx.user.base_currency,
      journal: { ...computeStats(trades), openTrades: openCount.n },
      analyses: {
        total: byDecision.BUY + byDecision.SELL + byDecision.WAIT,
        byDecision,
        outcomes: byOutcome,
        recent: recent.map((a) => ({
          id: a.id, instrument: a.instrument, timeframe: a.timeframe, status: a.status, decision: a.decision,
          confidence: a.confidence, setup: a.setup, riskReward: a.rr, precision: a.precision === null ? null : Number(a.precision), createdAt: a.created_at,
        })),
      },
      services: config.services(),
      announcement: typeof announcement === 'string' ? announcement : '',
    };
  });
}

module.exports = { register };
