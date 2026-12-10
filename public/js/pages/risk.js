// Lot size and trade plan for a signal: how big to trade so one loss stays small,
// and what to do after entry so winners pay more than losers cost.
import { api } from '../api.js';
import { h, fmtPrice } from '../ui.js';

const RISKS = [1, 2, 3];
let balancePromise = null;

function savedRisk() {
  try { const v = Number(localStorage.getItem('tfx-risk')); return RISKS.includes(v) ? v : 1; } catch { return 1; }
}
function saveRisk(v) {
  try { localStorage.setItem('tfx-risk', String(v)); } catch { /* storage unavailable */ }
}
// Exness Standard Cent accounts trade 1/100 of a normal lot, which lets small balances keep risk at 1 to 2%.
function savedCent() {
  try { return localStorage.getItem('tfx-account') === 'cent'; } catch { return false; }
}
function saveCent(v) {
  try { localStorage.setItem('tfx-account', v ? 'cent' : 'standard'); } catch { /* storage unavailable */ }
}

// Latest balance from the trader's saved MT5 screenshots, if any.
function knownBalance() {
  if (!balancePromise) {
    balancePromise = api.get('/api/account-sync/latest').then((r) => {
      const t = r.trade && r.trade.data;
      const hs = r.history && r.history.data;
      const b = (t && (t.account.balance ?? t.summary.balance)) ?? (hs && hs.summary.balance);
      return Number.isFinite(Number(b)) && Number(b) > 0 ? Number(b) : null;
    }).catch(() => null);
  }
  return balancePromise;
}
export function forgetBalance() { balancePromise = null; }

// US dollars gained or lost when price moves by 1.0, for 1 standard lot (Exness USD accounts).
const CRYPTO = ['BTC', 'ETH', 'LTC', 'XRP', 'SOL', 'BNB', 'ADA', 'DOGE', 'DOT'];
export function usdPerPointPerLot(symbol, price) {
  const s = String(symbol || '').toUpperCase();
  if (s === 'XAUUSD') return 100;
  if (s === 'XAGUSD') return 5000;
  if (s.endsWith('USD') && CRYPTO.includes(s.slice(0, -3))) return 1;
  if (/^[A-Z]{6}$/.test(s)) {
    if (s.endsWith('USD')) return 100000;
    if (s.startsWith('USD') && price > 0) return 100000 / price;
  }
  return null; // crosses and indices: value depends on another rate, so no lot is suggested
}

const floor2 = (x) => Math.floor(x * 100 + 1e-9) / 100;
const money = (x) => `$${Math.abs(x).toFixed(2)}`;

// All the numbers for one balance and risk level.
export function sizeTrade({ symbol, setup, balance, riskPct, cent = false }) {
  const entry = (setup.entryLow + setup.entryHigh) / 2;
  const base = usdPerPointPerLot(symbol, entry);
  const perLot = base && cent ? base / 100 : base;
  if (!perLot || !(balance > 0)) return null;
  const stopDist = Math.abs(entry - setup.stopLoss);
  if (!(stopDist > 0)) return null;
  const lossPerLot = stopDist * perLot;
  const allowed = (balance * riskPct) / 100;
  const ideal = floor2(allowed / lossPerLot);
  const tooSmall = ideal < 0.01;
  const lot = tooSmall ? 0.01 : ideal;
  const gain = (tp) => (tp === null || tp === undefined ? null : Math.abs(tp - entry) * perLot);
  const g1 = gain(setup.takeProfit1);
  const g2 = gain(setup.takeProfit2);
  const half = lot >= 0.02 ? floor2(lot / 2) : 0;
  const rest = floor2(lot - half);
  return {
    lot, tooSmall,
    loss: lot * lossPerLot,
    lossPct: ((lot * lossPerLot) / balance) * 100,
    half, rest,
    atTp1: g1 === null ? null : (half ? half * g1 : lot * g1),
    atTp2: g2 === null ? null : (half ? half * g1 + rest * g2 : lot * g2),
  };
}

export function riskPanel({ report, side }) {
  const s = report.setup;
  const p = report.precision;
  const sell = side === 'SELL';
  const supported = usdPerPointPerLot(report.instrument, (s.entryLow + s.entryHigh) / 2) !== null;
  let riskPct = savedRisk();
  let cent = savedCent();
  const accountChips = [['standard', 'Standard'], ['cent', 'Cent']].map(([v, label]) => h('button', { type: 'button', class: `chip ${(v === 'cent') === cent ? 'on' : ''}`, 'data-v': v }, label));

  const balanceInput = h('input', { class: 'input', type: 'number', inputmode: 'decimal', step: 'any', min: '0', placeholder: 'Your balance in USD', 'aria-label': 'Account balance in USD' });
  const chips = RISKS.map((v) => h('button', { type: 'button', class: `chip ${v === riskPct ? 'on' : ''}`, 'data-v': String(v) }, `${v}%`));
  const out = h('div', { class: 'risk-out' });

  function draw() {
    out.textContent = '';
    if (!supported) {
      out.append(h('p', { class: 'muted' }, `Lot size is worked out for gold, silver, crypto and USD pairs. For ${report.instrument || 'this market'}, keep each loss to 1–2% of your balance.`));
      return;
    }
    const balance = Number(balanceInput.value);
    if (!(balance > 0)) {
      out.append(h('p', { class: 'muted' }, 'Enter your balance to see the right lot size.'));
      return;
    }
    const t = sizeTrade({ symbol: report.instrument, setup: s, balance, riskPct, cent });
    if (!t) return;
    out.append(
      h('div', { class: 'risk-lot' }, h('span', null, 'Lot size'), h('b', null, t.lot.toFixed(2))),
      h('div', { class: 'risk-lines' },
        h('div', null, h('span', null, 'If stop loss hits'), h('b', { class: 'neg' }, `−${money(t.loss)}`), h('em', null, `${t.lossPct.toFixed(1)}% of balance`)),
        t.atTp1 !== null ? h('div', null, h('span', null, 'At TP1'), h('b', { class: 'pos' }, `+${money(t.atTp1)}`), h('em', null, t.half ? `closing ${t.half.toFixed(2)} lot` : 'if you close here')) : null,
        t.atTp2 !== null ? h('div', null, h('span', null, 'At TP2'), h('b', { class: 'pos' }, `+${money(t.atTp2)}`), h('em', null, t.half ? 'in total' : 'if it reaches TP2')) : null));
    if (t.tooSmall && t.lossPct > Math.max(5, riskPct * 2)) {
      out.append(h('div', { class: 'alert alert-error risk-warn' },
        h('b', null, 'Too risky for this balance. '),
        `Even the smallest lot (0.01) loses ${money(t.loss)}, which is ${t.lossPct.toFixed(1)}% of your balance. Skip this trade, or wait for a signal with a closer stop loss.`,
        cent ? null : h('span', null, ' With a small balance, an Exness Standard Cent account lets you trade 100 times smaller: choose Cent above to see its lot size.')));
    } else if (t.tooSmall) {
      out.append(h('p', { class: 'muted risk-warn' }, `0.01 is the smallest lot, so this trade risks ${t.lossPct.toFixed(1)}% instead of ${riskPct}%.`));
    }
    if (cent) out.append(h('p', { class: 'muted' }, 'Cent account: enter your balance in dollars (for example 11, not 1100). The lot size is for your Exness Cent account.'));
  }

  balanceInput.addEventListener('input', draw);
  chips.forEach((c) => c.addEventListener('click', () => {
    riskPct = Number(c.dataset.v);
    saveRisk(riskPct);
    chips.forEach((x) => x.classList.toggle('on', x === c));
    draw();
  }));
  accountChips.forEach((c) => c.addEventListener('click', () => {
    cent = c.dataset.v === 'cent';
    saveCent(cent);
    accountChips.forEach((x) => x.classList.toggle('on', x === c));
    draw();
  }));
  knownBalance().then((b) => { if (b && !balanceInput.value) { balanceInput.value = String(b); draw(); } });
  draw();

  // The plan: protect first, then let the winner run.
  const entry = s.entryLow === s.entryHigh ? fmtPrice(s.entryLow, p) : `${fmtPrice(s.entryLow, p)} and ${fmtPrice(s.entryHigh, p)}`;
  const pending = report.decision === 'WAIT';
  const steps = [
    pending && report.waitTrigger ? h('li', null, h('b', null, 'Wait first. '), `Only enter after this: ${report.waitTrigger}`) : null,
    h('li', null, h('b', null, `${side} `), s.entryLow === s.entryHigh ? `at ${entry}.` : `between ${entry}. If price runs away without you, let it go.`),
    h('li', null, h('b', null, 'Stop loss: '), `set ${fmtPrice(s.stopLoss, p)} the moment you enter. Never move it further away.`),
    s.takeProfit1 !== null ? h('li', null, h('b', null, `At TP1 (${fmtPrice(s.takeProfit1, p)}): `),
      s.takeProfit2 !== null
        ? 'close half the trade and move your stop loss to your entry price. From here this trade cannot lose. (With 0.01 lot, just move the stop loss to entry.)'
        : 'close the trade and take the profit.') : null,
    s.takeProfit2 !== null ? h('li', null, h('b', null, `TP2 (${fmtPrice(s.takeProfit2, p)}): `), 'let the rest run here.') : null,
    report.invalidation ? h('li', null, h('b', null, 'Cancel the idea if: '), report.invalidation) : null,
    h('li', null, h('b', null, 'One trade at a time. '), `After a loss, don't double the lot to win it back.`),
  ];

  return h('div', { class: `risk ${sell ? 'SELL' : 'BUY'}` },
    h('section', { class: 'risk-size' },
      h('h3', null, 'Your trade size'),
      h('div', { class: 'risk-inputs' },
        h('label', { class: 'field' }, h('span', null, 'Balance (USD)'), balanceInput),
        h('div', { class: 'field' }, h('span', null, 'Risk per trade'), h('div', { class: 'chips' }, chips)),
        h('div', { class: 'field' }, h('span', null, 'Account type'), h('div', { class: 'chips' }, accountChips))),
      out),
    h('section', { class: 'risk-plan' }, h('h3', null, 'Trade plan'), h('ol', { class: 'plan' }, steps)));
}
