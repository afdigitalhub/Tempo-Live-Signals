import { api } from './api.js';
import { dailyCheckin } from './today.js';
import { getTheme, toggleTheme, onThemeChange } from './theme.js';
import { mountAssistant, unmountAssistant } from './assistant.js';
import { h, clear, icon, avatar, verifiedBadge, planBadge, loading, errorBlock } from './ui.js';

const NAV = [
  { key: 'analyse', path: '/analyse', label: 'Screenshot analysis', short: 'Analyse', icon: 'analyse' },
  { key: 'chart', path: '/markets', label: 'Markets', short: 'Markets', icon: 'chart' },
  { key: 'dashboard', path: '/dashboard', label: 'Dashboard', short: 'Dashboard', icon: 'dashboard' },
  { key: 'journal', path: '/journal', label: 'Journal', short: 'Journal', icon: 'journal' },
  { key: 'academy', path: '/academy', label: 'Academy', short: 'Academy', icon: 'academy' },
  { key: 'community', path: '/community', label: 'Community', short: 'Community', icon: 'users' },
];

const ROUTES = [
  { re: /^\/analyse\/([0-9a-f-]{36})$/, page: 'analyse', nav: 'analyse', title: 'Screenshot analysis', params: ['id'] },
  { re: /^\/analyse$/, page: 'analyse', nav: 'analyse', title: 'Screenshot analysis' },
  { re: /^\/(chart|markets)$/, page: 'chart', nav: 'chart', title: 'Markets' },
  { re: /^\/markets\/(calendar|calculator|sessions)$/, page: 'chart', nav: 'chart', title: 'Markets', params: ['tab'] },
  { re: /^\/dashboard$/, page: 'dashboard', nav: 'dashboard', title: 'Dashboard' },
  { re: /^\/journal$/, page: 'journal', nav: 'journal', title: 'Trading journal' },
  { re: /^\/academy$/, page: 'academy', nav: 'academy', title: 'Academy' },
  { re: /^\/academy\/([a-z0-9-]{2,60})$/, page: 'academy', nav: 'academy', title: 'Academy', params: ['lesson'] },
  { re: /^\/account$/, page: 'account', nav: 'account', title: 'Account' },
  { re: /^\/plans$/, page: 'plans', nav: 'plans', title: 'Plans' },
  { re: /^\/about$/, page: 'about', nav: 'about', title: 'About TEMPOFX' },
  { re: /^\/invite$/, page: 'invite', nav: 'invite', title: 'Invite friends' },
  { re: /^\/community$/, page: 'community', nav: 'community', title: 'Community' },
  { re: /^\/community\/([0-9a-f-]{36})$/, page: 'community', nav: 'community', title: 'Community', params: ['id'] },
  { re: /^\/messages$/, page: 'messages', nav: 'messages', title: 'Messages' },
  { re: /^\/messages\/([0-9a-f-]{36})$/, page: 'messages', nav: 'messages', title: 'Messages', params: ['id'] },
  { re: /^\/admin$/, page: 'admin', nav: 'admin', title: 'Command centre', admin: true },
];
const PUBLIC = {
  '/login': 'login',
  '/register': 'register',
  '/forgot-password': 'forgot',
  '/reset-password': 'reset',
};

const state = { user: null, services: null, cleanup: null, renderId: 0 };

// ---- Install as an app (Chrome on laptop and Android) ----
let installPrompt = null;
const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  document.querySelectorAll('[data-install]').forEach((b) => { b.hidden = false; });
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  document.querySelectorAll('[data-install]').forEach((b) => { b.hidden = true; });
});
export function installButton(cls = 'btn btn-ghost btn-sm') {
  const btn = h('button', { class: cls, type: 'button', 'data-install': true, hidden: !installPrompt || isInstalled(), onclick: async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => null);
    installPrompt = null;
    btn.hidden = true;
  } }, icon('upload'), 'Install app');
  return btn;
}
export { isInstalled };
const root = document.getElementById('app');

export function navigate(path, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  render();
}

function setUser(user) {
  state.user = user;
}

api.onUnauthorized = () => {
  if (state.user) {
    state.user = null;
    navigate('/login', { replace: true });
  }
};

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', () => render());

async function loadPage(name) {
  const mods = {
    login: () => import('./pages/auth.js'),
    legal: () => import('./pages/legal.js'),
    register: () => import('./pages/auth.js'),
    forgot: () => import('./pages/auth.js'),
    reset: () => import('./pages/auth.js'),
    analyse: () => import('./pages/analyse.js'),
    dashboard: () => import('./pages/dashboard.js'),
    chart: () => import('./pages/chart.js'),
    journal: () => import('./pages/journal.js'),
    academy: () => import('./pages/academy.js'),
    account: () => import('./pages/account.js'),
    plans: () => import('./pages/plans.js'),
    about: () => import('./pages/about.js'),
    invite: () => import('./pages/invite.js'),
    community: () => import('./pages/community.js'),
    messages: () => import('./pages/messages.js'),
    admin: () => import('./pages/admin.js'),
  };
  return mods[name]();
}

function sidebar(active) {
  const u = state.user;
  return h('aside', { class: 'sidebar' },
    h('a', { class: 'brand', href: '/analyse', 'data-link': true },
      h('img', { src: '/icons/mark.svg', alt: '' }),
      h('span', { class: 'brand-name' }, h('b', null, 'TEMPOFX'), h('small', null, 'Live signals'))),
    h('nav', { class: 'nav-group', 'aria-label': 'Main' },
      NAV.map((n) => h('a', { class: `nav-link ${active === n.key ? 'active' : ''}`, href: n.path, 'data-link': true, 'aria-current': active === n.key ? 'page' : null }, icon(n.icon), n.label)),
      h('a', { class: `nav-link nav-plans ${active === 'plans' ? 'active' : ''}`, href: '/plans', 'data-link': true }, icon('crown'), u.unlimited || u.plan !== 'free' ? 'My plan' : 'Upgrade'),
      h('a', { class: `nav-link ${active === 'messages' ? 'active' : ''}`, href: '/messages', 'data-link': true }, icon('chat'), 'Messages', h('span', { class: 'nav-count', 'data-unread': true, hidden: true })),
      h('a', { class: `nav-link ${active === 'invite' ? 'active' : ''}`, href: '/invite', 'data-link': true }, icon('heart'), 'Invite friends'),
      h('a', { class: 'nav-link nav-mentor', href: '/mentorship', 'data-link': true }, icon('academy'), 'Private mentorship'),
      h('a', { class: `nav-link ${active === 'about' ? 'active' : ''}`, href: '/about', 'data-link': true }, icon('info'), 'About TEMPOFX')),
    u.isAdmin
      ? h('nav', { class: 'nav-group', 'aria-label': 'Founder' },
          h('a', { class: `nav-link ${active === 'admin' ? 'active' : ''}`, href: '/admin', 'data-link': true }, icon('shield'), 'Command centre'))
      : null,
    h('div', { class: 'sidebar-foot' },
      h('div', { class: 'install-slot' }, installButton('btn btn-primary btn-sm btn-block')),
      h('a', { class: 'me-chip', href: '/account', 'data-link': true },
        avatar(u),
        h('span', { class: 'who' }, h('b', null, u.displayName, u.isVerified ? verifiedBadge() : null), h('small', null, u.isFounder ? 'Founder' : u.plan === 'promax' ? 'Pro Max member' : u.plan === 'pro' ? 'Pro member' : u.email)))));
}

function bottomNav(active) {
  const item = (n) => h('a', { class: `bn-item ${active === n.key ? 'active' : ''}`, href: n.path, 'data-link': true }, icon(n.icon), n.short);
  const byKey = Object.fromEntries(NAV.map((n) => [n.key, n]));
  return h('nav', { class: 'bottomnav', 'aria-label': 'Main' },
    item(byKey.dashboard),
    item(byKey.chart),
    h('a', { class: `bn-item bn-analyse ${active === 'analyse' ? 'active' : ''}`, href: '/analyse', 'data-link': true }, h('span', { class: 'fab' }, icon('analyse')), 'Analyse'),
    item(byKey.community),
    item(byKey.academy));
}

function themeButton() {
  const btn = h('button', { class: 'theme-btn', type: 'button' });
  const paint = () => {
    const light = getTheme() === 'light';
    btn.setAttribute('aria-label', light ? 'Switch to dark mode' : 'Switch to light mode');
    btn.title = btn.getAttribute('aria-label');
    btn.replaceChildren(icon(light ? 'moon' : 'sun'));
  };
  btn.addEventListener('click', () => { toggleTheme(); paint(); });
  const off = onThemeChange(() => (btn.isConnected ? paint() : off()));
  paint();
  return btn;
}

function servicePill() {
  const ai = state.services && state.services.ai;
  if (!ai) return null;
  return h('span', { class: 'status-pill', title: ai.configured ? 'Analysis engine connected' : 'Analysis engine not connected' },
    h('span', { class: `dot ${ai.configured ? 'ok' : 'off'}` }),
    h('span', { class: 'label' }, ai.configured ? 'Engine online' : 'Engine offline'));
}

async function render() {
  const renderId = ++state.renderId;
  if (state.cleanup) {
    try { state.cleanup(); } catch { /* ignore */ }
    state.cleanup = null;
  }
  let path = location.pathname.replace(/\/+$/, '') || '/';

  if (state.user === null && !state.checked) {
    try {
      const r = await api.get('/api/auth/me');
      state.user = r.user;
    } catch {
      state.user = null;
    }
    state.checked = true;
  }

  // Business pages (pricing, terms, privacy, refunds) are public for everyone.
  const LEGAL = { '/pricing': 'pricing', '/mentorship': 'mentorship', '/terms': 'terms', '/privacy': 'privacy', '/refunds': 'refunds' };
  if (LEGAL[path]) {
    unmountAssistant();
    const mod = await loadPage('legal');
    if (renderId !== state.renderId) return;
    clear(root);
    window.scrollTo(0, 0);
    state.cleanup = (await mod.render(root, { page: LEGAL[path], navigate })) || null;
    return;
  }

  // About is readable by anyone; signed-in members see it inside the app.
  if (path === '/about' && !state.user) {
    unmountAssistant();
    const mod = await loadPage('about');
    if (renderId !== state.renderId) return;
    clear(root);
    state.cleanup = (await mod.render(root, { public: true, navigate })) || null;
    return;
  }

  // Public screens
  if (PUBLIC[path]) {
    if (state.user && path !== '/reset-password') return navigate('/analyse', { replace: true });
    unmountAssistant();
    const mod = await loadPage(PUBLIC[path]);
    if (renderId !== state.renderId) return;
    document.title = 'TEMPOFX LIVE SIGNALS';
    clear(root);
    state.cleanup = mod.render(root, { page: PUBLIC[path], navigate, setUser }) || null;
    return;
  }

  // New visitors from a shared link land on sign-up; other private pages ask returning members to sign in.
  if (!state.user) return navigate(path === '/' ? '/register' : '/login', { replace: true });
  if (path === '/') return navigate('/markets', { replace: true });
  mountAssistant(state.user);

  let route = null;
  let params = {};
  for (const r of ROUTES) {
    const m = r.re.exec(path);
    if (m) {
      route = r;
      (r.params || []).forEach((k, i) => { params[k] = m[i + 1]; });
      break;
    }
  }
  if (!route || (route.admin && !state.user.isAdmin)) return navigate('/analyse', { replace: true });

  if (!state.services) {
    api.get('/api/status').then((r) => {
      state.services = r.services;
      const pill = document.querySelector('.topbar .status-slot');
      if (pill) clear(pill, servicePill());
    }).catch(() => {});
  }

  const content = h('div', { class: 'content' }, loading());
  const shell = h('div', { class: 'shell' },
    sidebar(route.nav),
    h('div', { class: 'main' },
      h('header', { class: 'topbar' },
        h('a', { class: 'brand', href: '/analyse', 'data-link': true }, h('img', { src: '/icons/mark.svg', alt: 'TEMPOFX' }),
          h('span', { class: 'brand-name' }, h('b', null, 'TEMPOFX'), h('small', null, 'Live signals'))),
        h('span', { class: 'page-title' }, route.title),
        h('span', { class: 'spacer' }),
        h('span', { class: 'status-slot' }, servicePill()),
        !state.user.unlimited && state.user.plan === 'free' && route.nav !== 'plans'
          ? h('a', { class: 'top-upgrade', href: '/plans', 'data-link': true }, icon('crown'), 'Upgrade')
          : planBadge(state.user) ? h('a', { class: 'top-plan', href: '/plans', 'data-link': true }, planBadge(state.user))
            : state.user.unlimited && route.nav !== 'plans' ? h('a', { class: 'top-upgrade', href: '/plans', 'data-link': true }, icon('crown'), 'Plans') : null,
        h('a', { class: `top-msg ${route.nav === 'messages' ? 'active' : ''}`, href: '/messages', 'data-link': true, 'aria-label': 'Messages' }, icon('chat'), h('span', { class: 'top-count', 'data-unread': true, hidden: true })),
        themeButton(),
        state.user.isAdmin ? h('a', { class: `top-cc ${route.nav === 'admin' ? 'active' : ''}`, href: '/admin', 'data-link': true, 'aria-label': 'Command centre' }, icon('shield')) : null,
        h('a', { class: `top-me ${route.nav === 'account' ? 'active' : ''}`, href: '/account', 'data-link': true, 'aria-label': 'Your account' }, avatar(state.user, 'sm'))),
      h('main', { id: 'main' }, content)),
    bottomNav(route.nav));
  clear(root, shell);
  refreshUnread();
  dailyCheckin(state.user.id);
  document.title = `${route.title} | TEMPOFX LIVE SIGNALS`;
  window.scrollTo(0, 0);

  try {
    const mod = await loadPage(route.page);
    if (renderId !== state.renderId) return;
    clear(content);
    state.cleanup = (await mod.render(content, {
      page: route.page,
      params,
      user: state.user,
      services: state.services,
      navigate,
      setUser: (u) => {
        setUser(u);
        const up = root.querySelector('.top-upgrade');
        if (up && u.plan !== 'free') up.remove();
        const side = root.querySelector('.sidebar');
        if (side) side.replaceWith(sidebar(route.nav));
        const me = root.querySelector('.top-me');
        if (me) me.replaceChildren(avatar(u, 'sm'));
      },
      isCurrent: () => renderId === state.renderId,
    })) || null;
    if (renderId === state.renderId && route.nav !== 'plans') setTimeout(() => import('./notify.js').then((n) => n.maybeAsk(state.user)).catch(() => {}), 1500);
  } catch (err) {
    if (renderId !== state.renderId) return;
    clear(content, errorBlock(err.message || 'This page could not be loaded.', () => render()));
  }
}

render();

// Online status: a light check-in every minute while the app is open and visible.
setInterval(() => {
  if (state.user && document.visibilityState === 'visible') api.get('/api/presence').catch(() => {});
}, 60 * 1000);
document.addEventListener('visibilitychange', () => {
  if (state.user && document.visibilityState === 'visible') api.get('/api/presence').catch(() => {});
});

// Unread messages: a small red count on the chat icon and the Messages link.
let unreadTimer = null;
async function refreshUnread() {
  if (!state.user) return;
  try {
    const r = await api.get('/api/messages/unread');
    document.querySelectorAll('[data-unread]').forEach((el) => {
      el.textContent = r.unread > 9 ? '9+' : String(r.unread);
      el.hidden = !r.unread;
    });
  } catch { /* offline: try again later */ }
  if (!unreadTimer) unreadTimer = setInterval(() => { if (!document.hidden && state.user) refreshUnread(); }, 60000);
}
window.addEventListener('tfx:unread', () => refreshUnread());
