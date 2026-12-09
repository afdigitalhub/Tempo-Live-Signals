'use strict';

// Paystack: hosted checkout for mobile money (MTN, Telecel, AirtelTigo) and cards from any country.
// Payments are confirmed by Paystack itself (signed webhook, or a direct check), never by the browser.

const crypto = require('crypto');
const config = require('../config');

const BASE = () => config.paystack.testBaseUrl || 'https://api.paystack.co';

class PaystackError extends Error {}

async function call(method, path, body) {
  if (!config.paystack.secretKey) throw new PaystackError('Online payments are not connected yet.');
  let res;
  try {
    res = await fetch(`${BASE()}${path}`, {
      method,
      headers: { Authorization: `Bearer ${config.paystack.secretKey}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new PaystackError('The payment service could not be reached. Please try again in a moment.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.status !== true) {
    const msg = data && typeof data.message === 'string' ? data.message : `Payment service error (${res.status}).`;
    throw new PaystackError(msg);
  }
  return data.data;
}

function initialize({ email, amount, currency, reference, callbackUrl, metadata }) {
  return call('POST', '/transaction/initialize', {
    email,
    amount,
    currency,
    reference,
    callback_url: callbackUrl,
    channels: ['mobile_money', 'card'],
    metadata,
  });
}

function verify(reference) {
  return call('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
}

// Paystack signs every webhook with HMAC-SHA512 of the raw body, using the secret key.
function validSignature(raw, signature) {
  if (!config.paystack.secretKey || typeof signature !== 'string' || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  const expected = crypto.createHmac('sha512', config.paystack.secretKey).update(raw).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

module.exports = { initialize, verify, validSignature, PaystackError };
