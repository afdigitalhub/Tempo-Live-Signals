import { h, clear, icon } from '../ui.js';

// Live chart: TradingView's free Advanced Chart widget (real market data, TradingView attribution kept visible).
const SYMBOLS = [
  { label: 'XAUUSD', tv: 'OANDA:XAUUSD' },
  { label: 'EURUSD', tv: 'OANDA:EURUSD' },
  { label: 'GBPUSD', tv: 'OANDA:GBPUSD' },
  { label: 'USDJPY', tv: 'OANDA:USDJPY' },
  { label: 'BTCUSD', tv: 'BITSTAMP:BTCUSD' },
  { label: 'US30', tv: 'OANDA:US30USD' },
  { label: 'NAS100', tv: 'OANDA:NAS100USD' },
];
const TIMEFRAMES = [
  { label: 'M1', tv: '1' }, { label: 'M5', tv: '5' }, { label: 'M15', tv: '15' }, { label: 'M30', tv: '30' },
  { label: 'H1', tv: '60' }, { label: 'H4', tv: '240' }, { label: 'D1', tv: 'D' },
];

function load(key, fallback) {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}

export function render(root, ctx) {
  let symbol = load('tfx.chart.symbol', 'OANDA:XAUUSD');
  let interval = load('tfx.chart.interval', '15');
  const holder = h('div', { class: 'tv-holder' });
  const symBar = h('div', { class: 'chips chart-chips', role: 'group', 'aria-label': 'Instrument' });
  const tfBar = h('div', { class: 'chips chart-chips', role: 'group', 'aria-label': 'Timeframe' });
  const status = h('p', { class: 'chart-status faint' });

  const mount = () => {
    holder.replaceChildren();
    status.textContent = 'Connecting to live prices';
    const container = h('div', { class: 'tradingview-widget-container' },
      h('div', { class: 'tradingview-widget-container__widget' }),
      h('div', { class: 'tradingview-widget-copyright' },
        h('a', { href: `https://www.tradingview.com/symbols/${symbol.replace(':', '-')}/`, rel: 'noopener nofollow', target: '_blank' }, 'Chart by TradingView')));
    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.async = true;
    script.textContent = JSON.stringify({
      autosize: true,
      symbol,
      interval,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Etc/UTC',
      theme: 'dark',
      style: '1',
      locale: 'en',
      backgroundColor: '#0c1528',
      gridColor: 'rgba(34, 48, 74, 0.6)',
      allow_symbol_change: true,
      hide_side_toolbar: false,
      withdateranges: true,
      save_image: false,
      calendar: false,
      studies: ['MASimple@tv-basicstudies', 'RSI@tv-basicstudies', 'ATR@tv-basicstudies'],
      support_host: 'https://www.tradingview.com',
    });
    script.onload = () => { status.textContent = 'Live prices from TradingView. Forex and gold use the OANDA feed; your broker\'s prices can differ slightly.'; };
    script.onerror = () => { status.textContent = 'The live chart could not load. Check your internet connection and refresh. No prices are shown until it connects.'; };
    container.append(script);
    holder.append(container);
    symBar.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.v === symbol));
    tfBar.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.v === interval));
  };

  SYMBOLS.forEach((s) => symBar.append(h('button', { class: 'chip', type: 'button', dataset: { v: s.tv }, onclick: () => { symbol = s.tv; save('tfx.chart.symbol', symbol); mount(); } }, s.label)));
  TIMEFRAMES.forEach((t) => tfBar.append(h('button', { class: 'chip', type: 'button', dataset: { v: t.tv }, onclick: () => { interval = t.tv; save('tfx.chart.interval', interval); mount(); } }, t.label)));

  clear(root,
    h('div', { class: 'page-head chart-head' },
      h('div', null, h('h1', null, 'Live chart'), h('p', { class: 'lede' }, 'Real-time candles with moving average, RSI and ATR. Pinch or scroll to zoom, drag to move.')),
      h('a', { class: 'btn btn-primary btn-sm', href: '/analyse', 'data-link': true }, icon('analyse'), 'Analyse a screenshot')),
    symBar, tfBar, holder, status);
  mount();
}
