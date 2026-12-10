'use strict';

// The public About page: who founded TEMPOFX and why. Readable without an account (it builds trust before
// sign-up). The founder edits every word from the Command Centre; the photo is the founder's profile photo.

const db = require('../db');
const { bad } = require('../lib/http');
const { requireRole } = require('../lib/router');
const { audit, str } = require('../lib/common');

const DEFAULT_ABOUT = {
  name: 'Adonle Fameye',
  title: 'Founder of TEMPOFX',
  roles: 'Forex trader, Web and app developer, Affiliate marketer, Online entrepreneur, Author',
  location: 'Ghana',
  headline: 'Built in Ghana for traders everywhere.',
  story: [
    'TEMPOFX was founded by Adonle Fameye, a Ghanaian forex trader, web and app developer and online entrepreneur. Everything he builds, he builds and runs online, and TEMPOFX is no different: a trading app made for the traders he teaches, open to traders anywhere in the world.',
    'As a trader, he knows the hardest part is not finding a chart. It is knowing exactly where to enter, where to put the stop loss and where to take profit, and doing it with the same discipline every day. He shares lessons with the traders in his community, Beast Traders, and TEMPOFX is the tool he wanted for them: one chart screenshot in, a clear trading plan out, with the entry, stop loss, two targets and the reasons behind every call.',
    'Away from the charts, Adonle designs and builds websites and apps, works as an affiliate marketer and writes books, published under the name Adonle Fameye. He is the CEO of AF Digital Hub Academy, creating digital products from Ghana for people around the world.',
  ].join('\n\n'),
  mission: 'To give every trader, in Ghana and around the world, professional chart analysis, honest risk management and a real trading education at a price anyone can afford.',
  whatsapp: '233597652414',
  telegram: 'https://t.me/tempofxsignals',
  instagram: '',
  tiktok: '',
};
const LIMITS = { name: 60, title: 120, roles: 200, location: 60, headline: 120, story: 3000, mission: 400 };

async function load() {
  const row = await db.one("SELECT value FROM app_config WHERE key = 'about_page'");
  return { ...DEFAULT_ABOUT, ...(row && row.value && typeof row.value === 'object' ? row.value : {}) };
}

function cleanLink(v, kind) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return '';
  if (kind === 'whatsapp') {
    if (/[^\d+\s().-]/.test(s)) return null;
    const d = s.replace(/\D/g, '');
    return d.length >= 9 && d.length <= 15 ? d : null;
  }
  if (kind === 'telegram') return /^https:\/\/(t\.me|telegram\.me)\/[A-Za-z0-9_+/-]{2,80}$/.test(s) ? s : null;
  if (kind === 'instagram') return /^https:\/\/(www\.)?instagram\.com\/[A-Za-z0-9_.]{1,40}\/?$/.test(s) ? s : null;
  if (kind === 'tiktok') return /^https:\/\/(www\.)?tiktok\.com\/@[A-Za-z0-9_.]{1,40}\/?$/.test(s) ? s : null;
  return null;
}

function register(router) {
  router.get('/api/public/about', async () => {
    const about = await load();
    const f = await db.one("SELECT avatar_file_id, is_verified FROM users WHERE role = 'founder' LIMIT 1");
    return { about, photoUrl: f && f.avatar_file_id ? `/api/public/founder-photo?v=${f.avatar_file_id.slice(0, 8)}` : null };
  });

  // Only the founder's current profile photo is public, for the About page. Every other file stays private.
  router.get('/api/public/founder-photo', async (ctx) => {
    const f = await db.one(
      `SELECT fl.mime, fl.data FROM users u JOIN files fl ON fl.id = u.avatar_file_id
        WHERE u.role = 'founder' AND fl.purpose = 'avatar' LIMIT 1`);
    if (!f) { ctx.status = 404; return { error: { code: 'not_found', message: 'No photo yet.' } }; }
    ctx.headers['Cache-Control'] = 'public, max-age=600';
    ctx.file = { type: f.mime, data: f.data };
    return undefined;
  });

  router.put('/api/admin/about', requireRole('founder'), async (ctx) => {
    const body = await ctx.json();
    const next = await load();
    for (const [k, max] of Object.entries(LIMITS)) {
      if (!(k in body)) continue;
      const v = typeof body[k] === 'string' ? body[k].replace(/\r/g, '').trim() : null;
      if (v === null || v.length > max || (k !== 'story' && /\n/.test(v))) throw bad(`Please check the ${k} field (up to ${max} characters).`);
      if (['name', 'title', 'story', 'mission'].includes(k) && !v) throw bad(`The ${k} field cannot be empty.`);
      next[k] = k === 'story' ? v.replace(/\n{3,}/g, '\n\n') : str(v, max);
    }
    for (const k of ['whatsapp', 'telegram', 'instagram', 'tiktok']) {
      if (!(k in body)) continue;
      const v = cleanLink(body[k], k);
      if (v === null) {
        throw bad({ whatsapp: 'Enter a WhatsApp number with country code, like 233 59 765 2414.', telegram: 'Use a Telegram link like https://t.me/yourchannel.', instagram: 'Use an Instagram link like https://instagram.com/yourname.', tiktok: 'Use a TikTok link like https://tiktok.com/@yourname.' }[k]);
      }
      next[k] = v;
    }
    await db.query(
      `INSERT INTO app_config (key, value, updated_by, updated_at) VALUES ('about_page', $1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(next), ctx.user.id]);
    await audit(ctx, 'admin.about_updated');
    return { about: next };
  });
}

module.exports = { register, DEFAULT_ABOUT };
