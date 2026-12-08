import { api } from '../api.js';
import { h, clear, verifiedBadge, founderBadge, toast, timeAgo, dateTime, loading, errorBlock } from '../ui.js';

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
        h('div', { class: 'stat-strip' },
          h('div', null, h('span', null, 'Members'), h('b', null, String(c.users))),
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
                : o.health.engineCheck.engines.map((e) => svc(e.label, e.ok, e.ok ? `Connected and working (${e.model}${e.ms ? `, answered in ${(e.ms / 1000).toFixed(1)} s` : ''}).` : `Key added, but the check failed: ${e.reason}`))),
            svc('Market data', s.marketData.configured, s.marketData.configured ? `Connected (${s.marketData.provider}).` : 'Not connected yet. Needed for the live chart.'),
            svc('Password reset emails', s.email.configured, s.email.configured ? 'Connected.' : 'Not connected. Use "Reset link" on a member to help them.'),
            svc('Server', true, `Up for ${Math.round(o.health.uptimeSeconds / 60)} minutes, using ${o.health.memoryMb} MB of memory.`)))));
  } catch (err) {
    clear(el, errorBlock(err.message, () => overview(el)));
  }
}

async function members(el, me) {
  const q = h('input', { class: 'input', placeholder: 'Search by name or email', type: 'search', style: 'max-width:340px' });
  const list = h('div', null, loading());
  const linkBox = h('div', { hidden: true, class: 'alert alert-info', style: 'margin-bottom:14px' });
  clear(el, h('section', { class: 'panel panel-pad' }, linkBox, h('div', { style: 'margin-bottom:14px' }, q), list));

  const load = async () => {
    try {
      const r = await api.get(`/api/admin/users?q=${encodeURIComponent(q.value)}`);
      if (!r.users.length) return clear(list, h('p', { class: 'empty-inline' }, 'No members match this search.'));
      clear(list, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, h('th', null, 'Member'), h('th', null, 'Role'), h('th', { class: 'hide-sm' }, 'Joined'), h('th', { class: 'hide-sm' }, 'Last sign-in'), h('th', null, ''))),
        h('tbody', null, r.users.map((u) => {
          const actions = h('div', { style: 'display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap' });
          if (u.role !== 'founder' && u.id !== me.id) {
            actions.append(
              h('button', { class: 'btn btn-ghost btn-sm', onclick: async () => {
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
              h('button', { class: `btn btn-sm ${u.status === 'active' ? 'btn-danger' : 'btn-ghost'}`, onclick: async () => {
                try {
                  await api.post(`/api/admin/users/${u.id}/status`, { status: u.status === 'active' ? 'suspended' : 'active' });
                  toast(u.status === 'active' ? 'Member suspended' : 'Member reactivated', 'ok');
                  load();
                } catch (err) { toast(err.message, 'error'); }
              } }, u.status === 'active' ? 'Suspend' : 'Reactivate'));
            if (me.isFounder) {
              actions.append(h('button', { class: 'btn btn-ghost btn-sm', onclick: async () => {
                try {
                  await api.post(`/api/admin/users/${u.id}/role`, { role: u.role === 'admin' ? 'user' : 'admin' });
                  toast('Role updated', 'ok');
                  load();
                } catch (err) { toast(err.message, 'error'); }
              } }, u.role === 'admin' ? 'Remove admin' : 'Make admin'));
            }
          }
          return h('tr', null,
            h('td', { class: 'who' }, h('b', null, u.displayName, u.role === 'founder' && u.isVerified ? verifiedBadge() : null), h('small', null, u.email)),
            h('td', null, u.role === 'founder' ? founderBadge() : h('span', { class: `badge-role ${u.status === 'suspended' ? 'suspended' : u.role}` }, u.status === 'suspended' ? 'Suspended' : u.role === 'admin' ? 'Admin' : 'Member')),
            h('td', { class: 'hide-sm muted' }, new Date(u.createdAt).toLocaleDateString()),
            h('td', { class: 'hide-sm muted' }, u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'Never'),
            h('td', null, actions));
        })))),
        h('p', { class: 'faint', style: 'margin-top:12px;font-size:13px' }, `${r.total} member${r.total === 1 ? '' : 's'}. Members' analyses, screenshots and journals are private and are not shown here.`));
    } catch (err) {
      clear(list, errorBlock(err.message, load));
    }
  };
  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 300); });
  load();
}

async function auditLog(el) {
  clear(el, loading());
  try {
    const r = await api.get('/api/admin/audit');
    clear(el, h('section', { class: 'panel panel-pad' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Action'), h('th', null, 'By'), h('th', { class: 'hide-sm' }, 'IP address'))),
      h('tbody', null, r.entries.map((e) => h('tr', null,
        h('td', { class: 'muted' }, dateTime(e.at)),
        h('td', null, e.action),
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
    const brokerAll = h('input', { type: 'checkbox', checked: config.broker_access === 'all', disabled: !me.isFounder });
    const ann = h('input', { class: 'input', maxlength: 240, value: config.announcement || '', placeholder: 'Shown on every member dashboard. Leave empty for none.', disabled: !me.isFounder });
    const save = h('button', { class: 'btn btn-primary', disabled: !me.isFounder, onclick: async () => {
      try {
        await api.put('/api/admin/config', { registrations_open: open.checked, daily_analysis_limit: Number(limit.value), announcement: ann.value, broker_access: brokerAll.checked ? 'all' : 'founder' });
        toast('Settings saved', 'ok');
      } catch (err) { toast(err.message, 'error'); }
    } }, 'Save settings');
    clear(el, h('section', { class: 'panel panel-pad', style: 'max-width:640px' },
      h('div', { class: 'form' },
        h('label', { class: 'switch' }, open, h('span', null, h('b', null, 'Allow new registrations'), h('br'), h('small', { class: 'muted' }, 'When off, only existing members can sign in.'))),
        h('label', { class: 'switch' }, brokerAll, h('span', null, h('b', null, 'Members can connect their own MT5 account'), h('br'), h('small', { class: 'muted' }, 'Off: only you. Each connected account may cost on MetaApi beyond its free account.'))),
        h('label', { class: 'field' }, h('span', null, 'Analyses per member per 24 hours'), limit, h('small', null, 'Controls your AI costs. The founder account is unlimited.')),
        h('label', { class: 'field' }, h('span', null, 'Announcement'), ann),
        me.isFounder ? h('div', { class: 'form-actions' }, save) : h('p', { class: 'muted' }, 'Only the founder can change these settings.'))));
  } catch (err) {
    clear(el, errorBlock(err.message, () => settings(el, me)));
  }
}

export function render(root, ctx) {
  const me = ctx.user;
  const body = h('div');
  const tabs = [['overview', 'Overview'], ['members', 'Members'], ['audit', 'Audit log'], ['settings', 'Settings']];
  const bar = h('div', { class: 'tabs', role: 'tablist' });
  const show = (key) => {
    bar.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.key === key));
    ({ overview, members, audit: auditLog, settings })[key](body, me);
  };
  tabs.forEach(([k, label]) => bar.append(h('button', { class: 'tab', role: 'tab', dataset: { key: k }, onclick: () => show(k) }, label)));
  clear(root,
    h('div', { class: 'page-head' }, h('div', null,
      h('div', { class: 'hello' }, h('h1', null, me.isFounder ? 'Founder console' : 'Admin console'), me.isFounder ? founderBadge() : null),
      h('p', { class: 'lede' }, 'Members, platform health and settings. Every action here is recorded in the audit log.'))),
    bar, body);
  show('overview');
}
