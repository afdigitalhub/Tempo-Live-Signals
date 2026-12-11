// Community: TEMPOFX traders share ideas, lessons, questions and chart screenshots.
import { api } from '../api.js';
import { h, clear, icon, avatar, verifiedBadge, planBadge, toast, timeAgoLong, loading, errorBlock } from '../ui.js';

const TOPICS = [
  { id: 'forex', label: 'Forex trading', hint: 'Ideas and analysis on gold, currencies and indices' },
  { id: 'signals', label: 'TEMPOFX signals', hint: 'How a signal played out, tips for using the app' },
  { id: 'lessons', label: 'Wins and lessons', hint: 'What worked, what you learned, what helped you' },
  { id: 'questions', label: 'Questions', hint: 'Ask the community anything about trading' },
];
const topicLabel = (id) => (TOPICS.find((t) => t.id === id) || { label: id }).label;
const IDEA_PAIRS = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'GBPJPY', 'XAGUSD', 'USDCHF', 'AUDUSD', 'NZDUSD', 'USDCAD', 'EURJPY', 'EURGBP', 'AUDJPY',
  'US30', 'NAS100', 'SPX500', 'GER40', 'UK100', 'USOIL', 'UKOIL', 'BTCUSD', 'ETHUSD', 'SOLUSD'];
const OUTCOME_LABEL = { tp: 'Hit target', sl: 'Hit stop loss', be: 'Break-even' };

// A trade idea's pair, direction and result. Its author marks how it ended.
function ideaBar(post) {
  const bar = h('div', { class: 'cm-idea' });
  const paint = () => {
    const i = post.idea;
    clear(bar,
      h('span', { class: `decision ${i.direction}` }, i.direction), h('b', { class: 'cm-idea-pair' }, i.pair),
      i.outcome ? h('span', { class: `cm-outcome ${i.outcome}` }, icon(i.outcome === 'tp' ? 'check' : i.outcome === 'sl' ? 'x' : 'pause'), OUTCOME_LABEL[i.outcome])
        : h('span', { class: 'cm-outcome open' }, icon('clock'), 'Running'),
      post.canMarkResult && !i.outcome ? h('span', { class: 'cm-mark' }, h('small', null, 'How did it end?'),
        [['tp', 'TP'], ['sl', 'SL'], ['be', 'BE']].map(([v, l]) => h('button', { type: 'button', class: `cm-mark-btn ${v}`, onclick: async () => {
          try { const r = await api.post(`/api/community/posts/${post.id}/result`, { outcome: v }); post.idea = r.post.idea; paint(); toast('Result saved', 'ok'); } catch (err) { toast(err.message, 'error'); }
        } }, l))) : null);
  };
  paint();
  return bar;
}

const REASONS = [['scam', 'Scam or fake promise'], ['spam', 'Spam or advertising'], ['abuse', 'Rude or abusive'], ['other', 'Something else']];

// Keeps every "9 hours ago" correct while the page is open.
function timeEl(iso) {
  const el = h('time', { datetime: iso, title: new Date(iso).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' }), 'data-live': true }, timeAgoLong(iso));
  return el;
}
function refreshTimes(root) {
  root.querySelectorAll('time[data-live]').forEach((t) => { t.textContent = timeAgoLong(t.getAttribute('datetime')); });
}

async function shrink(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('This file could not be opened as a picture. Use a PNG, JPG or WebP image.'); }
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  let blob = await new Promise((res) => c.toBlob(res, 'image/webp', 0.88));
  if (!blob || blob.type !== 'image/webp') blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.86));
  return blob;
}

function lightbox(src) {
  const close = () => { box.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const box = h('div', { class: 'cm-lightbox', role: 'dialog', 'aria-label': 'Picture', onclick: close },
    h('img', { src, alt: '' }), h('button', { class: 'icon-btn cm-lb-close', type: 'button', 'aria-label': 'Close' }, icon('x')));
  document.addEventListener('keydown', esc);
  document.body.append(box);
}

// Community authors carry "name"; the shared avatar helper expects "displayName".
const authorAvatar = (a, size = '') => avatar({ displayName: a.name, avatarUrl: a.avatarUrl, isFounder: a.isFounder }, size);

function nameLine(a) {
  return h('span', { class: 'cm-name' },
    h('b', null, a.name), a.isVerified ? verifiedBadge() : null,
    a.isFounder ? h('span', { class: 'cm-role founder' }, 'Founder') : a.isAdmin ? h('span', { class: 'cm-role' }, 'Admin') : null,
    a.plan && a.plan !== 'free' ? planBadge({ plan: a.plan }) : null);
}

function menu(btn, items) {
  document.querySelectorAll('.cm-menu').forEach((m) => m.remove());
  const m = h('div', { class: 'cm-menu', role: 'menu' }, items.filter(Boolean).map(([label, ic, fn, cls]) =>
    h('button', { type: 'button', role: 'menuitem', class: cls || '', onclick: () => { m.remove(); fn(); } }, icon(ic), label)));
  btn.parentElement.append(m);
  const off = (e) => { if (!m.contains(e.target) && e.target !== btn) { m.remove(); document.removeEventListener('click', off, true); } };
  setTimeout(() => document.addEventListener('click', off, true), 0);
}

function reportSheet(target) {
  const close = () => wrap.remove();
  const wrap = h('div', { class: 'tm-sheet-backdrop', onclick: (e) => { if (e.target === wrap) close(); } },
    h('div', { class: 'tm-sheet', role: 'dialog', 'aria-label': 'Report' },
      h('div', { class: 'tm-sheet-head' }, h('b', null, 'Report to the TEMPOFX team'), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: close }, icon('x'))),
      h('p', { class: 'muted tm-note' }, 'Reports are private. The founder reviews them and removes anything that breaks the rules.'),
      h('div', { class: 'tm-opts' }, REASONS.map(([reason, label]) => h('button', { class: 'tm-opt', type: 'button', onclick: async () => {
        try { await api.post('/api/community/report', { ...target, reason }); toast('Thank you. The TEMPOFX team will review it.', 'ok'); } catch (err) { toast(err.message, 'error'); }
        close();
      } }, label)))));
  document.body.append(wrap);
}

function comments(post, wrap, ctx, onCount) {
  const list = h('div', { class: 'cm-comments' }, loading(''));
  const input = h('textarea', { class: 'input cm-reply', rows: 1, maxlength: 1000, placeholder: 'Write a reply', 'aria-label': 'Write a reply' });
  const send = h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, 'Reply');
  const form = h('form', { class: 'cm-reply-form' }, avatar(ctx.user, 'sm'), input, send);
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 160)}px`; });
  const row = (c) => {
    const more = h('button', { class: 'icon-btn cm-more', type: 'button', 'aria-label': 'More' }, icon('more'));
    const el = h('div', { class: 'cm-comment' }, authorAvatar(c.author, 'sm'),
      h('div', { class: 'cm-comment-body' },
        h('div', { class: 'cm-comment-head' }, nameLine(c.author), timeEl(c.createdAt)),
        h('p', null, c.body)),
      h('div', { class: 'cm-menu-wrap' }, more));
    more.addEventListener('click', () => menu(more, [
      ['Report', 'flag', () => reportSheet({ commentId: c.id })],
      c.canDelete ? ['Delete', 'trash', async () => {
        try { await api.del(`/api/community/comments/${c.id}`); el.remove(); onCount(-1); } catch (err) { toast(err.message, 'error'); }
      }, 'danger'] : null,
    ]));
    return el;
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    send.disabled = true;
    try {
      const r = await api.post(`/api/community/posts/${post.id}/comments`, { body: input.value });
      list.querySelector('.cm-empty-c')?.remove();
      list.append(row(r.comment));
      input.value = '';
      input.style.height = 'auto';
      onCount(1);
    } catch (err) { toast(err.message, 'error'); }
    send.disabled = false;
  });
  clear(wrap, list, form);
  api.get(`/api/community/posts/${post.id}/comments`).then((r) => {
    clear(list, r.comments.length ? r.comments.map(row) : h('p', { class: 'cm-empty-c faint' }, 'No replies yet. Start the conversation.'));
  }).catch((err) => clear(list, h('p', { class: 'muted' }, err.message)));
}

function postCard(post, ctx, { open = false, onRemoved } = {}) {
  const likeCount = h('span', null, String(post.likes));
  const commentCount = h('span', null, String(post.comments));
  const likeBtn = h('button', { class: `cm-act ${post.liked ? 'liked' : ''}`, type: 'button', 'aria-pressed': String(post.liked), 'aria-label': 'Like' }, icon('heart'), likeCount);
  const commentBtn = h('button', { class: 'cm-act', type: 'button', 'aria-label': 'Replies' }, icon('chat'), commentCount);
  const thread = h('div', { class: 'cm-thread', hidden: !open });
  const more = h('button', { class: 'icon-btn cm-more', type: 'button', 'aria-label': 'More' }, icon('more'));
  const long = post.body.length > 600;
  const text = h('p', { class: `cm-text ${long && !open ? 'clamp' : ''}` }, post.body);
  const readMore = long && !open ? h('button', { class: 'cm-readmore', type: 'button', onclick: (e) => { text.classList.remove('clamp'); e.currentTarget.remove(); } }, 'Read more') : null;

  const card = h('article', { class: `cm-post ${post.pinned ? 'pinned' : ''}` },
    post.pinned ? h('div', { class: 'cm-pin' }, icon('pin'), 'Pinned by the TEMPOFX team') : null,
    h('header', { class: 'cm-head' },
      authorAvatar(post.author),
      h('div', { class: 'cm-who' }, nameLine(post.author), h('div', { class: 'cm-meta' }, timeEl(post.createdAt), h('a', { class: `cm-topic t-${post.topic}`, href: `/community?topic=${post.topic}`, 'data-link': true }, topicLabel(post.topic)))),
      h('div', { class: 'cm-menu-wrap' }, more)),
    post.idea ? ideaBar(post) : null,
    text, readMore,
    post.imageUrl ? h('button', { class: 'cm-image', type: 'button', 'aria-label': 'Open picture', onclick: () => lightbox(post.imageUrl) }, h('img', { src: post.imageUrl, alt: `Picture shared by ${post.author.name}`, loading: 'lazy' })) : null,
    h('footer', { class: 'cm-actions' }, likeBtn, commentBtn,
      h('a', { class: 'cm-act cm-open', href: `/community/${post.id}`, 'data-link': true }, 'Open')),
    thread);

  let liking = false;
  likeBtn.addEventListener('click', async () => {
    if (liking) return;
    liking = true;
    const next = !post.liked;
    post.liked = next;
    post.likes += next ? 1 : -1;
    likeBtn.classList.toggle('liked', next);
    likeBtn.setAttribute('aria-pressed', String(next));
    likeCount.textContent = String(post.likes);
    try {
      const r = await api.post(`/api/community/posts/${post.id}/like`, { liked: next });
      post.likes = r.likes;
      likeCount.textContent = String(r.likes);
    } catch (err) { toast(err.message, 'error'); }
    liking = false;
  });
  const onCount = (d) => { post.comments = Math.max(0, post.comments + d); commentCount.textContent = String(post.comments); };
  const openThread = () => {
    thread.hidden = !thread.hidden;
    if (!thread.hidden && !thread.dataset.loaded) { thread.dataset.loaded = '1'; comments(post, thread, ctx, onCount); }
  };
  commentBtn.addEventListener('click', openThread);
  if (open) { thread.hidden = true; openThread(); }

  more.addEventListener('click', () => menu(more, [
    ['Copy link', 'link', () => navigator.clipboard.writeText(`${location.origin}/community/${post.id}`).then(() => toast('Link copied', 'ok'))],
    post.canPin ? [post.pinned ? 'Unpin' : 'Pin to the top', 'pin', async () => {
      try { await api.post(`/api/community/posts/${post.id}/pin`, { pinned: !post.pinned }); toast(post.pinned ? 'Unpinned' : 'Pinned to the top', 'ok'); ctx.navigate(location.pathname + location.search, { replace: true }); } catch (err) { toast(err.message, 'error'); }
    }] : null,
    post.author.id !== ctx.user.id ? ['Report', 'flag', () => reportSheet({ postId: post.id })] : null,
    post.canDelete ? ['Delete post', 'trash', async () => {
      if (!window.confirm('Delete this post? This cannot be undone.')) return;
      try { await api.del(`/api/community/posts/${post.id}`); toast('Post deleted', 'ok'); card.remove(); if (onRemoved) onRemoved(); } catch (err) { toast(err.message, 'error'); }
    }, 'danger'] : null,
  ]));
  return card;
}

function composer(ctx, onPosted, startTopic) {
  let topic = TOPICS.some((t) => t.id === startTopic) ? startTopic : '';
  let image = null;
  let imageId = null;
  const text = h('textarea', { class: 'input cm-input', rows: 3, maxlength: 2000, placeholder: 'Share an idea, a lesson that helped you, or ask a question', 'aria-label': 'Your post' });
  const count = h('span', { class: 'faint cm-count' }, '0 / 2000');
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const preview = h('div', { class: 'cm-preview' });
  const chips = h('div', { class: 'cm-topic-pick', role: 'radiogroup', 'aria-label': 'Topic' });
  const post = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Post');
  // Trade idea: a pair and BUY or SELL. Others can follow how it plays out.
  let idea = startTopic === 'ideas' ? { pair: 'XAUUSD', direction: '' } : null;
  const ideaRow = h('div', { class: 'cm-compose-row cm-idea-pick' });
  const topicRow = h('div', { class: 'cm-compose-row' }, h('span', { class: 'cm-compose-label' }, 'Topic'), chips);
  const ideaToggle = h('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, icon('chart'), 'Trade idea');
  const paintIdea = () => {
    ideaToggle.classList.toggle('on', Boolean(idea));
    ideaToggle.setAttribute('aria-pressed', String(Boolean(idea)));
    topicRow.hidden = Boolean(idea);
    if (!idea) return clear(ideaRow);
    const pair = h('select', { class: 'input input-sm', 'aria-label': 'Pair' }, IDEA_PAIRS.map((p) => h('option', { value: p, selected: p === idea.pair }, p)));
    pair.addEventListener('change', () => { idea.pair = pair.value; });
    return clear(ideaRow, h('span', { class: 'cm-compose-label' }, 'Idea'), pair,
      h('div', { class: 'cm-dir', role: 'radiogroup', 'aria-label': 'Direction' }, ['BUY', 'SELL'].map((d) => h('button', {
        type: 'button', role: 'radio', 'aria-checked': String(idea.direction === d), class: `cm-dir-btn ${d} ${idea.direction === d ? 'on' : ''}`,
        onclick: () => { idea.direction = d; paintIdea(); },
      }, d))));
  };
  ideaToggle.addEventListener('click', () => { idea = idea ? null : { pair: 'XAUUSD', direction: '' }; paintIdea(); });
  const paintChips = () => clear(chips, TOPICS.map((t) => h('button', {
    type: 'button', role: 'radio', 'aria-checked': String(t.id === topic), class: `chip ${t.id === topic ? 'on' : ''}`, title: t.hint,
    onclick: () => { topic = t.id; paintChips(); },
  }, t.label)));
  paintChips();
  text.addEventListener('input', () => {
    count.textContent = `${text.value.length} / 2000`;
    text.style.height = 'auto';
    text.style.height = `${Math.min(Math.max(text.scrollHeight, 88), 320)}px`;
  });
  file.addEventListener('change', async () => {
    const f = file.files[0];
    file.value = '';
    if (!f) return;
    try {
      image = await shrink(f);
      imageId = null;
      const url = URL.createObjectURL(image);
      clear(preview, h('div', { class: 'cm-preview-item' }, h('img', { src: url, alt: 'Picture to post' }),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Remove picture', onclick: () => { image = null; imageId = null; clear(preview); URL.revokeObjectURL(url); } }, icon('x'))));
    } catch (err) { toast(err.message, 'error'); }
  });
  const form = h('form', { class: 'cm-composer panel' },
    h('div', { class: 'cm-compose-top' }, avatar(ctx.user), text),
    preview,
    ideaRow, topicRow,
    h('div', { class: 'cm-compose-foot' },
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => file.click() }, icon('image'), 'Add chart'), file, ideaToggle,
      h('span', { class: 'spacer' }), count, post));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!text.value.trim()) return toast('Write your post first.', 'error');
    if (idea && !idea.direction) return toast('Choose BUY or SELL for your trade idea.', 'error');
    if (!idea && !topic) return toast('Choose a topic for your post.', 'error');
    post.disabled = true;
    post.textContent = 'Posting';
    try {
      if (image && !imageId) imageId = (await api.upload('/api/community/images', image)).imageId;
      const r = await api.post('/api/community/posts', idea ? { body: text.value, imageId, idea } : { topic, body: text.value, imageId });
      if (idea) { idea = { pair: idea.pair, direction: '' }; paintIdea(); }
      text.value = '';
      count.textContent = '0 / 2000';
      text.style.height = '';
      image = null;
      imageId = null;
      clear(preview);
      toast('Posted', 'ok');
      onPosted(r.post);
    } catch (err) { toast(err.message, 'error'); }
    post.disabled = false;
    post.textContent = 'Post';
  });
  paintIdea();
  return form;
}

async function singlePost(root, ctx) {
  clear(root, loading());
  try {
    const { post } = await api.get(`/api/community/posts/${ctx.params.id}`);
    clear(root,
      h('a', { class: 'back-link', href: '/community', 'data-link': true }, icon('back'), 'Community'),
      h('div', { class: 'cm-feed single' }, postCard(post, ctx, { open: true, onRemoved: () => ctx.navigate('/community', { replace: true }) })));
  } catch (err) {
    clear(root, h('a', { class: 'back-link', href: '/community', 'data-link': true }, icon('back'), 'Community'), errorBlock(err.message));
  }
}

export async function render(root, ctx) {
  const timer = setInterval(() => refreshTimes(root), 30 * 1000);
  const stop = () => clearInterval(timer);
  if (ctx.params && ctx.params.id) { await singlePost(root, ctx); return stop; }

  const qs = new URLSearchParams(location.search);
  let topic = TOPICS.some((t) => t.id === qs.get('topic')) || qs.get('topic') === 'ideas' ? qs.get('topic') : '';
  let sort = qs.get('sort') === 'top' ? 'top' : 'latest';
  let next = null;

  const stats = h('div', { class: 'cm-stats' });
  const feed = h('div', { class: 'cm-feed' }, loading('Loading the community'));
  const moreBtn = h('button', { class: 'btn btn-ghost btn-block', type: 'button', hidden: true }, 'Show more posts');
  const filters = h('div', { class: 'cm-filters' });
  const rules = h('details', { class: 'cm-rules panel' },
    h('summary', null, icon('shield'), h('b', null, 'Community rules'), h('span', { class: 'faint' }, 'Keep TEMPOFX safe and useful')),
    h('ul', null,
      h('li', null, 'Share honest ideas, lessons and results. Losses teach as much as wins.'),
      h('li', null, 'No promises of guaranteed profit, and no offers to manage anyone\'s account or money.'),
      h('li', null, 'Links, usernames and phone numbers are not allowed in posts. This keeps scammers out.'),
      h('li', null, 'Be respectful. Report anything that looks wrong; the TEMPOFX team reviews every report.')));

  const paintFilters = () => clear(filters,
    h('div', { class: 'chips cm-topics', role: 'group', 'aria-label': 'Topic' },
      [{ id: '', label: 'All posts' }, { id: 'ideas', label: 'Trade ideas' }, ...TOPICS].map((t) => h('button', { type: 'button', class: `chip ${t.id === topic ? 'on' : ''}`, onclick: () => { topic = t.id; sync(); load(); } }, t.label))),
    h('div', { class: 'cm-sort', role: 'group', 'aria-label': 'Sort' },
      [['latest', 'Latest'], ['top', 'Top this month']].map(([v, l]) => h('button', { type: 'button', class: v === sort ? 'on' : '', onclick: () => { sort = v; sync(); load(); } }, l))));
  const sync = () => {
    const p = new URLSearchParams();
    if (topic) p.set('topic', topic);
    if (sort === 'top') p.set('sort', 'top');
    history.replaceState(null, '', `/community${p.toString() ? `?${p}` : ''}`);
    paintFilters();
  };

  const empty = () => h('div', { class: 'cm-empty panel' },
    h('span', { class: 'upgrade-icon' }, icon('users')),
    h('b', null, topic === 'ideas' ? 'No trade ideas yet' : topic ? `No posts in ${topicLabel(topic)} yet` : 'No posts yet'),
    h('p', { class: 'muted' }, topic === 'ideas' ? 'Share your first idea: tap Trade idea, choose the pair and BUY or SELL, add your chart, and mark the result when it ends.' : 'Be the first. Share an idea, a lesson that helped you, or a question for other traders.'));

  async function load(append = false) {
    if (!append) { next = null; clear(feed, loading('')); }
    moreBtn.disabled = true;
    try {
      const p = new URLSearchParams({ sort });
      if (topic === 'ideas') p.set('ideas', '1');
      else if (topic) p.set('topic', topic);
      if (append && next) p.set(sort === 'top' ? 'offset' : 'before', next);
      const r = await api.get(`/api/community/posts?${p}`);
      if (!append) clear(feed);
      r.posts.forEach((post) => feed.append(postCard(post, ctx)));
      if (!feed.children.length) feed.append(empty());
      next = r.next;
      moreBtn.hidden = !r.more;
      const s = r.stats;
      clear(stats,
        h('span', null, h('b', null, String(s.posts)), s.posts === 1 ? ' post' : ' posts'),
        h('span', null, h('b', null, String(s.members)), s.members === 1 ? ' trader sharing' : ' traders sharing'),
        h('span', null, h('b', null, String(s.today)), ' in the last 24 hours'));
    } catch (err) {
      if (!append) clear(feed, errorBlock(err.message, () => load()));
      else toast(err.message, 'error');
    }
    moreBtn.disabled = false;
  }
  moreBtn.addEventListener('click', () => load(true));

  const comp = composer(ctx, (post) => {
    if (topic && !(topic === 'ideas' ? post.idea : post.topic === topic)) { topic = post.idea ? 'ideas' : post.topic; sync(); load(); return; }
    feed.querySelector('.cm-empty')?.remove();
    const firstNormal = [...feed.children].find((c) => !c.classList.contains('pinned'));
    feed.insertBefore(postCard(post, ctx), firstNormal || null);
  }, topic);

  clear(root,
    h('div', { class: 'page-head' }, h('div', null,
      h('h1', null, 'Community'),
      h('p', { class: 'lede' }, 'Ideas, lessons and questions from TEMPOFX traders. Learn from each other, share what helped you, and grow together.'),
      stats)),
    h('div', { class: 'cm-layout' },
      h('div', { class: 'cm-main' }, comp, filters, feed, moreBtn),
      h('aside', { class: 'cm-side' }, rules,
        h('div', { class: 'cm-topics-card panel panel-pad' }, h('h3', null, 'Topics'),
          TOPICS.map((t) => h('a', { class: 'cm-topic-row', href: `/community?topic=${t.id}`, 'data-link': true, onclick: (e) => { e.preventDefault(); e.stopPropagation(); topic = t.id; sync(); load(); window.scrollTo({ top: 0, behavior: 'smooth' }); } },
            h('span', { class: `cm-dot t-${t.id}` }), h('span', null, h('b', null, t.label), h('small', null, t.hint))))))));
  paintFilters();
  load();
  return stop;
}
