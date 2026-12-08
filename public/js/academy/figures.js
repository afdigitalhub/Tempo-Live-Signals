// Candle diagrams for the Academy, drawn as SVG from simple price data.
// Colours use presentation attributes only (the app's security policy blocks inline styles).

const BUY = '#22c38e';
const SELL = '#f0506e';
const INK = 'currentColor'; // follows the light or dark theme
const MUTED = 'currentColor';
const GRID = '#1c2740';
const BLUE = '#3b7bff';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// bars: [[open, high, low, close], ...]
// highlight: [from, to] indices boxed in blue; lines: [{ y, label, kind: 'support' | 'resistance' | 'trend' }]
// labels: [{ i, text, at: 'above' | 'below' }]; trend: [[i, price], [j, price]] a sloped line
export function candles({ bars, highlight, lines = [], labels = [], trend, width = 340, height = 200, barW = 14, gap = 8 }) {
  const lows = bars.map((b) => b[2]).concat(lines.map((l) => l.y));
  const highs = bars.map((b) => b[1]).concat(lines.map((l) => l.y));
  const lo = Math.min(...lows);
  const hi = Math.max(...highs);
  const padT = 26;
  const padB = 26;
  const y = (p) => padT + ((hi - p) / (hi - lo || 1)) * (height - padT - padB);
  const total = bars.length * (barW + gap) - gap;
  const x0 = Math.max(12, (width - 70 - total) / 2);
  const cx = (i) => x0 + i * (barW + gap) + barW / 2;
  let out = '';
  for (const l of lines) {
    const col = l.kind === 'support' ? BUY : l.kind === 'resistance' ? SELL : BLUE;
    out += `<line x1="6" x2="${width - 6}" y1="${y(l.y)}" y2="${y(l.y)}" stroke="${col}" stroke-width="1.5" stroke-dasharray="5 4" opacity=".8"/>`;
    if (l.label) out += `<text x="${width - 8}" y="${y(l.y) - 6}" fill="${col}" font-size="11" font-weight="600" text-anchor="end">${esc(l.label)}</text>`;
  }
  if (trend) {
    const [[i1, p1], [i2, p2]] = trend;
    const ext = (p2 - p1) / (i2 - i1);
    const iEnd = bars.length - 0.5;
    out += `<line x1="${cx(i1)}" y1="${y(p1)}" x2="${cx(iEnd)}" y2="${y(p1 + ext * (iEnd - i1))}" stroke="${BLUE}" stroke-width="2" opacity=".9"/>`;
  }
  if (highlight) {
    const [a, b] = highlight;
    const top = Math.min(...bars.slice(a, b + 1).map((k) => y(k[1]))) - 8;
    const bot = Math.max(...bars.slice(a, b + 1).map((k) => y(k[2]))) + 8;
    out += `<rect x="${cx(a) - barW / 2 - 7}" y="${top}" width="${cx(b) - cx(a) + barW + 14}" height="${bot - top}" rx="8" fill="${BLUE}" fill-opacity=".08" stroke="${BLUE}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
  }
  bars.forEach(([o, h, l, c], i) => {
    const col = c > o ? BUY : c < o ? SELL : INK;
    const top = y(Math.max(o, c));
    const bh = Math.max(2, Math.abs(y(o) - y(c)));
    out += `<line x1="${cx(i)}" x2="${cx(i)}" y1="${y(h)}" y2="${y(l)}" stroke="${col}" stroke-width="2"/>`;
    out += `<rect x="${cx(i) - barW / 2}" y="${top}" width="${barW}" height="${bh}" rx="2" fill="${col}"/>`;
  });
  for (const lb of labels) {
    const b = bars[lb.i];
    const above = lb.at !== 'below';
    const ty = above ? y(b[1]) - 9 : y(b[2]) + 17;
    out += `<text x="${cx(lb.i)}" y="${ty}" fill="${INK}" font-size="11.5" font-weight="700" text-anchor="middle">${esc(lb.text)}</text>`;
  }
  return `<svg viewBox="0 0 ${width} ${height}" role="img" xmlns="http://www.w3.org/2000/svg">${out}</svg>`;
}

function anatomy() {
  const part = (x, col, o, c, title) => {
    const hiY = 30; const loY = 190;
    const top = Math.min(o, c); const bot = Math.max(o, c);
    return `<line x1="${x}" x2="${x}" y1="${hiY}" y2="${loY}" stroke="${col}" stroke-width="3"/>
      <rect x="${x - 22}" y="${top}" width="44" height="${bot - top}" rx="3" fill="${col}"/>
      <text x="${x}" y="222" fill="${INK}" font-size="13" font-weight="700" text-anchor="middle">${title}</text>`;
  };
  const note = (x1, y1, x2, text, anchor = 'start') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y1}" stroke="${MUTED}" stroke-opacity=".45" stroke-width="1"/>
    <text x="${anchor === 'start' ? x2 + 6 : x2 - 6}" y="${y1 + 4}" fill="${MUTED}" fill-opacity=".65" font-size="11.5" text-anchor="${anchor}">${text}</text>`;
  return `<svg viewBox="0 0 340 235" role="img" xmlns="http://www.w3.org/2000/svg">
    ${part(95, BUY, 150, 70, 'Bullish candle')}
    ${note(95, 30, 55, 'High', 'end')}${note(117, 70, 140, 'Close')}${note(117, 150, 140, 'Open')}${note(95, 190, 55, 'Low', 'end')}
    ${part(250, SELL, 70, 150, 'Bearish candle')}
    ${note(272, 70, 290, 'Open')}${note(272, 150, 290, 'Close')}
    <text x="185" y="112" fill="${MUTED}" fill-opacity=".65" font-size="11.5" text-anchor="middle">Body</text>
    <text x="185" y="48" fill="${MUTED}" fill-opacity=".65" font-size="11.5" text-anchor="middle">Wick</text>
  </svg>`;
}

// Gentle trend helpers for building examples
const up = [[100, 103, 99, 102], [102, 105, 101, 104], [104, 106, 103, 103.5], [103.5, 107, 103, 106.5], [106.5, 109, 106, 108.5]];
const down = [[108.5, 109, 105.5, 106], [106, 106.5, 103, 103.5], [103.5, 104.5, 102.5, 104], [104, 104.3, 100.5, 101], [101, 101.5, 98, 98.5]];

export const FIGS = {
  anatomy,
  bodies: () => candles({ bars: [[100, 108.5, 99.5, 108], [104, 105, 103, 104.4], [108, 108.5, 99.5, 100], [104, 110, 103.6, 104.6], [104.6, 105.2, 98, 104.2]],
    labels: [{ i: 0, text: 'Strong', at: 'below' }, { i: 1, text: 'Unsure', at: 'below' }, { i: 2, text: 'Strong', at: 'below' }, { i: 3, text: 'Rejected', at: 'below' }, { i: 4, text: 'Rejected', at: 'above' }], barW: 22, gap: 26 }),
  'engulfing-bear': () => candles({ bars: [...up, [108.5, 110, 108, 109.6], [110, 110.6, 105.5, 106], [106, 106.5, 103, 103.5]], highlight: [5, 6], labels: [{ i: 6, text: 'Bearish engulfing', at: 'above' }] }),
  'engulfing-bull': () => candles({ bars: [...down, [98.5, 99, 97, 97.4], [97, 101.8, 96.6, 101.5], [101.5, 104, 101, 103.6]], highlight: [5, 6], labels: [{ i: 6, text: 'Bullish engulfing', at: 'below' }] }),
  dojis: () => candles({ bars: [[104, 108, 100, 104.05], [104, 104.2, 99, 104.1], [104, 109, 103.8, 103.9]], labels: [{ i: 0, text: 'Doji', at: 'below' }, { i: 1, text: 'Dragonfly', at: 'below' }, { i: 2, text: 'Gravestone', at: 'below' }], barW: 22, gap: 60 }),
  'doji-top': () => candles({ bars: [...up, [108.5, 111, 107.2, 108.6], [108.4, 108.8, 105, 105.4], [105.4, 106, 102.5, 103]], highlight: [5, 5], labels: [{ i: 5, text: 'Doji at the top', at: 'above' }] }),
  hammer: () => candles({ bars: [...down, [98.5, 99.2, 93.8, 98.9], [99, 101.5, 98.6, 101.2], [101.2, 103.5, 100.8, 103.2]], highlight: [5, 5], labels: [{ i: 5, text: 'Hammer', at: 'below' }] }),
  'shooting-star': () => candles({ bars: [...up, [108.5, 114, 108.1, 108.2], [108.2, 108.5, 105.5, 106], [106, 106.4, 103.2, 103.6]], highlight: [5, 5], labels: [{ i: 5, text: 'Shooting star', at: 'above' }] }),
  'morning-star': () => candles({ bars: [[108, 108.5, 104.5, 105], [105, 105.3, 101.2, 101.5], [101.5, 102, 98, 98.4], [98, 98.8, 97, 98.3], [98.6, 103.2, 98.2, 102.9], [102.9, 105, 102.5, 104.6]], highlight: [2, 4], labels: [{ i: 3, text: 'Morning star', at: 'below' }] }),
  'evening-star': () => candles({ bars: [[98, 101.5, 97.5, 101], [101, 104.8, 100.6, 104.5], [104.5, 108.2, 104.2, 108], [108.4, 109.6, 107.9, 108.6], [108.3, 108.6, 103.6, 104], [104, 104.4, 101.5, 102]], highlight: [2, 4], labels: [{ i: 3, text: 'Evening star', at: 'above' }] }),
  harami: () => candles({ bars: [[109, 109.4, 104, 104.4], [104.4, 104.8, 99.6, 100], [100.6, 102.4, 100.2, 101.8], [101.8, 104.6, 101.4, 104.2]], highlight: [1, 2], labels: [{ i: 2, text: 'Inside bar', at: 'above' }], barW: 18, gap: 22 }),
  tweezers: () => candles({ bars: [...up, [108.5, 111.2, 108, 110.4], [110.4, 111.2, 107, 107.4], [107.4, 107.8, 104.6, 105]], highlight: [5, 6], lines: [{ y: 111.2, label: 'Same high twice', kind: 'resistance' }] }),
  trend: () => candles({ bars: [[100, 102.5, 99.5, 102], [102, 105.5, 101.6, 105], [105, 105.4, 102.8, 103.2], [103.2, 107.8, 103, 107.4], [107.4, 107.8, 105, 105.4], [105.4, 110.4, 105.2, 110], [110, 110.3, 107.6, 108]],
    labels: [{ i: 1, text: 'HH', at: 'above' }, { i: 2, text: 'HL', at: 'below' }, { i: 3, text: 'HH', at: 'above' }, { i: 4, text: 'HL', at: 'below' }, { i: 5, text: 'HH', at: 'above' }], trend: [[0, 99.5], [4, 105]] }),
  downtrend: () => candles({ bars: [[110, 110.5, 107.5, 108], [108, 108.4, 104.5, 105], [105, 107.4, 104.8, 107], [107, 107.2, 102.5, 103], [103, 105.2, 102.8, 104.8], [104.8, 105, 100, 100.5], [100.5, 102.6, 100.2, 102.2]],
    labels: [{ i: 1, text: 'LL', at: 'below' }, { i: 2, text: 'LH', at: 'above' }, { i: 3, text: 'LL', at: 'below' }, { i: 4, text: 'LH', at: 'above' }, { i: 5, text: 'LL', at: 'below' }] }),
  levels: () => candles({ bars: [[101, 104.6, 100.6, 104.2], [104.2, 108.8, 104, 108.2], [108.2, 109.8, 106.2, 106.6], [106.6, 107, 103.6, 104], [104, 106.4, 103.7, 106], [106, 109.9, 105.6, 109.4], [109.4, 113, 109, 112.4], [112.4, 112.8, 109.6, 110.1], [110.1, 113.6, 109.8, 113.2]],
    lines: [{ y: 109.8, label: 'Resistance, then support', kind: 'trend' }, { y: 103.7, label: 'Support', kind: 'support' }] }),
  range: () => candles({ bars: [[102, 107.6, 101.6, 107.2], [107.2, 108.1, 104.4, 104.8], [104.8, 105, 101.3, 101.8], [101.8, 106, 101.2, 105.6], [105.6, 108.2, 105.2, 107.4], [107.4, 107.8, 103.2, 103.6], [103.6, 104, 101.1, 101.6], [101.6, 104.8, 101.4, 104.4]],
    lines: [{ y: 108.2, label: 'Range top', kind: 'resistance' }, { y: 101.1, label: 'Range bottom', kind: 'support' }] }),
  'pin-strategy': () => candles({ bars: [[100, 103, 99.6, 102.6], [102.6, 106, 102.2, 105.6], [105.6, 106, 103.4, 103.8], [103.8, 104.1, 100.4, 103.7], [103.7, 107.4, 103.4, 107], [107, 109.4, 106.6, 109]],
    highlight: [3, 3], lines: [{ y: 103.4, label: 'Old resistance, now support', kind: 'support' }], labels: [{ i: 3, text: 'Pin bar', at: 'below' }] }),
  fakey: () => candles({ bars: [[100, 104.6, 99.6, 104.2], [104.2, 106.2, 102.6, 103.2], [103.4, 105.2, 103, 104.6], [104.6, 104.9, 101.6, 104.2], [104.2, 107.8, 104, 107.4], [107.4, 109.2, 107, 108.8]],
    highlight: [1, 3], labels: [{ i: 2, text: 'Inside bar', at: 'above' }, { i: 3, text: 'False break', at: 'below' }] }),
};
