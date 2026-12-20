# WORLD TG SHOP — Cloudflare security and deployment

## Production architecture

The active production scope is the Telegram bot and Telegram Mini App on Cloudflare Workers + D1. The public website has been intentionally disabled by the owner and must not be re-enabled or redeployed during this work.

- `world-tg-bot` is the central API, Telegram webhook and payment callback handler.
- `world-tg-miniapp` serves the Telegram Mini App and proxies API requests to the same bot Worker.
- `world-shop-sellers` writes seller applications to the shared D1 database and uses a private service binding to notify the bot Worker, which sends the owner a Telegram notification.
- `world-shop-payment-hooks` is a legacy gateway Worker. It has no public workers.dev entry point; the main production callback routes are handled directly by `world-tg-bot`.

Database: `world-shop-db-migration`. The current D1 database is the source of truth. No new PostgreSQL database is required.
## Worker bindings

### world-tg-bot

Production bindings include:
- `BOT_TOKEN` — Secret.
- `TELEGRAM_WEBHOOK_SECRET` — Secret.
- `DB` — D1 binding to `world-shop-db-migration`.
- Payment secrets, when configured: `CRYPTOPAY_API_TOKEN`, `ROLLYPAY_API_KEY`, `ROLLYPAY_SIGNING_SECRET`, and `XROCKET_WEBHOOK_SECRET`.

Website authentication settings:
- `GOOGLE_CLIENT_ID` — plain-text Worker variable containing the public Google OAuth client ID. Required for Google sign-in.
- `TURNSTILE_SECRET_KEY` — Secret used for server-side Turnstile validation.

**Production audit note (2026-12-17):** neither `GOOGLE_CLIENT_ID` nor `TURNSTILE_SECRET_KEY` is currently present in the deployed `world-tg-bot` Worker configuration. Therefore Google sign-in is not configured and server-side Turnstile verification is not active. Add the values through Cloudflare Dashboard → Workers & Pages → `world-tg-bot` → Settings → Variables and Secrets. Do not put secret values in GitHub or chat.

### world-shop-sellers

- `DB` — same D1 database as the bot Worker.
- `BACKEND` — private service binding to `world-tg-bot`, used for owner notifications after an application is saved.

Do not copy secret values into GitHub, source files, screenshots or chat messages. Add secrets directly in Cloudflare Dashboard → Workers & Pages → Worker → Settings → Variables and Secrets.

## Website authentication

### Telegram

1. The Telegram Login Widget signs the user data.
2. The bot Worker checks the Telegram HMAC signature with `BOT_TOKEN` and rejects stale or malformed data.
3. A successful login creates a random 30-day HttpOnly, Secure, SameSite=Lax session cookie.
4. Only the SHA-256 digest of the session token is stored in D1.
5. The site Worker forwards API requests and preserves the session cookie.

In @BotFather, configure the exact website hostname for `@World_tg_shop_bot` with `/setdomain`. For the default Workers URL, the hostname is `world-tg-site.worldtgshop.workers.dev`. Use the actual custom hostname instead when the site uses one.

### Google

Google login is linked to an existing Telegram profile so that both methods reach the same shop account. First log in with Telegram, then link Google from the profile.

Set `GOOGLE_CLIENT_ID` as a plain-text variable on `world-tg-bot`. Until this is configured, the API correctly reports Google login as unavailable.

### Turnstile

The website displays the Cloudflare Turnstile widget. The bot Worker performs server-side token verification when `TURNSTILE_SECRET_KEY` is present.

Add the secret paired with the site's public Turnstile key to `world-tg-bot`. Until the secret is added, the server-side verification flag remains off; never assume a browser-only challenge is equivalent to server-side verification.

## Seller onboarding

1. A Telegram user sends `/apply` or taps “Стать продавцом”.
2. The bot issues a random one-time code with a 30-minute expiry.
3. The seller Worker hashes and validates the code, checks the Telegram username, consumes the code once and stores the application in D1.
4. The seller Worker invokes the private bot service binding. The bot checks that the application is still pending and sends the owner a Telegram notification.
5. The owner reviews applications with `/sellerapps`, `/sellerapprove ID` and `/sellerreject ID`.
6. Approval creates a one-time seller activation key and sends it to the applicant in Telegram.

The notification path uses a D1 retry marker. Failed immediate sends remain pending and the bot's 15-minute scheduled task retries seller and support notifications. Existing records were marked as already handled during the additive migration so historical applications and tickets are not resent automatically. Use `/sellerapps` to review existing pending applications.

## Payments

### Implemented code paths

- **Telegram Stars** top-ups use Telegram invoice links in currency `XTR`. The bot validates `pre_checkout_query`, credits only after Telegram sends `successful_payment`, checks the exact amount and prevents duplicate credits. The current conversion is `1 XTR = 1 RUB`.
- **Crypto Pay** invoice creation uses `CRYPTOPAY_API_TOKEN`. Signed callbacks are handled at `https://world-tg-bot.worldtgshop.workers.dev/webhooks/cryptobot`.
- **RollyPay** invoice creation supports `sbp` and `crypto`, using `ROLLYPAY_API_KEY`. Signed callbacks are handled at `https://world-tg-bot.worldtgshop.workers.dev/webhooks/rollypay` and require `ROLLYPAY_SIGNING_SECRET`.
- **Crystal Pay** RUB top-ups use the v3 invoice endpoint. Configure `CRYSTALPAY_LOGIN`, `CRYSTALPAY_SECRET`, and `CRYSTALPAY_SALT` as Cloudflare secrets on `world-tg-bot`. Set the merchant callback to `https://world-tg-bot.worldtgshop.workers.dev/webhooks/crystalpay`. Callback signatures are validated as SHA-1 of `invoice_id:salt`; only a final `payed` event with the matching invoice, amount and RUB currency can credit a balance. Rotate any credentials previously disclosed in chat before enabling production.

The create-payment API is conditional on valid provider credentials. The merchant/provider dashboard must also be configured to deliver callbacks to the matching URL. RollyPay's API request uses its API key and nonce; its callback validation checks the timestamp and HMAC signature. Crypto Pay callback validation checks the provider signature.

Telegram Stars code is deployed, but a real low-value purchase has not yet been completed in this audit. Crypto Pay and RollyPay credentials and live callback delivery also require a controlled test payment before being called fully verified.

### Not implemented or disabled

- Direct TON/USDT wallet monitoring is not configured because the store wallet address and chain-verification credentials have not been provided.
- xRocket invoice creation is not implemented.
- Manual-transfer confirmation returns HTTP 503.
- Automatic refunds return HTTP 503 pending financial-ledger reconciliation.

A payment return/redirect page is not proof of payment. Balance crediting must only follow a trusted provider confirmation with a matching payment record, amount and currency.
## GitHub checks and deployment

GitHub Actions runs syntax validation on the production Worker source snapshots. It does not deploy Workers. Production deployment is performed against the corresponding Cloudflare Worker and verified by reading its deployed version and traffic allocation.

## Legacy PostgreSQL files

The previous Node.js/PostgreSQL backend is disabled. `server.js`, `migrate.js` and `support-service.js` are explicit guard stubs; `database/schema.sql` contains no executable PostgreSQL DDL:
- `server.js`
- `migrate.js`
- `database/schema.sql`
- `support-service.js`
- legacy PostgreSQL modules and environment examples.

Do not run `npm start`, `migrate.js` or PostgreSQL migrations in production. The legacy local-server entry point is disabled. Never run PostgreSQL SQL against D1.

## Data preservation

Deployments must preserve the existing `world-shop-db-migration` database. Do not drop tables, reset balances, re-seed products or delete seller applications without explicit owner approval. Before any future schema migration, take a D1 backup and use additive, reversible changes where possible.
