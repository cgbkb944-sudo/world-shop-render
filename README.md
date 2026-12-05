# WORLD TG SHOP

**Production is Cloudflare-only.** The website, Telegram Mini App, Telegram bot and shared API run on Cloudflare Workers. Application data is stored in the existing Cloudflare D1 database.

## Production

| Component | Cloudflare Worker |
| --- | --- |
| Telegram bot + shared API | `world-tg-bot` |
| Website | `world-tg-site` |
| Telegram Mini App | `world-tg-miniapp` |
| Seller applications | `world-shop-sellers` |
| Informational pages | `world-tg-about` |
| Disabled payment gateway | `world-shop-payment-hooks` |

The website and Mini App proxy API requests to the bot Worker. They all use the same D1 data.

## Source and deployment

The `cloudflare/` folder contains snapshots of the deployed Worker sources, including auxiliary and staging Workers. Changes must be tested and deployed to the matching Cloudflare Worker. GitHub Actions performs syntax checks; it does not deploy to another hosting platform.

Read [Cloudflare production setup](cloudflare/README.md) and [security/deployment notes](SECURITY_AND_DEPLOYMENT.md).

## Important

- Do not run `server.js` or `migrate.js` in production.
- Do not run the old PostgreSQL schema against D1.
- Do not start a local Express backend. The legacy Node entry point is intentionally disabled.
- Payment providers remain disabled until the owner explicitly requests activation.
- Never commit Bot tokens, Google client secrets, Turnstile secrets or payment credentials.
