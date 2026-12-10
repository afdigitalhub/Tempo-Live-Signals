// TEMPOFX on Telegram: the free channel for everyone. (The VIP group link is only given to paying members.)
import { h, icon } from './ui.js';

export const TELEGRAM_CHANNEL = 'https://t.me/tempofxsignals';

export function telegramCard() {
  return h('section', { class: 'panel panel-pad tg-card' },
    h('div', { class: 'tg-row' },
      h('span', { class: 'tg-logo', 'aria-hidden': 'true' }, icon('send')),
      h('div', { class: 'grow' },
        h('b', null, 'TEMPOFX Signals on Telegram'),
        h('p', null, 'Daily outlook, signals, lessons and honest recaps of wins and losses.')),
      h('a', { class: 'btn btn-primary btn-sm', href: TELEGRAM_CHANNEL, target: '_blank', rel: 'noopener' }, 'Join channel')));
}
