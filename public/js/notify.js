// Notifications: asks once, politely, and only turns on when the member taps Allow.
import { api } from './api.js';
import { h, icon, toast, greeting } from './ui.js';

const ASK_KEY = 'tfx-notify-asked';
const WELCOME_KEY = 'tfx-welcome';
const isiOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function store(kind, key, value) {
  try {
    const s = kind === 'session' ? sessionStorage : localStorage;
    if (value === undefined) return s.getItem(key);
    if (value === null) s.removeItem(key); else s.setItem(key, value);
  } catch { /* private mode: just ask again next time */ }
  return null;
}

export function supported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

// on | off | blocked | unsupported | needs-install
export async function status() {
  if (isiOS() && !standalone()) return 'needs-install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

function keyBytes(b64) {
  const s = b64.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function enable() {
  const cfg = await api.get('/api/push/config');
  if (!cfg.enabled || !cfg.publicKey) throw new Error('Notifications are being switched on. Please try again soon.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications are blocked for TEMPOFX in your browser settings.' : 'Notifications were not allowed.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(cfg.publicKey) });
  await api.post('/api/push/subscribe', { subscription: sub.toJSON() });
  store('local', ASK_KEY, 'done');
  return true;
}

export async function disable() {
  if (!supported()) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await api.post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
}

export const markNewMember = () => store('session', WELCOME_KEY, '1');

function sheet({ title, text, user, primary, secondary, installHelp = false }) {
  const close = () => { wrap.classList.add('closing'); setTimeout(() => wrap.remove(), 180); };
  const allowBtn = h('button', { class: 'btn btn-primary', type: 'button' }, installHelp ? null : icon('bell'), primary);
  const laterBtn = h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { store('local', ASK_KEY, String(Date.now())); close(); } }, secondary);
  const wrap = h('div', { class: 'np-backdrop', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'np-title' },
    h('div', { class: 'np-card' },
      h('div', { class: 'np-top' }, h('img', { src: '/icons/mark.svg', alt: '' }), h('span', null, 'TEMPOFX Signals')),
      user ? h('p', { class: 'np-hello' }, `${greeting(user.displayName)}.`) : null,
      h('h2', { id: 'np-title' }, title),
      h('p', { class: 'np-text' }, text),
      h('ul', { class: 'np-list' },
        h('li', null, icon('check'), 'Your signal is ready'),
        h('li', null, icon('check'), 'Payment confirmed and plan reminders'),
        h('li', null, icon('check'), 'Replies to your Community posts'),
        h('li', null, icon('check'), 'Important news from the founder')),
      h('div', { class: 'np-actions' }, allowBtn, laterBtn),
      h('p', { class: 'np-fine' }, 'You can turn this off any time in Account.')));
  allowBtn.addEventListener('click', async () => {
    if (installHelp) { store('local', ASK_KEY, String(Date.now())); return close(); }
    allowBtn.disabled = true;
    try {
      await enable();
      toast('Notifications are on.', 'ok');
      api.post('/api/push/test', {}).catch(() => {});
    } catch (err) {
      store('local', ASK_KEY, String(Date.now()));
      toast(err.message, 'error');
    }
    close();
  });
  document.body.append(wrap);
  setTimeout(() => allowBtn.focus(), 50);
}

// Called after each page loads. New members see a welcome first; everyone else is asked at most once a week.
export async function maybeAsk(user) {
  if (!user || document.querySelector('.np-backdrop')) return;
  const isNew = store('session', WELCOME_KEY) === '1';
  if (isNew) store('session', WELCOME_KEY, null);
  let st;
  try { st = await status(); } catch { return; }
  if (st === 'on' || st === 'blocked' || st === 'unsupported') return;
  if (!isNew) {
    const asked = store('local', ASK_KEY);
    if (asked === 'done' || (asked && Date.now() - Number(asked) < 7 * 86400000)) return;
  }
  const cfg = await api.get('/api/push/config').catch(() => null);
  if (!cfg || !cfg.enabled) return;
  if (st === 'needs-install') {
    if (!isNew) return;
    return sheet({ user, installHelp: true, title: 'Welcome to TEMPOFX', primary: 'Got it', secondary: 'Later',
      text: 'On iPhone, tap Share, then "Add to Home Screen". Open TEMPOFX from your home screen and allow notifications there.' });
  }
  sheet({
    user: isNew ? user : null,
    title: isNew ? 'Welcome to TEMPOFX. Allow notifications?' : 'Allow TEMPOFX Signals to send you notifications?',
    text: 'Get told the moment your signal is ready, even when the app is closed.',
    primary: 'Allow notifications', secondary: 'Not now',
  });
}
