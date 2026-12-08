'use strict';

const config = require('../config');

// Sends email through Resend (https://resend.com) when RESEND_API_KEY and EMAIL_FROM are set.
// Returns false when email is not configured, so callers can report that honestly.
async function sendEmail({ to, subject, text, html }) {
  if (!config.services().email.configured) return false;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.email.resendApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: config.email.from, to: [to], subject, text, html }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    console.error(JSON.stringify({ level: 'error', msg: 'email send failed', status: res.status }));
    return false;
  }
  return true;
}

module.exports = { sendEmail };
