import { h, clear, icon } from '../ui.js';

// Honest status for parts that are not built yet. No sample data is shown.
const PAGES = {
  chart: {
    title: 'Live chart',
    text: 'Real-time candlestick charts for EURUSD, GBPUSD, USDJPY, XAUUSD, BTCUSD and more, from M1 to D1, with moving averages, RSI and ATR. Prices will only appear once a licensed market-data feed is connected. TEMPOFX never shows invented prices.',
    when: 'Next build stage',
  },
  journal: {
    title: 'Trading journal',
    text: 'Record every trade with entry, stop loss, take profit, size, risk, result, before and after screenshots, emotions, mistakes and lessons. Your dashboard statistics are calculated from these entries.',
    when: 'Build stage after the live chart',
  },
};

export function render(root, ctx) {
  const p = PAGES[ctx.page];
  clear(root, h('section', { class: 'panel upcoming' },
    h('h1', null, p.title),
    h('p', { class: 'lede' }, p.text),
    h('div', { class: 'when' }, icon('info'), p.when),
    h('div', { style: 'margin-top:22px' }, h('a', { class: 'btn btn-primary', href: '/analyse', 'data-link': true }, icon('upload'), 'Analyse a chart now'))));
}
