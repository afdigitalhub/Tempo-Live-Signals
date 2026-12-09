import { api } from '../api.js';
import { h, clear, icon, verifiedBadge, founderBadge, presenceAvatar, activityLabel, toast, timeAgo, dateTime, loading, errorBlock } from '../ui.js';

function dot(ok) {
  return h('span', { class: `dot ${ok ? 'ok' : 'off'}` });
}

async function overview(el) {
  clear(el, loading());
  try {
    const o = await api.get('/api/admin/overview');
    const c = o.counts;
    const a7 = o.analysis7d;
    const s = o.health.services;
    const svc = (label, ok, text) => h('div', { class: 'service' }, dot(ok), h('div', null, h('b', null, label), h('p', null, text)));
    clear(el,
      h('section', { class: 'panel', style: 'margin-bottom:18px' },
        h('div', { class: 'stat-strip cc-stats' },
          h('div', null, h('span', null, 'Members'), h('b', null, String(c.users))),
          h('div', { class: 'cc-online' }, h('span', null, h('i', { class: 'presence-dot inline' }), 'Online now'), h('b', null, String(c.onlineNow))),
          h('div', null, h('span', null, 'Verified'), h('b', null, String(c.verified)), c.pendingVerifications ? h('small', { class: 'cc-pending' }, `${c.pendingVerifications} waiting`) : null),
          h('div', null, h('span', null, 'New this week'), h('b', null, String(c.newUsers7d))),
          h('div', null, h('span', null, 'Active in 24 hours'), h('b', null, String(c.active24h))),
          h('div', null, h('span', null, 'Analyses in 24 hours'), h('b', null, String(c.analyses24h))))),
      h('div', { class: 'dash' },
        h('section', { class: 'panel panel-pad span-6' },
          h('div', { class: 'panel-head' }, h('h2', null, 'Analysis engine, last 7 days')),
          h('div', { class: 'rows' },
            [['Completed', a7.completed], ['Needed a clearer image', a7.unclear], ['Failed', a7.failed], ['Running now', a7.processing],
             ['BUY / SELL / WAIT', `${a7.buy} / ${a7.sell} / ${a7.wait}`], ['Average time', a7.avg_ms ? `${(a7.avg_ms / 1000).toFixed(1)} s` : 'No data']]
              .map(([k, v]) => h('div', { class: 'row' }, h('span', { class: 'grow muted' }, k), h('b', null, String(v)))))),
        h('section', { class: 'panel panel-pad span-6' },
          h('div', { class: 'panel-head' }, h('h2', null, 'Service health'), h('span', { class: 'muted' }, `Version ${o.health.version}`)),
          h('div', { class: 'service-list' },
            svc('Database', o.health.database.ok, `Responding in ${o.health.database.latencyMs} ms. ${o.health.database.sizeMb} MB used.`),
            ...(!s.ai.configured
              ? [svc('AI analysis brain', false, 'No AI connected. Add a key on Render.')]
              : !o.health.engineCheck || !o.health.engineCheck.engines
                ? [svc('AI analysis brain', true, `Connected: ${s.ai.engines.join(', ')}. Start-up check still running.`)]
                : o.health.engineCheck.engines.map((e) => svc(e.label, e.ok, e.ok ? `Connected and working (${e.model}${e.ms ? `, recent answers in ${(e.ms / 1000).toFixed(1)} s` : ''}).${e.note ? ` ${e.note}.` : ''}` : `${e.reason}`))),
            svc('Live prices and news calendar', true, 'TradingView, free and live.'),
            svc('Password help', true, s.email.configured ? 'Reset links are emailed automatically.' : 'Requests appear under Members. Tap "Create reset link" and send it.'),
            svc('Server', true, `Up for ${Math.round(o.health.uptimeSeconds / 60)} minutes, using ${o.health.memoryMb} MB of memory.`)))));
  } catch (err) {
    clear(el, errorBlock(err.message, () => overview(el)));
  }
}

function seenText(u) {
  if (u.online) return 'Online now';
  if (u.seenAt) return `Seen ${timeAgo(u.seenAt)}`;
  return u.lastLoginAt ? `Signed in ${timeAgo(u.lastLoginAt)}` : 'Never signed in';
}

async function members(el, me) {
  const q = h('input', { class: 'input', placeholder: 'Search by name or email', type: 'search' });
  const filters = [['all', 'All'], ['online', 'Online now'], ['verified', 'Verified'], ['unverified', 'Not verified'], ['suspended', 'Suspended']];
  let filter = 'all';
  const chips = h('div', { class: 'chips cc-filters', role: 'group', 'aria-label': 'Show' });
  const list = h('div', { class: 'cc-list' }, loading());
  const foot = h('p', { class: 'faint cc-foot' });
  const linkBox = h('div', { hidden: true, class: 'alert alert-info cc-link' });
  const requests = h('div', { class: 'cc-requests' });
  clear(el, requests, h('section', { class: 'panel panel-pad' }, linkBox, h('div', { class: 'cc-tools' }, q, chips), list, foot));
  const fmt = (r) => new Intl.NumberFormat('en', { style: 'currency', currency: r.currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(r.amount);
  async function loadRequests() {
    try {
      const { requests: rs } = await api.get('/api/admin/verification-requests');
      if (!rs.length) return clear(requests);
      clear(requests, h('section', { class: 'panel panel-pad cc-req-panel' },
        h('div', { class: 'panel-head' }, h('h2', null, `Verification requests (${rs.length})`), h('span', { class: 'muted' }, 'Check the payment arrived, then approve')),
        h('div', { class: 'cc-list' }, rs.map((r) => {
          const decide = (decision) => async (e) => {
            let note = '';
            if (decision === 'decline') {
              note = window.prompt('Reason shown to the member (optional)', 'The payment could not be found.') ?? null;
              if (note === null) return;
            }
            e.currentTarget.disabled = true;
            try {
              await api.post(`/api/admin/verification-requests/${r.id}`, { decision, note });
              toast(decision === 'approve' ? `${r.user.displayName} now has the blue check` : 'Request declined', 'ok');
            } catch (err) { toast(err.message, 'error'); }
            loadRequests();

  // Password help: members who tapped "Forgot password".
  const help = h('div', { class: 'cc-requests' });
  requests.after(help);
  async function loadHelp() {
    try {
      const { requests: rs } = await api.get('/api/admin/password-help');
      if (!rs.length) return clear(help);
      clear(help, h('section', { class: 'panel panel-pad cc-req-panel' },
        h('div', { class: 'panel-head' }, h('h2', null, `Password help (${rs.length})`), h('span', { class: 'muted' }, 'Members who forgot their password')),
        h('div', { class: 'cc-list' }, rs.map((r) => {
          const out = h('div', { class: 'cc-link-out' });
          const btn = h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: async () => {
            btn.disabled = true;
            try {
              const x = await api.post(`/api/admin/password-help/${r.id}/link`);
              const body = `Hello ${x.displayName},\n\nHere is your secure link to set a new TEMPOFX password. It works once, for ${x.minutes} minutes:\n\n${x.link}\n\nIf you did not ask for this, you can ignore this email.\n\nTEMPOFX`;
              clear(out,
                h('div', { class: 'copy-box' }, h('input', { class: 'input', value: x.link, readonly: true, onclick: (e) => e.target.select() }),
                  h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => navigator.clipboard.writeText(x.link).then(() => toast('Link copied', 'ok')) }, 'Copy')),
                h('a', { class: 'btn btn-primary btn-sm', href: `mailto:${x.email}?subject=${encodeURIComponent('Your TEMPOFX password reset link')}&body=${encodeURIComponent(body)}` }, 'Send by email'));
              btn.remove();
            } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
          } }, 'Create reset link');
          return h('article', { class: 'cc-member cc-req' },
            presenceAvatar(r.user, r.user.online),
            h('div', { class: 'cc-who' }, h('b', null, r.user.displayName), h('small', null, r.user.email), h('div', { class: 'cc-meta' }, h('span', null, `Asked ${timeAgo(r.createdAt)}`))),
            h('div', { class: 'cc-actions' }, btn, out));
        }))));
    } catch (err) {
      clear(help, errorBlock(err.message, loadHelp));
    }
  }
  loadHelp(); load();
          };
          return h('article', { class: 'cc-member cc-req' },
            presenceAvatar(r.user, r.user.online),
            h('div', { class: 'cc-who' },
              h('b', null, r.user.displayName),
              h('small', null, r.user.email),
              h('div', { class: 'cc-paid' },
                h('span', null, h('em', null, 'Amount'), fmt(r)),
                h('span', null, h('em', null, 'Paid by'), r.payerName),
                h('span', null, h('em', null, 'Transaction ID'), r.paymentRef),
                h('span', null, h('em', null, 'Sent'), timeAgo(r.createdAt)))),
            me.isFounder ? h('div', { class: 'cc-actions' },
              h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: decide('approve') }, verifiedBadge(), 'Approve'),
              h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: decide('decline') }, 'Decline')) : null);
        }))));
    } catch (err) {
      clear(requests, errorBlock(err.message, loadRequests));
    }
  }
  loadRequests();

  // Password help: members who tapped "Forgot password".
  const help = h('div', { class: 'cc-requests' });
  requests.after(help);
  async function loadHelp() {
    try {
      const { requests: rs } = await api.get('/api/admin/password-help');
      if (!rs.length) return clear(help);
      clear(help, h('section', { class: 'panel panel-pad cc-req-panel' },
        h('div', { class: 'panel-head' }, h('h2', null, `Password help (${rs.length})`), h('span', { class: 'muted' }, 'Members who forgot their password')),
        h('div', { class: 'cc-list' }, rs.map((r) => {
          const out = h('div', { class: 'cc-link-out' });
          const btn = h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: async () => {
            btn.disabled = true;
            try {
              const x = await api.post(`/api/admin/password-help/${r.id}/link`);
              const body = `Hello ${x.displayName},\n\nHere is your secure link to set a new TEMPOFX password. It works once, for ${x.minutes} minutes:\n\n${x.link}\n\nIf you did not ask for this, you can ignore this email.\n\nTEMPOFX`;
              clear(out,
                h('div', { class: 'copy-box' }, h('input', { class: 'input', value: x.link, readonly: true, onclick: (e) => e.target.select() }),
                  h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => navigator.clipboard.writeText(x.link).then(() => toast('Link copied', 'ok')) }, 'Copy')),
                h('a', { class: 'btn btn-primary btn-sm', href: `mailto:${x.email}?subject=${encodeURIComponent('Your TEMPOFX password reset link')}&body=${encodeURIComponent(body)}` }, 'Send by email'));
              btn.remove();
            } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
          } }, 'Create reset link');
          return h('article', { class: 'cc-member cc-req' },
            presenceAvatar(r.user, r.user.online),
            h('div', { class: 'cc-who' }, h('b', null, r.user.displayName), h('small', null, r.user.email), h('div', { class: 'cc-meta' }, h('span', null, `Asked ${timeAgo(r.createdAt)}`))),
            h('div', { class: 'cc-actions' }, btn, out));
        }))));
    } catch (err) {
      clear(help, errorBlock(err.message, loadHelp));
    }
  }
  loadHelp();

  const act = (label, cls, fn) => h('button', { class: `btn btn-sm ${cls}`, type: 'button', onclick: async (e) => {
    e.currentTarget.disabled = true;
    try { await fn(); } catch (err) { toast(err.message, 'error'); }
    load();
  } }, label);

  const card = (u) => {
    const isFounderRow = u.role === 'founder';
    const actions = h('div', { class: 'cc-actions' });
    if (!isFounderRow && u.id !== me.id) {
      if (me.isFounder) {
        actions.append(u.isVerified
          ? act('Remove check', 'btn-ghost', async () => { await api.post(`/api/admin/users/${u.id}/verify`, { verified: false }); toast(`${u.displayName} is no longer verified`, 'ok'); })
          : act('Verify', 'btn-primary cc-verify', async () => { await api.post(`/api/admin/users/${u.id}/verify`, { verified: true }); toast(`${u.displayName} now has the blue check`, 'ok'); }));
      }
      actions.append(
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => {
          try {
            const res = await api.post(`/api/admin/users/${u.id}/reset-link`);
            clear(linkBox,
              h('b', null, `Reset link for ${u.email}`), h('p', null, 'Send it privately (for example on WhatsApp). It works once, for 60 minutes.'),
              h('div', { class: 'copy-box' }, h('input', { class: 'input', value: res.link, readonly: true, onclick: (e) => e.target.select() }),
                h('button', { class: 'btn btn-primary btn-sm', onclick: () => navigator.clipboard.writeText(res.link).then(() => toast('Link copied', 'ok')) }, 'Copy')));
            linkBox.hidden = false;
            linkBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } catch (err) { toast(err.message, 'error'); }
        } }, 'Reset link'),
        act(u.status === 'active' ? 'Suspend' : 'Reactivate', u.status === 'active' ? 'btn-danger' : 'btn-ghost', async () => {
          await api.post(`/api/admin/users/${u.id}/status`, { status: u.status === 'active' ? 'suspended' : 'active' });
          toast(u.status === 'active' ? 'Member suspended' : 'Member reactivated', 'ok');
        }));
      if (me.isFounder) {
        actions.append(act(u.role === 'admin' ? 'Remove admin' : 'Make admin', 'btn-ghost', async () => {
          await api.post(`/api/admin/users/${u.id}/role`, { role: u.role === 'admin' ? 'user' : 'admin' });
          toast('Role updated', 'ok');
        }));
      }
    }
    const role = isFounderRow ? founderBadge()
      : h('span', { class: `badge-role ${u.status === 'suspended' ? 'suspended' : u.role}` }, u.status === 'suspended' ? 'Suspended' : u.role === 'admin' ? 'Admin' : 'Member');
    return h('article', { class: `cc-member ${u.online ? 'is-online' : ''}` },
      presenceAvatar(u, u.online),
      h('div', { class: 'cc-who' },
        h('b', null, u.displayName, u.isVerified ? verifiedBadge() : null),
        h('small', null, u.email),
        h('div', { class: 'cc-meta' }, role,
          h('span', { class: `cc-seen ${u.online ? 'on' : ''}` }, seenText(u)),
          h('span', { class: 'cc-joined' }, `Joined ${new Date(u.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`))),
      actions);
  };

  async function load() {
    try {
      const r = await api.get(`/api/admin/users?q=${encodeURIComponent(q.value)}&filter=${filter}`);
      if (!r.users.length) clear(list, h('p', { class: 'empty-inline' }, filter === 'online' ? 'Nobody else is online right now.' : 'No members match.'));
      else clear(list, r.users.map(card));
      foot.textContent = `${r.total} member${r.total === 1 ? '' : 's'}. Online means active in the last 3 minutes. Members' analyses, screenshots and journals stay private and are not shown here.`;
    } catch (err) {
      clear(list, errorBlock(err.message, load));
    }
  }
  filters.forEach(([k, label]) => chips.append(h('button', { type: 'button', class: `chip ${k === filter ? 'on' : ''}`, onclick: (e) => {
    filter = k;
    chips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === e.currentTarget));
    load();
  } }, label)));
  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 300); });
  load();
  // Keep online dots fresh while the Command Centre is open.
  const timer = setInterval(() => { if (document.body.contains(list)) load(); else clearInterval(timer); }, 30 * 1000);
}

async function auditLog(el) {
  clear(el, loading());
  try {
    const r = await api.get('/api/admin/audit');
    clear(el, h('section', { class: 'panel panel-pad' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Action'), h('th', null, 'By'), h('th', { class: 'hide-sm' }, 'IP address'))),
      h('tbody', null, r.entries.map((e) => h('tr', null,
        h('td', { class: 'muted' }, dateTime(e.at)),
        h('td', null, activityLabel(e.action)),
        h('td', null, e.actorName || e.actorEmail || 'System'),
        h('td', { class: 'hide-sm muted' }, e.ip || ''))))))));
  } catch (err) {
    clear(el, errorBlock(err.message, () => auditLog(el)));
  }
}

async function settings(el, me) {
  clear(el, loading());
  try {
    const { config } = await api.get('/api/admin/config');
    const open = h('input', { type: 'checkbox', checked: config.registrations_open === true, disabled: !me.isFounder });
    const limit = h('input', { class: 'input', type: 'number', min: 1, max: 500, value: config.daily_analysis_limit, disabled: !me.isFounder, style: 'max-width:160px' });
    const ann = h('input', { class: 'input', maxlength: 240, value: config.announcement || '', placeholder: 'Shown on every member dashboard. Leave empty for none.', disabled: !me.isFounder });
    const payNum = h('input', { class: 'input', type: 'tel', inputmode: 'tel', value: config.verification_pay_number || '', placeholder: '024 123 4567', disabled: !me.isFounder, style: 'max-width:260px' });
    const payName = h('input', { class: 'input', maxlength: 60, value: config.verification_pay_name || '', placeholder: 'Name on the mobile money account', disabled: !me.isFounder, style: 'max-width:340px' });
    const vprice = h('input', { class: 'input', type: 'number', min: 0, max: 10000, value: config.verification_price ?? 120, disabled: !me.isFounder, style: 'max-width:160px' });
    const vcur = h('select', { class: 'input', disabled: !me.isFounder, style: 'max-width:160px' },
      ['GHS', 'USD', 'EUR', 'GBP', 'NGN', 'KES', 'ZAR', 'XOF'].map((c) => h('option', { value: c, selected: c === (config.verification_currency || 'GHS') }, c)));
    const save = h('button', { class: 'btn btn-primary', disabled: !me.isFounder, onclick: async () => {
      try {
        await api.put('/api/admin/config', { registrations_open: open.checked, daily_analysis_limit: Number(limit.value), announcement: ann.value, verification_pay_number: payNum.value, verification_pay_name: payName.value, verification_price: Number(vprice.value), verification_currency: vcur.value });
        toast('Settings saved', 'ok');
      } catch (err) { toast(err.message, 'error'); }
    } }, 'Save settings');
    clear(el, h('section', { class: 'panel panel-pad', style: 'max-width:640px' },
      h('div', { class: 'form' },
        h('label', { class: 'switch' }, open, h('span', null, h('b', null, 'Allow new registrations'), h('br'), h('small', { class: 'muted' }, 'When off, only existing members can sign in.'))),
        h('label', { class: 'field' }, h('span', null, 'Analyses per member per 24 hours'), limit, h('small', null, 'Controls your AI costs. The founder account is unlimited.')),
        h('label', { class: 'field' }, h('span', null, 'Announcement'), ann),
        h('h3', { class: 'cc-set-title' }, 'Verification'),
        h('label', { class: 'field' }, h('span', null, 'Mobile money number that receives verification payments'), payNum, h('small', null, 'Shown to members on their Account page. Leave empty to keep verification closed.')),
        h('label', { class: 'field' }, h('span', null, 'Name on that account'), payName),
        h('div', { class: 'form-row' },
          h('label', { class: 'field' }, h('span', null, 'Verification price'), vprice),
          h('label', { class: 'field' }, h('span', null, 'Currency'), vcur)),
        me.isFounder ? h('div', { class: 'form-actions' }, save) : h('p', { class: 'muted' }, 'Only the founder can change these settings.'))));
  } catch (err) {
    clear(el, errorBlock(err.message, () => settings(el, me)));
  }
}

export function render(root, ctx) {
  const me = ctx.user;
  const body = h('div');
  const tabs = [['members', 'Members'], ['overview', 'Overview'], ['audit', 'Audit log'], ['settings', 'Settings']];
  const bar = h('div', { class: 'tabs', role: 'tablist' });
  const show = (key) => {
    bar.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.key === key));
    ({ overview, members, audit: auditLog, settings })[key](body, me);
  };
  tabs.forEach(([k, label]) => bar.append(h('button', { class: 'tab', role: 'tab', dataset: { key: k }, onclick: () => show(k) }, label)));
  clear(root,
    h('div', { class: 'page-head' }, h('div', null,
      h('div', { class: 'hello' }, h('h1', null, 'Command centre'), me.isFounder ? founderBadge() : null),
      h('p', { class: 'lede' }, 'Everyone on TEMPOFX, who is online, verification, platform health and settings. Only you and your admins can see this page. Every action is recorded in the audit log.'))),
    bar, body);
  show('members');
}
