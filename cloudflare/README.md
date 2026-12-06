# WORLD TG SHOP — Cloudflare production

Production runtime: Cloudflare Workers + D1 only.

## Active Cloudflare Workers

- `world-tg-bot` — Telegram webhook, shared API, sessions, authentication, catalogue, orders, balances and seller review commands.
- `world-tg-site` — public website. It serves the site and proxies same-origin `/api/*` requests to `world-tg-bot`.
- `world-tg-miniapp` — Telegram Mini App. It proxies the shared API to `world-tg-bot`.
- `world-shop-sellers` — seller application form, with records written directly to D1.
- `world-tg-about` — informational pages.
- `world-shop-payment-hooks` — disabled payment endpoints; Telegram webhook requests are forwarded to `world-tg-bot`.

The website, Mini App and bot use one shared API and the existing D1 database. Site and Mini App do not need independent database bindings.

## D1

- Database: `world-shop-db-migration`
- Bot binding: `DB`
- Seller Worker binding: `DB`

No destructive migration is required. Existing users, products, balances, orders, payments and seller applications are preserved.

## Required bot bindings

Existing secrets:
- `BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`

Additional configuration:
- `GOOGLE_CLIENT_ID` — plain-text Worker variable required to enable Google login.
- `TURNSTILE_SECRET_KEY` — Worker secret required to enable server-side Turnstile validation. The site already renders the public Turnstile widget.

Never commit secret values to Git or send them in chat.

## Authentication

- Telegram Login Widget signature is verified by the bot Worker using the Bot API token.
- Successful login creates a 30-day HttpOnly, Secure, SameSite=Lax session cookie. Only the SHA-256 digest is stored in D1.
- Google login verifies the Google ID token and links it to an existing Telegram account. Users must first log in through Telegram and link Google in their profile.
- When `TURNSTILE_SECRET_KEY` is set, the bot Worker verifies Turnstile tokens server-side before website login.
- Set the exact website hostname in @BotFather using `/setdomain` for `@World_tg_shop_bot`.

## Seller onboarding

1. User sends `/apply` to the bot or taps “Стать продавцом”.
2. Bot issues a one-time `WTS-APPLY-...` code valid for 30 minutes.
3. Seller Worker validates the code, checks the Telegram username and writes the application directly to D1.
4. Owner reviews applications with `/sellerapps`, `/sellerapprove ID` or `/sellerreject ID`.
5. Approval creates a one-time seller activation key and sends it to the applicant in Telegram.

## Payments

All payment providers remain disabled. The legacy payment proxy has been removed. The payment Worker returns HTTP 503 for provider webhook endpoints and does not accept or process payments.

## Legacy sources

`server.js`, `migrate.js`, `support-service.js` and `database/schema.sql` are disabled guard files. They contain no production backend and must not be run. Production runs on Cloudflare Workers + D1.


## Auxiliary and staging Workers

- `world-tg-api` — auxiliary read-only catalog/image and health endpoints backed by D1. The main website and Mini App use `world-tg-bot` as their shared API.
- `world-shop-api-staging` — Cloudflare-only staging endpoint. Business API routes intentionally return HTTP 501 until migrated and must not be used by the live website.
- `world-tg-about` — static informational page.

These are Cloudflare Workers, not external hosting services. Keep staging separate from production traffic.


The D1 migration `migrations/20261205_telegram_bot_link_tokens.sql` adds the short-lived, one-time website-to-bot link token table. It has already been applied to the production D1 database.


## Digital code inventory and automatic delivery

The additive migration `migrations/20261206_digital_code_inventory.sql` has already been applied to the production D1 database. Run it before deploying in any fresh environment; it does not alter existing rows.

The `world-tg-bot` Worker reuses the existing `DIGITAL_DATA_ENCRYPTION_KEY` secret and the existing AES-GCM sealing helpers. No new secret is required. Never expose or commit that secret. The Worker encrypts each uploaded code before writing it to D1; the plaintext is returned only to the buyer who owns the paid order.

Sellers choose **Цифровой ключ** in the website or Telegram Mini App listing form and paste one code per line. New seller listings remain pending moderation. The owner can publish listings immediately. Each successful purchase atomically claims one available code, records its order ID, and credits seller/shop balances using the existing commission rules. A sold code cannot be assigned to another order. Sellers can add stock through `POST /api/products/{id}/stock` with `{ "delivery_codes": ["..."] }`.

The old `roblox_account` and `telegram_account` credential-based product types are blocked for new listings and purchases. Existing rows are preserved; they are not automatically deleted or rewritten.

Legacy Google/PlayStation/Roblox/Telegram account types are excluded from the public catalog and blocked for new listings and purchases. Existing database rows are preserved.
