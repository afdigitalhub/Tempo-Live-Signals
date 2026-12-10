'use strict';

// All configuration comes from environment variables.
// Secrets are never hard-coded and never sent to the browser.

const env = process.env.NODE_ENV || 'development';
const isProd = env === 'production';
const port = Number(process.env.PORT || 3000);

function clean(v) {
  return typeof v === 'string' ? v.trim() : '';
}

const databaseUrl = clean(process.env.DATABASE_URL);

const config = {
  env,
  isProd,
  isTest: env === 'test',
  port,
  version: require('../package.json').version,
  databaseUrl,
  dbIsLocal: /@(localhost|127\.0\.0\.1)(:|\/)/.test(databaseUrl),
  appUrl: clean(process.env.APP_URL) || `http://localhost:${port}`,
  trustProxy: process.env.TRUST_PROXY ? process.env.TRUST_PROXY === '1' : isProd,

  // Founder identity: only the server decides who the founder is.
  founderEmail: clean(process.env.FOUNDER_EMAIL).toLowerCase(),

  // Optional external services (each one is clearly reported as connected or not).
  email: {
    resendApiKey: clean(process.env.RESEND_API_KEY),
    from: clean(process.env.EMAIL_FROM),
  },
  // Read-only MT5 connection (Exness and other brokers) through MetaApi.
  metaapi: {
    token: clean(process.env.METAAPI_TOKEN),
    region: clean(process.env.METAAPI_REGION) || 'london',
    // Only the automated tests may point these at a stand-in server.
    testBaseUrl: env === 'test' ? clean(process.env.METAAPI_TEST_BASE_URL) : '',
  },
  // Online payments (MoMo and cards) through Paystack. The secret key stays on the server.
  paystack: {
    secretKey: clean(process.env.PAYSTACK_SECRET_KEY),
    // Only the automated tests may point this at a stand-in server.
    testBaseUrl: env === 'test' ? clean(process.env.PAYSTACK_TEST_BASE_URL) : '',
  },
  // Phone and browser notifications (Web Push). The private key stays on the server.
  push: {
    publicKey: clean(process.env.VAPID_PUBLIC_KEY),
    privateKey: clean(process.env.VAPID_PRIVATE_KEY),
    subject: clean(process.env.VAPID_SUBJECT) || 'mailto:hizroyalliltempo@gmail.com',
  },
  // The TEMPOFX Assistant bot on Telegram. The token stays on the server.
  telegram: {
    botToken: clean(process.env.TELEGRAM_BOT_TOKEN),
    // Only the automated tests may point this at a stand-in server.
    testBaseUrl: env === 'test' ? clean(process.env.TELEGRAM_TEST_BASE_URL) : '',
  },
  // The TEMPOFX Assistant on WhatsApp (Meta's official Cloud API). The token and secret stay on the server.
  whatsapp: {
    token: clean(process.env.WHATSAPP_TOKEN),
    phoneNumberId: clean(process.env.WHATSAPP_PHONE_NUMBER_ID),
    appSecret: clean(process.env.WHATSAPP_APP_SECRET),
    verifyToken: clean(process.env.WHATSAPP_VERIFY_TOKEN),
    apiVersion: /^v\d{2}\.0$/.test(clean(process.env.WHATSAPP_API_VERSION)) ? clean(process.env.WHATSAPP_API_VERSION) : 'v24.0',
    // Only the automated tests may point this at a stand-in server.
    testBaseUrl: env === 'test' ? clean(process.env.WHATSAPP_TEST_BASE_URL) : '',
  },
  marketData: {
    provider: clean(process.env.MARKET_DATA_PROVIDER),
    apiKey: clean(process.env.MARKET_DATA_API_KEY),
  },
  ai: (() => {
    // Every AI engine with a key becomes part of the analysis brain. Keys are recognised by their prefix:
    // Google "AIza…"/"AQ.…", OpenAI "sk-…", OpenRouter "sk-or-…", Anthropic "sk-ant-…".
    const detect = (key) => (key.startsWith('AIza') || key.startsWith('AQ.') ? 'gemini' : key.startsWith('sk-ant-') ? 'anthropic' : key.startsWith('sk-') ? 'openai' : '');
    const defaults = { gemini: 'gemini-3.5-flash', openai: 'gpt-5-mini', anthropic: 'claude-sonnet-5-5' };
    const labels = { gemini: 'Google Gemini', openai: 'OpenAI ChatGPT', anthropic: 'Anthropic Claude' };
    const modelFor = (provider, wanted) => {
      const prefix = { gemini: 'gemini', openai: 'gpt', anthropic: 'claude' }[provider];
      return wanted && (wanted.startsWith(prefix) || (provider === 'openai' && /^o\d/.test(wanted))) ? wanted : defaults[provider];
    };
    const primaryKey = clean(process.env.AI_API_KEY);
    const primaryProvider = clean(process.env.AI_PROVIDER) || detect(primaryKey);
    const candidates = [
      [primaryProvider, primaryKey, clean(process.env.AI_MODEL)],
      ['gemini', clean(process.env.GEMINI_API_KEY), clean(process.env.GEMINI_MODEL)],
      ['openai', clean(process.env.OPENAI_API_KEY), clean(process.env.OPENAI_MODEL)],
      ['anthropic', clean(process.env.ANTHROPIC_API_KEY), clean(process.env.ANTHROPIC_MODEL)],
    ];
    // OpenRouter ("sk-or-…") sells the same GPT models and accepts more cards; it is used as the GPT engine.
    const openrouterKey = clean(process.env.OPENROUTER_API_KEY) || (clean(process.env.OPENAI_API_KEY).startsWith('sk-or-') ? clean(process.env.OPENAI_API_KEY) : '');
    if (openrouterKey) candidates.splice(candidates.findIndex((c) => c[0] === 'openai'), 0, ['openrouter', openrouterKey, clean(process.env.OPENROUTER_MODEL)]);
    const engines = [];
    for (const [provider, apiKey, model] of candidates) {
      if (provider === 'openrouter') {
        if (engines.some((e) => e.provider === 'openai')) continue;
        const m = model && /^[a-z0-9-]+\/[\w.:-]+$/i.test(model) ? model : 'openai/gpt-4.1-mini'; // fast GPT with strong chart vision
        engines.push({ id: 'openai', provider: 'openai', label: labels.openai, apiKey, model: m, baseUrl: 'https://openrouter.ai/api/v1', via: 'openrouter' });
        continue;
      }
      if (!apiKey || !labels[provider] || engines.some((e) => e.provider === provider)) continue;
      if (provider === 'openai' && apiKey.startsWith('sk-or-')) continue;
      engines.push({ id: provider, provider, label: labels[provider], apiKey, model: modelFor(provider, model) });
    }
    return {
      provider: primaryProvider === 'test-fixture' ? 'test-fixture' : engines[0] ? engines[0].provider : '',
      apiKey: engines[0] ? engines[0].apiKey : '',
      model: engines[0] ? engines[0].model : '',
      engines,
    };
  })(),

  limits: {
    uploadBytes: 8 * 1024 * 1024,
    jsonBytes: 64 * 1024,
  },
  sessionDays: 30,
};

config.services = function services() {
  return {
    email: { configured: Boolean(config.email.resendApiKey && config.email.from) },
    payments: {
      configured: Boolean(config.paystack.secretKey),
      live: config.paystack.secretKey.startsWith('sk_live_'),
      provider: config.paystack.secretKey ? 'Paystack' : null,
    },
    notifications: { configured: Boolean(config.push.publicKey && config.push.privateKey) },
    whatsappBot: { configured: Boolean(config.whatsapp.token && config.whatsapp.phoneNumberId && config.whatsapp.appSecret && config.whatsapp.verifyToken) },
    telegramBot: { configured: /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(config.telegram.botToken) },
    broker: { configured: Boolean(config.metaapi.token), provider: config.metaapi.token ? 'MetaApi' : null },
    marketData: {
      configured: Boolean(config.marketData.provider && config.marketData.apiKey),
      provider: config.marketData.provider || null,
    },
    ai: {
      configured: config.ai.provider === 'test-fixture' ? config.isTest : config.ai.engines.length > 0,
      provider: config.ai.provider || null,
      engines: config.ai.provider === 'test-fixture' ? ['Test engine'] : config.ai.engines.map((e) => e.label),
    },
  };
};

config.validate = function validate() {
  const problems = [];
  if (!config.databaseUrl) problems.push('DATABASE_URL is not set.');
  return problems;
};

module.exports = config;
