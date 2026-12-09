'use strict';

// Markets: the member's saved chart setup. Pro saves pairs, chart type, indicators and drawing tools;
// Pro Max also saves multi-chart layouts. Free members use the standard chart.

const db = require('../db');
const { bad, HttpError } = require('../lib/http');
const { requireUser } = require('../lib/router');
const plans = require('../lib/plans');

const SYMBOLS = [
  'OANDA:XAUUSD', 'OANDA:XAGUSD', 'OANDA:EURUSD', 'OANDA:GBPUSD', 'OANDA:USDJPY', 'OANDA:USDCHF', 'OANDA:AUDUSD', 'OANDA:NZDUSD',
  'OANDA:USDCAD', 'OANDA:EURJPY', 'OANDA:GBPJPY', 'OANDA:EURGBP', 'OANDA:AUDJPY', 'OANDA:US30USD', 'OANDA:NAS100USD',
  'OANDA:SPX500USD', 'OANDA:DE30EUR', 'OANDA:UK100GBP', 'OANDA:WTICOUSD', 'OANDA:BCOUSD', 'TVC:DXY', 'BITSTAMP:BTCUSD',
  'BITSTAMP:ETHUSD', 'COINBASE:SOLUSD',
];
const INTERVALS = ['1', '5', '15', '30', '60', '240', 'D', 'W'];
const STYLES = ['1', '9', '8', '0', '2', '3'];
const STUDIES = [
  'MASimple@tv-basicstudies', 'MAExp@tv-basicstudies', 'BB@tv-basicstudies', 'RSI@tv-basicstudies', 'MACD@tv-basicstudies',
  'Stochastic@tv-basicstudies', 'StochasticRSI@tv-basicstudies', 'ATR@tv-basicstudies', 'VWAP@tv-basicstudies',
  'IchimokuCloud@tv-basicstudies', 'PivotPointsStandard@tv-basicstudies', 'PSAR@tv-basicstudies',
  'WilliamsFractal@tv-basicstudies', 'Volume@tv-basicstudies',
];
const DEFAULTS = {
  favorites: ['OANDA:XAUUSD', 'OANDA:EURUSD', 'OANDA:GBPUSD', 'OANDA:USDJPY', 'BITSTAMP:BTCUSD', 'OANDA:US30USD', 'OANDA:NAS100USD'],
  symbol: 'OANDA:XAUUSD', interval: '15', style: '1',
  studies: ['MAExp@tv-basicstudies', 'RSI@tv-basicstudies'], drawings: true,
  layout: 1, panes: ['240', '60', '15', '5'],
};

const list = (v, allowed, max) => (Array.isArray(v) ? [...new Set(v.filter((x) => allowed.includes(x)))].slice(0, max) : null);

function clean(saved) {
  const p = { ...DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) };
  return {
    favorites: (list(p.favorites, SYMBOLS, 12) || []).length ? list(p.favorites, SYMBOLS, 12) : DEFAULTS.favorites,
    symbol: SYMBOLS.includes(p.symbol) ? p.symbol : DEFAULTS.symbol,
    interval: INTERVALS.includes(p.interval) ? p.interval : DEFAULTS.interval,
    style: STYLES.includes(p.style) ? p.style : DEFAULTS.style,
    studies: list(p.studies, STUDIES, 4) || DEFAULTS.studies,
    drawings: typeof p.drawings === 'boolean' ? p.drawings : DEFAULTS.drawings,
    layout: [1, 2, 4].includes(p.layout) ? p.layout : 1,
    panes: Array.isArray(p.panes) && p.panes.length === 4 && p.panes.every((x) => INTERVALS.includes(x)) ? p.panes : DEFAULTS.panes,
  };
}

function caps(user) {
  return { customize: plans.atLeast(user, 'pro'), multiChart: plans.atLeast(user, 'promax') };
}

function register(router) {
  router.get('/api/markets/prefs', requireUser, async (ctx) => {
    const c = caps(ctx.user);
    const prefs = c.customize ? clean(ctx.user.chart_prefs) : clean({});
    if (!c.multiChart) prefs.layout = 1;
    return { prefs, caps: c };
  });

  router.put('/api/markets/prefs', requireUser, async (ctx) => {
    const c = caps(ctx.user);
    if (!c.customize) throw new HttpError(402, 'plan_required', 'Saving your chart setup is part of Pro and Pro Max.', { upgrade: true });
    const body = await ctx.json();
    if (body.layout !== undefined && ![1, 2, 4].includes(body.layout)) throw bad('Layout must be 1, 2 or 4 charts.');
    if (body.layout && body.layout > 1 && !c.multiChart) throw new HttpError(402, 'plan_required', 'Multi-chart layouts are part of Pro Max.', { upgrade: true });
    if (body.studies !== undefined && (!Array.isArray(body.studies) || body.studies.length > 4)) throw bad('Choose up to 4 indicators.');
    if (body.favorites !== undefined && (!Array.isArray(body.favorites) || !body.favorites.length || body.favorites.length > 12)) throw bad('Keep between 1 and 12 favourite pairs.');
    const next = clean({ ...clean(ctx.user.chart_prefs), ...body });
    await db.query('UPDATE users SET chart_prefs = $2 WHERE id = $1', [ctx.user.id, next]);
    return { prefs: next, caps: c };
  });
}

module.exports = { register, clean, SYMBOLS, STUDIES };
