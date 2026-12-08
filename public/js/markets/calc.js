// Trading calculator maths for USD accounts (Exness-style contract sizes). Pure functions, no page code.

export const INSTRUMENTS = [
  { s: 'XAUUSD', name: 'Gold', contract: 100, pip: 0.1, digits: 2 },
  { s: 'XAGUSD', name: 'Silver', contract: 5000, pip: 0.01, digits: 3 },
  { s: 'EURUSD', name: 'Euro / US dollar', contract: 100000, pip: 0.0001, digits: 5 },
  { s: 'GBPUSD', name: 'Pound / US dollar', contract: 100000, pip: 0.0001, digits: 5 },
  { s: 'AUDUSD', name: 'Australian dollar / US dollar', contract: 100000, pip: 0.0001, digits: 5 },
  { s: 'NZDUSD', name: 'New Zealand dollar / US dollar', contract: 100000, pip: 0.0001, digits: 5 },
  { s: 'USDJPY', name: 'US dollar / Japanese yen', contract: 100000, pip: 0.01, digits: 3 },
  { s: 'USDCHF', name: 'US dollar / Swiss franc', contract: 100000, pip: 0.0001, digits: 5 },
  { s: 'USDCAD', name: 'US dollar / Canadian dollar', contract: 100000, pip: 0.0001, digits: 5 },
  { s: 'BTCUSD', name: 'Bitcoin', contract: 1, pip: 1, digits: 2 },
  { s: 'ETHUSD', name: 'Ethereum', contract: 1, pip: 0.1, digits: 2 },
];
export const bySymbol = (s) => INSTRUMENTS.find((i) => i.s === s) || null;

const ok = (...v) => v.every((x) => Number.isFinite(x));

// US dollars made or lost per 1.0 price move for 1 lot.
export function usdPerPoint(inst, price) {
  if (inst.s.endsWith('USD')) return inst.contract;
  if (inst.s.startsWith('USD') && price > 0) return inst.contract / price;
  return null;
}

export function pipValue({ symbol, lots, price }) {
  const inst = bySymbol(symbol);
  if (!inst || !ok(lots, price) || lots <= 0 || price <= 0) return null;
  return usdPerPoint(inst, price) * inst.pip * lots;
}

export function profitLoss({ symbol, side, lots, entry, exit }) {
  const inst = bySymbol(symbol);
  if (!inst || !ok(lots, entry, exit) || lots <= 0 || entry <= 0 || exit <= 0) return null;
  const move = side === 'SELL' ? entry - exit : exit - entry;
  // For USD-base pairs the profit is earned in the quote currency, converted at the exit price.
  const perPoint = inst.s.startsWith('USD') ? inst.contract / exit : inst.contract;
  return { money: move * perPoint * lots, pips: move / inst.pip };
}

export function lotSize({ symbol, balance, riskPct, entry, stop }) {
  const inst = bySymbol(symbol);
  if (!inst || !ok(balance, riskPct, entry, stop) || balance <= 0 || riskPct <= 0 || entry <= 0 || stop <= 0 || entry === stop) return null;
  const risk = (balance * riskPct) / 100;
  const lossPerLot = Math.abs(entry - stop) * usdPerPoint(inst, entry);
  const exact = risk / lossPerLot;
  const lots = Math.floor(exact * 100 + 1e-9) / 100;
  return {
    risk,
    lots,
    tooSmall: lots < 0.01,
    minLotLoss: 0.01 * lossPerLot,
    stopPips: Math.abs(entry - stop) / inst.pip,
    lossAtLots: Math.max(lots, 0.01) * lossPerLot,
  };
}

export function margin({ symbol, lots, price, leverage }) {
  const inst = bySymbol(symbol);
  if (!inst || !ok(lots, price, leverage) || lots <= 0 || price <= 0 || leverage <= 0) return null;
  // USD-base pairs need the base amount in dollars; everything else is priced in dollars already.
  const notional = inst.s.startsWith('USD') ? inst.contract * lots : inst.contract * lots * price;
  return { notional, margin: notional / leverage };
}

export function riskReward({ entry, stop, target }) {
  if (!ok(entry, stop, target) || entry === stop) return null;
  const risk = Math.abs(entry - stop);
  const reward = Math.abs(target - entry);
  const sideOk = (stop < entry && target > entry) || (stop > entry && target < entry);
  return { ratio: reward / risk, sideOk, breakEvenWinRate: 100 / (1 + reward / risk) };
}

// ---- Market sessions (local business hours in each city, daylight saving handled by the time zone)
export const SESSIONS = [
  { key: 'sydney', name: 'Sydney', tz: 'Australia/Sydney', open: 7, close: 16 },
  { key: 'tokyo', name: 'Tokyo', tz: 'Asia/Tokyo', open: 9, close: 18 },
  { key: 'london', name: 'London', tz: 'Europe/London', open: 8, close: 17 },
  { key: 'newyork', name: 'New York', tz: 'America/New_York', open: 8, close: 17 },
];

function partsIn(tz, date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
// Minutes the zone is ahead of UTC at that moment.
export function tzOffset(tz, date) {
  const p = partsIn(tz, date);
  return (Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(date.getTime() / 1000) * 1000) / 60000;
}
// The UTC moment of a wall-clock time in a zone.
function zonedToUtc(tz, y, mo, d, h) {
  const guess = new Date(Date.UTC(y, mo - 1, d, h));
  const off = tzOffset(tz, guess);
  const t = new Date(guess.getTime() - off * 60000);
  const off2 = tzOffset(tz, t);
  return off2 === off ? t : new Date(guess.getTime() - off2 * 60000);
}

// Forex is closed from Friday 17:00 to Sunday 17:00 New York time.
export function forexClosed(now = new Date()) {
  const p = partsIn('America/New_York', now);
  return p.wd === 6 || (p.wd === 5 && p.h >= 17) || (p.wd === 0 && p.h < 17);
}

export function sessionStatus(sess, now = new Date()) {
  const p = partsIn(sess.tz, now);
  const weekday = p.wd >= 1 && p.wd <= 5;
  const open = weekday && p.h >= sess.open && p.h < sess.close && !forexClosed(now);
  // Next change: walk forward day by day to the next open or this session's close.
  let next;
  if (open) {
    next = zonedToUtc(sess.tz, p.y, p.mo, p.d, sess.close);
  } else {
    for (let i = 0; i < 8 && !next; i++) {
      const day = new Date(Date.UTC(p.y, p.mo - 1, p.d + i));
      const wd = day.getUTCDay();
      if (wd < 1 || wd > 5) continue;
      const t = zonedToUtc(sess.tz, day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), sess.open);
      if (t > now && !forexClosed(new Date(t.getTime() + 60000))) next = t;
    }
  }
  const today = zonedToUtc(sess.tz, p.y, p.mo, p.d, sess.open);
  return { open, next, minutesToNext: next ? Math.round((next - now) / 60000) : null, localTime: `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`, todayOpen: today, todayClose: new Date(today.getTime() + (sess.close - sess.open) * 3600000) };
}
