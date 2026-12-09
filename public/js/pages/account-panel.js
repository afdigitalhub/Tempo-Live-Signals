import { api } from '../api.js';
import { h, clear, icon, toast, fmtPrice, timeAgo, upgradeCard } from '../ui.js';
import { mountBroker } from './broker-panel.js';

const ACCEPT = ['image/png', 'image/jpeg', 'image/webp'];
const money = (v, cur) => (v === null || v === undefined ? '—' : `${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${cur ? ` ${cur}` : ''}`);
const signed = (v, cur) => {
  if (v === null || v === undefined) return '—';
  const x = Number(v);
  return `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${cur ? ` ${cur}` : ''}`;
};

async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    if (scale === 1 && ACCEPT.includes(file.type) && file.size < 700 * 1024) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    // WebP: sharp numbers at a smaller size, so screenshots upload faster on mobile data.
    const webp = await new Promise((res) => c.toBlob(res, 'image/webp', 0.92));
    if (webp && webp.type === 'image/webp') return webp;
    return await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92));
  } catch {
    return file;
  }
}

// Shows what was read from every screenshot, lets the trader fix any number, then saves them all together.
function confirmSheet(snaps, onSaved) {
  const edits = []; // [{ id, inputs: { 'account.balance': input, ... } }]
  const numField = (store, group, key, label, value) => {
    const i = h('input', { class: 'input', type: 'number', step: 'any', inputmode: 'decimal', value: value === null || value === undefined ? '' : String(value) });
    store[`${group}.${key}`] = i;
    return h('label', { class: 'field' }, h('span', null, label), i);
  };
  const screenName = { trade: 'Trade screen', history: 'History screen', other: 'Not an MT5 screen' };
  const usable = snaps.filter((s) => s.data.screen !== 'other');

  const sections = snaps.map((snap, idx) => {
    const d = snap.data;
    const store = {};
    edits.push({ id: snap.id, inputs: store, usable: d.screen !== 'other' });
    const isTrade = d.screen === 'trade';
    const list = isTrade ? d.positions : d.closedTrades;
    const showAccount = isTrade && (d.account.balance !== null || d.account.equity !== null);
    const showSummary = d.screen === 'history' && (d.summary.deposit !== null || d.summary.withdrawal !== null || d.summary.balance !== null);
    return h('section', { class: 'sync-item' },
      h('div', { class: 'sync-item-head' },
        snap.imageUrl ? h('img', { src: snap.imageUrl, alt: '', class: 'sync-thumb' }) : null,
        h('div', null, h('b', null, `Screenshot ${idx + 1}`), h('div', { class: d.screen === 'other' ? 'neg' : 'muted' }, screenName[d.screen]))),
      d.screen === 'other' ? h('p', { class: 'muted' }, d.note || 'This will be skipped.') : null,
      d.warnings.length && d.screen !== 'other' ? h('div', { class: 'alert alert-info' }, d.warnings.join(' ')) : null,
      showAccount ? [
        h('div', { class: 'form-row' }, numField(store, 'account', 'balance', 'Balance', d.account.balance), numField(store, 'account', 'equity', 'Equity', d.account.equity)),
        h('div', { class: 'form-row' }, numField(store, 'account', 'freeMargin', 'Free margin', d.account.freeMargin), numField(store, 'account', 'marginLevel', 'Margin level (%)', d.account.marginLevel)),
      ] : null,
      showSummary ? [
        h('div', { class: 'form-row' }, numField(store, 'summary', 'deposit', 'Total deposits', d.summary.deposit), numField(store, 'summary', 'withdrawal', 'Total withdrawals', d.summary.withdrawal)),
        h('div', { class: 'form-row' }, numField(store, 'summary', 'profit', 'Trading profit', d.summary.profit), numField(store, 'summary', 'balance', 'Balance', d.summary.balance)),
      ] : null,
      list.length
        ? h('div', { class: 'rows' }, list.map((t) => h('div', { class: 'row' },
            h('span', { class: `decision ${t.side}` }, t.side),
            h('span', { class: 'grow' }, h('span', { class: 'title' }, `${t.symbol}${t.volume ? ` · ${t.volume} lot` : ''}`),
              h('span', { class: 'meta' }, `${isTrade ? 'Running' : 'Closed'} · ${t.openPrice ? fmtPrice(t.openPrice) : '—'} → ${fmtPrice(isTrade ? t.currentPrice : t.closePrice) || '—'}`)),
            h('b', { class: t.profit > 0 ? 'pos' : t.profit < 0 ? 'neg' : '' }, signed(t.profit, '')))))
        : (d.screen !== 'other' ? h('p', { class: 'muted' }, isTrade ? 'No running trades on this screenshot.' : 'No closed trades on this screenshot.') : null));
  });

  const counts = { trades: snaps.reduce((n, s) => n + (s.data.screen === 'history' ? s.data.closedTrades.length : 0), 0) };
  const save = h('button', { class: 'btn btn-primary', type: 'button', disabled: !usable.length }, usable.length > 1 ? `Save all ${usable.length} to my dashboard` : 'Save to my dashboard');
  const discard = h('button', { class: 'btn btn-ghost', type: 'button' }, 'Discard');
  const sheet = h('div', { class: 'form' },
    h('div', { class: 'sheet-head' }, h('h2', null, snaps.length > 1 ? `Check your ${snaps.length} screenshots` : 'Check your account'), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => close() }, icon('x'))),
    h('p', { class: 'muted' }, usable.length
      ? `Here is what TEMPOFX read. Correct any number that is wrong, then save.${counts.trades ? ` ${counts.trades} closed trade${counts.trades === 1 ? '' : 's'} will go into your journal (duplicates are skipped).` : ''}`
      : 'None of these look like the MT5 Trade or History screen. Please upload those screens.'),
    sections,
    h('div', { class: 'form-actions sheet-actions' }, save, discard));

  const backdrop = h('div', { class: 'sheet-backdrop modal' }, h('div', { class: 'sheet wide' }, h('div', { class: 'grip' }), sheet));
  document.body.append(backdrop);
  document.body.style.overflow = 'hidden';
  function close() {
    backdrop.remove();
    document.body.style.overflow = '';
  }
  discard.addEventListener('click', async () => {
    await Promise.all(snaps.map((s) => api.del(`/api/account-sync/${s.id}`).catch(() => {})));
    close();
  });
  save.addEventListener('click', async () => {
    save.disabled = true;
    const items = edits.filter((e) => e.usable).map((e) => {
      const item = { id: e.id, account: {}, summary: {} };
      for (const [k, i] of Object.entries(e.inputs)) {
        const [g, f] = k.split('.');
        item[g][f] = i.value === '' ? null : Number(i.value);
      }
      return item;
    });
    try {
      const r = await api.post('/api/account-sync/confirm-batch', { items });
      await Promise.all(edits.filter((e) => !e.usable).map((e) => api.del(`/api/account-sync/${e.id}`).catch(() => {})));
      toast(r.imported ? `Saved. ${r.imported} closed trade${r.imported === 1 ? '' : 's'} added to your journal.` : 'Saved to your dashboard.', 'ok');
      close();
      onSaved();
    } catch (err) {
      toast(err.message, 'error');
      save.disabled = false;
    }
  });
}

const MAX_FILES = 5;
// The MT5 dashboard is part of Pro and Pro Max. Free members see what it does and how to unlock it.
let locked = false;

function uploadButton(onDone, label = 'Update from MT5 screenshots', cls = 'btn btn-primary') {
  if (locked) return h('a', { class: cls.replace('btn-primary', 'btn-gold'), href: '/plans', 'data-link': true }, icon('crown'), 'Unlock with Pro');
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/*', multiple: true, hidden: true });
  const text = h('span', null, label);
  const btn = h('button', { class: cls, type: 'button', onclick: () => input.click() }, icon('upload'), text);
  input.addEventListener('change', async () => {
    let files = [...input.files];
    input.value = '';
    if (!files.length) return;
    if (files.length > MAX_FILES) {
      toast(`Up to ${MAX_FILES} screenshots at a time. The first ${MAX_FILES} will be read.`);
      files = files.slice(0, MAX_FILES);
    }
    btn.disabled = true;
    const snaps = [];
    const failed = [];
    let done = 0;
    const show = () => { text.textContent = files.length > 1 ? `Reading ${Math.min(done + 1, files.length)} of ${files.length}…` : 'Reading your screenshot…'; };
    show();
    // Two at a time: fast, without overloading the reading engine.
    const queue = files.map((f, i) => ({ f, i }));
    const results = new Array(files.length);
    const worker = async () => {
      while (queue.length) {
        const { f, i } = queue.shift();
        try {
          const blob = await shrink(f);
          results[i] = (await api.upload('/api/account-sync', blob)).snapshot;
        } catch (err) {
          failed.push(`Screenshot ${i + 1}: ${err.message}`);
        }
        done += 1;
        show();
      }
    };
    await Promise.all([worker(), worker()]);
    results.forEach((r) => r && snaps.push(r));
    btn.disabled = false;
    text.textContent = label;
    if (failed.length) toast(failed.join(' '), 'error');
    if (snaps.length) confirmSheet(snaps, onDone);
  });
  return h('span', null, btn, input);
}

function emptyCard(onDone) {
  return h('section', { class: 'panel panel-pad span-12 sync-empty' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Your Exness account')),
    h('p', { class: 'muted' }, locked
      ? 'See your real balance, running trades, deposits and withdrawals here, read straight from your MT5 screenshots. Included in Pro and Pro Max.'
      : 'Show your real balance, running trades, deposits and withdrawals here. It takes one screenshot.'),
    h('ol', { class: 'sync-steps' },
      h('li', null, h('b', null, 'Balance and running trades: '), 'in the MT5 app tap ', h('b', null, 'Trade'), ' and take a screenshot.'),
      h('li', null, h('b', null, 'Closed trades, deposits, withdrawals: '), 'tap ', h('b', null, 'History'), ' and take screenshots (scroll for more trades).'),
      h('li', null, 'Tap the button below and choose ', h('b', null, 'up to 5 screenshots'), ' at once.')),
    h('div', { style: 'margin-top:16px' }, locked
      ? upgradeCard('MT5 dashboard is a Pro feature', 'Upgrade to read your Exness account from screenshots, up to 5 at once.', 'Unlock with Pro')
      : uploadButton(onDone)));
}

function accountView(latest, onDone) {
  const t = latest.trade && latest.trade.data;
  const hs = latest.history && latest.history.data;
  const cur = (t && t.account.currency) || (hs && hs.account.currency) || 'USD';
  const open = t ? t.positions.reduce((s, p) => s + (p.profit || 0), 0) : null;
  const at = latest.trade ? latest.trade.createdAt : latest.history.createdAt;
  const login = (t && t.account.login) || (hs && hs.account.login);
  const nodes = [
    h('section', { class: 'panel broker-live span-12' },
      h('div', { class: 'broker-top' },
        h('div', null,
          h('div', { class: 'pnl-label' }, `Exness account${login ? ` ${login}` : ''}`),
          h('div', { class: 'pnl-value' }, t ? money(t.account.equity ?? t.account.balance, cur) : money(hs.summary.balance, cur)),
          h('div', { class: 'pnl-sub' }, t ? 'Equity (balance plus open trades)' : 'Balance')),
        h('div', { class: 'sync-meta' },
          h('span', { class: 'status-pill' }, h('span', { class: 'dot warn' }), `From your screenshot · ${timeAgo(at)}`),
          uploadButton(onDone, 'Update (up to 5)', 'btn btn-primary btn-sm'))),
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi' }, h('span', null, 'Balance'), h('b', null, t ? money(t.account.balance, cur) : money(hs.summary.balance, cur))),
        h('div', { class: 'kpi' }, h('span', null, 'Open trades P/L'), h('b', { class: open > 0 ? 'pos' : open < 0 ? 'neg' : '' }, t ? signed(open, cur) : '—')),
        h('div', { class: 'kpi' }, h('span', null, 'Free margin'), h('b', null, t ? money(t.account.freeMargin, cur) : '—')),
        h('div', { class: 'kpi' }, h('span', null, 'Margin level'), h('b', null, t && t.account.marginLevel ? `${Math.round(t.account.marginLevel)}%` : '—')),
        h('div', { class: 'kpi' }, h('span', null, 'Total deposited'), h('b', null, hs ? money(hs.summary.deposit, cur) : '—')),
        h('div', { class: 'kpi' }, h('span', null, 'Total withdrawn'), h('b', null, hs ? money(hs.summary.withdrawal, cur) : '—')))),
  ];
  if (t) {
    nodes.push(h('section', { class: 'panel panel-pad span-12' },
      h('div', { class: 'panel-head' }, h('h2', null, `Running trades (${t.positions.length})`), h('span', { class: 'muted' }, `As of ${timeAgo(latest.trade.createdAt)}`)),
      t.positions.length
        ? h('div', { class: 'rows' }, t.positions.map((p) => h('div', { class: 'row position-row' },
            h('span', { class: `decision ${p.side}` }, p.side),
            h('span', { class: 'grow' },
              h('span', { class: 'title' }, `${p.symbol}${p.volume ? ` · ${p.volume} lot${p.volume === 1 ? '' : 's'}` : ''}`),
              h('span', { class: 'meta' }, `${p.openPrice ? fmtPrice(p.openPrice) : '—'} → ${p.currentPrice ? fmtPrice(p.currentPrice) : '—'}`),
              p.stopLoss || p.takeProfit ? h('span', { class: 'meta' }, `SL ${p.stopLoss ? fmtPrice(p.stopLoss) : 'none'} · TP ${p.takeProfit ? fmtPrice(p.takeProfit) : 'none'}`) : null),
            h('b', { class: `pl ${p.profit > 0 ? 'pos' : p.profit < 0 ? 'neg' : ''}` }, signed(p.profit, cur)))))
        : h('p', { class: 'empty-inline' }, h('b', null, 'No running trades'), 'on your last Trade screenshot.')));
  }
  if (!t || !hs) {
    nodes.push(h('section', { class: 'panel panel-pad span-12 sync-hint' },
      h('p', { class: 'muted' }, !t
        ? 'Upload a screenshot of the MT5 Trade screen to see your balance, equity and running trades.'
        : 'Upload a screenshot of the MT5 History screen to add your deposits, withdrawals and closed trades.')));
  }
  return nodes;
}

// The dashboard's account area: live MetaApi data if a live connection exists, otherwise the free screenshot sync.
export async function mountAccount(slot, { onChange, user } = {}) {
  locked = Boolean(user && !user.unlimited && user.plan === 'free');
  let info = null;
  try { info = await api.get('/api/broker'); } catch { /* not available */ }
  if (info && info.available && info.account && info.account.connectionStatus === 'CONNECTED') {
    return mountBroker(slot, { onChange });
  }
  const load = async () => {
    try {
      const latest = await api.get('/api/account-sync/latest');
      const done = () => { load(); if (onChange) onChange(); };
      if (!latest.trade && !latest.history) clear(slot, emptyCard(done));
      else clear(slot, ...accountView(latest, done));
    } catch (err) {
      clear(slot);
    }
  };
  await load();
  return () => {};
}
