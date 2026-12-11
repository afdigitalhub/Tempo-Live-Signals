import { markNewMember } from '../notify.js';
import { api } from '../api.js';
import { h, clear, icon, field, showFieldErrors } from '../ui.js';

function story() {
  const tape = document.createElement('span');
  tape.innerHTML = `<svg class="auth-tape" viewBox="0 0 800 180" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="tp" x1="0" x2="1"><stop offset="0" stop-color="#3B7BFF" stop-opacity=".0"/><stop offset=".35" stop-color="#3B7BFF" stop-opacity=".55"/><stop offset="1" stop-color="#2FD4E6" stop-opacity=".9"/></linearGradient></defs>
    <path d="M0 120 L120 120 L170 60 L240 150 L300 90 L360 110 L430 40 L500 130 L560 100 L640 100 L700 70 L800 70" fill="none" stroke="url(#tp)" stroke-width="3" stroke-linejoin="round"/>
    <circle cx="700" cy="70" r="6" fill="#2FD4E6"/></svg>`;
  return h('section', { class: 'auth-story' },
    h('a', { class: 'brand', href: '/login', 'data-link': true }, h('img', { src: '/icons/mark.svg', alt: '' }), h('span', { class: 'brand-name' }, h('b', null, 'TEMPOFX'), h('small', null, 'Live signals'))),
    tape.firstElementChild,
    h('div', null,
      h('h1', null, 'Upload a chart. Get a clear BUY, SELL or WAIT.'),
      h('p', { class: 'lede' }, 'TEMPOFX reads one screenshot from TradingView, MT5 or Exness and explains the setup: entry, stop loss, two targets, risk to reward and the evidence behind the call.')),
    h('div', { class: 'auth-points' },
      h('ul', null,
        h('li', null, 'Prices are only shown when they can be read from your chart.'),
        h('li', null, 'WAIT is given when the setup is not there yet.'),
        h('li', null, 'Your screenshots and journal are private to you.'))));
}

// The 20-second tour shown before sign-up: how TEMPOFX works, filmed from the real app.
function tour() {
  return h('figure', { class: 'tour' },
    h('video', { class: 'tour-video', src: '/media/tempofx-intro.mp4', poster: '/media/tempofx-intro.jpg', controls: true, playsinline: true, preload: 'metadata', 'aria-label': 'How TEMPOFX works, a 20-second tour' }),
    h('figcaption', null, h('b', null, 'See how it works'), ' Upload a chart, get BUY or SELL with entry, stop loss and targets, track your account and learn in the Academy. 20 seconds.'));
}

function frame(panelChildren) {
  return h('div', { class: 'auth' },
    story(),
    h('section', { class: 'auth-panel' },
      h('a', { class: 'brand', href: '/login', 'data-link': true }, h('img', { src: '/icons/mark.svg', alt: '' }), h('span', { class: 'brand-name' }, h('b', null, 'TEMPOFX'), h('small', null, 'Live signals'))),
      panelChildren,
      h('p', { class: 'auth-legal' }, 'Chart analysis is educational and is not financial advice. Trading involves risk of loss. No result is guaranteed.')));
}

function submitButton(label) {
  return h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, label);
}

async function busy(btn, label, fn) {
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  try {
    await fn();
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

function login(root, { navigate, setUser }) {
  const email = h('input', { class: 'input', type: 'email', name: 'email', autocomplete: 'email', required: true, inputmode: 'email' });
  const password = h('input', { class: 'input', type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const alert = h('div', { class: 'alert alert-error', hidden: true, role: 'alert' });
  const btn = submitButton('Sign in');
  const form = h('form', { class: 'form', novalidate: true },
    alert, field('Email', email), field('Password', password), btn,
    h('a', { href: '/forgot-password', 'data-link': true, style: 'font-size:14px' }, 'Forgot your password?'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(btn, 'Signing in', async () => {
      alert.hidden = true;
      try {
        const r = await api.post('/api/auth/login', { email: email.value, password: password.value });
        setUser(r.user);
        navigate('/analyse', { replace: true });
      } catch (err) {
        alert.textContent = err.message;
        alert.hidden = false;
      }
    });
  });
  root.append(frame([
    h('h2', null, 'Sign in'),
    h('p', { class: 'sub' }, 'Welcome back. Pick up where you left off.'),
    form,
    h('div', { class: 'auth-or' }, h('span', null, 'New to TEMPOFX?')),
    h('a', { class: 'btn btn-ghost btn-block auth-create', href: '/register', 'data-link': true }, 'Create a free account'),
    h('a', { class: 'tour-link', href: '/register', 'data-link': true },
      h('span', { class: 'tour-play' }, h('span', { class: 'tri' })),
      h('span', null, h('b', null, 'See how it works'), h('small', null, 'Watch the 20-second tour, then start free'))),
    h('p', { class: 'auth-foot legal-links' }, h('a', { href: '/about', 'data-link': true }, 'About'), h('a', { href: '/pricing', 'data-link': true }, 'Pricing'), h('a', { href: '/terms', 'data-link': true }, 'Terms'), h('a', { href: '/privacy', 'data-link': true }, 'Privacy'), h('a', { href: '/refunds', 'data-link': true }, 'Refunds')),
  ]));
  email.focus();
}

function register(root, { navigate, setUser }) {
  const name = h('input', { class: 'input', name: 'name', autocomplete: 'name', required: true, maxlength: 60 });
  const email = h('input', { class: 'input', type: 'email', name: 'email', autocomplete: 'email', required: true, inputmode: 'email' });
  const password = h('input', { class: 'input', type: 'password', name: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
  const fields = {
    displayName: field('Your name', name),
    email: field('Email', email),
    password: field('Password', password, 'At least 10 characters, with letters and numbers.'),
  };
  const alert = h('div', { class: 'alert alert-error', hidden: true, role: 'alert' });
  const closed = h('div', { class: 'alert alert-info', hidden: true });
  const btn = submitButton('Create account');
  const invited = h('div', { class: 'invited', hidden: true });
  const form = h('form', { class: 'form', novalidate: true }, alert, closed, fields.displayName, fields.email, fields.password, btn);

  // Invite links (/register?ref=CODE): remember the code even if the visitor looks around first.
  let ref = new URLSearchParams(location.search).get('ref');
  try { if (ref) sessionStorage.setItem('tfx.ref', ref); else ref = sessionStorage.getItem('tfx.ref'); } catch { /* storage unavailable */ }
  if (ref && /^[A-Za-z0-9]{4,16}$/.test(ref)) {
    api.get(`/api/public/invite/${encodeURIComponent(ref)}`).then((r) => {
      clear(invited, h('span', { class: 'invited-icon' }, icon('users')), h('span', null, h('b', null, `${r.inviter} invited you to TEMPOFX.`), ` You get ${r.friendBonus} extra free analyses when you join.`));
      invited.hidden = false;
    }).catch(() => { ref = null; });
  } else ref = null;

  api.get('/api/public/config').then((c) => {
    if (!c.registrationsOpen) {
      closed.textContent = 'New registrations are paused at the moment. Existing members can still sign in.';
      closed.hidden = false;
    }
  }).catch(() => {});

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(btn, 'Creating account', async () => {
      alert.hidden = true;
      showFieldErrors(fields, null);
      try {
        const body = { displayName: name.value, email: email.value, password: password.value, ref: ref || undefined };
        const r = await api.post('/api/auth/register', body);
        markNewMember();
        setUser(r.user);
        navigate('/analyse', { replace: true });
      } catch (err) {
        showFieldErrors(fields, err);
        alert.textContent = err.message;
        alert.hidden = false;
      }
    });
  });
  root.append(frame([
    h('h2', null, 'Create your account'),
    h('p', { class: 'sub' }, 'Free to start. Your analyses and journal stay private.'),
    h('p', { class: 'auth-have' }, 'Already a member? ', h('a', { href: '/login', 'data-link': true }, 'Sign in')),
    invited,
    form,
    tour(),
    h('p', { class: 'auth-foot' }, 'Already have an account? ', h('a', { href: '/login', 'data-link': true }, 'Sign in')),
    h('p', { class: 'auth-foot legal-links' }, h('a', { href: '/about', 'data-link': true }, 'About'), h('a', { href: '/pricing', 'data-link': true }, 'Pricing'), h('a', { href: '/terms', 'data-link': true }, 'Terms'), h('a', { href: '/privacy', 'data-link': true }, 'Privacy'), h('a', { href: '/refunds', 'data-link': true }, 'Refunds')),
  ]));
}

function forgot(root) {
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'email', required: true, inputmode: 'email' });
  const msg = h('div', { class: 'alert', hidden: true, role: 'status' });
  const btn = submitButton('Send reset link');
  const form = h('form', { class: 'form', novalidate: true }, msg, field('Email', email), btn);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(btn, 'Sending', async () => {
      try {
        const r = await api.post('/api/auth/forgot', { email: email.value });
        msg.className = 'alert alert-ok';
        msg.textContent = r.emailConfigured
          ? 'If an account exists for this email, a reset link is on its way. It works for 60 minutes.'
          : 'Request received. If an account exists for this email, the TEMPOFX team will email you a secure reset link shortly. It works once, for 60 minutes.';
      } catch (err) {
        msg.className = 'alert alert-error';
        msg.textContent = err.message;
      }
      msg.hidden = false;
    });
  });
  root.append(frame([
    h('h2', null, 'Reset your password'),
    h('p', { class: 'sub' }, 'Enter the email you signed up with.'),
    form,
    h('p', { class: 'auth-foot' }, h('a', { href: '/login', 'data-link': true }, 'Back to sign in')),
  ]));
}

function reset(root, { navigate }) {
  const token = new URLSearchParams(location.hash.slice(1)).get('token') || '';
  const password = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true });
  const fields = { password: field('New password', password, 'At least 10 characters, with letters and numbers.') };
  const msg = h('div', { class: 'alert', hidden: true, role: 'status' });
  const btn = submitButton('Set new password');
  const form = h('form', { class: 'form', novalidate: true }, msg, fields.password, btn);
  if (!token) {
    msg.className = 'alert alert-error';
    msg.textContent = 'This reset link is incomplete. Please open the full link you received.';
    msg.hidden = false;
    btn.disabled = true;
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(btn, 'Saving', async () => {
      try {
        await api.post('/api/auth/reset', { token, password: password.value });
        history.replaceState(null, '', '/reset-password');
        msg.className = 'alert alert-ok';
        msg.textContent = 'Password updated. You can sign in now.';
        msg.hidden = false;
        setTimeout(() => navigate('/login', { replace: true }), 1500);
      } catch (err) {
        showFieldErrors(fields, err);
        msg.className = 'alert alert-error';
        msg.textContent = err.message;
        msg.hidden = false;
      }
    });
  });
  root.append(frame([h('h2', null, 'Choose a new password'), h('p', { class: 'sub' }, 'You will be signed out on all devices.'), form]));
}

export function render(root, ctx) {
  ({ login, register, forgot, reset })[ctx.page](root, ctx);
}
