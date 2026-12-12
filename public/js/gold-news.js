// News that moves gold: a one-line card on the first screen (the next big US news and what it usually
// does to gold) and the full guide, opened from that card and shown on the Calendar tab.
import { api } from './api.js';
import { h, clear, icon } from './ui.js';

// What each US release measures and which result usually lifts or drops gold.
// Strong US data makes the dollar stronger and keeps rates high, so gold usually falls.
export const GOLD_NEWS = [
  { key: 'NFP', upShort: 'Fewer jobs', downShort: 'More jobs', name: 'Non-Farm Payrolls', what: 'Jobs added in the US last month', impact: 'high',
    up: 'Fewer jobs than expected', down: 'More jobs than expected', match: /\bNFP\b|non-?farm|payroll|jobs report/i },
  { key: 'CPI', upShort: 'Lower inflation', downShort: 'Higher inflation', name: 'Consumer Price Index', what: 'US inflation', impact: 'high',
    up: 'Inflation lower than expected', down: 'Inflation higher than expected', match: /\bCPI\b|consumer price/i },
  { key: 'FOMC', upShort: 'Dovish Fed', downShort: 'Hawkish Fed', name: 'Fed interest rate decision', what: 'US interest rates and the Fed\'s tone', impact: 'high',
    up: 'Dovish: a cut, or hints of cuts', down: 'Hawkish: rates held high or raised', match: /\bFOMC\b|\bfed\b|rate decision|federal funds/i },
  { key: 'Unemployment', upShort: 'Higher', downShort: 'Lower', name: 'Unemployment rate', what: 'Share of Americans without a job', impact: 'high',
    up: 'Higher than expected', down: 'Lower than expected', match: /unemployment/i },
  { key: 'PCE', upShort: 'Lower', downShort: 'Higher', name: 'Personal Consumption Expenditures', what: 'The Fed\'s favourite inflation measure', impact: 'medium',
    up: 'Lower than expected', down: 'Higher than expected', match: /\bPCE\b|personal consumption/i },
  { key: 'PPI', upShort: 'Lower', downShort: 'Higher', name: 'Producer Price Index', what: 'Prices paid by US producers', impact: 'medium',
    up: 'Lower than expected', down: 'Higher than expected', match: /\bPPI\b|producer price/i },
  { key: 'GDP', upShort: 'Weaker growth', downShort: 'Stronger growth', name: 'Gross Domestic Product', what: 'How fast the US economy grows', impact: 'medium',
    up: 'Weaker growth than expected', down: 'Stronger growth than expected', match: /\bGDP\b|gross domestic/i },
  { key: 'Retail sales', upShort: 'Lower', downShort: 'Higher', name: 'Retail sales', what: 'How much Americans are spending', impact: 'medium',
    up: 'Lower than expected', down: 'Higher than expected', match: /retail sales/i },
];

const lower = (t) => (t[1] && t[1] === t[1].toUpperCase() && /[A-Z]/.test(t[1]) ? t : t.charAt(0).toLowerCase() + t.slice(1));
const findRow = (title) => GOLD_NEWS.find((r) => r.match.test(title || ''));

function when(at) {
  const d = new Date(at);
  const ms = d - Date.now();
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (ms <= 0) return `now`;
  if (ms < 3600000) return `in ${Math.max(1, Math.round(ms / 60000))} min`;
  if (d.toDateString() === new Date().toDateString()) return `today ${t}`;
  if (d.toDateString() === new Date(Date.now() + 86400000).toDateString()) return `tomorrow ${t}`;
  return `${d.toLocaleDateString([], { weekday: 'short' })} ${t}`;
}

const move = (dir, text) => h('span', { class: `gn-move ${dir}` }, icon(dir), h('span', null, h('b', null, `Gold ${dir === 'up' ? 'up' : 'down'}`), ` ${lower(text)}`));

// The full guide: every release, what it measures and what it does to gold.
export function goldNewsGuide({ highlight = null } = {}) {
  return h('section', { class: 'gn-guide', 'aria-label': 'News that moves gold' },
    h('div', { class: 'gn-guide-head' },
      h('div', null, h('h2', null, 'News that moves gold'), h('p', null, 'What each US release means for XAUUSD. Compare the result with the forecast, not with last month.')),
      h('span', { class: 'gn-rule' }, 'Strong US data usually means weaker gold')),
    h('div', { class: 'gn-rows' }, GOLD_NEWS.map((r) => h('div', { class: `gn-row ${highlight === r.key ? 'next' : ''}` },
      h('div', { class: 'gn-name' },
        h('b', null, r.key), h('span', { class: `gn-impact ${r.impact}` }, r.impact === 'high' ? 'High impact' : 'Medium'),
        h('small', null, r.key === r.name ? r.what : `${r.name}: ${lower(r.what)}`)),
      move('up', r.up), move('down', r.down)))),
    h('p', { class: 'gn-foot' }, icon('shield'),
      'The first move after the news often fakes out. Stay out 30 minutes before and after high-impact news, then trade the direction the market chose.'));
}

function openGuide(highlight) {
  const dlg = h('dialog', { class: 'gn-dialog', 'aria-label': 'News that moves gold' },
    h('button', { class: 'gn-close', type: 'button', 'aria-label': 'Close', onclick: () => dlg.close() }, '×'),
    goldNewsGuide({ highlight }));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  document.body.appendChild(dlg);
  dlg.showModal();
}

// The compact card under Today on the Markets page.
export function goldNewsCard() {
  const el = h('section', { class: 'gn-card', 'aria-label': 'News that moves gold' });
  const draw = (events) => {
    const next = (events || [])
      .filter((e) => (e.currency === 'USD' || e.currency === 'ALL') && new Date(e.at) > Date.now() && findRow(e.title))
      .sort((a, b) => new Date(a.at) - new Date(b.at))[0];
    const row = next ? findRow(next.title) : null;
    const all = h('button', { class: 'gn-all', type: 'button', onclick: () => openGuide(row && row.key) }, 'All 8 news');
    clear(el,
      h('span', { class: 'gn-badge' }, icon('shield')),
      row
        ? h('div', { class: 'gn-body' },
          h('div', { class: 'gn-title' }, h('b', null, `${row.key} ${when(next.at)}`), h('small', null, `${row.what}. Result vs forecast:`)),
          h('div', { class: 'gn-moves' }, move('up', row.upShort), move('down', row.downShort)))
        : h('div', { class: 'gn-body' },
          h('div', { class: 'gn-title' }, h('b', null, 'News that moves gold'), h('small', null, 'NFP, CPI and the Fed move gold the most')),
          h('div', { class: 'gn-moves' }, h('span', { class: 'gn-move plain' }, 'Strong US data usually pushes gold down. Weak data usually lifts it.'))),
      all);
  };
  draw([]);
  api.get('/api/news').then((r) => draw(r.events)).catch(() => {});
  return el;
}
