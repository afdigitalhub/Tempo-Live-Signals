// TEMPOFX Assistant: a chat panel available on every page for signed-in members.
import { api } from './api.js';
import { h, clear, icon, avatar, verifiedBadge, timeAgo } from './ui.js';

const STARTERS = [
  'How do I analyse a chart?',
  'What does WAIT mean?',
  'How do I update my MT5 balance?',
  'How do I get the blue check?',
  'What lot size should I use?',
];

let root = null;
let messages = []; // { role: 'user' | 'assistant', text }

// **bold** and line breaks, nothing else: replies are shown as plain, safe text.
function richText(text) {
  return String(text).split(/\n{2,}/).map((para) => h('p', null, para.split('\n').flatMap((line, i) => [
    i ? h('br') : null,
    ...line.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((part) => (part.startsWith('**') ? h('b', null, part.slice(2, -2)) : part.replace(/^\s*[-*] /, '• '))),
  ])));
}

export function founderLine(f) {
  if (!f) return null;
  return h('div', { class: 'founder-line' },
    h('span', { class: `presence ${f.online ? 'on' : ''}` }, avatar(f, 'sm'), f.online ? h('i', { class: 'presence-dot' }) : null),
    h('span', { class: 'fl-text' },
      h('b', null, f.displayName, f.isVerified ? verifiedBadge() : null, h('span', { class: 'fl-role' }, 'Founder')),
      h('small', { class: f.online ? 'on' : '' }, f.online ? 'Online now' : f.seenAt ? `Active ${timeAgo(f.seenAt)}` : 'TEMPOFX team')));
}

export function mountAssistant(user) {
  if (root) return;
  const log = h('div', { class: 'ast-log', role: 'log', 'aria-live': 'polite' });
  const input = h('textarea', { class: 'ast-input', rows: 1, maxlength: 1500, placeholder: 'Ask anything about TEMPOFX or trading', 'aria-label': 'Your question' });
  const send = h('button', { class: 'ast-send', type: 'submit', 'aria-label': 'Send' }, icon('send'));
  const form = h('form', { class: 'ast-form' }, input, send);
  const status = h('div', { class: 'ast-founder' });
  const panel = h('section', { class: 'ast-panel', role: 'dialog', 'aria-label': 'TEMPOFX Assistant', hidden: true },
    h('header', { class: 'ast-head' },
      h('div', { class: 'ast-title' }, h('span', { class: 'ast-logo' }, h('img', { src: '/icons/mark.svg', alt: '' })),
        h('div', null, h('b', null, 'TEMPOFX Assistant'), h('small', null, 'Answers in seconds, any time'))),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => toggle(false) }, icon('x'))),
    status, log, form);
  const fab = h('button', { class: 'ast-fab', type: 'button', 'aria-label': 'Ask the TEMPOFX Assistant', onclick: () => toggle() }, icon('chat'), h('span', null, 'Ask'));
  root = h('div', { class: 'ast-root' }, panel, fab);
  document.body.append(root);

  const bubble = (m) => h('div', { class: `ast-msg ${m.role}` }, m.role === 'assistant' ? richText(m.text) : h('p', null, m.text));
  function drawLog() {
    clear(log,
      h('div', { class: 'ast-msg assistant' }, h('p', null, `Hi ${user.displayName.split(' ')[0]}, I'm the TEMPOFX Assistant. Ask me how anything in the app works, or about trading basics.`)),
      messages.map(bubble),
      messages.length ? null : h('div', { class: 'ast-starters' }, STARTERS.map((q) => h('button', { type: 'button', class: 'chip', onclick: () => ask(q) }, q))));
    log.scrollTop = log.scrollHeight;
  }

  async function ask(text) {
    const q = text.trim();
    if (!q || send.disabled) return;
    messages.push({ role: 'user', text: q });
    input.value = '';
    input.style.height = '';
    drawLog();
    const typing = h('div', { class: 'ast-msg assistant typing' }, h('span'), h('span'), h('span'));
    log.append(typing);
    log.scrollTop = log.scrollHeight;
    send.disabled = true;
    try {
      const r = await api.post('/api/assistant', { messages: messages.slice(-12) });
      messages.push({ role: 'assistant', text: r.reply });
    } catch (err) {
      messages.pop();
      input.value = q;
      typing.remove();
      log.append(h('div', { class: 'ast-msg error' }, h('p', null, err.message || 'The assistant could not answer. Please try again.'),
        err.details && err.details.upgrade ? h('a', { class: 'btn btn-gold btn-sm', href: '/plans', 'data-link': true }, icon('crown'), 'See plans') : null));
      log.scrollTop = log.scrollHeight;
      send.disabled = false;
      return;
    }
    send.disabled = false;
    drawLog();
    input.focus();
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); ask(input.value); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(input.value); } });
  input.addEventListener('input', () => { input.style.height = ''; input.style.height = `${Math.min(input.scrollHeight, 120)}px`; });

  async function toggle(force) {
    const open = typeof force === 'boolean' ? force : panel.hidden;
    panel.hidden = !open;
    root.classList.toggle('open', open);
    if (open) {
      drawLog();
      api.get('/api/founder').then((r) => clear(status, r.founder ? founderLine(r.founder) : null)).catch(() => {});
      setTimeout(() => input.focus(), 50);
    }
  }
}

export function unmountAssistant() {
  if (root) root.remove();
  root = null;
  messages = [];
}
