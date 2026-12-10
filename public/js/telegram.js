// TEMPOFX on Telegram: the free channel for everyone, and the VIP group for Pro and Pro Max members.
// The VIP link comes from the server only for paying members.
import { api } from './api.js';
import { h, clear, icon } from './ui.js';

export const TELEGRAM_CHANNEL = 'https://t.me/tempofxsignals';

export function telegramCard({ vipFirst = false } = {}) {
  const vipSlot = h('div', { class: 'tg-row tg-vip-row', hidden: true });
  const channelRow = h('div', { class: 'tg-row' },
    h('span', { class: 'tg-logo', 'aria-hidden': 'true' }, icon('send')),
    h('div', { class: 'grow' },
      h('b', null, 'TEMPOFX Signals on Telegram'),
      h('p', null, 'Daily outlook, signals, lessons and honest recaps of wins and losses.')),
    h('a', { class: 'btn btn-ghost btn-sm', href: TELEGRAM_CHANNEL, target: '_blank', rel: 'noopener' }, 'Join channel'));
  const card = h('section', { class: 'panel panel-pad tg-card' }, vipFirst ? vipSlot : channelRow, vipFirst ? channelRow : vipSlot);
  api.get('/api/telegram').then((r) => {
    vipSlot.hidden = false;
    clear(vipSlot,
      h('span', { class: 'tg-logo vip', 'aria-hidden': 'true' }, icon('crown')),
      h('div', { class: 'grow' },
        h('b', null, 'TEMPOFX VIP group'),
        h('p', null, r.vip ? 'Signals first, live trade updates and questions answered by the founder.' : 'Signals first and live trade updates, for Pro and Pro Max members.')),
      r.vip
        ? h('a', { class: 'btn btn-gold btn-sm', href: r.vip, target: '_blank', rel: 'noopener' }, 'Join VIP')
        : h('a', { class: 'btn btn-ghost btn-sm', href: '/plans', 'data-link': true }, icon('lock'), 'Unlock VIP'));
  }).catch(() => {});
  return card;
}
