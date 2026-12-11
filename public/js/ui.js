// Small DOM helpers. User data is always inserted as text, never as HTML.

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v; // set through CSSOM so the strict security policy allows it
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

// Static, trusted icon markup only.
const ICONS = {
  analyse: '<path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2"/><path d="M7 14l3-3 2 2 5-5"/>',
  chart: '<path d="M7 4v3M7 17v3M17 4v5M17 19v1"/><rect x="5" y="7" width="4" height="10" rx="1"/><rect x="15" y="9" width="4" height="10" rx="1"/>',
  dashboard: '<rect x="4" y="4" width="7" height="8" rx="1.5"/><rect x="13" y="4" width="7" height="5" rx="1.5"/><rect x="13" y="11" width="7" height="9" rx="1.5"/><rect x="4" y="14" width="7" height="6" rx="1.5"/>',
  journal: '<path d="M6 4h11a1 1 0 0 1 1 1v15H7a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1z"/><path d="M5 18a2 2 0 0 1 2-2h11M9 8h6M9 11h4"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/><path d="M8 14h2M14 14h2M8 17h2"/>',
  calc: '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8 7.5h8"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 15.5h.01M12 15.5h.01M15.5 15.5h.01"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  chat: '<path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="M8.5 10h7M8.5 13h4.5"/>',
  send: '<path d="M4.5 12L20 4.5 15.5 20l-3.2-6.3z"/><path d="M12.3 13.7L20 4.5"/>',
  academy: '<path d="M3 9l9-4 9 4-9 4z"/><path d="M7 11v4.5c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V11"/><path d="M21 9v5"/>',
  account: '<circle cx="12" cy="9" r="3.5"/><path d="M5.5 19a6.5 6.5 0 0 1 13 0"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  upload: '<path d="M12 15V5M8 9l4-4 4 4"/><path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/>',
  up: '<path d="M4 17l6-6 4 4 6-7"/><path d="M15 8h5v5"/>',
  down: '<path d="M4 7l6 6 4-4 6 7"/><path d="M15 16h5v-5"/>',
  pause: '<rect x="7" y="5" width="3.5" height="14" rx="1"/><rect x="13.5" y="5" width="3.5" height="14" rx="1"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  logout: '<path d="M14 5h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-4M10 8l-4 4 4 4M6 12h10"/>',
  more: '<circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M20 16l-5-5-8 8"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
  edit: '<path d="M5 19h4L19 9l-4-4L5 15z"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  users: '<circle cx="9" cy="9" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="8.5" r="2.6"/><path d="M15.5 13.6A4.5 4.5 0 0 1 21 18"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  flag: '<path d="M6 21V4h10l-1.5 4L16 12H6"/>',
  pin: '<path d="M9 4h6l-1 5 3 3H7l3-3z"/><path d="M12 15v6"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  crown: '<path d="M4 8l4 3.5L12 5l4 6.5L20 8l-1.6 10H5.6z"/><path d="M6 21h12"/>',
  flame: '<path d="M12 3c.5 3-2.5 4.5-2.5 8a2.5 2.5 0 0 0 5 0c0-1-.3-1.8-.8-2.6 2.3 1.3 3.8 3.6 3.8 6.1A5.5 5.5 0 0 1 12 20a5.5 5.5 0 0 1-5.5-5.5C6.5 9 12 7.5 12 3z"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4z"/><path d="M8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M8.5 20h7M10 17h4"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
};

export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.innerHTML = `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  return span.firstElementChild;
}

export function verifiedBadge() {
  const span = document.createElement('span');
  span.innerHTML =
    '<svg class="verified" viewBox="0 0 24 24" role="img" aria-label="Verified"><path fill="#3B7BFF" d="M12 1.8l2.6 1.9 3.2-.1 1 3 2.6 1.9-1 3 1 3-2.6 1.9-1 3-3.2-.1L12 22.2l-2.6-1.9-3.2.1-1-3L2.6 15.5l1-3-1-3 2.6-1.9 1-3 3.2.1z"/><path d="M8 12.3l2.7 2.7L16.2 9.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return span.firstElementChild;
}

export function founderBadge() {
  return h('span', { class: 'badge-founder', title: 'Founder and CEO of TEMPOFX LIVE SIGNALS' }, icon('crown'), 'Founder & CEO');
}

// The member's plan as a small badge: Pro, Pro Max (gold) or nothing for Free.
export function planBadge(user) {
  if (!user || user.unlimited || !user.plan || user.plan === 'free') return null;
  return h('span', { class: `badge-plan ${user.plan}` }, icon('crown'), user.plan === 'promax' ? 'Pro Max' : 'Pro');
}

// A clear next step when something needs a paid plan.
export function upgradeCard(title, text, cta = 'See plans') {
  return h('div', { class: 'upgrade-card' },
    h('span', { class: 'upgrade-icon' }, icon('crown')),
    h('div', { class: 'grow' }, h('b', null, title), h('p', null, text)),
    h('a', { class: 'btn btn-gold btn-sm', href: '/plans', 'data-link': true }, cta));
}

export function nameWithBadge(user) {
  return [user.displayName, user.isVerified ? verifiedBadge() : null];
}

// A photo (or initials) with a green dot when the member is online now.
export function presenceAvatar(user, online, size = '') {
  return h('span', { class: `presence ${online ? 'on' : ''}` }, avatar(user, size), online ? h('i', { class: 'presence-dot', title: 'Online now', 'aria-label': 'Online now' }) : null);
}

export function avatar(user, size = '') {
  const cls = `avatar ${size} ${user.isFounder ? 'founder' : ''}`.trim();
  if (user.avatarUrl) return h('span', { class: cls }, h('img', { src: user.avatarUrl, alt: '' }));
  const initials = (user.displayName || '?').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return h('span', { class: cls, 'aria-hidden': 'true' }, initials);
}

let toastHost;
export function toast(message, kind = '') {
  if (!toastHost) {
    toastHost = h('div', { class: 'toast-host', role: 'status' });
    document.body.append(toastHost);
  }
  const t = h('div', { class: `toast ${kind}` }, message);
  toastHost.append(t);
  setTimeout(() => t.remove(), 4200);
}

export function fmtPrice(v, precision) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '';
  const n = Number(v);
  const p = Number.isInteger(precision) ? precision : n >= 1000 ? 2 : n >= 10 ? 3 : 5;
  return n.toLocaleString('en-US', { minimumFractionDigits: p, maximumFractionDigits: p });
}

export function fmtMoney(v, currency = 'USD') {
  if (v === null || v === undefined) return '';
  const n = Number(v);
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? '−' : n > 0 ? '+' : ''}${s} ${currency}`;
}

export function timeAgo(iso) {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// Full words for the community: "just now", "9 hours ago", "yesterday", "3 weeks ago".
export function timeAgoLong(iso) {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 45) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return m <= 1 ? '1 minute ago' : `${m} minutes ago`;
  const hrs = Math.floor(m / 60);
  if (hrs < 24) return hrs === 1 ? '1 hour ago' : `${hrs} hours ago`;
  const d = Math.floor(hrs / 24);
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d} days ago`;
  if (d < 30) return Math.floor(d / 7) === 1 ? '1 week ago' : `${Math.floor(d / 7)} weeks ago`;
  const dt = new Date(iso);
  return dt.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: dt.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

export function dateTime(iso) {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function loading(text = 'Loading') {
  return h('div', { class: 'loading-block' }, h('div', { class: 'spinner' }), h('span', null, text));
}

export function errorBlock(message, retry) {
  return h('div', { class: 'panel panel-pad' },
    h('div', { class: 'alert alert-error' }, message),
    retry ? h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn btn-ghost btn-sm', onclick: retry }, 'Try again')) : null);
}

// Form helper: shows field errors returned by the server.
export function field(label, input, hint) {
  const err = h('div', { class: 'field-error', hidden: true });
  const wrap = h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', null, hint) : null, err);
  wrap.setError = (msg) => {
    wrap.classList.toggle('has-error', Boolean(msg));
    err.hidden = !msg;
    err.textContent = msg || '';
  };
  return wrap;
}

export function showFieldErrors(fields, err) {
  const map = (err && err.details && err.details.fields) || {};
  for (const [k, f] of Object.entries(fields)) f.setError(map[k] || '');
}

export const ACTIVITY_LABELS = {
  'verification.requested': 'Asked to be verified',
  'auth.registered': 'Account created',
  'push.enabled': 'Turned on notifications',
  'admin.push_broadcast': 'Sent a notification to members',
  'auth.founder_registered': 'Founder account created',
  'auth.login': 'Signed in',
  'auth.login_failed': 'Failed sign-in attempt',
  'auth.account_locked': 'Account temporarily locked after failed sign-ins',
  'auth.password_reset': 'Password reset',
  'auth.reset_requested': 'Password reset requested',
  'auth.password_help_requested': 'Asked for password help',
  'account.password_changed': 'Password changed',
  'account.sessions_revoked': 'Signed out other devices',
  'profile.updated': 'Profile updated',
  'profile.avatar_updated': 'Profile photo updated',
  'analysis.started': 'Chart analysis started',
  'analysis.rerun': 'Chart analysis re-run',
  'analysis.deleted': 'Analysis deleted',
  'auth.founder_recognised': 'Recognised as founder',
  'account_sync.read': 'MT5 screenshot read',
  'account_sync.confirmed': 'Account updated from MT5 screenshots',
  'admin.config_updated': 'Settings updated',
  'admin.reset_link_created': 'Password reset link created',
  'admin.role_changed': 'Member role changed',
  'admin.user_suspended': 'Member suspended',
  'admin.user_reactivated': 'Member reactivated',
  'admin.user_verified': 'Member verified',
  'admin.user_unverified': 'Verification removed',
  'admin.verification_declined': 'Verification request declined',
  'broker.connected': 'Broker account connected',
  'broker.disconnected': 'Broker account disconnected',
  'journal.trade_added': 'Trade added to journal',
  'journal.trade_updated': 'Journal trade updated',
  'journal.trade_deleted': 'Journal trade deleted',
  'profile.blocked_fields': 'Profile change refused',
  'plan.checkout_started': 'Opened checkout',
  'plan.activated': 'Payment received, plan switched on',
  'admin.plan_changed': 'Member plan changed',
  'admin.about_updated': 'About page updated',
  'community.posted': 'Posted in the community',
  'community.post_deleted': 'Deleted a community post',
  'admin.community_post_removed': 'Community post removed',
  'admin.community_post_pinned': 'Community post pinned',
  'admin.community_post_unpinned': 'Community post unpinned',
};
// Any action without a label still reads as words, never as code.
export function activityLabel(action) {
  if (ACTIVITY_LABELS[action]) return ACTIVITY_LABELS[action];
  const words = String(action).replace(/[._]/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Good morning / Good afternoon / Good evening, by the member's own clock.
export function greeting(name) {
  const hr = new Date().getHours();
  const part = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const first = String(name || '').trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}
