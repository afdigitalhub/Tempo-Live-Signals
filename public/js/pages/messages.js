// Messages: a private chat between a member and the TEMPOFX team.
// Members see one conversation with the founder. The founder and admins see an inbox of every member.
import { api } from '../api.js';
import { h, clear, icon, avatar, timeAgo, loading, errorBlock, toast } from '../ui.js';

const POLL_MS = 8000;

function when(iso) {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return sameDay ? t : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${t}`;
}

function bubble(m, mine) {
  return h('div', { class: `dm-row ${mine ? 'mine' : ''}` },
    h('div', { class: 'dm-bubble' },
      h('p', { class: 'dm-text' }, m.body),
      h('span', { class: 'dm-meta' }, when(m.createdAt), mine && m.readAt ? ' · Seen' : '')));
}

// The chat itself: messages and a box to write. `mine(m)` says which side a message sits on.
function chat(root, { head, load, send, mine, placeholder, isCurrent }) {
  const list = h('div', { class: 'dm-list', 'aria-live': 'polite' });
  const box = h('textarea', { class: 'input dm-input', rows: 1, maxlength: 2000, placeholder, 'aria-label': 'Your message' });
  const btn = h('button', { class: 'btn btn-primary dm-send', type: 'submit', 'aria-label': 'Send' }, icon('send'));
  const form = h('form', { class: 'dm-compose' }, box, btn);
  let last = '';
  const draw = (msgs) => {
    const key = msgs.map((m) => `${m.id}:${m.readAt || ''}`).join('|');
    if (key === last) return;
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    last = key;
    clear(list, msgs.length ? msgs.map((m) => bubble(m, mine(m))) : h('p', { class: 'dm-empty' }, 'No messages yet. Say hello 👋'));
    if (atBottom || !list.dataset.ready) { list.scrollTop = list.scrollHeight; list.dataset.ready = '1'; }
  };
  const grow = () => { box.style.height = 'auto'; box.style.height = `${Math.min(box.scrollHeight, 160)}px`; };
  box.addEventListener('input', grow);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); form.requestSubmit(); }
  });
  let msgs = [];
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = box.value.trim();
    if (!text) return;
    btn.disabled = true;
    try {
      const r = await send(text);
      box.value = ''; grow();
      msgs = [...msgs, r.message];
      last = ''; list.dataset.ready = ''; draw(msgs);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false; box.focus();
    }
  });
  clear(root, h('section', { class: 'dm panel' }, head, list, form));
  const refresh = async () => {
    try { const r = await load(); if (isCurrent()) { msgs = r.messages; draw(msgs); } } catch { /* try again next time */ }
  };
  return { draw: (m) => { msgs = m; draw(m); }, refresh };
}

function poll(refresh, isCurrent) {
  const t = setInterval(() => { if (!isCurrent()) return clearInterval(t); if (!document.hidden) refresh(); }, POLL_MS);
  return () => clearInterval(t);
}

async function memberView(root, ctx) {
  const d = await api.get('/api/messages');
  const c = d.contact || { name: 'TEMPOFX team', avatarUrl: null, role: 'TEMPOFX' };
  const head = h('header', { class: 'dm-head' },
    avatar({ displayName: c.name, avatarUrl: c.avatarUrl, isFounder: true }),
    h('div', null, h('b', null, c.name), h('small', null, `${c.role} · Usually replies within a few hours`)));
  const view = chat(root, {
    head,
    load: () => api.get('/api/messages'),
    send: (body) => api.post('/api/messages', { body }),
    mine: (m) => !m.fromTeam,
    placeholder: 'Write to the TEMPOFX team',
    isCurrent: ctx.isCurrent,
  });
  view.draw(d.messages);
  window.dispatchEvent(new CustomEvent('tfx:unread'));
  return poll(view.refresh, ctx.isCurrent);
}

function drawInbox(root, d) {
  const talked = new Set(d.threads.map((t) => t.member.id));
  const fresh = d.members.filter((m) => !talked.has(m.id));
  const row = (m, sub, unread) => h('a', { class: `dm-thread ${unread ? 'unread' : ''}`, href: `/messages/${m.id}`, 'data-link': true },
    avatar({ displayName: m.name, avatarUrl: m.avatarUrl }),
    h('span', { class: 'dm-thread-main' }, h('b', null, m.name), h('small', null, sub)),
    unread ? h('span', { class: 'dm-count' }, String(unread)) : null);
  clear(root,
    h('div', { class: 'page-head' }, h('div', null,
      h('h1', null, 'Messages'),
      h('p', { class: 'lede' }, 'Private chats with your members. They get a notification when you reply.'))),
    h('section', { class: 'panel dm-inbox' },
      d.threads.length
        ? d.threads.map((t) => row(t.member, `${t.last.fromTeam ? 'You: ' : ''}${t.last.body.replace(/\s+/g, ' ').slice(0, 80)} · ${timeAgo(t.last.at)}`, t.unread))
        : h('p', { class: 'dm-empty' }, 'No conversations yet.')),
    fresh.length ? h('section', { class: 'panel dm-inbox' },
      h('h2', { class: 'dm-sub' }, 'Start a conversation'),
      fresh.map((m) => row(m, `Joined ${timeAgo(m.joinedAt)}`, 0))) : null);
}

async function inbox(root, ctx) {
  let d = await api.get('/api/admin/messages');
  drawInbox(root, d);
  const sig = (x) => x.threads.map((t) => `${t.member.id}:${t.unread}:${t.last.at}`).join('|') + `#${x.members.length}`;
  return poll(async () => {
    try {
      const n = await api.get('/api/admin/messages');
      if (ctx.isCurrent() && sig(n) !== sig(d)) { d = n; drawInbox(root, d); }
    } catch { /* next time */ }
  }, ctx.isCurrent);
}

async function teamThread(root, ctx, id) {
  const d = await api.get(`/api/admin/messages/${id}`);
  const m = d.member;
  const planLabel = m.plan === 'promax' ? 'Pro Max' : m.plan === 'pro' ? 'Pro' : 'Free';
  const head = h('header', { class: 'dm-head' },
    h('a', { class: 'dm-back', href: '/messages', 'data-link': true, 'aria-label': 'Back to messages' }, icon('back')),
    avatar({ displayName: m.name, avatarUrl: m.avatarUrl }),
    h('div', null, h('b', null, m.name), h('small', null, `${planLabel} member · joined ${timeAgo(m.joinedAt)}`)));
  const view = chat(root, {
    head,
    load: () => api.get(`/api/admin/messages/${id}`),
    send: (body) => api.post(`/api/admin/messages/${id}`, { body }),
    mine: (x) => x.fromTeam,
    placeholder: `Write to ${m.name.split(' ')[0]}`,
    isCurrent: ctx.isCurrent,
  });
  view.draw(d.messages);
  window.dispatchEvent(new CustomEvent('tfx:unread'));
  return poll(view.refresh, ctx.isCurrent);
}

export async function render(root, ctx) {
  clear(root, loading('Loading messages'));
  document.body.classList.add('dm-open');
  let stop = null;
  try {
    if (!ctx.user.isAdmin) stop = await memberView(root, ctx);
    else if (ctx.params && ctx.params.id) stop = await teamThread(root, ctx, ctx.params.id);
    else stop = await inbox(root, ctx);
  } catch (err) {
    clear(root, errorBlock(err.message, () => render(root, ctx)));
  }
  return () => { document.body.classList.remove('dm-open'); if (stop) stop(); };
}
