import { newsShield } from '../news.js';
import { api } from '../api.js';
import { riskPanel } from './risk.js';
import { h, clear, icon, toast, fmtPrice, timeAgo, dateTime, loading, errorBlock, upgradeCard, greeting } from '../ui.js';

const ACCEPT = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_BYTES = 8 * 1024 * 1024;
const TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];

// Makes phone screenshots small enough to upload quickly without losing chart detail.
async function prepareImage(file) {
  // Charts stay perfectly readable at 1600 px; smaller images upload and analyse faster on mobile data.
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    if (ACCEPT.includes(file.type) && file.size <= MAX_BYTES) return file;
    throw new Error('This file could not be opened as an image. Please use a PNG, JPG or WebP screenshot.');
  }
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && ACCEPT.includes(file.type) && file.size <= 700 * 1024) return file;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  // WebP keeps the price labels sharp at about a third less size than JPEG, so uploads finish sooner on
  // mobile data. Phones that cannot make WebP fall back to JPEG.
  let blob = await new Promise((res) => canvas.toBlob(res, 'image/webp', 0.9));
  if (!blob || blob.type !== 'image/webp') blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.88));
  if (!blob || blob.size > MAX_BYTES) throw new Error('This image is too large. Please upload a screenshot under 8 MB.');
  return blob;
}

const pct = (n) => `${n}%`;

// Shows timeframes the way traders read them on the card: H4 -> 4H, M15 -> 15M, D1 -> 1D.
function tfLabel(tf) {
  const m = /^([MHDW])(\d+)$/.exec(tf || '');
  return m ? `${m[2]}${m[1]}` : tf || '';
}

function decisionIcon(d) {
  return icon(d === 'BUY' ? 'up' : d === 'SELL' ? 'down' : 'pause', 'decision-icon');
}

function levelCell(label, value, precision, cls = '', isText = false) {
  const empty = value === null || value === undefined || value === '';
  return h('div', { class: 'lvl' }, h('span', null, label),
    h('b', { class: empty ? 'empty' : cls }, empty ? '—' : isText ? value : fmtPrice(value, precision)));
}

function entryText(s, p) {
  if (!s || s.entryLow === null) return null;
  return s.entryLow === s.entryHigh ? fmtPrice(s.entryLow, p) : `${fmtPrice(s.entryLow, p)} – ${fmtPrice(s.entryHigh, p)}`;
}

function section(title, ...body) {
  return h('section', { class: 'rsec' }, h('h3', null, title), ...body);
}

function bullets(items, cls = '') {
  return h('ul', { class: `blist ${cls}` }, items.map((t) => h('li', null, t)));
}

function confidenceDetails(c) {
  const details = h('details', { class: 'conf-details' },
    h('summary', null, icon('info'), 'What this confidence means'),
    h('p', null, c.meaning),
    h('ul', { class: 'checks' },
      c.checks.map((k) => h('li', { class: k.result },
        icon(k.result === 'met' ? 'check' : k.result === 'not_met' ? 'x' : 'info'),
        h('span', null, k.label), h('em', null, k.result === 'not_visible' ? 'Not counted' : k.result === 'met' ? `+${k.weight}` : '0')))),
    c.penalties.length ? h('ul', { class: 'checks' }, c.penalties.map((p) => h('li', { class: 'not_met' }, icon('x'), h('span', null, p.reason), h('em', null, String(p.points))))) : null,
    h('p', { class: 'faint' }, `Setup checklist score: ${c.setupScore ?? c.score} out of 100. BUY or SELL needs at least ${c.tradeThreshold}. ${c.calibration}`));
  return details;
}

function reportView(a, { onRerun, onDelete, onOutcome, user }) {
  const r = a.report;
  const d = r.decision;
  const p = r.precision;
  const s = r.setup;
  const rr = r.riskReward || {};
  // A WAIT with levels is a pending order idea: which side it leans to, read from the levels themselves.
  const leaning = d === 'WAIT' && s && s.stopLoss !== null && s.takeProfit1 !== null && Number(rr.tp1) >= 1 ? (s.stopLoss > s.takeProfit1 ? 'SELL' : 'BUY') : null;
  const setupScore = r.confidence.setupScore ?? r.confidence.score;

  const head = h('div', { class: 'r-head' },
    h('div', null,
      h('div', { class: 'r-inst' }, [r.instrument || 'Unknown instrument', tfLabel(r.timeframe)].filter(Boolean).join(' · ')),
      h('div', { class: `r-decision ${d}` }, decisionIcon(d), d),
      leaning ? h('div', { class: `r-pending ${leaning}` }, `Pending ${leaning} setup`) : null),
    leaning
      ? h('div', { class: `r-conf ${leaning}` }, h('b', null, pct(setupScore)), h('span', null, 'AI confidence'))
      : h('div', { class: `r-conf ${d}` }, h('b', null, pct(r.confidence.score)), h('span', null, 'AI confidence')));

  const summary = r.summary ? h('p', { class: 'r-summary' }, r.summary) : null;

  const rrText = (x) => (x ? `1 : ${Number(x).toFixed(1)}` : '—');
  const levels = h('div', { class: 'r-levels-wrap' },
    leaning
      ? h('div', { class: `r-pending-box ${leaning}` },
          h('b', null, `${leaning} only when this happens:`),
          h('span', null, r.waitTrigger && r.waitTrigger !== 'n/a' ? r.waitTrigger : `A closed candle confirms the ${leaning === 'SELL' ? 'drop' : 'rise'} at the entry zone.`),
          h('em', null, 'Then use these levels. Until then, do not enter.'))
      : r.setupIsConditional ? h('p', { class: 'r-cond' }, 'Levels to watch. Not a trade yet.') : null,
    !s ? h('p', { class: 'r-cond' }, r.priceAxisReadable ? 'No entry, stop loss or targets yet. There is no trade on this chart right now.' : 'Prices could not be read reliably from this screenshot, so none are given.') : null,
    !s ? null : h('div', { class: 'r-levels' },
      levelCell('Entry', s ? entryText(s, p) : null, null, '', true),
      levelCell('Stop Loss', s ? s.stopLoss : null, p, 'neg'),
      levelCell('Take Profit 1', s ? s.takeProfit1 : null, p, 'pos'),
      levelCell('Take Profit 2', s ? s.takeProfit2 : null, p, 'pos'),
      h('div', { class: 'lvl' }, h('span', null, 'Risk / Reward'), h('b', null, rrText(rr.tp1)))));

  // A WAIT that our safety checks made from a BUY or SELL: the reasons to wait are the checks it failed,
  // and the chart's lean is shown separately, so "WHY WAIT?" never lists reasons for the other side.
  const blocked = r.downgradedToWait && r.downgradeReasons && r.downgradeReasons.length;
  const whyItems = blocked ? [...r.downgradeReasons, ...r.reasonsAgainst.slice(0, 2)] : r.reasonsFor;
  const why = whyItems.length ? h('div', { class: `r-why ${d}` },
    h('h3', null, `WHY ${d}?`),
    blocked ? h('p', { class: 'r-why-lead' }, `The chart leans ${r.aiDecision}, but it does not pass the TEMPOFX safety checks yet:`) : null,
    bullets(whyItems)) : null;
  const lean = blocked && r.reasonsFor.length
    ? h('div', { class: `r-why lean ${r.aiDecision}` }, h('h3', null, `What favours ${r.aiDecision}`), bullets(r.reasonsFor))
    : null;
  const downgrade = null;

  // Only the plain "double-checked" line is shown: no engine or AI names.
  const engines = r.consensus && /^Double-checked/.test(r.consensus)
    ? h('div', { class: 'r-engines' }, h('span', { class: 'r-consensus' }, icon('check'), r.consensus))
    : null;

  const side = d === 'BUY' || d === 'SELL' ? d : leaning;
  const complete = s && [s.entryLow, s.entryHigh, s.stopLoss].every((v) => v !== null && v !== undefined);
  const plan = side && complete ? riskPanel({ report: r, side }) : null;

  const card = h('article', { class: `report ${d}` }, head, summary, levels, plan, why, lean, engines,
    d === 'WAIT' && !leaning && r.waitTrigger ? h('div', { class: 'r-trigger' }, h('b', null, 'What would change this: '), r.waitTrigger) : null);

  const m = r.market;
  const details = h('div', { class: 'r-details' },
    downgrade,
    section('What the chart is saying',
      h('dl', { class: 'facts' },
        h('dt', null, 'Trend'), h('dd', null, m.trend.charAt(0).toUpperCase() + m.trend.slice(1)),
        m.structure ? [h('dt', null, 'Structure'), h('dd', null, m.structure)] : null,
        m.momentum ? [h('dt', null, 'Momentum'), h('dd', null, m.momentum)] : null,
        m.buyers ? [h('dt', null, 'Buyers'), h('dd', null, m.buyers)] : null,
        m.sellers ? [h('dt', null, 'Sellers'), h('dd', null, m.sellers)] : null)),
    m.candles.length ? section('Candlestick evidence', bullets(m.candles)) : null,
    section('Indicators', r.visibleIndicators.length && m.indicators.length ? bullets(m.indicators) : h('p', { class: 'muted' }, 'No indicators are visible on this chart, so none were analysed.')),
    r.keyLevels.length ? section('Levels that matter', h('ul', { class: 'blist levels' }, r.keyLevels.map((k) => h('li', null, h('b', null, k.price !== null ? fmtPrice(k.price, p) : k.kind.replace('_', ' ')), ' ', k.note)))) : null,
    r.reasonsAgainst.length ? section('Against this call', bullets(r.reasonsAgainst, 'against')) : null,
    r.invalidation ? section('What would invalidate it', h('p', null, r.invalidation)) : null,
    r.watchNext ? section('What to watch next', h('p', null, r.watchNext)) : null,
    r.riskNotes ? section('Risk notes', h('p', null, r.riskNotes)) : null,
    section('About this confidence score', confidenceDetails(r.confidence)),
    h('p', { class: 'faint r-foot' }, r.singleTimeframeNote, ' Educational analysis, not financial advice. Always size your position to your own risk.'));

  // Correct detected details and re-run
  const instIn = h('input', { class: 'input', value: r.instrument || '', placeholder: 'EURUSD', maxlength: 12, autocapitalize: 'characters' });
  const tfIn = h('select', { class: 'input' }, h('option', { value: '' }, 'Detect'), TIMEFRAMES.map((t) => h('option', { value: t, selected: t === r.timeframe }, t)));
  const rerunBtn = h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, 'Re-run analysis');
  const correct = h('details', { class: 'correct' },
    h('summary', null, icon('edit'), 'Wrong instrument or timeframe?'),
    h('form', { class: 'correct-form', onsubmit: (e) => { e.preventDefault(); onRerun(instIn.value.trim(), tfIn.value, rerunBtn); } },
      h('label', { class: 'field' }, h('span', null, 'Instrument'), instIn),
      h('label', { class: 'field' }, h('span', null, 'Timeframe'), tfIn),
      rerunBtn));

  let outcome = null;
  if (d === 'BUY' || d === 'SELL') {
    const opts = [['tp1', 'Hit TP1'], ['tp2', 'Hit TP2'], ['sl', 'Hit stop loss'], ['not_triggered', 'Entry not reached']];
    outcome = h('div', { class: 'outcome' },
      h('span', null, 'How did it play out?'),
      h('div', { class: 'chips' }, opts.map(([k, label]) => h('button', { class: `chip ${a.outcome === k ? 'on' : ''}`, type: 'button', onclick: () => onOutcome(a.outcome === k ? null : k) }, label))),
      h('small', { class: 'faint' }, 'Recording results lets TEMPOFX measure how reliable its confidence scores really are.'));
  }

  // Pro Max: a branded signal card to share on WhatsApp, Telegram or Instagram.
  let share = null;
  if ((d === 'BUY' || d === 'SELL') && complete) {
    const canShare = user && (user.unlimited || user.plan === 'promax');
    share = canShare
      ? h('button', { class: 'btn btn-gold', type: 'button', onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          try {
            const { shareSignalCard } = await import('./signal-card.js');
            const how = await shareSignalCard(a, user);
            if (how === 'downloaded') toast('Signal card saved to your downloads', 'ok');
          } catch (err) { toast(err.message, 'error'); }
          btn.disabled = false;
        } }, icon('send'), 'Share signal card')
      : h('a', { class: 'btn btn-ghost', href: '/plans', 'data-link': true }, icon('crown'), 'Share card: Pro Max');
  }

  // Founder and admins: post this signal to the Telegram channel or the VIP group. Its result follows by itself.
  let tgBox = null;
  if ((d === 'BUY' || d === 'SELL') && complete && user && user.isAdmin) {
    tgBox = h('div', { class: 'tg-post' });
    const paint = (posted) => {
      const btn = (where, label) => h('button', { class: `btn btn-sm ${posted[where] ? 'btn-ghost' : 'btn-primary'}`, type: 'button', onclick: async (e) => {
        const b = e.currentTarget;
        if (posted[where] && !confirm('This signal is already posted there. Post it again?')) return;
        b.disabled = true;
        try { const r = await api.post(`/api/analyses/${a.id}/telegram`, { where }); paint(r.posted); toast(where === 'vip' ? 'Posted to your VIP group' : 'Posted to your Telegram channel', 'ok'); }
        catch (err) { toast(err.message, 'error'); b.disabled = false; }
      } }, icon(posted[where] ? 'check' : 'send'), posted[where] ? `${label}: posted` : label);
      clear(tgBox,
        h('div', null, h('b', null, 'Post this signal to Telegram'), h('small', { class: 'faint' }, 'When you record how it played out, the result is posted under it automatically.')),
        h('div', { class: 'tg-post-btns' }, btn('channel', 'Channel'), btn('vip', 'VIP group')));
    };
    paint({ channel: false, vip: false });
    api.get(`/api/analyses/${a.id}/telegram`).then((r) => paint(r.posted)).catch(() => {});
  }

  const actions = h('div', { class: 'r-actions' },
    share,
    h('a', { class: 'btn btn-primary', href: '/analyse', 'data-link': true }, icon('upload'), 'Analyse another chart'),
    h('button', { class: 'btn btn-ghost', type: 'button', onclick: onDelete }, icon('trash'), 'Delete'));

  return h('div', { class: 'r-layout' },
    h('div', { class: 'r-main' }, card, outcome, tgBox, correct, actions),
    h('div', { class: 'r-side' },
      a.imageUrl ? h('figure', { class: 'r-shot' }, h('img', { src: a.imageUrl, alt: `Uploaded chart${r.instrument ? ' for ' + r.instrument : ''}` }), h('figcaption', { class: 'faint' }, `Analysed ${dateTime(a.completedAt || a.createdAt)}${a.durationMs ? ` in ${Math.max(1, Math.round(a.durationMs / 1000))} s` : ''}`)) : null,
      details));
}

const STAGES = ['Reading the candles', 'Mapping support and resistance', 'Checking trend and momentum', 'Setting entry, stop loss and targets', 'Double-checking with a second analysis', 'Running the TEMPOFX safety checks'];

function processingView(a) {
  const since = new Date(a.createdAt).getTime();
  const steps = STAGES.map((t) => h('li', null, h('i'), t));
  const clock = h('span', { class: 'proc-clock' });
  const view = h('div', { class: 'processing' },
    h('div', { class: 'scan' }, a.imageUrl ? h('img', { src: a.imageUrl, alt: 'Your chart' }) : null, h('span', { class: 'scan-line' })),
    h('div', { class: 'processing-text' }, h('div', { class: 'spinner' }), h('div', null,
      h('b', null, 'Analysing your chart ', clock),
      h('ol', { class: 'proc-steps' }, steps),
      h('p', { class: 'muted' }, 'Usually ready in 5 to 20 seconds: every BUY or SELL is double-checked before you see it. You can leave this page; the result is saved to your history.'),
      h('p', { class: 'muted reconnect', hidden: true }, 'Weak connection. Still working, reconnecting…'))));
  let shown = false;
  const tick = () => {
    if (view.isConnected) shown = true;
    else if (shown) return clearInterval(timer);
    const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
    clock.textContent = `${s}s`;
    const at = Math.min(STAGES.length - 1, Math.floor(s / 2.2));
    steps.forEach((li, i) => { li.className = i < at ? 'done' : i === at ? 'now' : ''; });
  };
  const timer = setInterval(tick, 250);
  tick();
  return view;
}

function unclearView(a) {
  return h('div', { class: 'panel panel-pad unclear' },
    h('div', { class: 'r-decision WAIT' }, icon('image', 'decision-icon'), 'Clearer screenshot needed'),
    h('p', null, a.report.readabilityIssue),
    h('ul', { class: 'blist' },
      h('li', null, 'Show the whole chart with the price scale on the right.'),
      h('li', null, 'Include the symbol and timeframe at the top.'),
      h('li', null, 'Show at least 40 to 60 recent candles; avoid zooming too far in or out.')),
    h('div', { class: 'r-actions' }, h('a', { class: 'btn btn-primary', href: '/analyse', 'data-link': true }, icon('upload'), 'Upload a clearer screenshot')));
}

function failedView(a, retry) {
  return h('div', { class: 'panel panel-pad' },
    h('div', { class: 'alert alert-error' }, a.error || 'The analysis could not be completed.'),
    h('p', { class: 'muted', style: 'margin-top:12px' }, 'This attempt did not count towards your daily limit.'),
    h('div', { class: 'r-actions' },
      retry,
      h('a', { class: 'btn btn-ghost', href: '/analyse', 'data-link': true }, 'Upload a different chart')));
}

async function showAnalysis(root, ctx) {
  let timer = null;
  let stopped = false;
  const started = Date.now();

  const load = async () => {
    let a;
    try {
      a = (await api.get(`/api/analyses/${ctx.params.id}`)).analysis;
    } catch (err) {
      if (stopped) return;
      // A short drop in the phone's internet must not stop the result from arriving: keep checking quietly.
      if ((err.status === 0 || err.status >= 500) && Date.now() - started < 180_000) {
        const note = root.querySelector('.processing .reconnect');
        if (note) note.hidden = false;
        timer = setTimeout(load, 1500);
        return;
      }
      clear(root, errorBlock(err.status === 404 ? 'This analysis was not found. It may have been deleted.' : err.message, err.status === 404 ? null : load));
      return;
    }
    { const note = root.querySelector('.processing .reconnect'); if (note) note.hidden = true; }
    if (stopped) return;
    const back = h('a', { class: 'back-link', href: '/analyse', 'data-link': true }, icon('back'), 'All analyses');
    if (a.status === 'processing') {
      if (!root.querySelector('.processing')) clear(root, back, processingView(a));
      // Checked often at first, so the result appears the moment it is ready.
      if (Date.now() - started < 180_000) timer = setTimeout(load, Date.now() - started < 45_000 ? 600 : 1500);
      else clear(root, back, errorBlock('This is taking longer than expected. Refresh the page in a minute to check again.', load));
      return;
    }
    if (a.status === 'needs_clearer_image') return clear(root, back, unclearView(a));
    if (a.status === 'failed') {
      const retry = h('button', { class: 'btn btn-primary', onclick: () => rerun('', '', retry) }, 'Try again');
      return clear(root, back, failedView(a, retry));
    }
    clear(root, back, reportView(a, {
      user: ctx.user,
      onRerun: (inst, tf, btn) => rerun(inst, tf, btn),
      onDelete: async () => {
        if (!confirmDelete()) return;
        try {
          await api.del(`/api/analyses/${a.id}`);
          toast('Analysis deleted', 'ok');
          ctx.navigate('/analyse', { replace: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      },
      onOutcome: async (outcome) => {
        try {
          await api.post(`/api/analyses/${a.id}/outcome`, { outcome });
          toast(outcome ? 'Result recorded' : 'Result cleared', 'ok');
          load();
        } catch (err) {
          toast(err.message, 'error');
        }
      },
    }));
  };

  const rerun = async (instrument, timeframe, btn) => {
    if (btn) btn.disabled = true;
    try {
      const r = await api.post(`/api/analyses/${ctx.params.id}/rerun`, { instrument, timeframe });
      ctx.navigate(`/analyse/${r.analysis.id}`);
    } catch (err) {
      toast(err.message, 'error');
      if (btn) btn.disabled = false;
    }
  };

  clear(root, loading('Loading analysis'));
  await load();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

// Uses a small in-page confirmation instead of a browser pop-up.
let deleteArmed = 0;
function confirmDelete() {
  if (Date.now() - deleteArmed < 4000) return true;
  deleteArmed = Date.now();
  toast('Tap Delete again to confirm.');
  return false;
}

function historyList(items) {
  if (!items.length) {
    return h('p', { class: 'empty-inline' }, h('b', null, 'No analyses yet'), 'Your reports are saved here so you can review them later.');
  }
  return h('div', { class: 'rows' }, items.map((a) =>
    h('a', { class: 'row hist', href: `/analyse/${a.id}`, 'data-link': true },
      a.decision ? h('span', { class: `decision ${a.decision}` }, a.decision)
        : h('span', { class: 'decision none' }, a.status === 'processing' ? 'Running' : a.status === 'needs_clearer_image' ? 'Unclear' : 'Failed'),
      h('span', { class: 'grow' },
        h('span', { class: 'title' }, [a.instrument || 'Unknown instrument', a.timeframe].filter(Boolean).join(' ')),
        h('span', { class: 'meta' }, timeAgo(a.createdAt))),
      a.confidence !== null && a.decision ? h('span', { class: 'conf-mini' }, `${a.confidence}%`) : null)));
}

async function showUpload(root, ctx) {
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/*', hidden: true });
  const quotaEl = h('span', { class: 'quota' });
  const zoneMsg = h('div', { class: 'zone-msg' });
  const zone = h('button', { class: 'dropzone', type: 'button', 'aria-describedby': 'zone-help' },
    h('span', { class: 'zone-icon' }, icon('upload')),
    h('span', { class: 'zone-title' }, 'Upload your chart screenshot'),
    h('span', { class: 'zone-help', id: 'zone-help' }, 'PNG, JPG or WebP up to 8 MB. Any platform, any timeframe.'),
    zoneMsg);
  const errorEl = h('div', { class: 'alert alert-error', hidden: true, role: 'alert' });
  const upsell = h('div', { hidden: true });
  const showUpsell = (q) => {
    upsell.hidden = false;
    if (q.per === 'total') {
      clear(upsell, upgradeCard('Your 5 free analyses are used', 'Pro gives you 15 analyses every day, with entry, stop loss and two targets on every signal.', 'Upgrade to Pro'));
    } else if (q.plan === 'pro') {
      clear(upsell, upgradeCard('Today\'s 15 analyses are used', 'Your limit refreshes over the next day. Pro Max gives you 40 analyses a day.', 'See Pro Max'));
    } else {
      upsell.hidden = true;
    }
  };
  const offline = h('div', { class: 'alert alert-info', hidden: true });
  const history = h('div', null, loading('Loading your history'));

  let engineReady = false;
  let busy = false;

  const startUpload = async (file) => {
    if (busy || !file) return;
    errorEl.hidden = true;
    if (!engineReady) return;
    busy = true;
    zone.classList.add('busy');
    zoneMsg.textContent = 'Uploading';
    try {
      const blob = await prepareImage(file);
      if (blob.size > MAX_BYTES) throw new Error('This image is too large. Please upload a screenshot under 8 MB.');
      // Up to 3 tries, so a weak signal for a second does not cancel the upload.
      let r;
      for (let attempt = 1; ; attempt++) {
        try {
          r = await api.upload('/api/analyses', blob);
          break;
        } catch (e) {
          if (e.status !== 0 || attempt >= 3) throw e;
          zoneMsg.textContent = 'Weak connection, retrying';
          await new Promise((res) => setTimeout(res, 1500 * attempt));
        }
      }
      ctx.navigate(`/analyse/${r.analysis.id}`);
    } catch (err) {
      if (err.details && err.details.upgrade) {
        showUpsell({ per: err.code === 'plan_limit' ? 'total' : 'day', plan: err.details.plan });
      } else {
        errorEl.textContent = err.message;
        errorEl.hidden = false;
      }
      zoneMsg.textContent = '';
      zone.classList.remove('busy');
      busy = false;
    } finally {
      input.value = '';
    }
  };

  zone.addEventListener('click', () => { if (engineReady && !busy) input.click(); });
  input.addEventListener('change', () => startUpload(input.files[0]));
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('drag');
    startUpload(e.dataTransfer.files[0]);
  });
  const onPaste = (e) => {
    const item = [...(e.clipboardData ? e.clipboardData.items : [])].find((i) => i.type.startsWith('image/'));
    if (item) startUpload(item.getAsFile());
  };
  document.addEventListener('paste', onPaste);

  clear(root,
    h('div', { class: 'page-head analyse-head' },
      h('div', null, h('p', { class: 'greet' }, `${greeting(ctx.user && ctx.user.displayName)}.`), h('h1', null, 'Analyse a chart'), h('p', { class: 'lede' }, 'One screenshot is enough. You get BUY, SELL or WAIT with entry, stop loss, two targets and the evidence behind it.')),
      quotaEl),
    newsShield({ compact: true }),
    h('div', { class: 'upload-area' }, offline, upsell, zone, input, errorEl),
    h('section', { class: 'panel panel-pad history' }, h('div', { class: 'panel-head' }, h('h2', null, 'Your recent analyses')), history));

  try {
    const [q, list] = await Promise.all([api.get('/api/analyses/quota'), api.get('/api/analyses')]);
    engineReady = q.engine.configured;
    if (!engineReady) {
      zone.disabled = true;
      zone.classList.add('off');
      offline.hidden = false;
      offline.textContent = ctx.user.isFounder
        ? 'Chart analysis is paused for a moment while TEMPOFX updates. Please try again shortly.'
        : 'Chart analysis is starting up. Uploads open in a moment.';
    }
    quotaEl.textContent = q.limit === null ? 'Unlimited analyses'
      : q.per === 'total' ? `${q.remaining} of ${q.limit} free analyses left` : `${q.remaining} of ${q.limit} left today`;
    if (q.remaining === 0) {
      quotaEl.classList.add('empty');
      showUpsell(q);
    }
    clear(history, historyList(list.analyses));
  } catch (err) {
    clear(history, errorBlock(err.message));
  }

  return () => document.removeEventListener('paste', onPaste);
}

export function render(root, ctx) {
  root.classList.add('analyse-page');
  return ctx.params.id ? showAnalysis(root, ctx) : showUpload(root, ctx);
}
