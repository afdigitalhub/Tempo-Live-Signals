// About TEMPOFX: the founder, the story and the mission. Public, so people can read it before signing up.
import { api } from '../api.js';
import { footer as legalFooter } from './legal.js';
import { h, clear, icon, verifiedBadge, founderBadge, loading, errorBlock } from '../ui.js';

const VALUES = [
  ['A plan before every trade', 'Every BUY or SELL comes with an entry, a stop loss, two targets and the reasons. When there is no clean trade, TEMPOFX says WAIT.'],
  ['Risk comes first', 'Lot size from your own balance and risk, a stop loss on every plan, and no promises of profit. Trading carries risk, and TEMPOFX says so.'],
  ['Learn as you trade', 'The Academy, your journal and your signal performance report help you grow as a trader, not just copy calls.'],
];

function initials(name) {
  return (name || 'T').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
}

export async function render(root, ctx) {
  const isPublic = Boolean(ctx.public);
  clear(root, loading('Loading'));
  let data;
  try {
    data = await api.get('/api/public/about');
  } catch (err) {
    return clear(root, errorBlock(err.message, () => render(root, ctx)));
  }
  const a = data.about;
  const roles = (a.roles || '').split(',').map((r) => r.trim()).filter(Boolean);
  const links = [
    a.whatsapp ? h('a', { class: 'btn btn-primary', href: `https://wa.me/${a.whatsapp}`, target: '_blank', rel: 'noopener' }, icon('chat'), 'WhatsApp') : null,
    a.telegram ? h('a', { class: 'btn btn-ghost', href: a.telegram, target: '_blank', rel: 'noopener' }, icon('send'), 'Telegram') : null,
    a.instagram ? h('a', { class: 'btn btn-ghost', href: a.instagram, target: '_blank', rel: 'noopener' }, icon('image'), 'Instagram') : null,
    a.tiktok ? h('a', { class: 'btn btn-ghost', href: a.tiktok, target: '_blank', rel: 'noopener' }, icon('analyse'), 'TikTok') : null,
  ].filter(Boolean);

  const photo = data.photoUrl
    ? h('img', { src: data.photoUrl, alt: `${a.name}, ${a.title}` })
    : h('span', { class: 'ab-initials', 'aria-hidden': 'true' }, initials(a.name));

  const page = h('article', { class: 'about' },
    h('section', { class: 'ab-hero' },
      h('div', { class: 'ab-photo' }, photo),
      h('div', { class: 'ab-who' },
        h('p', { class: 'ab-kicker' }, 'The founder'),
        h('h1', null, a.name, verifiedBadge()),
        h('div', { class: 'ab-badges' }, founderBadge(), a.location ? h('span', { class: 'ab-loc' }, a.location) : null),
        h('p', { class: 'ab-title' }, a.title),
        roles.length ? h('ul', { class: 'ab-roles' }, roles.map((r) => h('li', null, r))) : null,
        links.length ? h('div', { class: 'ab-links' }, links) : null)),
    h('p', { class: 'ab-headline' }, a.headline),
    h('section', { class: 'ab-story' }, a.story.split(/\n\n+/).map((p) => h('p', null, p))),
    h('section', { class: 'ab-mission' }, h('h2', null, 'Our mission'), h('p', null, a.mission)),
    h('section', { class: 'ab-values' },
      h('h2', null, 'What TEMPOFX stands for'),
      h('div', { class: 'ab-values-grid' }, VALUES.map(([t, d]) => h('div', { class: 'ab-value' }, h('b', null, t), h('p', null, d))))),
    h('section', { class: 'ab-cta panel' },
      h('div', null,
        h('h2', null, isPublic ? 'Try TEMPOFX free' : 'Put TEMPOFX to work'),
        h('p', { class: 'muted' }, isPublic ? 'Create your account and get 3 chart analyses free. No card needed.' : 'Upload a chart screenshot and get your trading plan in seconds.')),
      h('a', { class: 'btn btn-primary', href: isPublic ? '/register' : '/analyse', 'data-link': true }, isPublic ? 'Create free account' : 'Analyse a chart')),
    h('p', { class: 'ab-foot faint' }, 'TEMPOFX gives chart analysis and education. It is not financial advice, and trading forex, gold, indices and crypto carries risk. Only trade money you can afford to lose.'));

  if (!isPublic) return clear(root, page);
  clear(root, h('div', { class: 'ab-public' },
    h('header', { class: 'ab-top' },
      h('a', { class: 'brand', href: '/login', 'data-link': true }, h('img', { src: '/icons/mark.svg', alt: '' }), h('span', { class: 'brand-name' }, h('b', null, 'TEMPOFX'), h('small', null, 'Live signals'))),
      h('span', { class: 'spacer' }),
      h('a', { class: 'btn btn-ghost btn-sm', href: '/pricing', 'data-link': true }, 'Pricing'),
      h('a', { class: 'btn btn-ghost btn-sm', href: '/login', 'data-link': true }, 'Sign in'),
      h('a', { class: 'btn btn-primary btn-sm', href: '/register', 'data-link': true }, 'Create account')),
    h('main', { class: 'ab-main' }, page, legalFooter())));
  document.title = `About ${a.name}, founder of TEMPOFX | TEMPOFX LIVE SIGNALS`;
  return undefined;
}
