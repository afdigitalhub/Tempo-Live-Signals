'use strict';

// Turns MT5 deals into (a) deposit / withdrawal totals and (b) closed trades for the journal.
// Pure functions: easy to test without a broker.

const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));

// Deposits and withdrawals are MT5 "balance" deals: positive = money in, negative = money out.
function cashflows(deals) {
  let deposits = 0;
  let withdrawals = 0;
  let count = 0;
  for (const d of deals) {
    if (d.type !== 'DEAL_TYPE_BALANCE') continue;
    count += 1;
    const p = num(d.profit);
    if (p > 0) deposits += p;
    else withdrawals += -p;
  }
  const r = (n) => Math.round(n * 100) / 100;
  return { deposits: r(deposits), withdrawals: r(withdrawals), net: r(deposits - withdrawals), operations: count };
}

// Groups the deals of each position: the opening deal (DEAL_ENTRY_IN) and closing deal(s) (OUT / OUT_BY / INOUT).
// Only fully or partly closed positions become journal trades. Profit includes commission and swap.
function closedTrades(deals) {
  const byPos = new Map();
  for (const d of deals) {
    if (d.type !== 'DEAL_TYPE_BUY' && d.type !== 'DEAL_TYPE_SELL') continue;
    const pid = d.position_id || d.positionId;
    if (!pid) continue;
    if (!byPos.has(pid)) byPos.set(pid, []);
    byPos.get(pid).push(d);
  }
  const trades = [];
  for (const [pid, list] of byPos) {
    list.sort((a, b) => new Date(a.time) - new Date(b.time));
    const entryType = (d) => d.entry_type || d.entryType;
    const open = list.find((d) => entryType(d) === 'DEAL_ENTRY_IN');
    const closes = list.filter((d) => ['DEAL_ENTRY_OUT', 'DEAL_ENTRY_OUT_BY', 'DEAL_ENTRY_INOUT'].includes(entryType(d)));
    if (!open || !closes.length) continue;
    const closedVol = closes.reduce((s, d) => s + num(d.volume), 0);
    const exitPrice = closedVol > 0 ? closes.reduce((s, d) => s + num(d.price) * num(d.volume), 0) / closedVol : num(closes[closes.length - 1].price);
    const pnl = list.reduce((s, d) => s + num(d.profit) + num(d.commission) + num(d.swap), 0);
    trades.push({
      positionId: String(pid),
      instrument: String(open.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^([A-Z]{6})(M|C|Z)$/, '$1') || 'UNKNOWN',
      side: open.type === 'DEAL_TYPE_BUY' ? 'BUY' : 'SELL',
      entryPrice: num(open.price),
      exitPrice: Math.round(exitPrice * 1e8) / 1e8,
      volume: num(open.volume),
      pnl: Math.round(pnl * 100) / 100,
      openedAt: open.time,
      closedAt: closes[closes.length - 1].time,
      fullyClosed: closedVol + 1e-9 >= num(open.volume),
    });
  }
  return trades.sort((a, b) => new Date(a.closedAt) - new Date(b.closedAt));
}

// Trading session (UTC hours) of the opening time, for journal analytics.
function sessionOf(iso) {
  const h = new Date(iso).getUTCHours();
  if (h >= 12 && h < 16) return 'overlap';
  if (h >= 7 && h < 12) return 'london';
  if (h >= 16 && h < 21) return 'new_york';
  if (h >= 23 || h < 7) return 'asian';
  return 'other';
}

module.exports = { cashflows, closedTrades, sessionOf };
