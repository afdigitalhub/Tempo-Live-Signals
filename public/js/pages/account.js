import { api } from '../api.js';
import { installButton, isInstalled } from '../app.js';
import { getTheme, setTheme } from '../theme.js';
import { h, clear, icon, avatar, verifiedBadge, founderBadge, planBadge, field, showFieldErrors, toast, timeAgo, loading, errorBlock, ACTIVITY_LABELS, activityLabel } from '../ui.js';
import { startCheckout } from './plans.js';
import * as notify from '../notify.js';

const LEVELS = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', professional: 'Professional' };

export async function render(root, ctx) {
  // Coming back from paying for the blue check: confirm it the same way plans are confirmed.
  const qs = new URLSearchParams(location.search);
  const reference = qs.get('reference') || qs.get('trxref');
  if (reference) {
    const mod = await import('./plans.js');
    return mod.render(root, { ...ctx, isCurrent: ctx.isCurrent });
  }
  clear(root, loading('Loading your account'));
  let profile, activity, sess;
  let founderAbout = null;
  try {
    [profile, activity, sess] = await Promise.all([api.get('/api/profile'), api.get('/api/activity'), api.get('/api/account/sessions')]);
    if (profile.user.isFounder) founderAbout = (await api.get('/api/public/about').catch(() => null))?.about || null;
  } catch (err) {
    return clear(root, errorBlock(err.message, () => render(root, ctx)));
  }
  let user = profile.user;

  // Header
  const photoInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const avatarSlot = h('button', { class: 'avatar-edit', type: 'button', 'aria-label': 'Change your photo', onclick: () => photoInput.click() },
    avatar(user, 'lg'), h('span', { class: 'avatar-edit-badge' }, icon('image')));
  const since = new Date(user.createdAt).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  const fa = user.isFounder ? (founderAbout || {}) : null;
  const head = h('section', { class: `panel panel-pad span-12 ${user.isFounder ? 'profile-founder' : ''}` },
    h('div', { class: 'profile-head' },
      avatarSlot,
      h('div', { class: 'who' },
        h('h2', null, user.displayName, user.isVerified || user.isFounder ? verifiedBadge() : null),
        fa && fa.name ? h('p', { class: 'pf-title' }, fa.location ? `${fa.name}, ${fa.location}` : fa.name) : null,
        fa && fa.roles ? h('p', { class: 'pf-roles' }, fa.roles) : null,
        h('div', { class: 'pf-chips' },
          user.isFounder ? founderBadge() : h('span', { class: `badge-role ${user.role}` }, user.role === 'admin' ? 'Admin' : 'Member'),
          planBadge(user),
          h('span', { class: 'badge-role' }, `Member since ${since}`)),
        h('p', { class: 'pf-email' }, user.email)),
      h('div', { class: 'pf-actions' },
        user.isFounder ? h('a', { class: 'btn btn-ghost btn-sm', href: '/about', 'data-link': true }, 'View public profile') : null,
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => photoInput.click() }, user.avatarUrl ? 'Change photo' : 'Add photo'),
        photoInput)));
  photoInput.addEventListener('change', async () => {
    const f = photoInput.files[0];
    if (!f) return;
    try {
      const r = await api.upload('/api/profile/avatar', f);
      user = r.user;
      ctx.setUser(user);
      clear(avatarSlot, avatar(user, 'lg'), h('span', { class: 'avatar-edit-badge' }, icon('image')));
      toast('Photo updated', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
    photoInput.value = '';
  });

  // Profile form
  const name = h('input', { class: 'input', value: user.displayName, maxlength: 60 });
  const tzs = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : ['UTC', 'Africa/Accra'];
  const tz = h('select', { class: 'input' }, ['UTC', ...tzs.filter((t) => t !== 'UTC')].map((t) => h('option', { value: t, selected: t === user.timezone }, t)));
  const cur = h('select', { class: 'input' }, profile.options.currencies.map((c) => h('option', { value: c, selected: c === user.baseCurrency }, c)));
  const risk = h('input', { class: 'input', type: 'number', step: '0.05', min: '0.05', max: '10', value: user.defaultRiskPct, inputmode: 'decimal' });
  const level = h('select', { class: 'input' }, profile.options.experience.map((l) => h('option', { value: l, selected: l === user.experienceLevel }, LEVELS[l])));
  const bio = h('textarea', { class: 'input', maxlength: 280 }, user.bio);
  const f = {
    displayName: field('Display name', name),
    timezone: field('Time zone', tz),
    baseCurrency: field('Account currency', cur, 'Used for profit and loss on your dashboard.'),
    defaultRiskPct: field('Default risk per trade (%)', risk, 'Most professionals risk 0.5% to 2% per trade.'),
    experienceLevel: field('Experience', level),
    bio: field('About you', bio, 'Optional. Up to 280 characters.'),
  };
  const saveBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save changes');
  const profileForm = h('form', { class: 'form', novalidate: true },
    f.displayName, h('div', { class: 'form-row' }, f.timezone, f.baseCurrency), h('div', { class: 'form-row' }, f.defaultRiskPct, f.experienceLevel), f.bio,
    h('div', { class: 'form-actions' }, saveBtn));
  profileForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    saveBtn.disabled = true;
    showFieldErrors(f, null);
    try {
      const r = await api.patch('/api/profile', {
        displayName: name.value, timezone: tz.value, baseCurrency: cur.value, defaultRiskPct: Number(risk.value), experienceLevel: level.value, bio: bio.value,
      });
      user = r.user;
      ctx.setUser(user);
      toast('Changes saved', 'ok');
    } catch (err) {
      showFieldErrors(f, err);
      toast(err.message, 'error');
    } finally {
      saveBtn.disabled = false;
    }
  });

  // Password
  const curPw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const newPw = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const pf = { currentPassword: field('Current password', curPw), newPassword: field('New password', newPw, 'At least 10 characters, with letters and numbers.') };
  const pwBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Change password');
  const pwForm = h('form', { class: 'form', novalidate: true }, pf.currentPassword, pf.newPassword, h('div', { class: 'form-actions' }, pwBtn));
  pwForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    pwBtn.disabled = true;
    showFieldErrors(pf, null);
    try {
      await api.post('/api/account/password', { currentPassword: curPw.value, newPassword: newPw.value });
      curPw.value = '';
      newPw.value = '';
      toast('Password changed. Other devices were signed out.', 'ok');
    } catch (err) {
      showFieldErrors(pf, err);
      toast(err.message, 'error');
    } finally {
      pwBtn.disabled = false;
    }
  });

  const others = sess.sessions.filter((s) => !s.current).length;
  const devices = h('section', { class: 'panel panel-pad' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Devices')),
    h('p', { class: 'muted' }, others ? `You are signed in on ${others} other device${others === 1 ? '' : 's'}.` : 'You are only signed in on this device.'),
    h('div', { class: 'form-actions', style: 'margin-top:14px' },
      others ? h('button', { class: 'btn btn-ghost btn-sm', onclick: async () => {
        try {
          await api.post('/api/account/sessions/revoke-others');
          toast('Other devices signed out', 'ok');
          render(root, ctx);
        } catch (err) { toast(err.message, 'error'); }
      } }, 'Sign out other devices') : null,
      h('button', { class: 'btn btn-danger btn-sm', onclick: async () => {
        try { await api.post('/api/auth/logout'); } catch { /* signed out anyway */ }
        location.href = '/login';
      } }, icon('logout'), 'Sign out')));

  const brokerBox = h('div');
  api.get('/api/broker').then((b) => {
    if (!b.available || !b.account) return;
    clear(brokerBox, h('section', { class: 'panel panel-pad' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Exness connection')),
      h('p', { class: 'muted' }, `Account ${b.account.login} on ${b.account.server}, read-only.`),
      h('div', { style: 'margin-top:12px' }, h('button', { class: 'btn btn-danger btn-sm', onclick: async (e) => {
        if (e.target.dataset.armed !== '1') { e.target.dataset.armed = '1'; e.target.textContent = 'Tap again to disconnect'; return; }
        try { await api.del('/api/broker'); toast('Exness account disconnected', 'ok'); clear(brokerBox); } catch (err) { toast(err.message, 'error'); }
      } }, 'Disconnect Exness'))));
  }).catch(() => {});

  // Appearance: dark or light, remembered on this device.
  const themeOpt = (value, label) => h('button', { type: 'button', class: `theme-opt ${value} ${getTheme() === value ? 'on' : ''}`, 'aria-pressed': String(getTheme() === value), onclick: (e) => {
    setTheme(value);
    e.currentTarget.parentElement.querySelectorAll('.theme-opt').forEach((b) => { const on = b.classList.contains(value); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  } }, h('span', { class: 'theme-preview' }, h('i'), h('i'), h('i')), h('b', null, label));
  const appearance = h('section', { class: 'panel panel-pad' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Appearance')),
    h('div', { class: 'theme-opts' }, themeOpt('dark', 'Dark'), themeOpt('light', 'Light')));

  const install = h('section', { class: 'panel panel-pad install-card' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Install the app')),
    isInstalled()
      ? h('p', { class: 'muted' }, 'You are using the installed TEMPOFX app.')
      : [
          h('p', { class: 'muted' }, 'Install TEMPOFX on your laptop or phone. It opens in its own window with its own icon, like any other app.'),
          h('div', { style: 'margin-top:12px' }, installButton('btn btn-primary btn-sm')),
          h('ol', { class: 'steps' },
            h('li', null, 'Laptop (Chrome): click the install icon at the right end of the address bar, or menu ⋮ → Cast, save and share → Install page as app.'),
            h('li', null, 'Android (Chrome): menu ⋮ → Add to Home screen → Install.'),
            h('li', null, 'iPhone (Safari): Share → Add to Home Screen.')),
        ]);

  const act = h('section', { class: 'panel panel-pad' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Recent account activity')),
    h('div', { class: 'rows' }, activity.activity.map((a) => h('div', { class: 'row' }, h('span', { class: 'grow' }, activityLabel(a.action)), h('span', { class: 'meta' }, timeAgo(a.at))))));

  // Plan summary with a direct way to upgrade or renew.
  const longDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const planName = user.plan === 'promax' ? 'Pro Max' : user.plan === 'pro' ? 'Pro' : 'Free';
  const planCard = h('section', { class: `panel panel-pad plan-mini tier-${user.unlimited ? 'founder' : user.plan} span-12` },
    h('span', { class: 'upgrade-icon' }, icon('crown')),
    h('div', { class: 'grow' },
      h('span', { class: 'plan-now-label' }, 'Your plan'),
      h('h2', null, user.unlimited ? (user.isFounder ? 'Founder: every feature, no limits' : 'Admin: every feature, no limits') : planName),
      h('p', { class: 'muted' }, user.unlimited ? 'Members see Free, Pro and Pro Max on the Plans page.'
        : user.plan === 'free' ? '3 trial analyses, Academy Module 1 and the Assistant. Upgrade for daily signals and the full Academy.'
          : `Active until ${longDate(user.planUntil)}. Renewing adds time on top.`)),
    h('a', { class: `btn ${user.plan === 'free' && !user.unlimited ? 'btn-gold' : 'btn-ghost'} btn-sm`, href: '/plans', 'data-link': true },
      user.unlimited ? 'View plans' : user.plan === 'free' ? 'Upgrade' : 'Manage plan'));

  // Blue check, done inside TEMPOFX: pay online and it switches on by itself (or the manual mobile money route).
  let verifyCard = null;
  if (!user.isVerified && !user.isFounder) {
    const body = h('div', { class: 'verify-body' }, loading(''));
    verifyCard = h('section', { class: 'panel panel-pad verify-card span-12' },
      h('div', { class: 'verify-top' },
        h('div', { class: 'verify-art' }, verifiedBadge()),
        h('div', { class: 'grow' },
          h('h2', null, 'Get the blue check'),
          h('p', { class: 'muted' }, 'A verified badge shows other traders you are a real, trusted member of TEMPOFX.')),
        h('b', { class: 'verify-price' })),
      body);
    const money = (v) => new Intl.NumberFormat('en', { style: 'currency', currency: v.currency || 'GHS', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(v.price);
    const draw = (v) => {
      verifyCard.querySelector('.verify-price').textContent = money(v);
      const r = v.request;
      if (r && r.status === 'pending') {
        return clear(body, h('div', { class: 'verify-status pending' },
          h('span', { class: 'spin-dot' }),
          h('div', null, h('b', null, 'Your request is being reviewed'),
            h('p', null, `Payment reference ${r.paymentRef}, sent ${timeAgo(r.createdAt)}. Your blue check appears here as soon as the payment is confirmed.`))));
      }
      if (v.payOnline) {
        const pay = h('button', { class: 'btn btn-primary', type: 'button' }, `Pay ${money(v)} and get verified`);
        pay.addEventListener('click', () => startCheckout('verify', null, pay));
        return clear(body,
          h('p', { class: 'muted' }, 'Pay with mobile money or any card. Your blue check appears the moment the payment goes through.'),
          h('div', { class: 'form-actions' }, pay));
      }
      if (!v.payTo.number) return clear(body, h('p', { class: 'muted' }, 'Verification opens soon. Check back here.'));
      const payer = h('input', { class: 'input', maxlength: 60, autocomplete: 'name', placeholder: 'Name on the account you paid from' });
      const ref = h('input', { class: 'input', maxlength: 60, autocapitalize: 'characters', placeholder: 'For example 54123456789' });
      const ff = { payerName: field('Paid by', payer), paymentRef: field('Transaction ID', ref, 'You find it in the payment confirmation message.') };
      const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Submit for verification');
      const form = h('form', { class: 'form', novalidate: true }, ff.payerName, ff.paymentRef, submit);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        submit.disabled = true;
        showFieldErrors(ff, null);
        try {
          draw(await api.post('/api/verification/request', { payerName: payer.value, paymentRef: ref.value }));
          toast('Submitted. You will be verified once the payment is confirmed.', 'ok');
        } catch (err) {
          showFieldErrors(ff, err);
          toast(err.message, 'error');
          submit.disabled = false;
        }
      });
      clear(body,
        r && r.status === 'declined' ? h('div', { class: 'alert alert-error' }, h('b', null, 'Your last request was not approved. '), r.note || 'The payment could not be confirmed. Please check the details and try again.') : null,
        h('ol', { class: 'verify-steps' },
          h('li', null, h('b', null, `Send ${money(v)} `), 'by mobile money to ', h('b', null, v.payTo.number), v.payTo.name ? ` (${v.payTo.name})` : '', '.'),
          h('li', null, 'Enter the name you paid from and the transaction ID below.'),
          h('li', null, 'Your blue check appears once the payment is confirmed.')),
        form);
    };
    api.get('/api/verification').then(draw).catch(() => verifyCard.remove());
  }

  // Notifications on this device.
  const notifBox = h('section', { class: 'panel panel-pad' });
  const drawNotif = async () => {
    let st = 'unsupported';
    try { st = await notify.status(); } catch { /* keep unsupported */ }
    const text = {
      on: 'On for this device. You get signals, payments, replies and founder news.',
      off: 'Off on this device. Turn on to know the moment your signal is ready.',
      blocked: 'Blocked in your browser settings. Open the site settings for TEMPOFX and allow notifications.',
      unsupported: 'This browser cannot show notifications. Try Chrome.',
      'needs-install': 'On iPhone: tap Share, then "Add to Home Screen", and turn notifications on from the installed app.',
    }[st];
    const btns = [];
    if (st === 'off') btns.push(h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: async (e) => {
      e.target.disabled = true;
      try { await notify.enable(); toast('Notifications are on', 'ok'); api.post('/api/push/test', {}).catch(() => {}); } catch (err) { toast(err.message, 'error'); }
      drawNotif();
    } }, icon('bell'), 'Turn on'));
    if (st === 'on') {
      btns.push(h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => {
        try { const r = await api.post('/api/push/test', {}); toast(r.sent ? 'Test sent. Check your notifications.' : 'Could not reach this device. Turn notifications off and on again.', r.sent ? 'ok' : 'error'); } catch (err) { toast(err.message, 'error'); }
      } }, 'Send a test'));
      btns.push(h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => { await notify.disable(); toast('Notifications off on this device', 'ok'); drawNotif(); } }, 'Turn off'));
    }
    clear(notifBox,
      h('div', { class: 'panel-head' }, h('h2', null, 'Notifications'), st === 'on' ? h('span', { class: 'badge-role', style: 'color:var(--buy);border-color:rgba(34,195,142,.4)' }, 'On') : null),
      h('div', { class: 'notif-row' }, h('p', { class: 'muted grow', style: 'margin:0' }, text), btns.length ? h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, btns) : null));
  };
  drawNotif();

  clear(root,
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Account'), h('p', { class: 'lede' }, 'Your profile, security and devices.'))),
    h('div', { class: 'dash' },
      head,
      planCard,
      verifyCard,
      h('section', { class: 'panel panel-pad span-7' }, h('div', { class: 'panel-head' }, h('h2', null, 'Profile')), profileForm),
      h('div', { class: 'span-5', style: 'display:grid;gap:18px;align-content:start' },
        h('a', { class: 'panel panel-pad about-link', href: '/invite', 'data-link': true },
          h('span', { class: 'upgrade-icon' }, icon('heart')),
          h('span', { class: 'grow' }, h('b', null, 'Invite friends, earn free Pro'), h('small', null, '7 free days for every friend who upgrades')),
          icon('back', 'flip')),
        h('a', { class: 'panel panel-pad about-link', href: '/about', 'data-link': true },
          h('span', { class: 'upgrade-icon' }, icon('info')),
          h('span', { class: 'grow' }, h('b', null, 'About TEMPOFX'), h('small', null, 'The founder, the story and the mission')),
          icon('back', 'flip')),
        notifBox,
        appearance,
        h('section', { class: 'panel panel-pad' }, h('div', { class: 'panel-head' }, h('h2', null, 'Password')), pwForm),
        install,
        brokerBox,
        devices,
        act)));
}
