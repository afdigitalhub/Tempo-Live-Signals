// Public business pages: pricing, terms, privacy and refunds. Anyone can read them without an account.
import { api } from '../api.js';
import { h, clear, icon, loading } from '../ui.js';

const CONTACT = { email: 'hizroyalliltempo@gmail.com', phone: '+233 59 765 2414', whatsapp: '233597652414', place: 'Elubo, Western Region, Ghana' };
const UPDATED = '9 December 2026';

function shell(title, lede, ...body) {
  return h('article', { class: 'legal' },
    h('header', { class: 'legal-top' },
      h('a', { class: 'legal-brand', href: '/', 'data-link': true }, h('img', { src: '/icons/mark.svg', alt: '' }), h('span', null, 'TEMPOFX ', h('em', null, 'Live signals'))),
      h('nav', { class: 'legal-nav', 'aria-label': 'TEMPOFX' },
        h('a', { href: '/pricing', 'data-link': true }, 'Pricing'),
        h('a', { href: '/about', 'data-link': true }, 'About'),
        h('a', { href: '/login', 'data-link': true }, 'Sign in'))),
    h('h1', null, title),
    lede ? h('p', { class: 'legal-lede' }, lede) : null,
    ...body,
    footer());
}

export function footer() {
  return h('footer', { class: 'legal-foot' },
    h('nav', null,
      h('a', { href: '/pricing', 'data-link': true }, 'Pricing'),
      h('a', { href: '/terms', 'data-link': true }, 'Terms'),
      h('a', { href: '/privacy', 'data-link': true }, 'Privacy'),
      h('a', { href: '/refunds', 'data-link': true }, 'Refunds'),
      h('a', { href: '/about', 'data-link': true }, 'About'),
      h('a', { href: 'https://t.me/tempofxsignals', target: '_blank', rel: 'noopener' }, 'Telegram')),
    h('p', null, `TEMPOFX SIGNALS, ${CONTACT.place}. Email ${CONTACT.email}, phone and WhatsApp ${CONTACT.phone}.`),
    h('p', null, 'Trading forex, gold, indices and crypto carries a high risk of loss. TEMPOFX provides chart analysis and education, not financial advice.'));
}

const sec = (title, ...paras) => h('section', null, h('h2', null, title), ...paras.map((p) => (typeof p === 'string' ? h('p', null, p) : p)));
const list = (...items) => h('ul', null, items.map((i) => h('li', null, i)));

async function pricing(root) {
  clear(root, loading('Loading prices'));
  let d;
  try {
    d = await api.get('/api/public/plans');
  } catch {
    d = null;
  }
  const money = (n) => `GH₵${n}`;
  const cards = d ? d.plans.map((p) => h('div', { class: `price-card ${p.id}` },
    h('h3', null, p.name),
    h('p', { class: 'muted' }, p.tagline),
    p.prices
      ? h('div', { class: 'price-rows' }, d.periods.map((per) => h('div', null, h('span', null, per.label), h('b', null, money(p.prices[per.id])))))
      : h('div', { class: 'price-rows' }, h('div', null, h('span', null, 'Price'), h('b', null, 'Free'))),
    h('ul', null, (p.features || []).map((f) => h('li', null, icon('check'), f))))) : [h('p', null, 'Prices could not be loaded. Please refresh.')];
  clear(root, shell('Pricing',
    'TEMPOFX SIGNALS is an online trading tool. Upload a screenshot of any chart and get a BUY, SELL or WAIT plan with entry, stop loss, two targets and the reasons, plus live charts, a trading journal, an academy and a trader community.',
    h('div', { class: 'price-grid' }, cards),
    sec('How payment works',
      list(
        'Prices are in Ghana cedis (GHS). You pay once for the period you choose: 1 week, 1 month or 3 months.',
        'Pay with Mobile Money (MTN, Telecel, AirtelTigo) or a Visa or Mastercard card through Paystack. TEMPOFX never sees or stores your card details.',
        'Your plan switches on automatically as soon as the payment is confirmed.',
        'Plans do not renew by themselves. Nothing is charged again unless you choose to renew.',
        d && d.verifyPrice ? `Verified blue check on your profile: ${money(d.verifyPrice)}, paid once.` : 'Verified blue check on your profile: a one-time payment.')),
    h('p', null, h('a', { class: 'btn btn-primary', href: '/register', 'data-link': true }, 'Create a free account'))));
}

function terms(root) {
  clear(root, shell('Terms of service', `Last updated ${UPDATED}.`,
    sec('1. Who we are', `TEMPOFX SIGNALS ("TEMPOFX", "we") is an online service run by Adonle Fameye in ${CONTACT.place}. Contact: ${CONTACT.email} or ${CONTACT.phone}.`),
    sec('2. What TEMPOFX provides', 'TEMPOFX analyses chart screenshots you upload and returns a trading plan (BUY, SELL or WAIT, with entry, stop loss and targets), together with live charts, a trading journal, educational lessons, a community and related tools. It is an analysis and education service. It does not hold your money, place trades for you or manage any account.'),
    sec('3. Not financial advice', 'Trading carries a high risk of loss. Analyses are produced automatically and can be wrong. Past results do not guarantee future results. You decide every trade and you are responsible for it. Only trade money you can afford to lose.'),
    sec('4. Your account', 'You must be 18 or older. Keep your password private. One person per account. We may suspend accounts that abuse the service, share accounts, post scams or break the law.'),
    sec('5. Plans and payment', 'Paid plans (Pro and Pro Max) are prepaid for 1 week, 1 month or 3 months at the prices on the Pricing page. Payments are processed by Paystack. A plan starts when the payment is confirmed and ends at the end of the period. Plans never renew automatically. We may change prices for future purchases; a plan you already paid for keeps its price.'),
    sec('6. Fair use', 'Each plan has the daily analysis limits shown on the Pricing page. Do not copy, resell or automate the service, upload unlawful content or try to break its security.'),
    sec('7. Community', 'Posts must be about trading and respectful. No links, phone numbers, account-management offers or investment schemes. We remove content that breaks these rules.'),
    sec('8. Liability', 'TEMPOFX is provided as it is. To the extent the law allows, we are not liable for trading losses or for indirect losses. Our total liability is limited to the amount you paid us in the last 3 months.'),
    sec('9. Changes and law', 'We may update these terms and will show the date of the latest version here. These terms are governed by the laws of Ghana.')));
}

function privacy(root) {
  clear(root, shell('Privacy policy', `Last updated ${UPDATED}.`,
    sec('What we collect', list(
      'Account details: your name, email address, password (stored only as a secure hash) and profile photo if you add one.',
      'What you upload: chart screenshots, MT5 screenshots, journal entries and community posts.',
      'Payments: the plan, amount, date and Paystack reference. Card and Mobile Money details are handled by Paystack; we never see or store them.',
      'Device and security data: sign-in times, device type and IP address, to protect your account.',
      'Notifications: if you allow them, a device token so we can send you alerts.')),
    sec('How we use it', 'To run your account, analyse your charts, activate your plan, keep the service secure, send the notifications you allowed, and improve TEMPOFX. Chart images are sent to our analysis providers only to produce your analysis.'),
    sec('What we do not do', 'We do not sell your data. We do not share it with advertisers.'),
    sec('Your choices', `You can turn notifications off in Account, delete analyses and posts, or ask us to delete your account and data by writing to ${CONTACT.email}.`),
    sec('Contact', `${CONTACT.email}, ${CONTACT.phone}, ${CONTACT.place}.`)));
}

function refunds(root) {
  clear(root, shell('Refund policy', `Last updated ${UPDATED}.`,
    sec('Your money back when', list(
      'You were charged but your plan was not activated.',
      'You were charged twice for the same plan.',
      'You ask within 24 hours of paying and have not used any paid analysis yet.')),
    sec('No refunds for', 'Plans already in use (paid analyses used), the time left on a plan you no longer want, or trading results. Plans never renew by themselves, so you are never charged again without choosing to.'),
    sec('How to ask', `Email ${CONTACT.email} or WhatsApp ${CONTACT.phone} with your account email and the payment reference shown on your Plans page. We reply within 2 working days.`),
    sec('How you are refunded', 'Approved refunds are sent back through Paystack to the same Mobile Money number or card you paid with, usually within 5 to 10 working days depending on your bank or network.')));
}

export async function render(root, ctx) {
  const page = ctx.page;
  document.title = { pricing: 'Pricing', terms: 'Terms of service', privacy: 'Privacy policy', refunds: 'Refund policy' }[page] + ' | TEMPOFX SIGNALS';
  if (page === 'pricing') return pricing(root);
  if (page === 'terms') return terms(root);
  if (page === 'privacy') return privacy(root);
  return refunds(root);
}
