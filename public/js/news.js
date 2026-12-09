// News Shield panel: the next high-impact news with a live countdown, and a clear warning while the shield is on.
import { api } from './api.js';
import { h, clear, icon } from './ui.js';

const time = (d) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = (d) => {
  const x = new Date(d);
  const today = new Date();
  const tomorrow = new Date(Date.now() + 86400000);
  if (x.toDateString() === today.toDateString()) return 'Today';
  if (x.toDateString() === tomorrow.toDateString()) return 'Tomorrow';
  return x.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
};
function left(ms) {
  if (ms <= 0) return 'now';
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  const hrs = Math.floor(m / 60);
  if (hrs < 48) return `${hrs} h ${m % 60} min`;
  return `${Math.floor(hrs / 24)} days`;
}
const affected = (cur) => (cur === 'USD' ? 'USD pairs, gold, US indices and crypto' : cur === 'ALL' ? 'all markets' : `${cur} pairs`);

// compact: one line for the Analyse page; full: the dashboard card with the next events.
export function newsShield({ compact = false } = {}) {
  const slot = h('div', { class: 'news-slot' });
  let timer = null;
  let events = [];
  const draw = () => {
    if (!slot.isConnected && timer) { clearInterval(timer); return; }
    const now = Date.now();
    const active = events.filter((e) => now >= new Date(e.shieldFrom).getTime() && now <= new Date(e.shieldUntil).getTime());
    const next = events.filter((e) => new Date(e.shieldFrom).getTime() > now);
    if (active.length) {
      const e = active[0];
      return clear(slot, h('div', { class: 'news-shield on', role: 'status' },
        h('span', { class: 'ns-icon' }, icon('shield')),
        h('div', { class: 'grow' },
          h('b', null, `News Shield is on: ${e.title}`),
          h('p', null, `${e.currency} news at ${time(e.at)}. No new trades on ${affected(e.currency)} until ${time(e.shieldUntil)} (${left(new Date(e.shieldUntil).getTime() - now)} left). Keep your stop losses in place.`))));
    }
    if (compact) {
      const e = next[0];
      return clear(slot, e && new Date(e.shieldFrom).getTime() - now < 6 * 3600000
        ? h('div', { class: 'news-shield soon' }, h('span', { class: 'ns-icon' }, icon('shield')),
          h('div', { class: 'grow' }, h('b', null, `${e.title} in ${left(new Date(e.at).getTime() - now)}`),
            h('p', null, `The News Shield starts at ${time(e.shieldFrom)}: signals on ${affected(e.currency)} will say WAIT until ${time(e.shieldUntil)}.`)))
        : null);
    }
    return clear(slot, h('section', { class: 'panel panel-pad news-card' },
      h('div', { class: 'panel-head' }, h('h2', null, icon('shield'), 'News Shield'), h('span', { class: 'live-pill' }, 'Protecting your signals')),
      next.length
        ? h('ul', { class: 'news-list' }, next.slice(0, 4).map((e) => h('li', null,
          h('span', { class: `news-impact ${e.impact}` }, e.impact === 'high' ? 'High' : 'Medium'),
          h('div', { class: 'grow' }, h('b', null, e.title), h('small', null, `${e.currency} · ${day(e.at)} ${time(e.at)}`)),
          h('span', { class: 'news-left' }, left(new Date(e.at).getTime() - now)))))
        : h('p', { class: 'muted', style: 'margin:0' }, 'No high-impact news in the next 7 days. Signals run normally.'),
      h('p', { class: 'muted news-foot' }, 'Around big news, prices can jump past any stop loss. TEMPOFX gives no new BUY or SELL on the markets it moves until the news has settled.')));
  };
  api.get('/api/news').then((r) => {
    events = r.events || [];
    draw();
    timer = setInterval(draw, 30000);
  }).catch(() => clear(slot));
  return slot;
}
