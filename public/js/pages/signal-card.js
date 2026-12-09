// Pro Max: a share-ready signal card (1080 x 1350, the size WhatsApp, Telegram and Instagram show best),
// drawn in the browser from the member's own analysis. Nothing is uploaded anywhere.

import { fmtPrice } from '../ui.js';

const W = 1080;
const H = 1350;
const C = { bg: '#070d1a', panel: '#0f1a30', line: '#22304a', text: '#e8eef8', muted: '#8c9bb5', faint: '#5d6c88', blue: '#3b7bff', cyan: '#2fd4e6', buy: '#22c38e', sell: '#f0506e', gold: '#e9b949' };
const FONT = "'Onest', 'DM Sans', system-ui, sans-serif";

function round(g, x, y, w, hgt, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + hgt, r);
  g.arcTo(x + w, y + hgt, x, y + hgt, r);
  g.arcTo(x, y + hgt, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

const tfLabel = (tf) => {
  const m = /^([MHDW])(\d+)$/.exec(tf || '');
  return m ? `${m[2]}${m[1]}` : tf || '';
};

export async function drawSignalCard(a, user) {
  const r = a.report;
  const s = r.setup;
  const p = r.precision;
  const side = r.decision;
  const sideColor = side === 'BUY' ? C.buy : C.sell;
  const rr = r.riskReward || {};
  try { await document.fonts.load(`800 80px ${FONT}`); } catch { /* fallback font */ }

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');

  // Background with a soft glow in the signal's colour.
  g.fillStyle = C.bg;
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W * 0.85, 120, 40, W * 0.85, 120, 760);
  glow.addColorStop(0, side === 'BUY' ? 'rgba(34,195,142,.28)' : 'rgba(240,80,110,.26)');
  glow.addColorStop(1, 'rgba(7,13,26,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);

  // Brand row.
  const mark = await loadImage('/icons/mark.svg');
  if (mark) g.drawImage(mark, 72, 70, 76, 76);
  g.fillStyle = C.text;
  g.font = `800 44px ${FONT}`;
  g.textBaseline = 'alphabetic';
  g.fillText('TEMPOFX', 170, 112);
  g.fillStyle = C.cyan;
  g.font = `600 28px ${FONT}`;
  g.fillText('Live signals', 172, 146);
  g.textAlign = 'right';
  g.fillStyle = C.muted;
  g.font = `600 28px ${FONT}`;
  const when = new Date(a.completedAt || a.createdAt);
  g.fillText(when.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }), W - 72, 104);
  g.fillText(when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }), W - 72, 142);
  g.textAlign = 'left';

  // Instrument and decision.
  g.fillStyle = C.text;
  g.font = `800 96px ${FONT}`;
  g.fillText(r.instrument || 'Chart', 72, 300);
  const instW = g.measureText(r.instrument || 'Chart').width;
  if (r.timeframe) {
    g.font = `700 40px ${FONT}`;
    const tf = tfLabel(r.timeframe);
    const tw = g.measureText(tf).width + 40;
    round(g, 72 + instW + 24, 236, tw, 62, 16);
    g.fillStyle = 'rgba(255,255,255,.08)';
    g.fill();
    g.fillStyle = C.text;
    g.fillText(tf, 72 + instW + 44, 281);
  }
  round(g, 72, 340, 340, 120, 28);
  g.fillStyle = sideColor;
  g.fill();
  g.fillStyle = '#04140d';
  if (side === 'SELL') g.fillStyle = '#ffffff';
  g.font = `800 74px ${FONT}`;
  g.textAlign = 'center';
  g.fillText(side, 72 + 170, 426);
  g.textAlign = 'right';
  g.fillStyle = C.text;
  g.font = `800 84px ${FONT}`;
  g.fillText(`${r.confidence.score}%`, W - 72, 414);
  g.fillStyle = C.muted;
  g.font = `600 28px ${FONT}`;
  g.fillText('AI confidence', W - 72, 454);
  g.textAlign = 'left';

  // Levels panel.
  const entry = s.entryLow === s.entryHigh ? fmtPrice(s.entryLow, p) : `${fmtPrice(s.entryLow, p)} – ${fmtPrice(s.entryHigh, p)}`;
  const rows = [
    ['Entry', entry, C.text],
    ['Stop loss', fmtPrice(s.stopLoss, p), C.sell],
    ['Take profit 1', s.takeProfit1 !== null && s.takeProfit1 !== undefined ? fmtPrice(s.takeProfit1, p) : '—', C.buy],
    ['Take profit 2', s.takeProfit2 !== null && s.takeProfit2 !== undefined ? fmtPrice(s.takeProfit2, p) : '—', C.buy],
    ['Risk to reward', rr.tp1 ? `1 : ${Number(rr.tp1).toFixed(1)}` : '—', C.cyan],
  ];
  const top = 520;
  const rowH = 118;
  round(g, 72, top, W - 144, rowH * rows.length + 20, 36);
  g.fillStyle = C.panel;
  g.fill();
  g.strokeStyle = C.line;
  g.lineWidth = 2;
  g.stroke();
  rows.forEach(([label, value, color], i) => {
    const y = top + 10 + rowH * i;
    if (i) {
      g.fillStyle = C.line;
      g.fillRect(112, y, W - 224, 2);
    }
    g.fillStyle = C.muted;
    g.font = `600 34px ${FONT}`;
    g.fillText(label, 116, y + 72);
    g.textAlign = 'right';
    g.fillStyle = color;
    g.font = `800 ${value.length > 18 ? 40 : 50}px ${FONT}`;
    g.fillText(value, W - 116, y + 76);
    g.textAlign = 'left';
  });

  // Plan line.
  g.fillStyle = C.text;
  g.font = `600 32px ${FONT}`;
  g.fillText('Plan: close half at TP1, then move stop loss to entry.', 72, 1176);

  // Footer: who shared it, and the honest line.
  g.fillStyle = C.line;
  g.fillRect(72, 1210, W - 144, 2);
  g.fillStyle = C.muted;
  g.font = `600 28px ${FONT}`;
  g.fillText(`Shared by ${user.displayName}`, 72, 1262);
  g.fillStyle = C.faint;
  g.font = `500 22px ${FONT}`;
  g.fillText('Analysis, not financial advice. Trade with a stop loss and risk only what you can lose.', 72, 1302);
  g.textAlign = 'right';
  g.fillStyle = C.gold;
  g.font = `700 28px ${FONT}`;
  g.fillText('TEMPOFX', W - 72, 1262);
  g.textAlign = 'left';

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

// Opens the phone's share sheet (WhatsApp, Telegram...) or downloads the picture on a laptop.
export async function shareSignalCard(a, user) {
  const blob = await drawSignalCard(a, user);
  if (!blob) throw new Error('The signal card could not be created on this device.');
  const name = `TEMPOFX-${a.report.instrument || 'signal'}-${a.report.decision}.png`;
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `${a.report.instrument} ${a.report.decision} signal from TEMPOFX` });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}
