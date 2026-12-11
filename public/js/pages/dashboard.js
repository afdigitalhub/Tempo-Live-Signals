import { newsShield } from '../news.js';
import { leaderboardPanel } from '../today.js';
import { telegramCard } from '../telegram.js';
import { api } from '../api.js';
import { mountAccount } from './account-panel.js';
import { founderLine } from '../assistant.js';
import { h, clear, icon, fmtMoney, timeAgo, loading, errorBlock, founderBadge, verifiedBadge, toast, planBadge, upgradeCard, greeting } from '../ui.js';

function equityChart(points) {
  const W = 800, H = 200, padT = 16, padB = 18;
  const vals = [0, ...points.map((p) => p.v)];
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = max - min || 1;
  const x = (i) => (i / (vals.length - 1)) * W;
  const y = (v) => padT + (1 - (v - min) / span) * (H - padT - padB);
  const line = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L${W} ${H} L0 ${H} Z`;
  const last = vals[vals.length - 1];
  const wrap = document.createElement('div');
  wrap.className = 'equity';
  wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Equity curve from closed journal trades">
    <defs><linearGradient id="eqf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2FD4E6" stop-opacity=".28"/><stop offset="1" stop-color="#2FD4E6" stop-opacity="0"/></linearGradient></defs>
    <line x1="0" x2="${W}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="#2a3a5c" stroke-dasharray="4 6"/>
    <path d="${area}" fill="url(#eqf)"/>
    <path d="${line}" fill="none" stroke="${last >= 0 ? '#2FD4E6' : '#F0506E'}" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
  </svg>`;
  return wrap;
}

function emptyEquity() {
  const wrap = document.createElement('div');
  wrap.className = 'equity-empty';
  wrap.innerHTML = '<svg viewBox="0 0 800 200" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="800" y1="120" y2="120" stroke="#22304a" stroke-dasharray="4 8"/></svg>';
  wrap.append(h('p', null, 'Win rate, profit factor, drawdown and your equity curve appear here once you close your first trade in the journal.'));
  return wrap;
}

function kpi(label, value) {
  const empty = value === null || value === undefined || value === '';
  return h('div', { class: 'kpi' }, h('span', null, label), h('b', { class: empty ? 'none' : '' }, empty ? 'No data' : value));
}

function buildMain(d, ctx) {
  const j = d.journal;
  const a = d.analyses;
  const u = ctx.user;
  const cur = d.currency;
  const hasTrades = j.totalTrades > 0;

  const pulse = h('section', { class: 'panel pulse-panel span-12' },
    h('div', { class: 'pulse-top' },
      h('div', null,
        h('div', { class: 'pnl-label' }, 'Closed trades: net profit and loss'),
        h('div', { class: `pnl-value ${hasTrades ? (j.netPnl >= 0 ? 'pos' : 'neg') : 'faint'}` }, hasTrades ? fmtMoney(j.netPnl, cur) : `0.00 ${cur}`),
        h('div', { class: 'pnl-sub' }, hasTrades ? `From ${j.totalTrades} closed trade${j.totalTrades === 1 ? '' : 's'} in your journal` : 'No closed trades recorded yet'))),
    hasTrades && j.equity.length ? equityChart(j.equity) : emptyEquity(),
    hasTrades
      ? h('div', { class: 'kpis' },
          kpi('Total trades', String(j.totalTrades)),
          kpi('Win rate', j.winRate === null ? null : `${j.winRate}%`),
          kpi('Wins / losses', `${j.wins} / ${j.losses}`),
          kpi('Profit factor', j.profitFactor === null ? (j.losses === 0 && j.wins > 0 ? 'No losses yet' : null) : String(j.profitFactor)),
          kpi('Average planned R:R', j.avgPlannedRR === null ? null : `1 : ${j.avgPlannedRR}`),
          kpi('Max drawdown', fmtMoney(-j.maxDrawdown, cur).replace('+', '')))
      : null);

  const recent = h('section', { class: 'panel panel-pad span-7' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Recent analyses'), h('a', { href: '/analyse', 'data-link': true, class: 'btn btn-ghost btn-sm' }, icon('upload'), 'New analysis')),
    a.recent.length
      ? h('div', { class: 'rows' }, a.recent.map((r) =>
          h('a', { class: 'row hist', href: `/analyse/${r.id}`, 'data-link': true },
            r.decision ? h('span', { class: `decision ${r.decision}` }, r.decision) : h('span', { class: 'decision none' }, r.status === 'processing' ? 'Running' : r.status === 'failed' ? 'Failed' : 'Unclear'),
            h('span', { class: 'grow' }, h('span', { class: 'title' }, [r.instrument || 'Unknown instrument', r.timeframe].filter(Boolean).join(' ')), h('span', { class: 'meta' }, timeAgo(r.createdAt))),
            r.confidence !== null && r.decision ? h('span', { class: 'conf-mini' }, `${r.confidence}%`) : null)))
      : h('p', { class: 'empty-inline' }, h('b', null, 'No analyses yet'), 'Upload a chart screenshot to get your first BUY, SELL or WAIT report.'));

  const recorded = Object.values(a.outcomes).reduce((s, n) => s + n, 0);
  const wins = (a.outcomes.tp1 || 0) + (a.outcomes.tp2 || 0);
  const decided = wins + (a.outcomes.sl || 0);
  const summary = h('section', { class: 'panel panel-pad span-5' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Your analysis record')),
    h('div', { class: 'stat-strip two' },
      h('div', null, h('span', null, 'Analyses'), h('b', null, String(a.total))),
      h('div', null, h('span', null, 'Results recorded'), h('b', null, String(recorded)))),
    h('div', { class: 'split' },
      ['BUY', 'SELL', 'WAIT'].map((k) => h('div', { class: 'split-row' }, h('span', { class: `decision ${k}` }, k), h('span', { class: 'bar' }, h('i', { class: k, style: `width:${a.total ? Math.round((a.byDecision[k] / a.total) * 100) : 0}%` })), h('b', null, String(a.byDecision[k]))))),
    h('p', { class: 'muted small-note' }, decided
      ? `Of the BUY and SELL setups you recorded, ${wins} reached a target and ${a.outcomes.sl || 0} hit the stop loss.`
      : 'Record how each BUY or SELL played out on its report. Your real hit rate will show here.'));

  return [pulse, recent, summary, performanceReport(ctx)];
}

// Pro: where the member's TEMPOFX signals work best, from the results they recorded.
function performanceReport(ctx) {
  const u = ctx.user;
  const panel = h('section', { class: 'panel panel-pad span-12 perf' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Signal performance report'), planBadge({ plan: 'pro' })));
  if (!u.unlimited && u.plan === 'free') {
    panel.append(upgradeCard('See where your signals win', 'Pro shows your hit rate by pair, timeframe, trading session and confidence, from the results you record.', 'Unlock with Pro'));
    return panel;
  }
  const body = h('div', null, loading(''));
  panel.append(body);
  const table = (title, groups) => h('div', { class: 'perf-block' },
    h('h3', null, title),
    groups.length
      ? h('div', { class: 'perf-rows' }, groups.map((g) => h('div', { class: 'perf-row' },
          h('span', { class: 'perf-key' }, g.key),
          h('span', { class: 'perf-bar' }, h('i', { class: g.hitRate === null ? '' : g.hitRate >= 50 ? 'good' : 'bad', style: `width:${g.hitRate ?? 0}%` })),
          h('b', null, g.hitRate === null ? 'No results' : `${g.hitRate}%`),
          h('small', null, `${g.wins} won, ${g.losses} lost, ${g.signals} signal${g.signals === 1 ? '' : 's'}`))))
      : h('p', { class: 'muted' }, 'No BUY or SELL signals yet.'));
  api.get('/api/analyses/report').then((r) => {
    const o = r.overall;
    if (!o.signals) return clear(body, h('p', { class: 'empty-inline' }, h('b', null, 'No signals yet'), 'Analyse a chart. Every BUY or SELL you get, and its result, builds this report.'));
    clear(body,
      h('div', { class: 'stat-strip perf-top' },
        h('div', null, h('span', null, 'Hit rate'), h('b', null, o.hitRate === null ? '—' : `${o.hitRate}%`)),
        h('div', null, h('span', null, 'Reached a target'), h('b', null, String(o.wins))),
        h('div', null, h('span', null, 'Hit stop loss'), h('b', null, String(o.losses))),
        h('div', null, h('span', null, 'Reached TP2'), h('b', null, String(r.tp2)))),
      o.wins + o.losses === 0 ? h('p', { class: 'muted small-note' }, 'Open any BUY or SELL report and tap how it played out. The hit rates fill in from your results.') : null,
      h('div', { class: 'perf-grid' },
        table('By pair', r.byInstrument),
        table('By timeframe', r.byTimeframe),
        table('By session', r.bySession),
        table('By confidence', r.byConfidence)));
  }).catch((err) => clear(body, h('p', { class: 'muted' }, err.message)));
  return panel;
}

export async function render(root, ctx) {
  clear(root, loading('Loading your dashboard'));
  let d;
  try {
    d = await api.get('/api/dashboard');
  } catch (err) {
    return clear(root, errorBlock(err.message, () => render(root, ctx)));
  }
  const u = ctx.user;
  const brokerSlot = h('div', { class: 'broker-slot' });
  const mainSlot = h('div', { class: 'broker-slot' });
  const fill = (data) => clear(mainSlot, ...buildMain(data, ctx));
  fill(d);
  // Reloads closed-trade statistics after Exness history finishes importing.
  const refreshMain = async () => {
    try { fill(await api.get('/api/dashboard')); } catch { /* keep what is shown */ }
  };
  clear(root,
    h('div', { class: 'page-head' },
      h('div', null,
        h('div', { class: 'hello' }, h('h1', null, greeting(u.displayName)), u.isFounder && u.isVerified ? founderBadge() : u.isVerified ? verifiedBadge() : null, planBadge(u)),
        h('p', { class: 'lede' }, 'Your account, performance, analyses and results in one place. Every figure comes from your own records.')),
      h('div', { class: 'dash-quick' },
        h('a', { class: 'btn btn-ghost btn-sm', href: '/journal', 'data-link': true }, icon('journal'), 'Journal'),
        h('a', { class: 'btn btn-ghost btn-sm', href: '/community', 'data-link': true }, icon('users'), 'Community'),
        h('a', { class: 'btn btn-ghost btn-sm', href: '/invite', 'data-link': true }, icon('heart'), 'Invite friends'))),
    d.announcement ? h('div', { class: 'announcement' }, icon('info'), h('span', null, d.announcement)) : null,
    newsShield(),
    leaderboardPanel(),
    planReminder(u),
    telegramCard(),
    u.avatarUrl ? null : photoPrompt(ctx),
    u.isFounder ? null : founderSlot(),
    h('div', { class: 'dash' }, brokerSlot, mainSlot));
  // Exness account: free screenshot sync (or live data if a live connection exists).
  return mountAccount(brokerSlot, { onChange: refreshMain, user: ctx.user });
}

// A gentle note when a paid plan ends within 3 days (plans never renew by themselves).
function planReminder(u) {
  if (u.unlimited || !u.planUntil || u.plan === 'free') return null;
  const days = Math.ceil((new Date(u.planUntil).getTime() - Date.now()) / 86400000);
  if (days > 3) return null;
  const name = u.plan === 'promax' ? 'Pro Max' : 'Pro';
  return h('div', { class: 'upgrade-card renew' },
    h('span', { class: 'upgrade-icon' }, icon('crown')),
    h('div', { class: 'grow' }, h('b', null, days <= 1 ? `Your ${name} plan ends today` : `Your ${name} plan ends in ${days} days`),
      h('p', null, 'Renew now and the new time is added on top. Nothing is lost.')),
    h('a', { class: 'btn btn-gold btn-sm', href: '/plans', 'data-link': true }, `Renew ${name}`));
}

// One tap to add a profile photo, shown until the member has one.
function photoPrompt(ctx) {
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const card = h('div', { class: 'photo-prompt' },
    h('span', { class: 'photo-prompt-icon' }, icon('account')),
    h('div', { class: 'grow' }, h('b', null, 'Add your profile photo'), h('p', { class: 'muted' }, 'Members with a photo look more trusted.')),
    h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => input.click() }, 'Add photo'),
    input);
  input.addEventListener('change', async () => {
    const f = input.files[0];
    if (!f) return;
    try {
      const r = await api.upload('/api/profile/avatar', f);
      ctx.setUser(r.user);
      toast('Photo added', 'ok');
      card.remove();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  return card;
}

// The founder's live status: photo, blue check and whether they are online now.
function founderSlot() {
  const slot = h('div');
  api.get('/api/founder').then((r) => {
    if (r.founder) clear(slot, h('div', { class: 'founder-strip' }, founderLine(r.founder), h('span', { class: 'muted' }, 'Questions? Tap Ask')));
  }).catch(() => {});
  return slot;
}
