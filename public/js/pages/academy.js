// TEMPOFX Academy: short lessons, candle diagrams, quick checks, progress saved per member.
import { api } from '../api.js';
import { h, clear, icon, toast, loading, errorBlock, upgradeCard } from '../ui.js';
import { MODULES, LESSONS, lessonById } from '../academy/lessons.js';
import { FIGS } from '../academy/figures.js';

// "**bold**" inside lesson text becomes <b>.
function rich(text) {
  return String(text).split(/(\*\*[^*]+\*\*)/).filter(Boolean)
    .map((part) => (part.startsWith('**') ? h('b', null, part.slice(2, -2)) : part));
}

function figure(key, caption) {
  const draw = FIGS[key];
  if (!draw) return null;
  const art = document.createElement('div');
  art.className = 'ac-fig-art';
  art.innerHTML = draw();
  return h('figure', { class: 'ac-fig' }, art, caption ? h('figcaption', null, caption) : null);
}

function quiz(items) {
  return h('div', { class: 'ac-quiz' },
    h('h3', null, 'Check yourself'),
    items.map((item, qi) => {
      const why = h('p', { class: 'ac-why', hidden: true });
      const options = item.options.map((text, oi) => h('button', {
        type: 'button', class: 'ac-opt',
        onclick: () => {
          options.forEach((b, bi) => {
            b.disabled = true;
            if (bi === item.answer) b.classList.add('right');
          });
          if (oi !== item.answer) options[oi].classList.add('wrong');
          why.hidden = false;
          why.replaceChildren(h('b', null, oi === item.answer ? 'Correct. ' : 'Not quite. '), item.why);
        },
      }, text));
      return h('div', { class: 'ac-q' }, h('p', { class: 'ac-q-text' }, `${qi + 1}. ${item.q}`), h('div', { class: 'ac-opts' }, options), why);
    }));
}

function block(b) {
  if (b.p) return h('p', null, rich(b.p));
  if (b.h) return h('h2', null, b.h);
  if (b.list) return h('ul', { class: 'ac-list' }, b.list.map((t) => h('li', null, rich(t))));
  if (b.steps) return h('ol', { class: 'ac-steps' }, b.steps.map((t) => h('li', null, rich(t))));
  if (b.fig) return figure(b.fig, b.caption);
  if (b.rule) return h('div', { class: 'ac-callout rule' }, h('b', null, 'Key rule'), h('p', null, rich(b.rule)));
  if (b.mistake) return h('div', { class: 'ac-callout mistake' }, h('b', null, 'Common mistake'), h('p', null, rich(b.mistake)));
  if (b.example) return h('div', { class: 'ac-callout example' }, h('b', null, 'Example'), h('p', null, rich(b.example)));
  if (b.quiz) return quiz(b.quiz);
  return null;
}

const moduleNumber = (m) => MODULES.indexOf(m) + 1;
// Free members get Module 1; Pro and Pro Max get every module.
const isLocked = (user, m) => Boolean(user && !user.unlimited && user.plan === 'free' && MODULES.indexOf(m) > 0);

function overview(root, ctx, done) {
  const total = LESSONS.length;
  const finished = LESSONS.filter((l) => done.has(l.id)).length;
  const next = LESSONS.find((l) => !done.has(l.id));
  const nextLocked = next && isLocked(ctx.user, next.module);
  const bar = h('span', { class: 'ac-bar-fill' });
  bar.style.width = `${Math.round((finished / total) * 100)}%`;

  clear(root,
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', null, 'Academy'),
        h('p', { class: 'lede' }, 'Learn to read the chart like a professional: candlesticks, market structure, strategies and money management. Short lessons with real examples.'))),
    h('section', { class: 'panel panel-pad ac-progress' },
      h('div', { class: 'ac-progress-text' },
        h('b', null, finished === total ? 'You finished the Academy' : finished ? `${finished} of ${total} lessons done` : `${total} lessons, about ${LESSONS.reduce((n, l) => n + l.minutes, 0)} minutes`),
        h('span', { class: 'muted' }, next ? `Next: ${next.title}` : 'Use what you learned on your next chart.')),
      h('div', { class: 'ac-bar' }, bar),
      nextLocked
        ? h('a', { class: 'btn btn-gold', href: '/plans', 'data-link': true }, icon('crown'), 'Unlock every module')
        : h('a', { class: 'btn btn-primary', href: next ? `/academy/${next.id}` : '/analyse', 'data-link': true }, next ? (finished ? 'Continue' : 'Start learning') : 'Analyse a chart')),
    h('div', { class: 'ac-modules' },
      MODULES.map((m) => {
        const left = m.lessons.filter((l) => !done.has(l.id)).length;
        const locked = isLocked(ctx.user, m);
        return h('section', { class: `panel ac-module ${locked ? 'locked' : ''}` },
          h('header', { class: 'ac-module-head' },
            h('span', { class: 'ac-module-num' }, String(moduleNumber(m))),
            h('div', null, h('h2', null, m.title), h('p', { class: 'muted' }, m.summary)),
            locked
              ? h('span', { class: 'ac-module-state lock', title: 'Pro and Pro Max' }, icon('lock'))
              : h('span', { class: `ac-module-state ${left ? '' : 'done'}` }, left ? `${m.lessons.length - left}/${m.lessons.length}` : icon('check'))),
          h('div', { class: 'ac-lessons' },
            m.lessons.map((l) => h('a', { class: `ac-lesson ${done.has(l.id) ? 'done' : ''}`, href: locked ? '/plans' : `/academy/${l.id}`, 'data-link': true },
              h('span', { class: 'ac-tick' }, locked ? icon('lock') : done.has(l.id) ? icon('check') : null),
              h('span', { class: 'ac-lesson-title' }, l.title),
              h('span', { class: 'ac-min' }, `${l.minutes} min`)))));
      })));
}

function lessonPage(root, ctx, done, lesson) {
  if (isLocked(ctx.user, lesson.module)) {
    clear(root, h('article', { class: 'ac-lesson-page' },
      h('a', { class: 'back-link', href: '/academy', 'data-link': true }, icon('back'), 'Academy'),
      h('p', { class: 'ac-kicker' }, `Module ${moduleNumber(lesson.module)}: ${lesson.module.title}`),
      h('h1', null, lesson.title),
      upgradeCard('This lesson is part of Pro', 'Free includes Module 1. Pro and Pro Max open every module of the TEMPOFX Academy.', 'Unlock every module')));
    return;
  }
  const idx = LESSONS.indexOf(lessonById(lesson.id));
  const prev = LESSONS[idx - 1];
  const next = LESSONS[idx + 1];
  const isDone = done.has(lesson.id);

  const finish = h('button', { class: 'btn btn-primary', type: 'button' }, isDone ? (next ? 'Next lesson' : 'Back to the Academy') : next ? 'Mark as done and continue' : 'Finish the Academy');
  finish.addEventListener('click', async () => {
    finish.disabled = true;
    try {
      if (!isDone) await api.post(`/api/academy/progress/${lesson.id}`, { done: true });
      if (!next && !isDone) toast('Well done. You finished the TEMPOFX Academy.', 'ok');
      ctx.navigate(next ? `/academy/${next.id}` : '/academy');
    } catch (err) {
      toast(err.message, 'error');
      finish.disabled = false;
    }
  });

  clear(root,
    h('article', { class: 'ac-lesson-page' },
      h('a', { class: 'back-link', href: '/academy', 'data-link': true }, icon('back'), 'Academy'),
      h('p', { class: 'ac-kicker' }, `Module ${moduleNumber(lesson.module)}: ${lesson.module.title}`),
      h('h1', null, lesson.title),
      h('p', { class: 'ac-meta muted' }, `${lesson.minutes} min read${isDone ? ', completed' : ''}`),
      h('div', { class: 'ac-body' }, lesson.blocks.map(block)),
      h('div', { class: 'ac-foot' },
        finish,
        prev ? h('a', { class: 'btn btn-ghost', href: `/academy/${prev.id}`, 'data-link': true }, 'Previous') : null)));
}

export async function render(root, ctx) {
  clear(root, loading());
  let done = new Set();
  try {
    done = new Set((await api.get('/api/academy/progress')).completed);
  } catch (err) {
    clear(root, errorBlock(err.message));
    return undefined;
  }
  const id = ctx.params && ctx.params.lesson;
  if (id) {
    const lesson = lessonById(id);
    if (!lesson) { ctx.navigate('/academy', { replace: true }); return undefined; }
    lessonPage(root, ctx, done, lesson);
  } else {
    overview(root, ctx, done);
  }
  return undefined;
}
