// Daily engagement on the first screen: the visit streak, the gold poll (vote UP or DOWN on the next
// trading day), yesterday's result and the next high-impact news. Plus the weekly leaderboard for the Dashboard.
import { api } from './api.js';
import { h, clear, icon, avatar, toast } from './ui.js';

function untilText(at) {
  const ms = new Date(at) - Date.now();
  if (ms <= 0) return 'now';
  const m = Math.round(ms / 60000);
  if (m < 60) return `in ${m} min`;
  const hrs = Math.floor(m / 60);
  if (hrs < 24) return `in ${hrs}h ${m % 60}m`;
  return new Date(at).toLocaleDateString([], { weekday: 'short' }) + ' ' + new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function pollBlock(t, onVote) {
  const p = t.poll;
  const vote = (choice) => async () => {
    try { onVote(await api.post('/api/engage/vote', { choice })); } catch (err) { toast(err.message, 'error'); }
  };
  const head = h('div', { class: 'td-poll-q' }, h('b', null, `Gold on ${p.dayName}: UP or DOWN?`),
    h('small', null, p.myVote ? 'You can change your vote until the candle opens.' : 'Vote before the candle opens. Climb the weekly leaderboard.'));
  if (!p.myVote) {
    return h('div', { class: 'td-poll' }, head,
      h('div', { class: 'td-vote' },
        h('button', { class: 'td-btn up', type: 'button', onclick: vote('up') }, icon('up'), 'UP'),
        h('button', { class: 'td-btn down', type: 'button', onclick: vote('down') }, icon('down'), 'DOWN')));
  }
  const upPct = p.total ? Math.round((p.up / p.total) * 100) : 0;
  return h('div', { class: 'td-poll' }, head,
    h('div', { class: 'td-result' },
      h('div', { class: 'td-bar', role: 'img', 'aria-label': `${upPct}% voted up, ${100 - upPct}% voted down` },
        h('i', { class: 'up', style: `width:${upPct}%` }), h('i', { class: 'down', style: `width:${100 - upPct}%` })),
      h('div', { class: 'td-bar-legend' },
        h('span', { class: 'up' }, `UP ${upPct}%`),
        h('button', { class: 'td-change', type: 'button', onclick: vote(p.myVote === 'up' ? 'down' : 'up') }, `You: ${p.myVote.toUpperCase()} · change`),
        h('span', { class: 'down' }, `DOWN ${100 - upPct}%`))));
}

function lastLine(t) {
  const l = t.last;
  if (!l) return null;
  const word = l.result === 'up' ? 'went UP' : l.result === 'down' ? 'went DOWN' : 'closed flat';
  const you = l.myVote ? (l.right ? 'You were right' : 'You missed this one') : null;
  return h('p', { class: `td-last ${l.right ? 'right' : ''}` }, icon(l.result === 'down' ? 'down' : 'up'),
    `${l.label}: gold ${word}.`, you ? h('b', null, ` ${you}.`) : null);
}

// The compact card at the top of the first screen.
export function todayCard() {
  const el = h('section', { class: 'td', 'aria-label': 'Today on TEMPOFX' });
  const draw = (t) => {
    const s = t.streak.days;
    const news = t.nextNews && (new Date(t.nextNews.at) - Date.now()) < 36 * 3600 * 1000 ? t.nextNews : null;
    clear(el,
      h('div', { class: 'td-chips' },
        h('span', { class: `td-chip streak ${s ? 'on' : ''}`, title: `Open TEMPOFX ${t.streak.rewardEvery} days in a row for a bonus analysis` },
          icon('flame'), s ? `${s}-day streak` : 'Start your streak',
          h('small', null, ` · bonus in ${t.streak.nextRewardIn} day${t.streak.nextRewardIn === 1 ? '' : 's'}`)),
        news ? h('a', { class: 'td-chip news', href: '/dashboard', 'data-link': true }, icon('shield'), `${news.title} ${untilText(news.at)}`) : null),
      pollBlock(t, draw),
      lastLine(t));
  };
  api.get('/api/engage/today').then(draw).catch(() => el.remove());
  return el;
}

// The weekly leaderboard and Trader of the week, for the Dashboard.
export function leaderboardPanel() {
  const el = h('section', { class: 'panel panel-pad span-12 lb' });
  api.get('/api/engage/today').then((t) => {
    const c = t.champion;
    clear(el,
      h('div', { class: 'panel-head' }, h('h2', null, 'Gold poll leaderboard'), h('span', { class: 'faint' }, 'This week')),
      c ? h('div', { class: 'lb-champ' }, h('span', { class: 'lb-cup' }, icon('trophy')),
        avatar({ displayName: c.name, avatarUrl: c.avatarUrl }),
        h('div', null, h('small', null, `Trader of the week · ${c.weekOf}`), h('b', null, c.name), h('small', null, `${c.correct} of ${c.votes} calls right · won a free week of Pro`))) : null,
      t.leaderboard.length
        ? h('ol', { class: 'lb-list' }, t.leaderboard.map((r, i) => h('li', { class: r.me ? 'me' : '' },
            h('span', { class: 'lb-rank' }, String(i + 1)), avatar({ displayName: r.name, avatarUrl: r.avatarUrl }),
            h('span', { class: 'lb-name' }, r.me ? `${r.name} (you)` : r.name), h('b', null, `${r.correct}/${r.votes}`))))
        : h('p', { class: 'muted' }, 'No results yet this week. Vote UP or DOWN on gold every day at the top of Markets: the best predictor from Monday to Friday wins a free week of Pro.'),
      t.leaderboard.length ? h('p', { class: 'faint lb-note' }, 'The result is gold\'s daily candle: UP if it closes above its open. Best record from Monday to Friday wins a free week of Pro, every week.') : null);
  }).catch(() => el.remove());
  return el;
}

// Once a day, record the visit. A new 7-day streak adds a bonus analysis.
export async function dailyCheckin(userId) {
  const key = `tfx.checkin.${userId}`;
  const today = new Date().toISOString().slice(0, 10);
  try { if (localStorage.getItem(key) === today) return; } catch { /* storage unavailable */ }
  try {
    const r = await api.post('/api/engage/checkin', {});
    try { localStorage.setItem(key, today); } catch { /* storage unavailable */ }
    if (r.rewarded) toast(`${r.streak}-day streak! You earned 1 bonus chart analysis 🎁`);
  } catch { /* try again next time */ }
}
