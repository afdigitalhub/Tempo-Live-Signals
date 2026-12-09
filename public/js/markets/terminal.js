// The TEMPOFX chart terminal: TradingView's live chart with a price header, technical rating and fullscreen
// for everyone. Pro customises it (pairs, chart type, indicators, drawing tools, watchlist) and it is saved to
// the account; Pro Max adds multi-chart layouts (2 or 4 timeframes of one pair side by side).
import { api } from '../api.js';
import { h, clear, icon, toast, upgradeCard } from '../ui.js';
import { getTheme } from '../theme.js';

export const SYMBOLS = [
  { tv: 'OANDA:XAUUSD', label: 'XAUUSD', name: 'Gold', group: 'Metals' },
  { tv: 'OANDA:XAGUSD', label: 'XAGUSD', name: 'Silver', group: 'Metals' },
  { tv: 'OANDA:EURUSD', label: 'EURUSD', name: 'Euro / US dollar', group: 'Forex' },
  { tv: 'OANDA:GBPUSD', label: 'GBPUSD', name: 'Pound / US dollar', group: 'Forex' },
  { tv: 'OANDA:USDJPY', label: 'USDJPY', name: 'US dollar / Yen', group: 'Forex' },
  { tv: 'OANDA:USDCHF', label: 'USDCHF', name: 'US dollar / Franc', group: 'Forex' },
  { tv: 'OANDA:AUDUSD', label: 'AUDUSD', name: 'Aussie / US dollar', group: 'Forex' },
  { tv: 'OANDA:NZDUSD', label: 'NZDUSD', name: 'Kiwi / US dollar', group: 'Forex' },
  { tv: 'OANDA:USDCAD', label: 'USDCAD', name: 'US dollar / Loonie', group: 'Forex' },
  { tv: 'OANDA:EURJPY', label: 'EURJPY', name: 'Euro / Yen', group: 'Forex' },
  { tv: 'OANDA:GBPJPY', label: 'GBPJPY', name: 'Pound / Yen', group: 'Forex' },
  { tv: 'OANDA:EURGBP', label: 'EURGBP', name: 'Euro / Pound', group: 'Forex' },
  { tv: 'OANDA:AUDJPY', label: 'AUDJPY', name: 'Aussie / Yen', group: 'Forex' },
  { tv: 'OANDA:US30USD', label: 'US30', name: 'Dow Jones', group: 'Indices' },
  { tv: 'OANDA:NAS100USD', label: 'NAS100', name: 'Nasdaq 100', group: 'Indices' },
  { tv: 'OANDA:SPX500USD', label: 'SPX500', name: 'S&P 500', group: 'Indices' },
  { tv: 'OANDA:DE30EUR', label: 'GER40', name: 'Germany 40', group: 'Indices' },
  { tv: 'OANDA:UK100GBP', label: 'UK100', name: 'FTSE 100', group: 'Indices' },
  { tv: 'TVC:DXY', label: 'DXY', name: 'US dollar index', group: 'Indices' },
  { tv: 'OANDA:WTICOUSD', label: 'USOIL', name: 'WTI crude oil', group: 'Energy' },
  { tv: 'OANDA:BCOUSD', label: 'UKOIL', name: 'Brent crude oil', group: 'Energy' },
  { tv: 'BITSTAMP:BTCUSD', label: 'BTCUSD', name: 'Bitcoin', group: 'Crypto' },
  { tv: 'BITSTAMP:ETHUSD', label: 'ETHUSD', name: 'Ethereum', group: 'Crypto' },
  { tv: 'COINBASE:SOLUSD', label: 'SOLUSD', name: 'Solana', group: 'Crypto' },
];
const bySym = (tv) => SYMBOLS.find((s) => s.tv === tv) || { tv, label: tv.split(':')[1] || tv, name: '' };
const INTERVALS = [['1', '1m'], ['5', '5m'], ['15', '15m'], ['30', '30m'], ['60', '1H'], ['240', '4H'], ['D', '1D'], ['W', '1W']];
const ivLabel = (v) => (INTERVALS.find((i) => i[0] === v) || [v, v])[1];
const STYLES = [['1', 'Candles'], ['9', 'Hollow candles'], ['8', 'Heikin Ashi'], ['0', 'Bars'], ['2', 'Line'], ['3', 'Area']];
const STUDIES = [
  ['MAExp@tv-basicstudies', 'Exponential moving average (EMA)'],
  ['MASimple@tv-basicstudies', 'Simple moving average (SMA)'],
  ['BB@tv-basicstudies', 'Bollinger Bands'],
  ['RSI@tv-basicstudies', 'RSI'],
  ['MACD@tv-basicstudies', 'MACD'],
  ['Stochastic@tv-basicstudies', 'Stochastic'],
  ['StochasticRSI@tv-basicstudies', 'Stochastic RSI'],
  ['ATR@tv-basicstudies', 'ATR (volatility)'],
  ['VWAP@tv-basicstudies', 'VWAP'],
  ['IchimokuCloud@tv-basicstudies', 'Ichimoku Cloud'],
  ['PivotPointsStandard@tv-basicstudies', 'Pivot points'],
  ['PSAR@tv-basicstudies', 'Parabolic SAR'],
  ['WilliamsFractal@tv-basicstudies', 'Williams Fractals'],
  ['Volume@tv-basicstudies', 'Volume'],
];
const FREE = { favorites: ['OANDA:XAUUSD', 'OANDA:EURUSD', 'OANDA:GBPUSD', 'OANDA:USDJPY', 'BITSTAMP:BTCUSD', 'OANDA:US30USD', 'OANDA:NAS100USD'], style: '1', studies: ['MAExp@tv-basicstudies', 'RSI@tv-basicstudies'], drawings: false, layout: 1, panes: ['240', '60', '15', '5'] };

const userTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Etc/UTC';
const wide = () => window.matchMedia('(min-width: 1180px)').matches;
const local = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* storage unavailable */ } return null; };

function tvWidget(file, config, credit, onLoad) {
  const container = h('div', { class: 'tradingview-widget-container' },
    h('div', { class: 'tradingview-widget-container__widget' }),
    credit ? h('div', { class: 'tradingview-widget-copyright' }, h('a', { href: credit.href, rel: 'noopener nofollow', target: '_blank' }, credit.text)) : null);
  const script = document.createElement('script');
  script.src = `https://s3.tradingview.com/external-embedding/${file}`;
  script.async = true;
  script.textContent = JSON.stringify(config);
  if (onLoad) script.onload = onLoad;
  container.append(script);
  return container;
}

// A small bottom sheet (phones) / popover panel (laptops) used by the toolbar.
function sheet(title, body, onClose) {
  const close = () => { wrap.remove(); document.removeEventListener('keydown', esc); if (onClose) onClose(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const wrap = h('div', { class: 'tm-sheet-backdrop', onclick: (e) => { if (e.target === wrap) close(); } },
    h('div', { class: 'tm-sheet', role: 'dialog', 'aria-label': title },
      h('div', { class: 'tm-sheet-head' }, h('b', null, title), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: close }, icon('x'))),
      body));
  document.addEventListener('keydown', esc);
  document.body.append(wrap);
  return close;
}

export function chartTerminal(el, ctx) {
  const u = ctx.user;
  let caps = { customize: Boolean(u.unlimited || (u.plan && u.plan !== 'free')), multiChart: Boolean(u.unlimited || u.plan === 'promax') };
  let prefs = { ...FREE, symbol: local('tfx.chart.symbol') || 'OANDA:XAUUSD', interval: local('tfx.chart.interval') || '15' };
  let saveTimer = null;

  const persist = (patch) => {
    Object.assign(prefs, patch);
    local('tfx.chart.symbol', prefs.symbol);
    local('tfx.chart.interval', prefs.interval);
    if (!caps.customize) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => api.put('/api/markets/prefs', prefs).then((r) => { prefs = r.prefs; savedNote.textContent = 'Saved to your account'; }).catch((err) => toast(err.message, 'error')), 400);
  };

  const header = h('div', { class: 'tm-quote' });
  const stage = h('div', { class: 'tm-stage' });
  const tech = h('div', { class: 'tm-tech' });
  const toolbar = h('div', { class: 'tm-toolbar' });
  const favBar = h('div', { class: 'tm-favs', role: 'group', 'aria-label': 'Pairs' });
  const savedNote = h('span', { class: 'tm-saved' });
  const upsell = h('div', { class: 'tm-upsell' });
  const root = h('section', { class: 'tm' }, h('div', { class: 'tm-top' }, header, toolbar), favBar, stage, h('div', { class: 'tm-foot' }, savedNote, h('span', { class: 'faint' }, 'Live prices from TradingView. Forex and gold use the OANDA feed; your broker\'s prices can differ slightly.')), upsell, tech);
  const drawUpsell = () => clear(upsell, caps.customize ? null : upgradeCard('Make this chart yours with Pro',
    'Drawing tools, 6 chart types, up to 4 indicators, your own pairs and a watchlist, saved to your account. Pro Max adds 2 and 4 chart layouts.', 'Unlock with Pro'));

  const locked = (label, iconName, need = 'Pro') => h('a', { class: 'tm-btn locked', href: '/plans', 'data-link': true, title: `${label}: ${need}` }, icon(iconName), h('span', null, label), h('i', { class: 'tm-lock' }, icon('crown')));
  const btn = (label, iconName, onclick, extra = '') => h('button', { class: `tm-btn ${extra}`, type: 'button', onclick }, icon(iconName), h('span', null, label));

  function drawHeader() {
    const s = bySym(prefs.symbol);
    clear(header, tvWidget('embed-widget-symbol-info.js', { symbol: s.tv, width: '100%', locale: 'en', colorTheme: getTheme(), isTransparent: true }, null));
  }

  function drawTech() {
    const s = bySym(prefs.symbol);
    clear(tech,
      h('div', { class: 'tm-tech-head' }, h('h3', null, `Technical rating: ${s.label}`), h('span', { class: 'faint' }, 'Summary of moving averages and oscillators, by TradingView. A guide, not a signal.')),
      h('div', { class: 'tm-tech-body' }, tvWidget('embed-widget-technical-analysis.js', {
        interval: ivLabel(prefs.interval).replace('1H', '1h').replace('4H', '4h').replace('1D', '1D').replace('1W', '1W'),
        width: '100%', height: '100%', isTransparent: true, symbol: s.tv, showIntervalTabs: true, displayMode: 'single', locale: 'en', colorTheme: getTheme(),
      }, { href: `https://www.tradingview.com/symbols/${s.tv.replace(':', '-')}/technicals/`, text: 'Technical rating by TradingView' })));
  }

  function chartConfig(symbol, interval, compact) {
    const dark = getTheme() === 'dark';
    return {
      autosize: true, symbol, interval, timezone: userTz(), theme: getTheme(), style: caps.customize ? prefs.style : '1', locale: 'en',
      backgroundColor: dark ? '#0b1426' : '#ffffff', gridColor: dark ? 'rgba(34, 48, 74, 0.45)' : 'rgba(220, 226, 236, 0.7)',
      allow_symbol_change: caps.customize && !compact, hide_side_toolbar: !(caps.customize && prefs.drawings) || compact,
      hide_top_toolbar: compact, hide_legend: false, withdateranges: !compact, save_image: caps.customize, calendar: false,
      details: caps.customize && !compact && wide(), hotlist: false,
      watchlist: caps.customize && !compact && wide() ? prefs.favorites : undefined,
      studies: caps.customize ? prefs.studies : FREE.studies, support_host: 'https://www.tradingview.com',
    };
  }

  function drawStage() {
    const multi = caps.multiChart && prefs.layout > 1;
    stage.className = `tm-stage ${multi ? `grid-${prefs.layout}` : ''}`;
    if (!multi) {
      clear(stage, h('div', { class: 'tm-pane' }, tvWidget('embed-widget-advanced-chart.js', chartConfig(prefs.symbol, prefs.interval, false),
        { href: `https://www.tradingview.com/symbols/${prefs.symbol.replace(':', '-')}/`, text: 'Chart by TradingView' })));
      return;
    }
    const panes = prefs.panes.slice(0, prefs.layout).map((iv, i) => {
      const sel = h('select', { class: 'tm-pane-tf', 'aria-label': `Timeframe for chart ${i + 1}` }, INTERVALS.map(([v, l]) => h('option', { value: v, selected: v === iv }, l)));
      sel.addEventListener('change', () => { const next = [...prefs.panes]; next[i] = sel.value; persist({ panes: next }); drawStage(); });
      return h('div', { class: 'tm-pane' },
        h('div', { class: 'tm-pane-head' }, h('b', null, bySym(prefs.symbol).label), sel),
        h('div', { class: 'tm-pane-chart' }, tvWidget('embed-widget-advanced-chart.js', chartConfig(prefs.symbol, iv, true), null)));
    });
    clear(stage, panes);
  }

  function drawFavs() {
    clear(favBar, prefs.favorites.map((tv) => h('button', {
      class: `chip ${tv === prefs.symbol ? 'on' : ''}`, type: 'button',
      onclick: () => { persist({ symbol: tv }); drawAll(); },
    }, bySym(tv).label)),
    caps.customize ? h('button', { class: 'chip tm-edit', type: 'button', onclick: openPairs }, icon('edit'), 'Edit pairs') : null);
  }

  function drawToolbar() {
    const tf = h('div', { class: 'tm-tf', role: 'group', 'aria-label': 'Timeframe' },
      INTERVALS.map(([v, l]) => h('button', { type: 'button', class: v === prefs.interval ? 'on' : '', onclick: () => { persist({ interval: v }); drawAll(); } }, l)));
    const multi = caps.multiChart && prefs.layout > 1;
    clear(toolbar,
      multi ? h('span', { class: 'tm-multi-note' }, `${prefs.layout} charts: set each timeframe on its chart`) : tf,
      h('span', { class: 'tm-spacer' }),
      caps.customize ? btn(STYLES.find((s) => s[0] === prefs.style)[1], 'chart', openStyle) : locked('Chart type', 'chart'),
      caps.customize ? btn(`Indicators${prefs.studies.length ? ` (${prefs.studies.length})` : ''}`, 'up', openStudies) : locked('Indicators', 'up'),
      caps.customize ? btn(prefs.drawings ? 'Drawing on' : 'Drawing off', 'edit', () => { persist({ drawings: !prefs.drawings }); drawAll(); }, prefs.drawings ? 'on' : '') : locked('Drawing tools', 'edit'),
      caps.multiChart ? btn(`Layout: ${prefs.layout}`, 'dashboard', openLayout) : locked('Multi-chart', 'dashboard', 'Pro Max'),
      btn('Fullscreen', 'analyse', toggleFull, 'tm-full-btn'));
  }

  function openStyle() {
    const close = sheet('Chart type', h('div', { class: 'tm-opts' }, STYLES.map(([v, l]) => h('button', {
      type: 'button', class: `tm-opt ${v === prefs.style ? 'on' : ''}`, onclick: () => { persist({ style: v }); close(); drawAll(); },
    }, l, v === prefs.style ? icon('check') : null))));
  }

  function openStudies() {
    let chosen = [...prefs.studies];
    const note = h('p', { class: 'muted tm-note' });
    const listEl = h('div', { class: 'tm-opts' });
    const paint = () => {
      note.textContent = `${chosen.length} of 4 chosen. You can still adjust settings inside the chart.`;
      clear(listEl, STUDIES.map(([v, l]) => h('button', {
        type: 'button', class: `tm-opt ${chosen.includes(v) ? 'on' : ''}`,
        onclick: () => {
          if (chosen.includes(v)) chosen = chosen.filter((x) => x !== v);
          else if (chosen.length >= 4) return toast('Up to 4 indicators keep the chart clear. Remove one first.');
          else chosen.push(v);
          paint();
        },
      }, l, chosen.includes(v) ? icon('check') : null)));
    };
    paint();
    const close = sheet('Indicators', h('div', null, note, listEl,
      h('div', { class: 'form-actions' }, h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => { persist({ studies: chosen }); close(); drawAll(); } }, 'Apply'))));
  }

  function openPairs() {
    let chosen = [...prefs.favorites];
    const groups = [...new Set(SYMBOLS.map((s) => s.group))];
    const body = h('div');
    const paint = () => clear(body,
      h('p', { class: 'muted tm-note' }, `Pick up to 12 pairs for your bar. ${chosen.length} chosen.`),
      groups.map((g) => h('div', { class: 'tm-group' }, h('h4', null, g), h('div', { class: 'tm-opts two' },
        SYMBOLS.filter((s) => s.group === g).map((s) => h('button', {
          type: 'button', class: `tm-opt ${chosen.includes(s.tv) ? 'on' : ''}`,
          onclick: () => {
            if (chosen.includes(s.tv)) { if (chosen.length > 1) chosen = chosen.filter((x) => x !== s.tv); }
            else if (chosen.length >= 12) return toast('Up to 12 pairs. Remove one first.');
            else chosen.push(s.tv);
            paint();
          },
        }, h('span', null, h('b', null, s.label), h('small', null, s.name)), chosen.includes(s.tv) ? icon('check') : null))))),
      h('div', { class: 'form-actions' }, h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => {
        const symbol = chosen.includes(prefs.symbol) ? prefs.symbol : chosen[0];
        persist({ favorites: chosen, symbol }); close(); drawAll();
      } }, 'Save my pairs')));
    paint();
    const close = sheet('Your pairs', body);
  }

  function openLayout() {
    const opt = (n, label, text) => h('button', {
      type: 'button', class: `tm-opt tm-layout ${prefs.layout === n ? 'on' : ''}`, onclick: () => { persist({ layout: n }); close(); drawAll(); },
    }, h('span', { class: `tm-layout-ico l${n}` }, Array.from({ length: n }, () => h('i'))), h('span', null, h('b', null, label), h('small', null, text)));
    const close = sheet('Chart layout', h('div', { class: 'tm-opts' },
      opt(1, 'One chart', 'The full chart with every tool.'),
      opt(2, 'Two charts', 'For example 4H for direction and 15m for the entry.'),
      opt(4, 'Four charts', 'One pair on four timeframes, like the professionals.')));
  }

  function toggleFull() {
    const on = !root.classList.contains('full');
    root.classList.toggle('full', on);
    document.body.classList.toggle('tm-locked', on);
    const b = root.querySelector('.tm-full-btn span');
    if (b) b.textContent = on ? 'Exit fullscreen' : 'Fullscreen';
  }
  const escFull = (e) => { if (e.key === 'Escape' && root.classList.contains('full')) toggleFull(); };
  document.addEventListener('keydown', escFull);

  function drawAll() {
    drawUpsell();
    drawHeader();
    drawFavs();
    drawToolbar();
    drawStage();
    drawTech();
  }

  clear(el, root);
  drawAll();
  if (caps.customize) {
    api.get('/api/markets/prefs').then((r) => {
      caps = r.caps;
      prefs = r.prefs;
      savedNote.textContent = 'Your setup is saved to your account';
      drawAll();
    }).catch(() => {});
  }
  return {
    remount: drawAll,
    stop: () => { document.removeEventListener('keydown', escFull); document.body.classList.remove('tm-locked'); },
  };
}
