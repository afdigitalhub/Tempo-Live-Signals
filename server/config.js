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
  founderSetupCode: clean(process.env.FOUNDER_SETUP_CODE),

  // Optional external services (each one is clearly reported as connected or not).
  email: {
    resendApiKey: clean(process.env.RESEND_API_KEY),
    from: clean(process.env.EMAIL_FROM),
  },
  marketData: {
    provider: clean(process.env.MARKET_DATA_PROVIDER),
    apiKey: clean(process.env.MARKET_DATA_API_KEY),
  },
  ai: (() => {
    const apiKey = clean(process.env.AI_API_KEY);
    // The provider is recognised from the key itself: Google keys start with "AIza" (older) or "AQ." (newer),
    // Anthropic keys with "sk-ant-".
    const guessed = apiKey.startsWith('AIza') || apiKey.startsWith('AQ.') ? 'gemini' : apiKey.startsWith('sk-ant-') ? 'anthropic' : '';
    const provider = clean(process.env.AI_PROVIDER) || guessed;
    const defaults = { gemini: 'gemini-3.5-flash', anthropic: 'claude-sonnet-5-5' };
    let model = clean(process.env.AI_MODEL);
    // Ignore a model name that belongs to the other provider.
    if (provider === 'gemini' && !model.startsWith('gemini')) model = defaults.gemini;
    if (provider === 'anthropic' && !model.startsWith('claude')) model = defaults.anthropic;
    return { provider, apiKey, model };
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
    marketData: {
      configured: Boolean(config.marketData.provider && config.marketData.apiKey),
      provider: config.marketData.provider || null,
    },
    ai: {
      configured: config.ai.provider === 'test-fixture' ? config.isTest : Boolean(['anthropic', 'gemini'].includes(config.ai.provider) && config.ai.apiKey),
      provider: config.ai.provider || null,
    },
  };
};

config.validate = function validate() {
  const problems = [];
  if (!config.databaseUrl) problems.push('DATABASE_URL is not set.');
  if (config.founderEmail && config.founderSetupCode.length < 12) {
    problems.push('FOUNDER_SETUP_CODE must be at least 12 characters when FOUNDER_EMAIL is set.');
  }
  return problems;
};

module.exports = config;
