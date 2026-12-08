# TEMPOFX LIVE SIGNALS

A trading intelligence platform with four experiences:

1. **Screenshot analysis** (built): upload one chart screenshot from any platform and timeframe and get one report: BUY, SELL or WAIT, instrument and timeframe, confidence, entry, stop loss, two targets, risk to reward, and the evidence behind the call.
2. **Trading dashboard** (built): performance from the member's own journal and analysis record. New accounts see real empty states, never sample figures.
3. **Live chart** (next stage): needs a licensed market-data provider.
4. **Trading journal** (stage after): manual trades, screenshots, emotions, lessons, analytics.

Members register and use the platform privately. The founder account has a protected Founder badge and blue verified checkmark that only the server can grant.

This is an independent project. It does not share code, database, repository or hosting with the earlier TEMPOFX project.

## How screenshot analysis works

```
Upload (phone or desktop) ──> server checks the real file type and size ──> stored privately
        │
        ▼
Vision model reads the chart (server/analysis/prompt.js)
  - only what is visible; null prices when the axis is unreadable
        │
        ▼
Rule-based validation (server/analysis/validate.js)
  - recalculates risk to reward itself
  - checks stop and targets sit on the correct side of entry
  - rejects prices outside the visible chart
  - computes the confidence score from an evidence checklist
  - turns BUY/SELL into WAIT when evidence or numbers do not hold up
        │
        ▼
Report saved to the member's history
```

**Confidence** is the weighted share of the evidence checklist the chart meets for the chosen direction (structure, key level, confirming candle, clear trend, momentum, room to target, visible indicators), minus penalties for conflicts and uncertain detection. It is capped at 95 and BUY/SELL needs at least 60. It is **not** a probability of winning. Members can record each outcome (TP1, TP2, stop loss, not triggered); once enough results exist, the score will be checked against real outcomes and recalibrated.

## Stack

- Node.js 22, no web framework. The only dependency is `pg`.
- PostgreSQL on Neon (project `tempofx-live-signals`, database `tempofx_signals`).
- Plain ES-module front end, no build step. Installable as a phone app (PWA manifest).
- Hosted on Render (`render.yaml`).

## Security

- Passwords hashed with scrypt; account lock after 8 failed sign-ins; rate limits on sign-up, sign-in, reset and uploads.
- Sessions are random tokens stored hashed in the database, in HttpOnly cookies (`__Host-` prefix in production).
- Anti-forgery header and origin check on every change request; strict Content Security Policy; HSTS in production.
- Uploads are identified by their bytes (PNG, JPEG, WebP only), limited to 8 MB, and served only to their owner.
- Every private query filters by the signed-in user. Admins see account details only, never members' analyses, screenshots or journals.
- The founder role is set by the server only (reserved email + secret setup code). A database rule allows only one founder.
- Secrets live only in environment variables. Nothing secret is in the repository or sent to the browser.
- An audit log records sign-ins, failures, admin actions and analyses.

## Environment variables

See `.env.example`. Required: `DATABASE_URL`, `APP_URL`, `FOUNDER_EMAIL`, `FOUNDER_SETUP_CODE`. Required for analysis: `AI_API_KEY` (a Google Gemini key starting with `AIza`, or an Anthropic key starting with `sk-ant-`; the server detects which). Optional: `AI_MODEL` (defaults: `gemini-3.5-flash` / `claude-sonnet-5-5`).

## Commands

```
npm start        # applies database migrations, then starts the server
npm test         # 53 automated tests (needs a local Postgres; see test/helpers.js)
```
