import { api } from '../api.js';
import { h, clear, icon, verifiedBadge, founderBadge, planBadge, presenceAvatar, activityLabel, toast, timeAgo, dateTime, loading, errorBlock } from '../ui.js';

const cedis = (n, currency = 'GHS') => new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(n);
const PLAN_NAMES = { pro: 'Pro', promax: 'Pro Max', verify: 'Blue check' };
const PERIOD_NAMES = { week: '1 week', month: '1 month', quarter: '3 months', once: 'one-time' };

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
          h('div', null, h('span', null, 'Paying members'), h('b', null, String(c.proActive + c.proMaxActive)), h('small', { class: 'muted' }, `${c.proActive} Pro, ${c.proMaxActive} Pro Max`)),
          h('div', { class: 'cc-money' }, h('span', null, 'Revenue this month'), h('b', null, cedis(c.revenueMonth))),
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
            svc('Payments', s.payments.configured, s.payments.configured
              ? `Paystack connected${s.payments.live ? '' : ' in TEST mode (no real money)'}. Plans and the blue check switch on automatically.`
              : 'Paystack is not connected yet. Add the secret key on Render to open payments.'),
            svc('WhatsApp assistant bot', s.whatsappBot && s.whatsappBot.configured, s.whatsappBot && s.whatsappBot.configured
              ? 'Connected. Everyone who messages the TEMPOFX WhatsApp number gets an answer at any time.'
              : 'Not connected yet. Finish the Meta WhatsApp setup and add its keys on Render.'),
            svc('Telegram assistant bot', s.telegramBot && s.telegramBot.configured, s.telegramBot && s.telegramBot.configured
              ? 'Connected. Everyone who messages the bot gets an answer at any time.'
              : 'Not connected yet. Create the bot with @BotFather and add its token on Render.'),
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
  const filters = [['all', 'All'], ['online', 'Online now'], ['paid', 'Paid plans'], ['verified', 'Verified'], ['unverified', 'Not verified'], ['suspended', 'Suspended']];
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

  // Community reports: posts or replies members flagged. Remove them, or keep them if they are fine.
  const reportsBox = h('div', { class: 'cc-requests' });
  help.after(reportsBox);
  const REASON = { scam: 'Scam or fake promise', spam: 'Spam', abuse: 'Rude or abusive', other: 'Something else' };
  async function loadReports() {
    try {
      const { reports } = await api.get('/api/admin/community/reports');
      if (!reports.length) return clear(reportsBox);
      clear(reportsBox, h('section', { class: 'panel panel-pad cc-req-panel' },
        h('div', { class: 'panel-head' }, h('h2', null, `Community reports (${reports.length})`), h('span', { class: 'muted' }, 'Remove anything that breaks the rules')),
        h('div', { class: 'cc-list' }, reports.map((r) => h('article', { class: 'cc-member cc-req' },
          h('span', { class: 'upgrade-icon' }, icon('flag')),
          h('div', { class: 'cc-who' },
            h('b', null, `${r.kind === 'post' ? 'Post' : 'Reply'} by ${r.authorName}`),
            h('p', { class: 'cc-report-text' }, r.body.length > 220 ? `${r.body.slice(0, 220)}…` : r.body),
            h('div', { class: 'cc-meta' }, h('span', null, `${r.reports} report${r.reports === 1 ? '' : 's'}: ${r.reasons.map((x) => REASON[x] || x).join(', ')}`), h('span', null, timeAgo(r.createdAt)))),
          h('div', { class: 'cc-actions' },
            h('a', { class: 'btn btn-ghost btn-sm', href: `/community/${r.threadId}`, 'data-link': true }, 'Open'),
            h('button', { class: 'btn btn-danger btn-sm', type: 'button', onclick: async (e) => {
              e.currentTarget.disabled = true;
              try { await api.del(r.kind === 'post' ? `/api/community/posts/${r.id}` : `/api/community/comments/${r.id}`); toast('Removed', 'ok'); } catch (err) { toast(err.message, 'error'); }
              loadReports();
            } }, 'Remove'),
            h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async (e) => {
              e.currentTarget.disabled = true;
              try { await api.post('/api/admin/community/reports/dismiss', { kind: r.kind, id: r.id }); toast('Kept', 'ok'); } catch (err) { toast(err.message, 'error'); }
              loadReports();
            } }, 'Keep')))))));
    } catch (err) {
      clear(reportsBox, errorBlock(err.message, loadReports));
    }
  }
  loadReports();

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
      if (me.isFounder && u.role !== 'admin') {
        const pick = h('select', { class: 'input input-sm cc-plan-pick', 'aria-label': `Plan for ${u.displayName}` },
          h('option', { value: '' }, 'Give plan'),
          ['pro', 'promax'].flatMap((p) => ['week', 'month', 'quarter'].map((d) => h('option', { value: `${p}:${d}` }, `${PLAN_NAMES[p]}, ${PERIOD_NAMES[d]}`))),
          u.plan !== 'free' ? h('option', { value: 'free:' }, 'End plan now') : null);
        pick.addEventListener('change', async () => {
          if (!pick.value) return;
          const [plan, period] = pick.value.split(':');
          pick.disabled = true;
          try {
            await api.post(`/api/admin/users/${u.id}/plan`, plan === 'free' ? { plan } : { plan, period });
            toast(plan === 'free' ? `${u.displayName} is back on Free` : `${u.displayName} now has ${PLAN_NAMES[plan]}`, 'ok');
          } catch (err) { toast(err.message, 'error'); }
          load();
        });
        actions.append(pick);
      }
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
        h('b', null, u.displayName, u.isVerified || u.hasBlueCheck ? verifiedBadge() : null),
        h('small', null, u.email),
        h('div', { class: 'cc-meta' }, role,
          u.plan && u.plan !== 'free' ? h('span', { class: 'cc-plan' }, planBadge({ plan: u.plan }), `until ${new Date(u.planUntil).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`) : null,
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

// Money: every payment made through Paystack. Plans switch on by themselves; this is the record.
async function money(el) {
  clear(el, loading());
  let status = 'success';
  const chips = h('div', { class: 'chips cc-filters', role: 'group', 'aria-label': 'Show' });
  const list = h('div', { class: 'cc-list' });
  const head = h('div');
  const load = async () => {
    clear(list, loading());
    try {
      const [o, r] = await Promise.all([api.get('/api/admin/overview'), api.get(`/api/admin/payments?status=${status}`)]);
      const c = o.counts;
      clear(head,
        r.ready ? null : h('div', { class: 'alert alert-info' }, h('b', null, 'Paystack is not live yet. '), 'Members pay you by Mobile Money on the Plans page and you approve them above. When Paystack is live, payments switch plans on by themselves.'),
        r.ready && !r.live ? h('div', { class: 'alert alert-info' }, h('b', null, 'Test mode. '), 'Paystack is connected with a test key, so no real money moves. Switch to the live key to start earning.') : null,
        h('section', { class: 'panel', style: 'margin-bottom:18px' },
          h('div', { class: 'stat-strip cc-stats' },
            h('div', { class: 'cc-money' }, h('span', null, 'This month'), h('b', null, cedis(c.revenueMonth))),
            h('div', null, h('span', null, 'All time'), h('b', null, cedis(c.revenueTotal))),
            h('div', null, h('span', null, 'Pro now'), h('b', null, String(c.proActive))),
            h('div', null, h('span', null, 'Pro Max now'), h('b', null, String(c.proMaxActive))))));
      if (!r.payments.length) {
        clear(list, h('p', { class: 'empty-inline' }, status === 'success' ? 'No payments yet. They appear here the moment a member pays.' : 'Nothing here.'));
        return;
      }
      clear(list, r.payments.map((p) => h('article', { class: 'cc-member cc-pay' },
        presenceAvatar(p.user, false),
        h('div', { class: 'cc-who' },
          h('b', null, p.user.displayName),
          h('small', null, p.user.email),
          h('div', { class: 'cc-paid' },
            h('span', null, h('em', null, 'Bought'), `${PLAN_NAMES[p.plan]}${p.period !== 'once' ? `, ${PERIOD_NAMES[p.period]}` : ''}`),
            h('span', null, h('em', null, 'Paid with'), p.channel === 'mobile_money' ? 'Mobile money' : p.channel === 'card' ? 'Card' : p.channel || 'Not finished'),
            h('span', null, h('em', null, 'When'), dateTime(p.paidAt || p.createdAt)),
            p.planUntil ? h('span', null, h('em', null, 'Plan until'), new Date(p.planUntil).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })) : null,
            h('span', null, h('em', null, 'Reference'), p.reference))),
        h('div', { class: 'cc-pay-amount' },
          h('b', null, cedis(p.amount, p.currency)),
          h('span', { class: `pay-status ${p.status}` }, { success: 'Paid', pending: 'Waiting', failed: 'Failed', abandoned: 'Not finished' }[p.status])))));
    } catch (err) {
      clear(list, errorBlock(err.message, load));
    }
  };
  [['success', 'Paid'], ['pending', 'Waiting'], ['failed', 'Failed'], ['all', 'All']].forEach(([k, label]) => chips.append(h('button', {
    type: 'button', class: `chip ${k === status ? 'on' : ''}`,
    onclick: (e) => { status = k; chips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === e.currentTarget)); load(); },
  }, label)));
  const refBox = h('div');
  // Mobile Money payments waiting for the founder: check the MoMo account, then approve.
  const momoQueue = h('div', { class: 'cc-requests' });
  const loadMomo = async () => {
    try {
      const { requests: rs } = await api.get('/api/admin/momo');
      if (!rs.length) return clear(momoQueue);
      clear(momoQueue, h('section', { class: 'panel panel-pad cc-req-panel', style: 'margin-bottom:18px' },
        h('div', { class: 'panel-head' }, h('h2', null, `Mobile Money to confirm (${rs.length})`), h('span', { class: 'muted' }, 'Check your MoMo for this Transaction ID and amount, then approve')),
        h('div', { class: 'cc-list' }, rs.map((r) => {
          const decide = (decision) => async (e) => {
            let note = '';
            if (decision === 'decline') {
              note = window.prompt('Reason shown to the member (optional)', 'We could not find this payment on Mobile Money.') ?? null;
              if (note === null) return;
            } else if (!window.confirm(`Did you receive ${cedis(r.amount, r.currency)} from ${r.payerName} (${r.payerNumber}), Transaction ID ${r.momoRef}?`)) return;
            e.currentTarget.disabled = true;
            try {
              await api.post(`/api/admin/momo/${r.id}`, { decision, note });
              toast(decision === 'approve' ? `${r.user.displayName} is now on ${PLAN_NAMES[r.plan]}` : 'Payment declined', 'ok');
            } catch (err) { toast(err.message, 'error'); }
            loadMomo();
            load();
          };
          return h('article', { class: 'cc-member cc-pay' },
            presenceAvatar(r.user, false),
            h('div', { class: 'cc-who' },
              h('b', null, r.user.displayName),
              h('small', null, r.user.email),
              h('div', { class: 'cc-paid' },
                h('span', null, h('em', null, 'Wants'), `${PLAN_NAMES[r.plan]}, ${PERIOD_NAMES[r.period]}`),
                h('span', null, h('em', null, 'Transaction ID'), r.momoRef),
                h('span', null, h('em', null, 'Paid from'), `${r.payerName}, ${r.payerNumber}`),
                h('span', null, h('em', null, 'Sent'), dateTime(r.createdAt)))),
            h('div', { class: 'cc-pay-amount' },
              h('b', null, cedis(r.amount, r.currency)),
              h('div', { class: 'form-actions', style: 'margin-top:8px' },
                h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: decide('approve') }, 'Approve'),
                h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: decide('decline') }, 'Decline'))));
        }))));
    } catch (err) { clear(momoQueue, errorBlock(err.message, loadMomo)); }
  };
  clear(el, momoQueue, head, h('section', { class: 'panel panel-pad' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Payments'), h('span', { class: 'muted' }, 'Paystack payments and confirmed Mobile Money payments')),
    chips, list), refBox);
  load();
  loadMomo();
  api.get('/api/admin/referrals').then((r) => {
    clear(refBox, h('section', { class: 'panel panel-pad', style: 'margin-top:18px' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Top inviters'), h('span', { class: 'muted' }, `${r.totals.joined} joined through invites, ${r.totals.paid} upgraded`)),
      r.top.length
        ? h('div', { class: 'rows' }, r.top.map((t) => h('div', { class: 'row' },
            h('span', { class: 'grow' }, h('span', { class: 'title' }, t.name), h('span', { class: 'meta' }, t.email)),
            h('span', { class: 'meta' }, `${t.joined} joined`), h('b', null, `${t.paid} upgraded`))))
        : h('p', { class: 'empty-inline' }, h('b', null, 'No invites yet'), 'Members find their link under Invite friends. Each friend who upgrades gives the inviter 7 free days.')));
  }).catch(() => {});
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

// The public About page, edited by the founder.
async function aboutEditor(me) {
  const box = h('section', { class: 'panel panel-pad', style: 'max-width:640px;margin-top:18px' }, loading(''));
  try {
    const { about: a } = await api.get('/api/public/about');
    const field = (label, key, opts = {}) => {
      const input = opts.area
        ? h('textarea', { class: 'input', rows: opts.rows || 4, maxlength: opts.max, disabled: !me.isFounder }, a[key] || '')
        : h('input', { class: 'input', maxlength: opts.max, value: a[key] || '', placeholder: opts.placeholder || '', disabled: !me.isFounder });
      input.dataset.key = key;
      return h('label', { class: 'field' }, h('span', null, label), input, opts.help ? h('small', null, opts.help) : null);
    };
    const fields = h('div', { class: 'form' },
      field('Your name', 'name', { max: 60 }),
      field('Title', 'title', { max: 120 }),
      field('What you do', 'roles', { max: 200, help: 'Separate with commas. Each one shows as a tag.' }),
      field('Location', 'location', { max: 60 }),
      field('Headline', 'headline', { max: 120 }),
      field('Your story', 'story', { area: true, rows: 10, max: 3000, help: 'Leave an empty line between paragraphs.' }),
      field('Mission', 'mission', { area: true, rows: 3, max: 400 }),
      field('WhatsApp number', 'whatsapp', { max: 20, placeholder: '233 59 765 2414', help: 'With country code. Leave empty to hide the button.' }),
      field('Telegram link', 'telegram', { max: 120, placeholder: 'https://t.me/yourchannel' }),
      field('Instagram link', 'instagram', { max: 120, placeholder: 'https://instagram.com/yourname' }),
      field('TikTok link', 'tiktok', { max: 120, placeholder: 'https://tiktok.com/@yourname' }));
    const save = h('button', { class: 'btn btn-primary', type: 'button', disabled: !me.isFounder, onclick: async () => {
      const body = {};
      fields.querySelectorAll('[data-key]').forEach((i) => { body[i.dataset.key] = i.value; });
      save.disabled = true;
      try { await api.put('/api/admin/about', body); toast('About page updated', 'ok'); } catch (err) { toast(err.message, 'error'); }
      save.disabled = false;
    } }, 'Save About page');
    clear(box,
      h('div', { class: 'panel-head' }, h('h2', null, 'About page'), h('a', { class: 'btn btn-ghost btn-sm', href: '/about', 'data-link': true }, 'View page')),
      h('p', { class: 'muted', style: 'margin:0 0 12px' }, 'Anyone can read this page, even before signing up. Your photo is your profile photo; change it on your Account page.'),
      fields,
      me.isFounder ? h('div', { class: 'form-actions' }, save) : null);
  } catch (err) {
    clear(box, errorBlock(err.message));
  }
  return box;
}

async function settings(el, me) {
  clear(el, loading());
  try {
    const { config } = await api.get('/api/admin/config');
    const open = h('input', { type: 'checkbox', checked: config.registrations_open === true, disabled: !me.isFounder });
    const pp = config.plan_prices || { pro: {}, promax: {} };
    const priceIn = (p, k) => h('input', { class: 'input', type: 'number', min: 1, max: 100000, inputmode: 'numeric', value: (pp[p] || {})[k] || '', disabled: !me.isFounder, dataset: { plan: p, period: k } });
    const priceInputs = ['pro', 'promax'].flatMap((p) => ['week', 'month', 'quarter'].map((k) => priceIn(p, k)));
    const priceGrid = h('div', { class: 'price-grid' },
      h('span'), h('b', null, '1 week'), h('b', null, '1 month'), h('b', null, '3 months'),
      h('b', null, 'Pro'), priceInputs.slice(0, 3),
      h('b', null, 'Pro Max'), priceInputs.slice(3));
    const pu = config.plan_prices_usd || { pro: { week: 5, month: 15, quarter: 40 }, promax: { week: 10, month: 30, quarter: 80 } };
    const usdIn = (p, k) => h('input', { class: 'input', type: 'number', min: 1, max: 10000, inputmode: 'numeric', value: (pu[p] || {})[k] || '', disabled: !me.isFounder, dataset: { plan: p, period: k } });
    const usdInputs = ['pro', 'promax'].flatMap((p) => ['week', 'month', 'quarter'].map((k) => usdIn(p, k)));
    const usdGrid = h('div', { class: 'price-grid' },
      h('span'), h('b', null, '1 week'), h('b', null, '1 month'), h('b', null, '3 months'),
      h('b', null, 'Pro'), usdInputs.slice(0, 3),
      h('b', null, 'Pro Max'), usdInputs.slice(3));
    const rate = h('input', { class: 'input', type: 'number', min: 2, max: 99, step: '0.01', inputmode: 'decimal', value: config.usd_ghs_rate ?? 11.5, disabled: !me.isFounder, style: 'max-width:160px' });
    const ann = h('input', { class: 'input', maxlength: 240, value: config.announcement || '', placeholder: 'Shown on every member dashboard. Leave empty for none.', disabled: !me.isFounder });
    const payNum = h('input', { class: 'input', type: 'tel', inputmode: 'tel', value: config.verification_pay_number || '', placeholder: '024 123 4567', disabled: !me.isFounder, style: 'max-width:260px' });
    const payName = h('input', { class: 'input', maxlength: 60, value: config.verification_pay_name || '', placeholder: 'Name on the mobile money account', disabled: !me.isFounder, style: 'max-width:340px' });
    const vprice = h('input', { class: 'input', type: 'number', min: 0, max: 10000, value: config.verification_price ?? 120, disabled: !me.isFounder, style: 'max-width:160px' });
    const vcur = h('select', { class: 'input', disabled: !me.isFounder, style: 'max-width:160px' },
      ['GHS', 'USD', 'EUR', 'GBP', 'NGN', 'KES', 'ZAR', 'XOF'].map((c) => h('option', { value: c, selected: c === (config.verification_currency || 'GHS') }, c)));
    const save = h('button', { class: 'btn btn-primary', disabled: !me.isFounder, onclick: async () => {
      try {
        const plan_prices = { pro: {}, promax: {} };
        priceInputs.forEach((i) => { plan_prices[i.dataset.plan][i.dataset.period] = Number(i.value); });
        const plan_prices_usd = { pro: {}, promax: {} };
        usdInputs.forEach((i) => { plan_prices_usd[i.dataset.plan][i.dataset.period] = Number(i.value); });
        await api.put('/api/admin/config', { registrations_open: open.checked, plan_prices, plan_prices_usd, usd_ghs_rate: Number(rate.value), announcement: ann.value, verification_pay_number: payNum.value, verification_pay_name: payName.value, verification_price: Number(vprice.value), verification_currency: vcur.value });
        toast('Settings saved', 'ok');
      } catch (err) { toast(err.message, 'error'); }
    } }, 'Save settings');
    clear(el, h('section', { class: 'panel panel-pad', style: 'max-width:640px' },
      h('div', { class: 'form' },
        h('label', { class: 'switch' }, open, h('span', null, h('b', null, 'Allow new registrations'), h('br'), h('small', { class: 'muted' }, 'When off, only existing members can sign in.'))),
        h('h3', { class: 'cc-set-title' }, 'Plan prices (GH₵)'),
        priceGrid,
        h('small', { class: 'muted' }, 'Free: 5 trial analyses. Pro: 15 a day. Pro Max: 40 a day. You and your admins are unlimited. New prices show on the Plans page at once.'),
        h('h3', { class: 'cc-set-title' }, 'Plan prices for members outside Ghana (US$)'),
        usdGrid,
        h('label', { class: 'field' }, h('span', null, 'Cedis for 1 US dollar'), rate, h('small', null, 'Card payments are charged in cedis: a $15 plan is charged as $15 × this rate. Update it when the dollar rate changes.')),
        h('label', { class: 'field' }, h('span', null, 'Announcement'), ann),
        h('h3', { class: 'cc-set-title' }, 'Verification'),
        h('label', { class: 'field' }, h('span', null, 'Mobile money number for manual verification'), payNum, h('small', null, 'Only used while Paystack is not connected. With Paystack, members pay the price below online and are verified automatically.')),
        h('label', { class: 'field' }, h('span', null, 'Name on that account'), payName),
        h('div', { class: 'form-row' },
          h('label', { class: 'field' }, h('span', null, 'Verification price'), vprice),
          h('label', { class: 'field' }, h('span', null, 'Currency'), vcur)),
        me.isFounder ? h('div', { class: 'form-actions' }, save) : h('p', { class: 'muted' }, 'Only the founder can change these settings.'))));
    el.append(await aboutEditor(me));
  } catch (err) {
    clear(el, errorBlock(err.message, () => settings(el, me)));
  }
}

// Founder: send a notification to members' phones and computers.
async function notifications(el, me) {
  clear(el, loading());
  let d;
  try {
    d = await api.get('/api/admin/push');
  } catch (err) {
    return clear(el, errorBlock(err.message, () => notifications(el, me)));
  }
  const stat = (n, label) => h('div', null, h('b', { class: 'num' }, String(n)), h('small', { class: 'muted' }, label));
  const title = h('input', { class: 'input', maxlength: 60, placeholder: 'Gold setup forming now', disabled: !me.isFounder });
  const msg = h('textarea', { class: 'input', maxlength: 180, rows: 3, placeholder: 'London is open. Check the app for today\'s XAUUSD plan.', disabled: !me.isFounder });
  const count = h('small', { class: 'muted' }, '0 / 180');
  msg.addEventListener('input', () => { count.textContent = `${msg.value.length} / 180`; });
  const aud = h('select', { class: 'input', style: 'max-width:280px', disabled: !me.isFounder },
    h('option', { value: 'all' }, 'Everyone with notifications on'),
    h('option', { value: 'paid' }, 'Pro and Pro Max only'),
    h('option', { value: 'free' }, 'Free members only'));
  const open = h('select', { class: 'input', style: 'max-width:280px', disabled: !me.isFounder },
    [['/dashboard', 'Dashboard'], ['/analyse', 'Analyse'], ['/plans', 'Plans'], ['/community', 'Community'], ['/academy', 'Academy'], ['/markets', 'Markets']].map(([v, l]) => h('option', { value: v }, l)));
  const send = h('button', { class: 'btn btn-primary', type: 'button', disabled: !me.isFounder || !d.enabled }, icon('bell'), 'Send notification');
  send.addEventListener('click', async () => {
    if (!confirm(`Send "${title.value.trim()}" to ${aud.options[aud.selectedIndex].text.toLowerCase()}?`)) return;
    send.disabled = true;
    try {
      const r = await api.post('/api/admin/push/broadcast', { title: title.value, body: msg.value, audience: aud.value, url: open.value });
      toast(`Sent to ${r.sent} of ${r.devices} devices`, 'ok');
      notifications(el, me);
    } catch (err) {
      toast(err.message, 'error');
      send.disabled = false;
    }
  });
  clear(el,
    h('section', { class: 'panel panel-pad', style: 'max-width:640px' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Send a notification')),
      !d.enabled ? h('p', { class: 'muted' }, 'Notifications are being switched on for the app.') : null,
      h('div', { class: 'stat-strip', style: 'margin-bottom:16px;grid-template-columns:repeat(3,minmax(0,1fr))' }, stat(d.members, 'members with notifications on'), stat(d.paid, 'of them on Pro or Pro Max'), stat(d.devices, 'devices')),
      h('div', { class: 'form' },
        h('label', { class: 'field' }, h('span', null, 'Title'), title),
        h('label', { class: 'field' }, h('span', null, 'Message'), msg, count),
        h('div', { class: 'form-row' }, h('label', { class: 'field' }, h('span', null, 'Send to'), aud), h('label', { class: 'field' }, h('span', null, 'Opens'), open)),
        me.isFounder ? h('div', { class: 'form-actions' }, send) : h('p', { class: 'muted' }, 'Only the founder can send notifications.'),
        h('small', { class: 'muted' }, 'Up to 6 a day. Use it for news that matters, so members keep notifications on.'))),
    d.recent.length ? h('section', { class: 'panel panel-pad', style: 'max-width:640px;margin-top:18px' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Recently sent')),
      h('div', { style: 'display:grid;gap:12px' }, d.recent.map((r) => h('div', null,
        h('b', null, r.title), h('p', { class: 'muted', style: 'margin:2px 0' }, r.body),
        h('small', { class: 'muted' }, `${timeAgo(r.at)}, delivered to ${r.sent} of ${r.devices} devices`))))) : null);
}

// News Shield: the founder and admins add high-impact news. Signals on the markets it moves say WAIT around it.
async function newsAdmin(el, me) {
  clear(el, loading());
  let d;
  try {
    d = await api.get('/api/admin/news');
  } catch (err) {
    return clear(el, errorBlock(err.message, () => newsAdmin(el, me)));
  }
  const fmt = (x) => new Date(x).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const title = h('input', { class: 'input', maxlength: 80, placeholder: 'US jobs report (NFP)' });
  const cur = h('select', { class: 'input' }, d.currencies.map((c) => h('option', { value: c }, c === 'ALL' ? 'All markets' : c)));
  const impact = h('select', { class: 'input' }, h('option', { value: 'high' }, 'High impact'), h('option', { value: 'medium' }, 'Medium impact'));
  const when = h('input', { class: 'input', type: 'datetime-local' });
  const before = h('input', { class: 'input', type: 'number', min: 0, max: 240, value: 60 });
  const after = h('input', { class: 'input', type: 'number', min: 0, max: 240, value: 60 });
  impact.addEventListener('change', () => { before.value = impact.value === 'high' ? 60 : 30; after.value = impact.value === 'high' ? 60 : 30; });
  const add = h('button', { class: 'btn btn-primary', type: 'button' }, icon('shield'), 'Add to News Shield');
  add.addEventListener('click', async () => {
    if (!when.value) return toast('Choose the date and time (your local time).', 'error');
    add.disabled = true;
    try {
      await api.post('/api/admin/news', { title: title.value, currency: cur.value, impact: impact.value, at: new Date(when.value).toISOString(), beforeMin: Number(before.value), afterMin: Number(after.value) });
      toast('Added to the News Shield', 'ok');
      newsAdmin(el, me);
    } catch (err) {
      toast(err.message, 'error');
      add.disabled = false;
    }
  });
  const rows = d.events.map((e) => h('div', { class: 'news-admin-row' },
    h('span', { class: `news-impact ${e.impact}` }, e.impact === 'high' ? 'High' : 'Medium'),
    h('div', { class: 'grow' }, h('b', null, e.title), h('small', { class: 'muted' }, `${e.currency}: ${fmt(e.at)}. Shield ${new Date(e.shieldFrom).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} to ${new Date(e.shieldUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${e.active ? ', on now' : ''}`)),
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => {
      if (!confirm(`Remove "${e.title}" on ${fmt(e.at)}?`)) return;
      try { await api.del(`/api/admin/news/${e.id}`); toast('Removed', 'ok'); newsAdmin(el, me); } catch (err) { toast(err.message, 'error'); }
    } }, 'Remove')));
  clear(el,
    h('section', { class: 'panel panel-pad', style: 'max-width:720px' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Add high-impact news')),
      h('p', { class: 'muted', style: 'margin-top:0' }, 'Add the big releases from your economic calendar (NFP, CPI, central bank decisions). Times are in your local time. Members get a warning 30 minutes before high-impact news.'),
      h('div', { class: 'form' },
        h('label', { class: 'field' }, h('span', null, 'Event'), title),
        h('div', { class: 'form-row' }, h('label', { class: 'field' }, h('span', null, 'Currency'), cur), h('label', { class: 'field' }, h('span', null, 'Impact'), impact)),
        h('label', { class: 'field' }, h('span', null, 'Date and time'), when),
        h('div', { class: 'form-row' }, h('label', { class: 'field' }, h('span', null, 'Shield starts (minutes before)'), before), h('label', { class: 'field' }, h('span', null, 'Shield ends (minutes after)'), after)),
        h('div', { class: 'form-actions' }, add))),
    h('section', { class: 'panel panel-pad', style: 'max-width:720px;margin-top:18px' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Scheduled news')),
      rows.length ? h('div', { style: 'display:grid;gap:10px' }, rows) : h('p', { class: 'muted' }, 'No news scheduled.')));
}

export function render(root, ctx) {
  const me = ctx.user;
  const body = h('div');
  const tabs = [['members', 'Members'], ['money', 'Payments'], ['overview', 'Overview'], ['notify', 'Notifications'], ['news', 'News Shield'], ['audit', 'Audit log'], ['settings', 'Settings']];
  const bar = h('div', { class: 'tabs', role: 'tablist' });
  const show = (key) => {
    bar.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.key === key));
    ({ overview, members, money, notify: notifications, news: newsAdmin, audit: auditLog, settings })[key](body, me);
  };
  tabs.forEach(([k, label]) => bar.append(h('button', { class: 'tab', role: 'tab', dataset: { key: k }, onclick: () => show(k) }, label)));
  clear(root,
    h('div', { class: 'page-head' }, h('div', null,
      h('div', { class: 'hello' }, h('h1', null, 'Command centre'), me.isFounder ? founderBadge() : null),
      h('p', { class: 'lede' }, 'Everyone on TEMPOFX, who is online, verification, platform health and settings. Only you and your admins can see this page. Every action is recorded in the audit log.'))),
    bar, body);
  show(new URLSearchParams(location.search).get('tab') === 'momo' ? 'money' : 'members');
  // A red count on Payments when Mobile Money payments are waiting.
  api.get('/api/admin/overview').then((o) => {
    const n = o.counts.pendingMomo;
    const tab = bar.querySelector('[data-key="money"]');
    if (n && tab) tab.append(h('span', { class: 'tab-count' }, String(n)));
  }).catch(() => {});
}
