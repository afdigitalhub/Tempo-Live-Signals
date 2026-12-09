// Invite friends: a personal link, simple rules, and the free days earned.
import { api } from '../api.js';
import { h, clear, icon, toast, timeAgoLong, loading, errorBlock } from '../ui.js';

export async function render(root, ctx) {
  clear(root, loading('Loading your invite link'));
  let d;
  try {
    d = await api.get('/api/invite');
  } catch (err) {
    return clear(root, errorBlock(err.message, () => render(root, ctx)));
  }
  const first = ctx.user.displayName.split(' ')[0];
  const message = `I use TEMPOFX for my chart analysis: one screenshot gives you BUY, SELL or WAIT with the entry, stop loss and targets. Join with my link and get ${d.friendBonus} extra free analyses: ${d.link}`;
  const copy = async (text, what) => {
    try { await navigator.clipboard.writeText(text); toast(`${what} copied`, 'ok'); } catch { toast('Copy did not work here. Press and hold the link to copy it.', 'error'); }
  };
  const share = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: 'Join me on TEMPOFX', text: message }); return; } catch (err) { if (err && err.name === 'AbortError') return; }
    }
    copy(message, 'Invite message');
  };

  clear(root,
    h('div', { class: 'page-head' }, h('div', null,
      h('h1', null, 'Invite friends, earn free Pro'),
      h('p', { class: 'lede' }, `Share your link, ${first}. Every friend who upgrades gives you ${d.rewardDays} free days, automatically.`))),
    h('section', { class: 'inv-hero panel' },
      h('div', { class: 'inv-link-box' },
        h('span', { class: 'inv-label' }, 'Your invite link'),
        h('div', { class: 'inv-link' }, h('input', { class: 'input', value: d.link, readonly: true, 'aria-label': 'Your invite link', onclick: (e) => e.target.select() }),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => copy(d.link, 'Link') }, icon('link'), 'Copy')),
        h('div', { class: 'inv-actions' },
          h('a', { class: 'btn btn-whatsapp', href: `https://wa.me/?text=${encodeURIComponent(message)}`, target: '_blank', rel: 'noopener' }, icon('chat'), 'Share on WhatsApp'),
          h('a', { class: 'btn btn-ghost', href: `https://t.me/share/url?url=${encodeURIComponent(d.link)}&text=${encodeURIComponent(message.replace(`: ${d.link}`, '.'))}`, target: '_blank', rel: 'noopener' }, icon('send'), 'Telegram'),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: share }, icon('upload'), 'More'))),
      h('div', { class: 'inv-code' }, h('span', { class: 'inv-label' }, 'Or give them your code'), h('b', null, d.code))),
    h('div', { class: 'stat-strip inv-stats panel' },
      h('div', null, h('span', null, 'Friends joined'), h('b', null, String(d.stats.joined))),
      h('div', null, h('span', null, 'Friends upgraded'), h('b', null, String(d.stats.paid))),
      h('div', null, h('span', null, 'Free days earned'), h('b', null, String(d.stats.daysEarned)))),
    h('section', { class: 'panel panel-pad inv-how' },
      h('h2', null, 'How it works'),
      h('ol', { class: 'inv-steps' },
        h('li', null, h('b', null, 'Share your link'), h('span', null, 'Send it on WhatsApp, Telegram, your status or your group.')),
        h('li', null, h('b', null, 'Your friend joins'), h('span', null, `They get ${d.friendBonus} extra free analyses to try TEMPOFX.`)),
        h('li', null, h('b', null, 'They upgrade, you earn'), h('span', null, `When they buy their first Pro or Pro Max plan, ${d.rewardDays} free days are added to your account at once. On Free you get Pro; on a paid plan you get more time on it.`))),
      h('p', { class: 'faint inv-fine' }, 'Each friend counts once. There is no limit to how many friends you can invite.')),
    h('section', { class: 'panel panel-pad' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Your friends'), d.friends.length ? h('span', { class: 'muted' }, `${d.friends.length} joined`) : null),
      d.friends.length
        ? h('div', { class: 'rows' }, d.friends.map((f) => h('div', { class: 'row' },
            h('span', { class: 'grow' }, h('span', { class: 'title' }, f.name), h('span', { class: 'meta' }, `Joined ${timeAgoLong(f.joinedAt)}`)),
            f.status === 'paid' ? h('span', { class: 'inv-badge paid' }, icon('check'), 'Upgraded') : h('span', { class: 'inv-badge' }, 'Joined'))))
        : h('p', { class: 'empty-inline' }, h('b', null, 'No friends yet'), 'Share your link above. Friends who join will show here.')));
}
