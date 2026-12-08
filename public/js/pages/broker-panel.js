import { api } from '../api.js';
import { h, clear, icon, toast, field, showFieldErrors, fmtPrice, timeAgo, dateTime } from '../ui.js';

const money = (v, cur) => (v === null || v === undefined ? '—' : `${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur || ''}`.trim());
const signed = (v, cur) => {
  if (v === null || v === undefined) return '—';
  const n = Number(v);
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur || ''}`.trim();
};

function connectForm(onDone) {
  const login = h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'off', placeholder: 'e.g. 12345678' });
  const server = h('input', { class: 'input', autocomplete: 'off', placeholder: 'e.g. Exness-MT5Real8' });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'off' });
  const f = {
    login: field('MT5 account number', login),
    server: field('Server', server, 'Shown in MT5 next to your account, for example Exness-MT5Real8.'),
    investorPassword: field('Investor (read-only) password', pw, 'Not your trading password. TEMPOFX can only read your account, never trade.'),
  };
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Connect Exness account');
  const msg = h('div', { class: 'alert alert-error', hidden: true });
  const form = h('form', { class: 'form', novalidate: true }, msg, h('div', { class: 'form-row' }, f.login, f.server), f.investorPassword, h('div', { class: 'form-actions' }, btn));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    btn.textContent = 'Connecting, this can take up to a minute';
    msg.hidden = true;
    showFieldErrors(f, null);
    try {
      await api.post('/api/broker/connect', { login: login.value, server: server.value, investorPassword: pw.value });
      pw.value = '';
      toast('Exness account connected. Live data appears in a moment.', 'ok');
      onDone();
    } catch (err) {
      showFieldErrors(f, err);
      msg.textContent = err.message;
      msg.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Connect Exness account';
    }
  });
  return h('section', { class: 'panel panel-pad span-12 broker-connect' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Connect your Exness account')),
    h('p', { class: 'muted', style: 'margin-bottom:16px' }, 'See your real balance, equity, open trades, deposits and withdrawals here, live. Closed trades are added to your journal automatically.'),
    form,
    h('details', { class: 'help' },
      h('summary', null, icon('info'), 'How to get your investor password'),
      h('ol', null,
        h('li', null, 'Open the MT5 app and log in to your Exness account.'),
        h('li', null, 'Phone: Settings → tap your account → Change password → Change investor password. Laptop: right-click your account in Navigator → Change password → Investor.'),
        h('li', null, 'Set a new investor password and type it here. Your trading password stays private.'))));
}

function statusView(account, onDisconnect) {
  const waiting = !account.connectionStatus || account.connectionStatus !== 'CONNECTED';
  return h('section', { class: 'panel panel-pad span-12' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Exness account'), h('span', { class: 'status-pill' }, h('span', { class: `dot ${waiting ? 'warn' : 'ok'}` }), waiting ? 'Connecting' : 'Connected')),
    h('p', { class: 'muted' }, `Account ${account.login} on ${account.server}. ${waiting ? 'The first connection to Exness can take 1 to 3 minutes. This panel updates by itself.' : ''}`),
    account.lastError ? h('div', { class: 'alert alert-error', style: 'margin-top:12px' }, account.lastError) : null,
    onDisconnect ? h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn btn-ghost btn-sm', onclick: onDisconnect }, 'Disconnect')) : null);
}

function livePanel(data, summary) {
  const a = data.account;
  const cur = a.currency;
  const cash = summary && summary.cash;
  const floatCls = a.floating > 0 ? 'pos' : a.floating < 0 ? 'neg' : '';
  return [
    h('section', { class: 'panel broker-live span-12' },
      h('div', { class: 'broker-top' },
        h('div', null,
          h('div', { class: 'pnl-label' }, `Exness ${a.type === 'ACCOUNT_TRADE_MODE_DEMO' ? 'demo' : 'live'} account ${a.login}`),
          h('div', { class: 'pnl-value' }, money(a.equity, cur)),
          h('div', { class: 'pnl-sub' }, 'Equity (balance plus open trades)')),
        h('span', { class: 'status-pill live-pill' }, h('span', { class: 'dot ok' }), 'Live', h('span', { class: 'live-age', dataset: { at: data.updatedAt } }, ''))),
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi' }, h('span', null, 'Balance'), h('b', null, money(a.balance, cur))),
        h('div', { class: 'kpi' }, h('span', null, 'Open trades P/L'), h('b', { class: floatCls }, signed(a.floating, cur))),
        h('div', { class: 'kpi' }, h('span', null, 'Free margin'), h('b', null, money(a.freeMargin, cur))),
        h('div', { class: 'kpi' }, h('span', null, 'Margin level'), h('b', null, a.marginLevel ? `${Math.round(a.marginLevel)}%` : '—')),
        h('div', { class: 'kpi' }, h('span', null, 'Total deposited'), h('b', null, cash ? money(cash.deposits, cur) : '…')),
        h('div', { class: 'kpi' }, h('span', null, 'Total withdrawn'), h('b', null, cash ? money(cash.withdrawals, cur) : '…')))),
    h('section', { class: 'panel panel-pad span-12' },
      h('div', { class: 'panel-head' }, h('h2', null, `Running trades (${data.positions.length})`), h('span', { class: 'muted' }, 'Updates every 5 seconds')),
      data.positions.length
        ? h('div', { class: 'rows' }, data.positions.map((p) => h('div', { class: 'row position-row' },
            h('span', { class: `decision ${p.side}` }, p.side),
            h('span', { class: 'grow' },
              h('span', { class: 'title' }, `${p.symbol} · ${p.volume} lot${p.volume === 1 ? '' : 's'}`),
              h('span', { class: 'meta' }, `${fmtPrice(p.openPrice)} → ${fmtPrice(p.currentPrice)}`),
              h('span', { class: 'meta' }, `SL ${p.stopLoss ? fmtPrice(p.stopLoss) : 'none'} · TP ${p.takeProfit ? fmtPrice(p.takeProfit) : 'none'} · opened ${timeAgo(p.openedAt)}`)),
            h('b', { class: `pl ${p.profit > 0 ? 'pos' : p.profit < 0 ? 'neg' : ''}` }, signed(p.profit, cur)))))
        : h('p', { class: 'empty-inline' }, h('b', null, 'No running trades'), 'Trades you open in MT5 appear here within seconds.')),
    summary && summary.operations && summary.operations.length
      ? h('section', { class: 'panel panel-pad span-12' },
          h('div', { class: 'panel-head' }, h('h2', null, 'Deposits and withdrawals'), h('span', { class: 'muted' }, `Net ${signed(cash.net, cur)}`)),
          h('div', { class: 'rows' }, summary.operations.map((o) => h('div', { class: 'row' },
            h('span', { class: `decision ${o.kind === 'deposit' ? 'BUY' : 'SELL'}` }, o.kind === 'deposit' ? 'IN' : 'OUT'),
            h('span', { class: 'grow' }, h('span', { class: 'title' }, o.kind === 'deposit' ? 'Deposit' : 'Withdrawal'), h('span', { class: 'meta' }, dateTime(o.at))),
            h('b', { class: o.kind === 'deposit' ? 'pos' : 'neg' }, signed(o.kind === 'deposit' ? o.amount : -o.amount, cur))))))
      : null,
  ];
}

// Mounts the broker area into `slot` (a grid fragment) and keeps it live. Returns a cleanup function.
export async function mountBroker(slot, { onChange } = {}) {
  let timer = null;
  let ageTimer = null;
  let stopped = false;
  let summary = null;
  let summaryAt = 0;

  const tick = async () => {
    if (stopped) return;
    let info;
    try {
      info = await api.get('/api/broker');
    } catch {
      return;
    }
    if (!info.available) return clear(slot);
    if (!info.account) return clear(slot, connectForm(() => { tick(); if (onChange) onChange(); }));
    try {
      const live = await api.get('/api/broker/live');
      if (stopped) return;
      if (live.status !== 'live') {
        clear(slot, statusView(live.account || info.account));
      } else {
        const firstImportPending = summary && !summary.lastSyncAt;
        if (!summary || firstImportPending || Date.now() - summaryAt > 60_000) {
          const prevSync = summary && summary.lastSyncAt;
          summary = await api.get('/api/broker/summary').catch(() => summary);
          summaryAt = Date.now();
          // When a history import finishes, the rest of the dashboard (closed trades, stats) reloads too.
          if (summary && summary.lastSyncAt && summary.lastSyncAt !== prevSync && prevSync !== undefined && onChange) onChange();
        }
        clear(slot, ...livePanel(live, summary));
      }
    } catch (err) {
      clear(slot, statusView({ ...info.account, lastError: err.message }));
    }
    if (!stopped) timer = setTimeout(tick, document.hidden ? 20_000 : 5000);
  };
  ageTimer = setInterval(() => {
    const el = slot.querySelector('.live-age');
    if (el) el.textContent = ` · ${Math.max(0, Math.round((Date.now() - new Date(el.dataset.at).getTime()) / 1000))} s ago`;
  }, 1000);
  await tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
    clearInterval(ageTimer);
  };
}
