// Markets: live chart, economic calendar, trading calculators and market sessions.
// Live prices and calendar data come from TradingView's free widgets (attribution kept visible).
import { h, clear, icon } from '../ui.js';
import { getTheme, onThemeChange } from '../theme.js';
import { INSTRUMENTS, bySymbol, pipValue, profitLoss, lotSize, margin, riskReward, SESSIONS, sessionStatus, forexClosed } from '../markets/calc.js';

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
const TABS = [
  { key: 'chart', label: 'Live chart', icon: 'chart' },
  { key: 'calendar', label: 'Calendar', icon: 'calendar' },
  { key: 'calculator', label: 'Calculator', icon: 'calc' },
  { key: 'sessions', label: 'Sessions', icon: 'clock' },
];

function load(key, fallback) {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}
const userTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Etc/UTC';

// One TradingView widget: script + config, with a visible attribution link.
function tvWidget(file, config, credit, onLoad, onError) {
  const container = h('div', { class: 'tradingview-widget-container' },
    h('div', { class: 'tradingview-widget-container__widget' }),
    h('div', { class: 'tradingview-widget-copyright' }, h('a', { href: credit.href, rel: 'noopener nofollow', target: '_blank' }, credit.text)));
  const script = document.createElement('script');
  script.src = `https://s3.tradingview.com/external-embedding/${file}`;
  script.async = true;
  script.textContent = JSON.stringify(config);
  if (onLoad) script.onload = onLoad;
  if (onError) script.onerror = onError;
  container.append(script);
  return container;
}

function tickerTape() {
  const holder = h('div', { class: 'ticker-holder' });
  const mount = () => clear(holder, tvWidget('embed-widget-ticker-tape.js', {
    symbols: [
      { proName: 'OANDA:XAUUSD', title: 'Gold' }, { proName: 'OANDA:EURUSD', title: 'EURUSD' }, { proName: 'OANDA:GBPUSD', title: 'GBPUSD' },
      { proName: 'OANDA:USDJPY', title: 'USDJPY' }, { proName: 'BITSTAMP:BTCUSD', title: 'Bitcoin' }, { proName: 'OANDA:NAS100USD', title: 'NAS100' }, { proName: 'OANDA:US30USD', title: 'US30' },
    ],
    showSymbolLogo: true, isTransparent: true, displayMode: 'adaptive', colorTheme: getTheme(), locale: 'en',
  }, { href: 'https://www.tradingview.com/markets/', text: 'Live prices by TradingView' }));
  mount();
  return { el: holder, mount };
}

// ---- Live chart
function chartTab(el) {
  let symbol = load('tfx.chart.symbol', 'OANDA:XAUUSD');
  let interval = load('tfx.chart.interval', '15');
  const holder = h('div', { class: 'tv-holder' });
  const symBar = h('div', { class: 'chips chart-chips', role: 'group', 'aria-label': 'Instrument' });
  const tfBar = h('div', { class: 'chips chart-chips', role: 'group', 'aria-label': 'Timeframe' });
  const status = h('p', { class: 'chart-status faint' });
  const mount = () => {
    status.textContent = 'Connecting to live prices';
    const dark = getTheme() === 'dark';
    clear(holder, tvWidget('embed-widget-advanced-chart.js', {
      autosize: true, symbol, interval, timezone: userTz(), theme: getTheme(), style: '1', locale: 'en',
      backgroundColor: dark ? '#0c1528' : '#ffffff', gridColor: dark ? 'rgba(34, 48, 74, 0.6)' : 'rgba(220, 226, 236, 0.8)',
      allow_symbol_change: true, hide_side_toolbar: false, withdateranges: true, save_image: false, calendar: false,
      studies: ['MASimple@tv-basicstudies', 'RSI@tv-basicstudies', 'ATR@tv-basicstudies'], support_host: 'https://www.tradingview.com',
    }, { href: `https://www.tradingview.com/symbols/${symbol.replace(':', '-')}/`, text: 'Chart by TradingView' },
    () => { status.textContent = 'Live prices from TradingView. Forex and gold use the OANDA feed; your broker\'s prices can differ slightly.'; },
    () => { status.textContent = 'The live chart could not load. Check your internet connection and refresh.'; }));
    symBar.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.v === symbol));
    tfBar.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.v === interval));
  };
  SYMBOLS.forEach((s) => symBar.append(h('button', { class: 'chip', type: 'button', dataset: { v: s.tv }, onclick: () => { symbol = s.tv; save('tfx.chart.symbol', symbol); mount(); } }, s.label)));
  TIMEFRAMES.forEach((t) => tfBar.append(h('button', { class: 'chip', type: 'button', dataset: { v: t.tv }, onclick: () => { interval = t.tv; save('tfx.chart.interval', interval); mount(); } }, t.label)));
  clear(el, symBar, tfBar, holder, status);
  mount();
  return mount;
}

// ---- Economic calendar
function calendarTab(el) {
  const holder = h('div', { class: 'tv-holder cal-holder' });
  let importance = load('tfx.cal.importance', '0,1');
  const chips = h('div', { class: 'chips chart-chips', role: 'group', 'aria-label': 'Importance' });
  const levels = [['0,1', 'Medium and high impact'], ['1', 'High impact only'], ['-1,0,1', 'All events']];
  const mount = () => {
    clear(holder, tvWidget('embed-widget-events.js', {
      colorTheme: getTheme(), isTransparent: true, width: '100%', height: '100%', locale: 'en',
      importanceFilter: importance, countryFilter: 'us,eu,gb,jp,ch,au,ca,nz,cn,de',
    }, { href: 'https://www.tradingview.com/economic-calendar/', text: 'Economic calendar by TradingView' }));
    chips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.v === importance));
  };
  levels.forEach(([v, label]) => chips.append(h('button', { class: 'chip', type: 'button', dataset: { v }, onclick: () => { importance = v; save('tfx.cal.importance', v); mount(); } }, label)));
  clear(el,
    h('div', { class: 'tool-intro' },
      h('p', null, 'Interest rates, jobs reports, inflation and other news that move gold and currencies, in your own time zone. ', h('b', null, 'High-impact news'), ' can move price fast: avoid opening new trades a few minutes before it.')),
    chips, holder);
  mount();
  return mount;
}

// ---- Calculators
function num(v) { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) ? n : NaN; }
const usd = (x) => `${x < 0 ? '−' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function calculatorTab(el) {
  const kinds = [['lot', 'Lot size'], ['pl', 'Profit and loss'], ['pip', 'Pip value'], ['margin', 'Margin'], ['rr', 'Risk to reward']];
  let kind = load('tfx.calc.kind', 'lot');
  const seg = h('div', { class: 'seg', role: 'tablist' });
  const body = h('div', { class: 'calc-body' });
  const instSel = () => {
    const sel = h('select', { class: 'input' }, INSTRUMENTS.map((i) => h('option', { value: i.s, selected: i.s === load('tfx.calc.symbol', 'XAUUSD') }, `${i.s}  ${i.name}`)));
    sel.addEventListener('change', () => save('tfx.calc.symbol', sel.value));
    return sel;
  };
  const input = (label, opts = {}) => {
    const i = h('input', { class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: opts.placeholder || '', value: opts.value || '' });
    return { i, f: h('label', { class: 'field' }, h('span', null, label), i, opts.help ? h('small', null, opts.help) : null) };
  };
  const result = h('div', { class: 'calc-result' });
  const line = (label, value, cls = '') => h('div', { class: 'calc-line' }, h('span', null, label), h('b', { class: cls }, value));
  const empty = (text) => clear(result, h('p', { class: 'muted calc-hint' }, text));

  function build() {
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === kind));
    const inst = instSel();
    let fields = [];
    let calc;
    if (kind === 'lot') {
      const bal = input('Account balance (USD)', { value: load('tfx.calc.balance', ''), placeholder: '500' });
      const risk = input('Risk per trade (%)', { value: '1', help: 'Professionals risk 0.5% to 2%.' });
      const entry = input('Entry price', { placeholder: '3770.50' });
      const stop = input('Stop loss price', { placeholder: '3762.00' });
      fields = [inst, bal.f, risk.f, entry.f, stop.f];
      calc = () => {
        save('tfx.calc.balance', bal.i.value);
        const r = lotSize({ symbol: inst.value, balance: num(bal.i.value), riskPct: num(risk.i.value), entry: num(entry.i.value), stop: num(stop.i.value) });
        if (!r) return empty('Enter your balance, risk, entry and stop loss.');
        clear(result,
          h('div', { class: 'calc-hero' }, h('span', null, 'Lot size'), h('b', null, r.tooSmall ? '0.01' : r.lots.toFixed(2))),
          line('Money at risk', usd(r.tooSmall ? r.minLotLoss : r.risk), 'neg'),
          line('Stop loss distance', `${r.stopPips.toFixed(1)} pips`),
          r.tooSmall ? h('div', { class: 'alert alert-error calc-warn' }, `Even 0.01 lot loses ${usd(r.minLotLoss)} here, which is ${((r.minLotLoss / num(bal.i.value)) * 100).toFixed(1)}% of your balance. Use a closer stop loss or skip this trade.`) : null);
      };
    } else if (kind === 'pl') {
      const side = h('select', { class: 'input' }, h('option', { value: 'BUY' }, 'BUY'), h('option', { value: 'SELL' }, 'SELL'));
      const lots = input('Lot size', { value: '0.01' });
      const entry = input('Entry price', { placeholder: '3770.50' });
      const exit = input('Exit price', { placeholder: '3780.00' });
      fields = [inst, h('label', { class: 'field' }, h('span', null, 'Direction'), side), lots.f, entry.f, exit.f];
      calc = () => {
        const r = profitLoss({ symbol: inst.value, side: side.value, lots: num(lots.i.value), entry: num(entry.i.value), exit: num(exit.i.value) });
        if (!r) return empty('Enter the lot size, entry and exit price.');
        clear(result,
          h('div', { class: 'calc-hero' }, h('span', null, r.money >= 0 ? 'Profit' : 'Loss'), h('b', { class: r.money >= 0 ? 'pos' : 'neg' }, usd(r.money))),
          line('Movement', `${r.pips >= 0 ? '+' : ''}${r.pips.toFixed(1)} pips`));
      };
      side.addEventListener('change', () => calc());
    } else if (kind === 'pip') {
      const lots = input('Lot size', { value: '0.01' });
      const price = input('Current price', { placeholder: 'Needed for USDJPY, USDCHF, USDCAD', help: 'For pairs ending in USD and for gold, any price works.' });
      fields = [inst, lots.f, price.f];
      calc = () => {
        const i = bySymbol(inst.value);
        const p = num(price.i.value) > 0 ? num(price.i.value) : (i.s.endsWith('USD') ? 1 : NaN);
        const v = pipValue({ symbol: inst.value, lots: num(lots.i.value), price: p });
        if (v === null) return empty('Enter the lot size and the current price.');
        clear(result,
          h('div', { class: 'calc-hero' }, h('span', null, 'One pip is worth'), h('b', null, usd(v))),
          line('One pip on this market', `${i.pip} price move`),
          line('10 pips', usd(v * 10)), line('50 pips', usd(v * 50)));
      };
    } else if (kind === 'margin') {
      const lots = input('Lot size', { value: '0.01' });
      const price = input('Current price', { placeholder: '3770.50' });
      const lev = h('select', { class: 'input' }, [50, 100, 200, 400, 500, 1000, 2000].map((l) => h('option', { value: l, selected: l === Number(load('tfx.calc.lev', '500')) }, `1:${l}`)));
      lev.addEventListener('change', () => { save('tfx.calc.lev', lev.value); calc(); });
      fields = [inst, lots.f, price.f, h('label', { class: 'field' }, h('span', null, 'Leverage'), lev)];
      calc = () => {
        const r = margin({ symbol: inst.value, lots: num(lots.i.value), price: num(price.i.value), leverage: num(lev.value) });
        if (!r) return empty('Enter the lot size and current price.');
        clear(result,
          h('div', { class: 'calc-hero' }, h('span', null, 'Margin needed'), h('b', null, usd(r.margin))),
          line('Trade size', usd(r.notional)));
      };
    } else {
      const entry = input('Entry price', { placeholder: '3770.50' });
      const stop = input('Stop loss', { placeholder: '3762.00' });
      const target = input('Take profit', { placeholder: '3790.00' });
      fields = [entry.f, stop.f, target.f];
      calc = () => {
        const r = riskReward({ entry: num(entry.i.value), stop: num(stop.i.value), target: num(target.i.value) });
        if (!r) return empty('Enter entry, stop loss and take profit.');
        clear(result,
          h('div', { class: 'calc-hero' }, h('span', null, 'Risk to reward'), h('b', { class: r.ratio >= 1.5 ? 'pos' : r.ratio >= 1 ? '' : 'neg' }, `1 : ${r.ratio.toFixed(2)}`)),
          line('Wins needed to break even', `${r.breakEvenWinRate.toFixed(0)}% of trades`),
          !r.sideOk ? h('div', { class: 'alert alert-error calc-warn' }, 'The stop loss and take profit must be on opposite sides of the entry.') : null);
      };
    }
    const form = h('div', { class: 'calc-form' }, fields.map((f) => (f.tagName === 'SELECT' ? h('label', { class: 'field' }, h('span', null, 'Market'), f) : f)));
    form.addEventListener('input', () => calc());
    inst.addEventListener('change', () => calc());
    clear(body, form, result);
    calc();
  }
  kinds.forEach(([v, label]) => seg.append(h('button', { type: 'button', role: 'tab', dataset: { v }, onclick: () => { kind = v; save('tfx.calc.kind', v); build(); } }, label)));
  clear(el, seg, h('section', { class: 'panel panel-pad calc-panel' }, body),
    h('p', { class: 'faint chart-status' }, 'For USD accounts, using standard Exness contract sizes: 1 lot of gold is 100 ounces, 1 lot of a currency pair is 100,000 units, 1 lot of Bitcoin is 1 coin. Check your broker\'s contract details for other accounts.'));
  build();
}

// ---- Market sessions
function sessionsTab(el) {
  const fmtTime = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dur = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
  const banner = h('div', { class: 'sess-banner' });
  const grid = h('div', { class: 'sess-grid' });
  const line = h('div', { class: 'sess-timeline' });
  const draw = () => {
    const now = new Date();
    const closed = forexClosed(now);
    const st = SESSIONS.map((s) => ({ s, x: sessionStatus(s, now) }));
    const openNames = st.filter((v) => v.x.open).map((v) => v.s.name);
    const overlapLN = st.find((v) => v.s.key === 'london').x.open && st.find((v) => v.s.key === 'newyork').x.open;
    clear(banner,
      h('span', { class: `sess-pulse ${closed ? 'off' : ''}` }),
      h('div', null,
        h('b', null, closed ? 'The forex market is closed for the weekend' : openNames.length ? `Open now: ${openNames.join(', ')}` : 'Between sessions: quieter market'),
        h('p', null, closed ? 'It opens again on Sunday evening, New York time. Gold and currencies do not trade until then.'
          : overlapLN ? 'London and New York are both open. This overlap is usually the busiest, most volatile time for gold and USD pairs.'
            : `Your time: ${fmtTime(now)} (${userTz().replace(/_/g, ' ')}).`)));
    clear(grid, st.map(({ s, x }) => h('article', { class: `sess-card ${x.open ? 'open' : ''}` },
      h('div', { class: 'sess-head' }, h('b', null, s.name), h('span', { class: `sess-state ${x.open ? 'open' : ''}` }, x.open ? 'Open' : 'Closed')),
      h('div', { class: 'sess-clock' }, x.localTime, h('small', null, ' local time')),
      h('p', { class: 'muted' }, x.next ? `${x.open ? 'Closes' : 'Opens'} at ${fmtTime(x.next)} your time, in ${dur(x.minutesToNext)}` : ''))));
    // 24-hour bar in the member's own time
    const start = new Date(now); start.setHours(0, 0, 0, 0);
    const pct = (d) => Math.max(0, Math.min(100, ((d - start) / 864e5) * 100));
    const rows = st.map(({ s, x }) => {
      const a = pct(x.todayOpen); const b = pct(x.todayClose);
      const bar = h('span', { class: `sess-bar ${s.key}` });
      bar.style.left = `${a}%`; bar.style.width = `${Math.max(0, (b < a ? 100 : b) - a)}%`;
      const wrap = h('div', { class: 'sess-row' }, h('span', { class: 'sess-label' }, s.name), h('div', { class: 'sess-track' }, bar));
      if (b < a) { const b2 = h('span', { class: `sess-bar ${s.key}` }); b2.style.left = '0%'; b2.style.width = `${b}%`; wrap.lastChild.append(b2); }
      return wrap;
    });
    const nowMark = h('span', { class: 'sess-now' }); nowMark.style.left = `${pct(now)}%`;
    clear(line, h('div', { class: 'sess-rows' }, rows, h('div', { class: 'sess-now-wrap' }, nowMark)),
      h('div', { class: 'sess-scale' }, ['00:00', '06:00', '12:00', '18:00', '24:00'].map((t) => h('span', null, t))));
  };
  clear(el, banner, grid, h('section', { class: 'panel panel-pad' }, h('div', { class: 'panel-head' }, h('h2', null, 'Today in your time')), line),
    h('p', { class: 'faint chart-status' }, 'Session hours are the normal business hours in each city and follow their daylight-saving changes. Holidays can make a session quieter.'));
  draw();
  const timer = setInterval(() => { if (document.body.contains(grid)) draw(); else clearInterval(timer); }, 30 * 1000);
  return () => clearInterval(timer);
}

export function render(root, ctx) {
  const tab = TABS.some((t) => t.key === (ctx.params && ctx.params.tab)) ? ctx.params.tab : 'chart';
  const tape = tickerTape();
  const body = h('div', { class: 'markets-body' });
  const tabs = h('nav', { class: 'mk-tabs', 'aria-label': 'Markets tools' },
    TABS.map((t) => h('a', { class: `mk-tab ${t.key === tab ? 'active' : ''}`, href: t.key === 'chart' ? '/markets' : `/markets/${t.key}`, 'data-link': true }, icon(t.icon), t.label)));
  clear(root,
    h('div', { class: 'page-head chart-head' },
      h('div', null, h('h1', null, 'Markets'), h('p', { class: 'lede' }, 'Live prices, the news calendar, trading calculators and market hours. Everything you need before you trade.')),
      h('a', { class: 'btn btn-primary btn-sm', href: '/analyse', 'data-link': true }, icon('analyse'), 'Analyse a screenshot')),
    tape.el, tabs, body);
  let remount = null;
  let stop = null;
  if (tab === 'chart') remount = chartTab(body);
  else if (tab === 'calendar') remount = calendarTab(body);
  else if (tab === 'calculator') calculatorTab(body);
  else stop = sessionsTab(body);
  const off = onThemeChange(() => { tape.mount(); if (remount) remount(); });
  return () => { off(); if (stop) stop(); };
}
