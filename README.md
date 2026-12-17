# WORLD TG SHOP

**Active production scope: Telegram bot + Telegram Mini App on Cloudflare Workers.** The public website has been intentionally disabled by the owner. Do not redeploy or re-enable the website or legacy Render site as part of bot/Mini App maintenance. Application data is stored in the existing Cloudflare D1 database.

## Active production components

| Component | Cloudflare Worker |
| --- | --- |
| Telegram bot + shared API + payment callbacks | `world-tg-bot` |
| Telegram Mini App | `world-tg-miniapp` |
| Seller applications | `world-shop-sellers` |
| Legacy payment-hook gateway | `world-shop-payment-hooks` |

The Mini App proxies API requests to the bot Worker. The bot, Mini App and seller application Worker use the same D1 source of truth. The website Worker is outside the active scope and must remain disabled.

## Payments

The bot code implements:
- **Telegram Stars** top-ups through Telegram invoices in currency `XTR`. The Worker validates `pre_checkout_query`, credits only from Telegram's `successful_payment` update, checks the exact amount and uses an idempotent payment record. The current balance conversion is `1 XTR = 1 RUB`.
- **Crypto Pay**: method `cryptobot`, enabled only when `CRYPTOPAY_API_TOKEN` is configured with a valid provider token.
- **RollyPay**: methods `sbp` and `crypto`, enabled only when `ROLLYPAY_API_KEY` and `ROLLYPAY_SIGNING_SECRET` are configured with valid credentials.

The provider's callback URL must also be configured in its merchant dashboard to target the corresponding route on `world-tg-bot`:
- `/webhooks/cryptobot`
- `/webhooks/rollypay`

The implementation validates provider signatures and payment amount/currency before crediting a balance. A client-side redirect alone never marks a payment as paid. Credential validity and live provider callback delivery must be verified separately; deployments and syntax checks do not prove that a real payment works.

**Still disabled / awaiting setup:** direct TON/USDT wallet monitoring (the store wallet address and chain verification credentials are not configured), xRocket invoice creation, manual-transfer confirmation and automatic refunds. Do not advertise direct wallet transfers as active until wallet monitoring and a real test payment are verified.

## Source and deployment

The `cloudflare/` folder contains snapshots of the deployed Worker sources, including auxiliary and staging Workers. Changes must be tested and deployed to the matching Cloudflare Worker. GitHub Actions performs syntax checks; it does not deploy to Cloudflare.

Read [Cloudflare production setup](cloudflare/README.md) and [security/deployment notes](SECURITY_AND_DEPLOYMENT.md).

## Important

- Do not run `server.js` or `migrate.js` in production.
- Do not run the old PostgreSQL schema against D1.
- Do not start a local Express backend. The legacy Node entry point is intentionally disabled.
- Production data is held in `world-shop-db-migration`; do not reset or replace it for routine deployments.
- Never commit Bot tokens, Google client secrets, Turnstile secrets or payment credentials.
