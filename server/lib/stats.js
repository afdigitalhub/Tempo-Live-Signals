'use strict';

// Performance statistics, calculated only from the user's own closed journal trades.
// Input: trades sorted by closed_at ascending, each { pnl, entry_price, stop_loss, take_profit, closed_at }.

const round = (n, d = 2) => (n === null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);

function computeStats(trades) {
  const closed = trades.filter((t) => t.pnl !== null && t.pnl !== undefined);
  const total = closed.length;
  if (!total) {
    return { totalTrades: 0, wins: 0, losses: 0, breakeven: 0, winRate: null, netPnl: 0, grossProfit: 0, grossLoss: 0, profitFactor: null, avgWin: null, avgLoss: null, avgPlannedRR: null, maxDrawdown: 0, equity: [] };
  }
  let wins = 0, losses = 0, grossProfit = 0, grossLoss = 0;
  let cum = 0, peak = 0, maxDd = 0;
  const equity = [];
  const rrs = [];
  for (const t of closed) {
    const p = Number(t.pnl);
    if (p > 0) { wins += 1; grossProfit += p; }
    else if (p < 0) { losses += 1; grossLoss += -p; }
    cum += p;
    peak = Math.max(peak, cum);
    maxDd = Math.max(maxDd, peak - cum);
    equity.push({ t: t.closed_at, v: round(cum) });
    const e = Number(t.entry_price), sl = Number(t.stop_loss), tp = Number(t.take_profit);
    if (t.stop_loss !== null && t.take_profit !== null && Number.isFinite(e) && Math.abs(e - sl) > 0) {
      rrs.push(Math.abs(tp - e) / Math.abs(e - sl));
    }
  }
  const decided = wins + losses;
  return {
    totalTrades: total,
    wins,
    losses,
    breakeven: total - decided,
    winRate: decided ? round((wins / decided) * 100, 1) : null,
    netPnl: round(cum),
    grossProfit: round(grossProfit),
    grossLoss: round(grossLoss),
    // Profit factor is undefined when there are no losing trades; reported as null, never as infinity.
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss) : null,
    avgWin: wins ? round(grossProfit / wins) : null,
    avgLoss: losses ? round(-grossLoss / losses) : null,
    avgPlannedRR: rrs.length ? round(rrs.reduce((a, b) => a + b, 0) / rrs.length) : null,
    maxDrawdown: round(maxDd),
    equity,
  };
}

module.exports = { computeStats };
