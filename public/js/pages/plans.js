import { telegramCard } from '../telegram.js';
import { api } from '../api.js';
import { h, clear, icon, verifiedBadge, toast, loading, errorBlock, field, showFieldErrors, timeAgo } from '../ui.js';

// Plans: pick Free, Pro or Pro Max, pay with MoMo or card on Paystack, and the plan switches on by itself.

const money = (n, currency = 'GHS') => new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(n);
const longDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const PER = { week: 'week', month: 'month', quarter: '3 months' };

function payMethods() {
  return h('div', { class: 'pay-methods' },
    h('span', { class: 'pay-lock' }, icon('shield'), 'Secure checkout by Paystack'),
    h('span', { class: 'pay-chip momo-mtn' }, 'MTN MoMo'),
    h('span', { class: 'pay-chip momo-tel' }, 'Telecel Cash'),
    h('span', { class: 'pay-chip momo-at' }, 'AirtelTigo Money'),
    h('span', { class: 'pay-chip card' }, 'Visa'),
    h('span', { class: 'pay-chip card' }, 'Mastercard'));
}

// After Paystack sends the member back: ask the server (which asks Paystack) until the payment settles.
async function confirmPayment(root, ctx, reference, back) {
  const box = h('div', { class: 'pay-confirm panel' },
    h('span', { class: 'pay-ring' }),
    h('h2', null, 'Confirming your payment'),
    h('p', { class: 'muted' }, 'This takes a few seconds. If you paid with mobile money, approve the prompt on your phone.'));
  clear(root, box);
  history.replaceState(null, '', location.pathname);
  for (let i = 0; i < 30; i += 1) {
    let r;
    try {
      r = await api.post('/api/plans/verify', { reference });
    } catch (err) {
      if (err.status === 404) break;
      await new Promise((res) => setTimeout(res, 3000));
      continue;
    }
    if (!ctx.isCurrent()) return;
    const p = r.payment;
    if (p.status === 'success') {
      ctx.setUser(r.user);
      const isVerify = p.plan === 'verify';
      const name = isVerify ? 'Blue check' : p.plan === 'promax' ? 'Pro Max' : 'Pro';
      clear(root, h('div', { class: 'pay-confirm panel ok' },
        h('span', { class: 'pay-ok' }, isVerify ? verifiedBadge() : icon('check')),
        h('h2', null, isVerify ? 'You are verified' : `Welcome to ${name}`),
        h('p', { class: 'muted' }, isVerify
          ? 'Your blue check now shows next to your name across TEMPOFX.'
          : `Payment received. ${name} is active until ${longDate(p.planUntil)}.`),
        h('div', { class: 'form-actions' },
          h('a', { class: 'btn btn-primary', href: '/analyse', 'data-link': true }, isVerify ? 'Back to TEMPOFX' : 'Analyse a chart'),
          isVerify ? null : h('a', { class: 'btn btn-ghost', href: '/plans', 'data-link': true }, 'See my plan')),
        isVerify ? null : telegramCard({ vipFirst: true })));
      return;
    }
    if (p.status === 'failed' || p.status === 'abandoned') {
      clear(root, h('div', { class: 'pay-confirm panel' },
        h('span', { class: 'pay-bad' }, icon('x')),
        h('h2', null, 'Payment not completed'),
        h('p', { class: 'muted' }, p.message ? `${p.message}. No money was taken for this attempt.` : 'No money was taken for this attempt.'),
        h('div', { class: 'form-actions' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: back }, 'Try again'))));
      return;
    }
    await new Promise((res) => setTimeout(res, 3000));
    if (!ctx.isCurrent()) return;
  }
  clear(root, h('div', { class: 'pay-confirm panel' },
    h('span', { class: 'pay-ring slow' }),
    h('h2', null, 'Still waiting for the payment'),
    h('p', { class: 'muted' }, 'If you approved it, TEMPOFX switches your plan on by itself as soon as Paystack confirms it. You can leave this page; nothing else is needed.'),
    h('div', { class: 'form-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: back }, 'Back to plans'))));
}

// Members in Ghana see cedis; everyone else sees US dollars. A member can switch on the Plans page.
export function preferredCurrency() {
  try { const v = localStorage.getItem('tfx.currency'); if (v === 'GHS' || v === 'USD') return v; } catch { /* storage unavailable */ }
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  return tz === 'Africa/Accra' || !tz ? 'GHS' : 'USD';
}

export async function startCheckout(plan, period, btn, currency = preferredCurrency()) {
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Opening secure checkout'; }
  try {
    const r = await api.post('/api/plans/checkout', { plan, period, currency });
    location.href = r.authorizationUrl;
  } catch (err) {
    toast(err.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

export async function render(root, ctx) {
  const qs = new URLSearchParams(location.search);
  const reference = qs.get('reference') || qs.get('trxref');
  if (reference) return confirmPayment(root, ctx, reference, () => render(root, ctx));

  clear(root, loading('Loading plans'));
  let data, quota;
  try {
    [data, quota] = await Promise.all([api.get(`/api/plans?currency=${preferredCurrency()}`), api.get('/api/analyses/quota').catch(() => null)]);
  } catch (err) {
    return clear(root, errorBlock(err.message, () => render(root, ctx)));
  }
  const cur = data.current;
  let period = 'month';

  // Where the member stands now.
  const planName = (id) => (data.plans.find((p) => p.id === id) || {}).name || id;
  const status = h('section', { class: `plan-now panel tier-${cur.unlimited ? 'founder' : cur.plan}` },
    h('div', { class: 'plan-now-main' },
      h('span', { class: 'plan-now-label' }, 'Your plan'),
      h('b', { class: 'plan-now-name' }, cur.unlimited ? (ctx.user.isFounder ? 'Founder' : 'Admin') : planName(cur.plan)),
      h('span', { class: 'plan-now-detail' },
        cur.unlimited ? 'Every feature, no limits.'
          : cur.plan === 'free'
            ? (quota ? `${quota.remaining} of ${quota.limit} trial analyses left` : 'Trial')
            : `Active until ${longDate(cur.until)}`)),
    quota && !cur.unlimited && cur.plan !== 'free'
      ? h('div', { class: 'plan-now-meter' },
          h('span', null, `${quota.remaining} of ${quota.limit} analyses left today`),
          h('i', null, h('i', { style: `width:${Math.round((quota.remaining / quota.limit) * 100)}%` })))
      : null);

  const toggle = h('div', { class: 'period-toggle', role: 'radiogroup', 'aria-label': 'How long' });

  // Pay by Mobile Money while online checkout is not live: the founder confirms and the plan switches on.
  const usd = data.currency === 'USD';
  const momoOn = !data.payments.ready && data.momo && data.momo.number && !usd;
  const currencySwitch = h('div', { class: 'cur-switch', role: 'radiogroup', 'aria-label': 'Currency' },
    [['GHS', 'GH₵ Ghana'], ['USD', 'US$ Other countries']].map(([c, l]) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(data.currency === c), class: data.currency === c ? 'on' : '',
      onclick: () => { try { localStorage.setItem('tfx.currency', c); } catch { /* storage unavailable */ } render(root, ctx); },
    }, l)));
  const momoBox = h('section', { class: 'panel panel-pad momo-pay', id: 'momo-pay', hidden: true });
  const PERIOD_TEXT = { week: '1 week', month: '1 month', quarter: '3 months' };
  const drawMomoStatus = (m) => {
    data.momo = m;
    const last = m.last;
    if (m.pending && last) {
      momoBox.hidden = false;
      clear(momoBox,
        h('div', { class: 'momo-status pending' },
          h('span', { class: 'spin-dot' }),
          h('div', null,
            h('b', null, `Payment received for checking: ${planName(last.plan)}, ${PERIOD_TEXT[last.period]}`),
            h('p', null, `Transaction ID ${last.momoRef}, sent ${timeAgo(last.createdAt)}. The TEMPOFX team is confirming it on Mobile Money. Your plan switches on as soon as it is approved, and you will get a notification.`))));
      return true;
    }
    return false;
  };
  const openMomo = (p) => {
    const price = p.prices[period];
    const ref = h('input', { class: 'input', maxlength: 40, inputmode: 'numeric', autocomplete: 'off', placeholder: 'For example 52134567890' });
    const payer = h('input', { class: 'input', maxlength: 60, autocomplete: 'name', placeholder: 'Name on the MoMo account' });
    const num = h('input', { class: 'input', maxlength: 15, inputmode: 'tel', autocomplete: 'tel', placeholder: 'For example 0241234567' });
    const ff = {
      momoRef: field('Transaction ID', ref, 'It is in the confirmation SMS you get after paying.'),
      payerName: field('Name you paid from', payer),
      payerNumber: field('MoMo number you paid from', num),
    };
    const submit = h('button', { class: `btn ${p.id === 'promax' ? 'btn-gold' : 'btn-primary'} btn-block`, type: 'submit' }, 'I have paid, activate my plan');
    const form = h('form', { class: 'form momo-form', novalidate: true }, ff.momoRef, ff.payerName, ff.payerNumber, submit);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      submit.disabled = true;
      showFieldErrors(ff, null);
      try {
        const r = await api.post('/api/plans/momo', { plan: p.id, period, momoRef: ref.value, payerName: payer.value, payerNumber: num.value });
        drawMomoStatus(r.momo);
        draw();
        toast('Sent. Your plan switches on as soon as the payment is confirmed.', 'ok');
        momoBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (err) {
        showFieldErrors(ff, err);
        toast(err.message, 'error');
        submit.disabled = false;
      }
    });
    const copy = h('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, 'Copy number');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(data.momo.number); toast('Number copied', 'ok'); } catch { toast(data.momo.number); }
    });
    const last = data.momo.last;
    momoBox.hidden = false;
    clear(momoBox,
      h('div', { class: 'panel-head' },
        h('div', null,
          h('h2', null, `Pay for ${p.name}, ${PERIOD_TEXT[period]}`),
          h('p', { class: 'muted' }, 'Pay with Mobile Money. Your plan switches on as soon as the TEMPOFX team confirms the payment.')),
        h('b', { class: 'momo-amount' }, money(price, data.currency))),
      last && last.status === 'declined'
        ? h('div', { class: 'alert alert-error' }, h('b', null, 'Your last payment could not be confirmed. '), last.note || 'Please check the Transaction ID and try again.')
        : null,
      h('div', { class: 'momo-to' },
        h('span', { class: 'muted' }, 'Send to this MoMo number'),
        h('b', { class: 'momo-number' }, data.momo.number),
        data.momo.name ? h('span', null, `Name: ${data.momo.name}`) : null,
        copy),
      h('ol', { class: 'momo-steps' },
        h('li', null, 'Open your MoMo menu or app and choose Send money (MTN, Telecel Cash or AirtelTigo Money).'),
        h('li', null, 'Send exactly ', h('b', null, money(price, data.currency)), ' to ', h('b', null, data.momo.number), '. For the reference, write ', h('b', null, 'TEMPOFX'), '.'),
        h('li', null, 'Copy the Transaction ID from the confirmation SMS and enter it below.')),
      form);
    momoBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const grid = h('div', { class: 'plan-grid' });

  const card = (p) => {
    const isCurrent = !cur.unlimited && cur.plan === p.id;
    const rank = { free: 0, pro: 1, promax: 2 };
    const lower = !cur.unlimited && rank[p.id] < rank[cur.plan];
    let cta;
    if (cur.unlimited) cta = h('span', { class: 'plan-cta-note' }, 'Included in your account');
    else if (p.id === 'free') cta = h('span', { class: 'plan-cta-note' }, isCurrent ? 'Your current plan' : 'Included with every account');
    else if (lower) cta = h('span', { class: 'plan-cta-note' }, `Available after ${planName(cur.plan)} ends`);
    else if (!data.payments.ready && usd) cta = h('button', { class: 'btn btn-ghost btn-block', type: 'button', disabled: true }, 'Card payments open soon');
    else if (!data.payments.ready && !momoOn) cta = h('button', { class: 'btn btn-ghost btn-block', type: 'button', disabled: true }, 'Payments open shortly');
    else if (!data.payments.ready && data.momo.pending) cta = h('button', { class: 'btn btn-ghost btn-block', type: 'button', disabled: true }, 'Payment being confirmed');
    else if (!data.payments.ready) {
      const btn = h('button', { class: `btn ${p.id === 'promax' ? 'btn-gold' : 'btn-primary'} btn-block`, type: 'button' },
        isCurrent ? `Add ${period === 'quarter' ? '3 months' : `1 ${period}`} to ${p.name}` : `Get ${p.name}`);
      btn.addEventListener('click', () => openMomo(p));
      cta = btn;
    }
    else {
      const btn = h('button', { class: `btn ${p.id === 'promax' ? 'btn-gold' : 'btn-primary'} btn-block`, type: 'button' },
        isCurrent ? `Add ${period === 'quarter' ? '3 months' : `1 ${period}`} to ${p.name}` : `Get ${p.name}`);
      btn.addEventListener('click', () => startCheckout(p.id, period, btn, data.currency));
      cta = btn;
    }
    const price = p.prices ? p.prices[period] : 0;
    const perDay = p.prices ? price / { week: 7, month: 30, quarter: 90 }[period] : 0;
    return h('article', { class: `plan-card tier-${p.id} ${isCurrent ? 'current' : ''}` },
      p.id === 'pro' ? h('span', { class: 'plan-flag' }, 'Recommended') : null,
      isCurrent ? h('span', { class: 'plan-flag current' }, 'Current plan') : null,
      h('header', null,
        h('h2', null, p.name, p.id === 'promax' ? verifiedBadge() : null),
        h('p', { class: 'muted' }, p.tagline)),
      h('div', { class: 'plan-price' },
        p.prices
          ? [h('b', null, money(price, data.currency)), h('span', null, `/ ${PER[period]}`)]
          : [h('b', null, money(0, data.currency)), h('span', null, 'forever')]),
      h('p', { class: 'plan-sub' }, p.prices ? `About ${usd ? `$${perDay.toFixed(2)}` : money(Math.max(1, Math.round(perDay)), data.currency)} a day` : 'No card needed'),
      h('ul', { class: 'plan-features' }, p.features.map((f) => h('li', null, icon('check'), f))),
      h('div', { class: 'plan-cta' }, cta));
  };

  const draw = () => {
    clear(toggle, data.periods.map((pd) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(pd.id === period), class: pd.id === period ? 'on' : '',
      onclick: () => { period = pd.id; draw(); },
    }, pd.label, pd.id === 'quarter' ? h('small', null, 'Best value') : null)));
    clear(grid, data.plans.map(card));
  };
  draw();
  if (momoOn) drawMomoStatus(data.momo);

  const paid = data.history.filter((p) => p.status === 'success');
  clear(root,
    h('div', { class: 'page-head' }, h('div', null,
      h('h1', null, 'Plans'),
      h('p', { class: 'lede' }, usd
        ? 'Prices in US dollars for traders outside Ghana. Pay with any Visa or Mastercard; your plan switches on the moment the payment goes through.'
        : momoOn
        ? 'Pay with Mobile Money (MTN, Telecel or AirtelTigo). Your plan switches on as soon as the payment is confirmed.'
        : 'Pay with mobile money or any card. Your plan switches on the moment the payment goes through.'))),
    status,
    data.current.plan !== 'free' || data.current.unlimited ? telegramCard({ vipFirst: true }) : null,
    h('div', { class: 'plans-bar' }, toggle, currencySwitch, momoOn || usd ? null : payMethods()),
    grid,
    usd ? h('p', { class: 'cur-note' }, data.payments.ready
      ? `Prices in US dollars. Paystack charges your card in Ghana cedis (about GH₵${data.usdRate} for $1) and your bank converts it. Visa and Mastercard from any country work.`
      : 'Prices in US dollars for members outside Ghana. International card payments open very soon. In Ghana? Choose GH₵ above to pay with Mobile Money.') : null,
    momoBox,
    h('section', { class: 'plan-facts panel panel-pad' },
      momoOn
        ? h('div', null, h('b', null, 'Quick'), h('p', null, 'The TEMPOFX team confirms Mobile Money payments and switches your plan on, usually within minutes.'))
        : h('div', null, h('b', null, 'Instant'), h('p', null, 'Paystack confirms your payment and TEMPOFX turns your plan on by itself, usually within seconds.')),
      h('div', null, h('b', null, 'No auto-charge'), h('p', null, 'Plans end on their own. You only pay again if you choose to renew.')),
      h('div', null, h('b', null, 'From anywhere'), h('p', null, usd ? 'TEMPOFX works in every country, in your own time zone. Cards from any country work; your bank converts the amount for you.' : 'Prices are in Ghana cedis. Cards from any country work; your bank converts the amount for you.'))),
    cur.unlimited ? null : h('a', { class: 'upgrade-card plan-invite', href: '/invite', 'data-link': true },
      h('span', { class: 'upgrade-icon' }, icon('heart')),
      h('div', { class: 'grow' }, h('b', null, 'Or earn Pro for free'), h('p', null, 'Invite friends. Every friend who upgrades adds 7 free days to your plan.')),
      h('span', { class: 'btn btn-gold btn-sm' }, 'Get my link')),
    paid.length
      ? h('section', { class: 'panel panel-pad' },
          h('div', { class: 'panel-head' }, h('h2', null, 'Your payments')),
          h('div', { class: 'rows' }, paid.map((p) => h('div', { class: 'row' },
            h('span', { class: 'grow' }, p.plan === 'verify' ? 'Blue check' : `${planName(p.plan)}, ${p.period === 'quarter' ? '3 months' : `1 ${p.period}`}`),
            h('span', { class: 'meta' }, `${money(p.amount, p.currency)}  ${new Date(p.paidAt).toLocaleDateString()}`)))))
      : null,
    h('p', { class: 'plan-foot muted' }, 'Trading carries risk. TEMPOFX signals are analysis to help your decisions, not a promise of profit.'));
}
