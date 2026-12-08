# External services

| Service | Needed for | Status | What the founder provides |
|---|---|---|---|
| Neon Postgres | All data | Created: project `tempofx-live-signals` (Frankfurt), database `tempofx_signals` | Nothing. Connection string goes into Render as `DATABASE_URL`. |
| Render web service | Hosting | Waiting for the GitHub repository | Nothing extra if Render is already linked to the `afdigitalhub` GitHub account. |
| Google Gemini API (recommended) | Screenshot analysis | Not connected | A free API key from aistudio.google.com (Gmail sign-in, no card), saved on Render as `AI_API_KEY`. Default model `gemini-3.5-flash`. On the free tier Google may use requests to improve its products and applies daily limits. |
| Anthropic API (Claude vision, alternative) | Screenshot analysis | Not used | Same `AI_API_KEY` setting; the server recognises the key type automatically. Needs prepaid credit and identity checks. |
| Resend | Password reset emails | Optional, not connected | `RESEND_API_KEY` and a verified sender as `EMAIL_FROM`. Until then the founder sends reset links from the founder console. |
| Market data provider | Live chart (next stage) | To be researched and chosen in the live chart stage | Decided after comparing forex, gold and crypto coverage, history, limits, price and licence. |

If any service is missing, the app says so on screen. It never substitutes invented data.
