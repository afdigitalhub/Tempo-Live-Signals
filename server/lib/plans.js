'use strict';

// Membership plans: what each plan includes, its prices, and which plan a member has right now.
// Every limit in the app reads from here, so the Plans page always matches what the app does.

const db = require('../db');

const PLAN_IDS = ['free', 'pro', 'promax'];
const PERIODS = { week: 7, month: 30, quarter: 90 };
const PERIOD_LABELS = { week: '1 week', month: '1 month', quarter: '3 months' };
const RANK = { free: 0, pro: 1, promax: 2 };

const DEFAULT_PRICES = { pro: { week: 20, month: 70, quarter: 180 }, promax: { week: 40, month: 140, quarter: 360 } };
// Members outside Ghana see US dollar prices.
const DEFAULT_PRICES_USD = { pro: { week: 5, month: 15, quarter: 40 }, promax: { week: 10, month: 30, quarter: 80 } };
const CURRENCIES = ['GHS', 'USD'];
// Cedis per dollar used when a dollar price is charged in cedis (Paystack Ghana accounts charge in cedis).
const DEFAULT_USD_RATE = 11.5;
const CURRENCY = 'GHS';

const PLANS = {
  free: {
    id: 'free',
    name: 'Free',
    tagline: 'Try TEMPOFX and learn the basics.',
    analyses: { per: 'total', limit: 5 },
    assistantPerDay: 10,
    academy: 'starter',
    accountSync: false,
    blueCheck: false,
    features: [
      '5 chart analyses to try TEMPOFX',
      'Full live chart with drawing tools and indicators, plus calendar, calculators and sessions',
      'Trading journal with a weekly AI Coach report',
      'Academy: Module 1',
      'Assistant: 10 messages a day',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'For traders who take a signal every day.',
    analyses: { per: 'day', limit: 15 },
    assistantPerDay: null,
    academy: 'all',
    accountSync: true,
    blueCheck: false,
    features: [
      '15 chart analyses every day',
      'Entry, stop loss, TP1, TP2, lot size and trade plan',
      'Signal performance report: your hit rate by pair, timeframe, session and confidence',
      'AI Coach every day: what makes you money, what loses it, and your rules for next week',
      'Your chart setup saved to your account: pairs, chart type, indicators and watchlist',
      'Full Academy, every module',
      'MT5 account dashboard from screenshots',
      'Assistant without a daily cap',
    ],
  },
  promax: {
    id: 'promax',
    name: 'Pro Max',
    tagline: 'For full-time traders and signal sharers.',
    analyses: { per: 'day', limit: 40 },
    assistantPerDay: null,
    academy: 'all',
    accountSync: true,
    blueCheck: true,
    features: [
      '40 chart analyses every day',
      'Everything in Pro',
      'Multi-chart: one pair on 2 or 4 timeframes side by side',
      'Priority analysis: your charts go first when TEMPOFX is busy',
      'Share-ready signal cards with your name for WhatsApp, Telegram and Instagram',
      'Blue check on your name while your plan is active',
      'Gold Pro Max badge',
    ],
  },
};

function isStaff(u) {
  return u.role === 'founder' || u.role === 'admin';
}

// The plan a member has right now. Paid plans end by themselves when their time runs out.
function planOf(u) {
  const until = u.plan_until ? new Date(u.plan_until) : null;
  const paidActive = u.plan && u.plan !== 'free' && until && until.getTime() > Date.now();
  const id = paidActive ? u.plan : 'free';
  return { id, until: paidActive ? until.toISOString() : null, unlimited: isStaff(u), rules: PLANS[id] };
}

function hasBlueCheck(u) {
  return Boolean(u.is_verified || u.role === 'founder' || planOf(u).rules.blueCheck);
}

function atLeast(u, id) {
  return isStaff(u) || RANK[planOf(u).id] >= RANK[id];
}

async function prices(currency = CURRENCY) {
  const usd = currency === 'USD';
  const row = await db.one('SELECT value FROM app_config WHERE key = $1', [usd ? 'plan_prices_usd' : 'plan_prices']);
  const stored = row ? row.value : null;
  const base = usd ? DEFAULT_PRICES_USD : DEFAULT_PRICES;
  const out = { pro: { ...base.pro }, promax: { ...base.promax } };
  if (stored && typeof stored === 'object') {
    for (const p of ['pro', 'promax']) {
      for (const k of Object.keys(PERIODS)) {
        const n = stored[p] && Number(stored[p][k]);
        if (Number.isInteger(n) && n > 0) out[p][k] = n;
      }
    }
  }
  return out;
}

async function usdRate() {
  const row = await db.one("SELECT value FROM app_config WHERE key = 'usd_ghs_rate'");
  const n = row ? Number(row.value) : NaN;
  return Number.isFinite(n) && n > 1 && n < 100 ? n : DEFAULT_USD_RATE;
}

// The new end date when a plan is bought: time left on the same plan is kept, an upgrade starts today.
function extendUntil(u, planId, period) {
  const current = planOf(u);
  const base = current.id === planId && current.until ? new Date(current.until).getTime() : Date.now();
  return new Date(base + PERIODS[period] * 24 * 60 * 60 * 1000);
}

module.exports = { PLAN_IDS, PERIODS, PERIOD_LABELS, PLANS, RANK, CURRENCY, CURRENCIES, DEFAULT_PRICES, DEFAULT_PRICES_USD, usdRate, planOf, hasBlueCheck, atLeast, isStaff, prices, extendUntil };
