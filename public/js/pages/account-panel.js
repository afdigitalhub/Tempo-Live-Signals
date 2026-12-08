import { api } from '../api.js';
import { h, clear, icon, toast, fmtPrice, timeAgo } from '../ui.js';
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
    if (scale === 1 && ACCEPT.includes(file.type) && file.size < 2 * 1024 * 1024) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92));
  } catch {
    return file;
  }
}

// Shows what was read, lets the trader fix any number, then saves.
function confirmSheet(snap, onSaved) {
  const d = snap.data;
  const cur = d.account.currency || '';
  const inputs = {};
  const numField = (group, key, label, value) => {
    const i = h('input', { class: 'input', type: 'number', step: 'any', inputmode: 'decimal', value: value === null || value === undefined ? '' : String(value) });
    inputs[`${group}.${key}`] = i;
    return h('label', { class: 'field' }, h('span', null, label), i);
  };
  const isTrade = d.screen === 'trade';
  const fields = isTrade
    ? [h('div', { class: 'form-row' }, numField('account', 'balance', 'Balance', d.account.balance), numField('account', 'equity', 'Equity', d.account.equity)),
       h('div', { class: 'form-row' }, numField('account', 'freeMargin', 'Free margin', d.account.freeMargin), numField('account', 'marginLevel', 'Margin level (%)', d.account.marginLevel))]
    : [h('div', { class: 'form-row' }, numField('summary', 'deposit', 'Total deposits', d.summary.deposit), numField('summary', 'withdrawal', 'Total withdrawals', d.summary.withdrawal)),
       h('div', { class: 'form-row' }, numField('summary', 'profit', 'Trading profit', d.summary.profit), numField('summary', 'balance', 'Balance', d.summary.balance))];

  const list = isTrade ? d.positions : d.closedTrades;
  const save = h('button', { class: 'btn btn-primary', type: 'button' }, 'Save to my dashboard');
  const discard = h('button', { class: 'btn btn-ghost', type: 'button' }, 'Discard');
  const sheet = h('div', { class: 'form' },
    h('div', { class: 'sheet-head' }, h('h2', null, isTrade ? 'Check your account' : 'Check your history'), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => close() }, icon('x'))),
    d.screen === 'other'
      ? h('div', { class: 'alert alert-error' }, d.note || 'This does not look like the MT5 Trade or History screen. Please upload one of those.')
      : h('p', { class: 'muted' }, 'Here is what TEMPOFX read from your screenshot. Correct any number that is wrong, then save.'),
    d.warnings.length ? h('div', { class: 'alert alert-info' }, d.warnings.join(' ')) : null,
    d.screen !== 'other' ? fields : null,
    list.length
      ? h('div', null,
          h('h3', { style: 'margin:6px 0 8px' }, isTrade ? `Running trades (${list.length})` : `Closed trades to add to your journal (${list.length})`),
          h('div', { class: 'rows' }, list.map((t) => h('div', { class: 'row' },
            h('span', { class: `decision ${t.side}` }, t.side),
            h('span', { class: 'grow' }, h('span', { class: 'title' }, `${t.symbol}${t.volume ? ` · ${t.volume} lot` : ''}`),
              h('span', { class: 'meta' }, `${t.openPrice ? fmtPrice(t.openPrice) : '—'} → ${fmtPrice(isTrade ? t.currentPrice : t.closePrice) || '—'}`)),
            h('b', { class: t.profit > 0 ? 'pos' : t.profit < 0 ? 'neg' : '' }, signed(t.profit, ''))))))
      : (isTrade ? h('p', { class: 'muted' }, 'No running trades on this screenshot.') : null),
    snap.imageUrl ? h('details', { class: 'help' }, h('summary', null, icon('image'), 'See your screenshot'), h('img', { src: snap.imageUrl, alt: 'Your MT5 screenshot', class: 'sync-shot' })) : null,
    h('div', { class: 'form-actions sheet-actions' }, d.screen !== 'other' ? save : null, discard));

  const backdrop = h('div', { class: 'sheet-backdrop modal' }, h('div', { class: 'sheet wide' }, h('div', { class: 'grip' }), sheet));
  document.body.append(backdrop);
  document.body.style.overflow = 'hidden';
  function close() {
    backdrop.remove();
    document.body.style.overflow = '';
  }
  discard.addEventListener('click', async () => {
    await api.del(`/api/account-sync/${snap.id}`).catch(() => {});
    close();
  });
  save.addEventListener('click', async () => {
    save.disabled = true;
    const body = { account: {}, summary: {} };
    for (const [k, i] of Object.entries(inputs)) {
      const [g, f] = k.split('.');
      body[g][f] = i.value === '' ? null : Number(i.value);
    }
    try {
      const r = await api.post(`/api/account-sync/${snap.id}/confirm`, body);
      toast(r.imported ? `Saved. ${r.imported} closed trade${r.imported === 1 ? '' : 's'} added to your journal.` : 'Saved to your dashboard.', 'ok');
      close();
      onSaved();
    } catch (err) {
      toast(err.message, 'error');
      save.disabled = false;
    }
  });
}

function uploadButton(onDone, label = 'Update from MT5 screenshot', cls = 'btn btn-primary') {
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/*', hidden: true });
  const btn = h('button', { class: cls, type: 'button', onclick: () => input.click() }, icon('upload'), label);
  input.addEventListener('change', async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    btn.disabled = true;
    const old = btn.lastChild.textContent;
    btn.lastChild.textContent = 'Reading your screenshot…';
    try {
      const blob = await shrink(f);
      const r = await api.upload('/api/account-sync', blob);
      confirmSheet(r.snapshot, onDone);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.lastChild.textContent = old;
    }
  });
  return h('span', null, btn, input);
}

function emptyCard(onDone) {
  return h('section', { class: 'panel panel-pad span-12 sync-empty' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Your Exness account')),
    h('p', { class: 'muted' }, 'Show your real balance, running trades, deposits and withdrawals here. It is free and takes one screenshot.'),
    h('ol', { class: 'sync-steps' },
      h('li', null, h('b', null, 'Balance and running trades: '), 'in the MT5 app tap ', h('b', null, 'Trade'), ', take a screenshot, upload it here.'),
      h('li', null, h('b', null, 'Closed trades, deposits, withdrawals: '), 'tap ', h('b', null, 'History'), ', take a screenshot, upload it here.')),
    h('div', { style: 'margin-top:16px' }, uploadButton(onDone)));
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
          uploadButton(onDone, 'Update', 'btn btn-primary btn-sm'))),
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
export async function mountAccount(slot, { onChange } = {}) {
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
