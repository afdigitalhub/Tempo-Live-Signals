import { api } from '../api.js';
import { h, clear, icon, toast, field, showFieldErrors, fmtMoney, dateTime, loading, errorBlock } from '../ui.js';

const LABELS = {
  asian: 'Asian', london: 'London', new_york: 'New York', overlap: 'London–NY overlap', other: 'Other',
  calm: 'Calm', confident: 'Confident', patient: 'Patient', focused: 'Focused', anxious: 'Anxious', fearful: 'Fearful', greedy: 'Greedy',
  impatient: 'Impatient', frustrated: 'Frustrated', revenge: 'Revenge', bored: 'Bored', euphoric: 'Euphoric',
  no_stop_loss: 'No stop loss', moved_stop_loss: 'Moved stop loss', oversized: 'Position too big', early_entry: 'Entered too early',
  late_entry: 'Entered too late', early_exit: 'Closed too early', chased_price: 'Chased price', against_trend: 'Against the trend',
  ignored_plan: 'Ignored my plan', overtraded: 'Overtraded', revenge_trade: 'Revenge trade', news_ignored: 'Ignored news',
};
const label = (k) => LABELS[k] || k;

// Local date-time value for <input type="datetime-local">.
function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function chips(options, selected) {
  const set = new Set(selected || []);
  const wrap = h('div', { class: 'chips' });
  options.forEach((o) => {
    const b = h('button', { type: 'button', class: `chip ${set.has(o) ? 'on' : ''}`, onclick: () => {
      if (set.has(o)) set.delete(o); else set.add(o);
      b.classList.toggle('on');
    } }, label(o));
    wrap.append(b);
  });
  wrap.value = () => [...set];
  return wrap;
}

function shotInput(kindLabel, kind, currentUrl) {
  let fileId;
  const preview = h('div', { class: 'shot-preview' }, currentUrl ? h('img', { src: currentUrl, alt: kindLabel }) : h('span', { class: 'faint' }, 'No screenshot'));
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const btn = h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => input.click() }, icon('image'), currentUrl ? 'Replace' : 'Add');
  input.addEventListener('change', async () => {
    const f = input.files[0];
    if (!f) return;
    btn.disabled = true;
    try {
      const r = await api.upload(`/api/journal/screenshot?kind=${kind}`, f);
      fileId = r.fileId;
      clear(preview, h('img', { src: r.url, alt: kindLabel }));
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      input.value = '';
    }
  });
  const wrap = h('div', { class: 'field' }, h('span', null, kindLabel), preview, h('div', null, btn, input));
  wrap.fileId = () => fileId;
  return wrap;
}

function openForm(trade, opts, onSaved) {
  const t = trade || {};
  const broker = t.source === 'broker';
  const v = (x) => (x === null || x === undefined ? '' : String(x));
  const input = (val, attrs = {}) => h('input', { class: 'input', value: v(val), disabled: broker && attrs.locked, ...attrs, locked: null });
  const num = (val, locked = true) => input(val, { type: 'number', step: 'any', inputmode: 'decimal', locked });

  const inst = input(t.instrument || '', { placeholder: 'XAUUSD', autocapitalize: 'characters', locked: true });
  let side = t.side || 'BUY';
  const sideWrap = h('div', { class: 'seg' }, ['BUY', 'SELL'].map((s) => h('button', { type: 'button', class: `seg-btn ${s} ${side === s ? 'on' : ''}`, disabled: broker, onclick: (e) => {
    side = s;
    sideWrap.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
  } }, s)));
  const tf = h('select', { class: 'input' }, h('option', { value: '' }, 'Choose'), opts.timeframes.map((x) => h('option', { value: x, selected: t.timeframe === x }, x)));
  const strategy = h('input', { class: 'input', value: v(t.strategy), list: 'tfx-strategies', placeholder: 'e.g. Breakout retest', maxlength: 60 });
  const session = h('select', { class: 'input' }, h('option', { value: '' }, 'Choose'), opts.sessions.map((x) => h('option', { value: x, selected: t.session === x }, label(x))));
  const entry = num(t.entryPrice); const sl = num(t.stopLoss); const tp = num(t.takeProfit); const size = num(t.positionSize);
  const risk = num(t.riskPct, false); const exit = num(t.exitPrice); const pnl = num(t.pnl);
  const opened = input(toLocalInput(t.openedAt || new Date().toISOString()), { type: 'datetime-local', locked: true });
  const closed = input(toLocalInput(t.closedAt), { type: 'datetime-local', locked: true });
  let plan = t.followedPlan === undefined ? null : t.followedPlan;
  const planWrap = h('div', { class: 'seg' }, [[true, 'Yes'], [false, 'No']].map(([val, txt]) => h('button', { type: 'button', class: `seg-btn ${plan === val ? 'on' : ''}`, onclick: (e) => {
    plan = plan === val ? null : val;
    planWrap.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b === e.currentTarget && plan !== null));
  } }, txt)));
  const emotions = chips(opts.emotions, t.emotions);
  const mistakes = chips(opts.mistakes, t.mistakes);
  const lessons = h('textarea', { class: 'input', maxlength: 2000, placeholder: 'What will you do the same or differently next time?' }, v(t.lessons));
  const notes = h('textarea', { class: 'input', maxlength: 2000, placeholder: 'Why you took the trade, what you saw' }, v(t.notes));
  const before = shotInput('Before the trade', 'before', t.beforeImage);
  const after = shotInput('After the trade', 'after', t.afterImage);

  const f = {
    instrument: field('Instrument', inst), timeframe: field('Timeframe', tf), strategy: field('Strategy', strategy), session: field('Session', session),
    entryPrice: field('Entry price', entry), stopLoss: field('Stop loss', sl), takeProfit: field('Take profit', tp), positionSize: field('Lot size', size),
    riskPct: field('Risk (% of account)', risk), exitPrice: field('Exit price', exit, 'Leave empty while the trade is open.'), pnl: field('Profit / loss', pnl, 'Use a minus sign for a loss, e.g. -25.50'),
    openedAt: field('Opened', opened), closedAt: field('Closed', closed),
  };
  const save = h('button', { class: 'btn btn-primary', type: 'submit' }, trade ? 'Save changes' : 'Add trade');
  const del = trade ? h('button', { class: 'btn btn-danger', type: 'button' }, 'Delete') : null;
  const msg = h('div', { class: 'alert alert-error', hidden: true });

  const form = h('form', { class: 'form journal-form', novalidate: true },
    h('div', { class: 'sheet-head' }, h('h2', null, trade ? `${t.instrument} ${t.side}` : 'Add a trade'), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => close() }, icon('x'))),
    broker ? h('div', { class: 'alert alert-info' }, 'Imported from Exness. Prices and result come from your account; add your notes, emotions, lessons and screenshots.') : null,
    msg,
    h('div', { class: 'form-row' }, f.instrument, h('div', { class: 'field' }, h('span', null, 'Direction'), sideWrap)),
    h('div', { class: 'form-row' }, f.timeframe, f.session),
    f.strategy,
    h('div', { class: 'form-row' }, f.entryPrice, f.positionSize),
    h('div', { class: 'form-row' }, f.stopLoss, f.takeProfit),
    h('div', { class: 'form-row' }, f.riskPct, f.openedAt),
    h('div', { class: 'form-row' }, f.exitPrice, f.pnl),
    f.closedAt,
    h('div', { class: 'field' }, h('span', null, 'Did you follow your plan?'), planWrap),
    h('div', { class: 'field' }, h('span', null, 'Emotions'), emotions),
    h('div', { class: 'field' }, h('span', null, 'Mistakes'), mistakes),
    field('Lessons learned', lessons),
    field('Notes', notes),
    h('div', { class: 'form-row' }, before, after),
    h('div', { class: 'form-actions sheet-actions' }, save, del),
    h('datalist', { id: 'tfx-strategies' }, (opts.strategies || []).map((s) => h('option', { value: s }))));

  const backdrop = h('div', { class: 'sheet-backdrop modal', onclick: (e) => { if (e.target === backdrop) close(); } }, h('div', { class: 'sheet wide' }, h('div', { class: 'grip' }), form));
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function close() {
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    document.body.style.overflow = '';
  }
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
  document.body.append(backdrop);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    save.disabled = true;
    msg.hidden = true;
    showFieldErrors(f, null);
    const body = {
      timeframe: tf.value, strategy: strategy.value, session: session.value, riskPct: risk.value,
      emotions: emotions.value(), mistakes: mistakes.value(), lessons: lessons.value, notes: notes.value, followedPlan: plan,
    };
    if (before.fileId()) body.beforeFileId = before.fileId();
    if (after.fileId()) body.afterFileId = after.fileId();
    if (!broker) {
      Object.assign(body, {
        instrument: inst.value, side, entryPrice: entry.value, stopLoss: sl.value, takeProfit: tp.value, positionSize: size.value,
        exitPrice: exit.value, pnl: pnl.value, openedAt: opened.value ? new Date(opened.value).toISOString() : '', closedAt: closed.value ? new Date(closed.value).toISOString() : '',
      });
    }
    try {
      if (trade) await api.patch(`/api/journal/${t.id}`, body);
      else await api.post('/api/journal', body);
      toast(trade ? 'Trade saved' : 'Trade added', 'ok');
      close();
      onSaved();
    } catch (err) {
      showFieldErrors(f, err);
      msg.textContent = err.message;
      msg.hidden = false;
      msg.scrollIntoView({ block: 'center' });
    } finally {
      save.disabled = false;
    }
  });
  if (del) {
    del.addEventListener('click', async () => {
      if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.textContent = 'Tap again to delete'; return; }
      try {
        await api.del(`/api/journal/${t.id}`);
        toast('Trade deleted', 'ok');
        close();
        onSaved();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }
}

function statTable(title, rows, keyLabel = label) {
  if (!rows.length) return null;
  return h('section', { class: 'panel panel-pad' },
    h('div', { class: 'panel-head' }, h('h3', null, title)),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table compact' },
      h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Trades'), h('th', null, 'Win rate'), h('th', null, 'Net P/L'))),
      h('tbody', null, rows.map((r) => h('tr', null,
        h('td', null, keyLabel(r.key)), h('td', null, String(r.trades)), h('td', null, r.winRate === null ? '—' : `${r.winRate}%`),
        h('td', { class: r.netPnl > 0 ? 'pos' : r.netPnl < 0 ? 'neg' : '' }, fmtMoney(r.netPnl, ''))))))));
}

// AI Coach: a plain-English review of the member's own trades, refreshed daily for Pro and weekly for Free.
function coachPanel() {
  const box = h('section', { class: 'panel panel-pad coach' }, loading('Loading your coach'));
  const when = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const head = (sub) => h('div', { class: 'panel-head' },
    h('div', null, h('h2', null, icon('academy'), ' AI Coach'), h('p', { class: 'muted coach-sub' }, sub)));

  const draw = (s) => {
    const btn = h('button', { class: 'btn btn-primary btn-sm', type: 'button', disabled: !s.canRefresh }, s.report ? 'Refresh my coaching' : 'Get my coaching');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Reading your trades…';
      try {
        draw(await api.post('/api/coach', {}));
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = s.report ? 'Refresh my coaching' : 'Get my coaching';
      }
    });
    const note = s.closedTrades < s.minTrades
      ? `Log at least ${s.minTrades} closed trades and your coach will show what makes you money and what loses it. You have ${s.closedTrades} so far.`
      : s.nextAt ? `Next report from ${when(s.nextAt)}.${s.refreshEvery === 'weekly' ? ' Pro members get a fresh report every day.' : ''}` : 'Your coach reads your last 90 days of closed trades.';
    if (!s.report) {
      return clear(box, head('Find out what makes you money and what loses it, from your own trades.'), h('p', { class: 'muted' }, note), h('div', { class: 'form-actions' }, btn));
    }
    const r = s.report;
    clear(box,
      head(`Based on your last ${s.tradeCount} closed trades · ${when(s.createdAt)}`),
      h('p', { class: 'coach-headline' }, r.headline),
      h('div', { class: 'coach-grid' },
        r.leaks && r.leaks.length ? h('div', { class: 'coach-col leaks' }, h('h3', null, 'What is costing you'),
          r.leaks.map((x) => h('div', { class: 'coach-item' }, h('div', { class: 'coach-item-head' }, h('b', null, x.title), x.cost ? h('span', { class: 'neg' }, x.cost) : null), h('p', null, x.detail)))) : null,
        r.strengths && r.strengths.length ? h('div', { class: 'coach-col strengths' }, h('h3', null, 'What is working'),
          r.strengths.map((x) => h('div', { class: 'coach-item' }, h('b', null, x.title), h('p', null, x.detail)))) : null),
      h('div', { class: 'coach-rules' }, h('h3', null, 'Your rules for next week'), h('ol', null, (r.rules || []).map((x) => h('li', null, x)))),
      r.focus ? h('p', { class: 'coach-focus' }, h('b', null, 'Focus this week: '), r.focus) : null,
      h('div', { class: 'form-actions coach-actions' }, h('span', { class: 'faint' }, note), btn));
  };
  api.get('/api/coach').then(draw).catch((err) => clear(box, errorBlock(err.message)));
  return box;
}

export async function render(root, ctx) {
  const state = { filters: {}, opts: null };
  const statsEl = h('div');
  const listEl = h('div', null, loading('Loading your journal'));
  const filterBar = h('div', { class: 'filters' });

  const qs = () => new URLSearchParams(Object.entries(state.filters).filter(([, val]) => val)).toString();

  const loadList = async () => {
    try {
      const r = await api.get(`/api/journal?${qs()}`);
      state.strategies = r.strategies;
      renderFilters(r.instruments, r.strategies);
      if (!r.trades.length) {
        clear(listEl, h('div', { class: 'empty-inline' }, h('b', null, Object.keys(state.filters).some((k) => state.filters[k]) ? 'No trades match these filters' : 'Your journal is empty'),
          'Add a trade with the button above. If your Exness account is connected, closed trades appear here automatically.'));
        return;
      }
      clear(listEl, h('div', { class: 'rows' }, r.trades.map((t) => h('button', { class: 'row trade-row', type: 'button', onclick: () => openForm(t, { ...state.opts, strategies: state.strategies }, refresh) },
        h('span', { class: `decision ${t.side}` }, t.side),
        h('span', { class: 'grow' },
          h('span', { class: 'title' }, t.instrument, t.timeframe ? ` ${t.timeframe}` : '', t.source === 'broker' ? h('span', { class: 'src-badge' }, 'Exness') : t.source === 'screenshot' ? h('span', { class: 'src-badge' }, 'MT5 screenshot') : null),
          h('span', { class: 'meta' }, `${dateTime(t.closedAt || t.openedAt)}${t.strategy ? ` · ${t.strategy}` : ''}${t.status === 'open' ? ' · Open' : ''}`)),
        t.pnl !== null ? h('b', { class: t.pnl > 0 ? 'pos' : t.pnl < 0 ? 'neg' : '' }, fmtMoney(t.pnl, '')) : h('span', { class: 'faint' }, 'Open')))),
        r.total > r.trades.length ? h('p', { class: 'faint', style: 'margin-top:10px;font-size:13px' }, `Showing the latest ${r.trades.length} of ${r.total} trades. Use the filters to narrow down.`) : null);
    } catch (err) {
      clear(listEl, errorBlock(err.message, loadList));
    }
  };

  const loadStats = async () => {
    try {
      const s = await api.get(`/api/journal/stats?${qs()}`);
      const o = s.overall;
      if (!o.totalTrades) return clear(statsEl);
      let period = 'daily';
      const periodBox = h('div');
      const showPeriod = () => clear(periodBox, statTable({ daily: 'Daily performance', weekly: 'Weekly performance (week starting)', monthly: 'Monthly performance' }[period], s[period], (k) => k));
      const tabs = h('div', { class: 'tabs' }, [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']].map(([k, txt]) => h('button', { class: `tab ${k === period ? 'active' : ''}`, onclick: (e) => {
        period = k;
        tabs.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === e.currentTarget));
        showPeriod();
      } }, txt)));
      showPeriod();
      const d = s.discipline;
      clear(statsEl,
        h('section', { class: 'panel', style: 'margin-bottom:18px' }, h('div', { class: 'stat-strip six' },
          h('div', null, h('span', null, 'Closed trades'), h('b', null, String(o.totalTrades))),
          h('div', null, h('span', null, 'Win rate'), h('b', null, o.winRate === null ? '—' : `${o.winRate}%`)),
          h('div', null, h('span', null, 'Net P/L'), h('b', { class: o.netPnl > 0 ? 'pos' : o.netPnl < 0 ? 'neg' : '' }, fmtMoney(o.netPnl, ''))),
          h('div', null, h('span', null, 'Profit factor'), h('b', null, o.profitFactor === null ? '—' : String(o.profitFactor))),
          h('div', null, h('span', null, 'Average win / loss'), h('b', null, `${o.avgWin === null ? '—' : o.avgWin} / ${o.avgLoss === null ? '—' : o.avgLoss}`)),
          h('div', null, h('span', null, 'Max drawdown'), h('b', null, fmtMoney(-o.maxDrawdown, '').replace('+', ''))))),
        h('div', { class: 'journal-grid' },
          h('div', null, tabs, periodBox),
          h('div', { class: 'journal-side' },
            h('section', { class: 'panel panel-pad' },
              h('div', { class: 'panel-head' }, h('h3', null, 'Discipline')),
              d.recorded
                ? h('div', null,
                    h('p', null, h('b', { style: 'font-size:22px' }, `${d.followedPlanPct}%`), h('span', { class: 'muted' }, ` of ${d.recorded} recorded trades followed the plan`)),
                    h('p', { class: 'muted', style: 'margin-top:6px;font-size:14px' }, `Followed plan: ${fmtMoney(d.followedPlanStats, '')}. Broke plan: ${fmtMoney(d.brokePlanStats, '')}.`),
                    d.topMistakes.length ? h('ul', { class: 'blist', style: 'margin-top:10px' }, d.topMistakes.map((m) => h('li', null, `${label(m.key)} (${m.count})`))) : null)
                : h('p', { class: 'muted' }, 'Answer "Did you follow your plan?" on your trades to track discipline.')),
            statTable('By instrument', s.byInstrument, (k) => k),
            statTable('By session', s.bySession),
            statTable('By timeframe', s.byTimeframe, (k) => k),
            statTable('By strategy', s.byStrategy, (k) => k))));
    } catch (err) {
      clear(statsEl, errorBlock(err.message, loadStats));
    }
  };

  function renderFilters(instruments, strategies) {
    const sel = (key, options, placeholder) => {
      const s = h('select', { class: 'input input-sm', onchange: () => { state.filters[key] = s.value; refresh(); } },
        h('option', { value: '' }, placeholder), options.map(([v, t]) => h('option', { value: v, selected: state.filters[key] === v }, t)));
      return s;
    };
    const date = (key, title) => {
      const i = h('input', { class: 'input input-sm', type: 'date', value: state.filters[key] || '', title, onchange: () => { state.filters[key] = i.value; refresh(); } });
      return i;
    };
    clear(filterBar,
      sel('instrument', instruments.map((i) => [i, i]), 'All instruments'),
      sel('result', [['win', 'Winning trades'], ['loss', 'Losing trades']], 'Wins and losses'),
      sel('status', [['closed', 'Closed'], ['open', 'Open']], 'Open and closed'),
      sel('source', [['screenshot', 'From MT5 screenshots'], ['broker', 'From Exness (live)'], ['manual', 'Added by me']], 'All sources'),
      strategies.length ? sel('strategy', strategies.map((s) => [s, s]), 'All strategies') : null,
      date('from', 'From date'), date('to', 'To date'));
  }

  function refresh() {
    loadList();
    loadStats();
  }

  try {
    state.opts = await api.get('/api/journal/options');
  } catch (err) {
    return clear(root, errorBlock(err.message, () => render(root, ctx)));
  }

  const exportLink = h('a', { class: 'btn btn-ghost btn-sm', href: '#', onclick: (e) => { e.preventDefault(); location.href = `/api/journal/export?${qs()}`; } }, 'Export CSV');
  clear(root,
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, 'Trading journal'), h('p', { class: 'lede' }, 'Every trade, your reasons, emotions and lessons. Exness trades are added automatically when your account is connected.')),
      h('div', { class: 'form-actions' }, exportLink, h('button', { class: 'btn btn-primary btn-sm', onclick: () => openForm(null, { ...state.opts, strategies: state.strategies || [] }, refresh) }, '+ Add trade'))),
    coachPanel(),
    statsEl,
    h('section', { class: 'panel panel-pad' }, h('div', { class: 'panel-head' }, h('h2', null, 'Trades')), filterBar, listEl));
  refresh();
}
