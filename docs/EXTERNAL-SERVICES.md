# External services

| Service | Needed for | Status | What the founder provides |
|---|---|---|---|
| Neon Postgres | All data | Created: project `tempofx-live-signals` (Frankfurt), database `tempofx_signals` | Nothing. Connection string goes into Render as `DATABASE_URL`. |
| Render web service | Hosting | Waiting for the GitHub repository | Nothing extra if Render is already linked to the `afdigitalhub` GitHub account. |
| Anthropic API (Claude vision) | Screenshot analysis | Not connected | An API key from console.anthropic.com with billing credit, saved on Render as `AI_API_KEY`. Cost per analysis depends on Anthropic's current pricing; the daily limit in the founder console caps spending. |
| Resend | Password reset emails | Optional, not connected | `RESEND_API_KEY` and a verified sender as `EMAIL_FROM`. Until then the founder sends reset links from the founder console. |
| Market data provider | Live chart (next stage) | To be researched and chosen in the live chart stage | Decided after comparing forex, gold and crypto coverage, history, limits, price and licence. |

If any service is missing, the app says so on screen. It never substitutes invented data.
