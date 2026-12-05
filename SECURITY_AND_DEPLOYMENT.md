# WORLD TG SHOP — Cloudflare security and deployment

## Production architecture

Production runs on Cloudflare Workers + D1 only.

- `world-tg-bot` is the central API and Telegram webhook.
- `world-tg-site` serves the website and proxies same-origin API requests to the bot Worker.
- `world-tg-miniapp` serves the Telegram Mini App and proxies API requests to the same bot Worker.
- `world-shop-sellers` writes seller applications directly into the shared D1 database.
- `world-shop-payment-hooks` has payment providers disabled and forwards only Telegram webhook requests to the bot Worker.

Database: `world-shop-db-migration`. The current D1 database is the source of truth. No new PostgreSQL database is required.

## Worker bindings

### world-tg-bot

Existing production bindings:
- `BOT_TOKEN` — Secret.
- `TELEGRAM_WEBHOOK_SECRET` — Secret.
- `DB` — D1 binding to `world-shop-db-migration`.

Required to enable optional website authentication protections:
- `GOOGLE_CLIENT_ID` — plain-text Worker variable containing the public Google OAuth client ID.
- `TURNSTILE_SECRET_KEY` — Secret used for server-side Turnstile validation.

### world-shop-sellers

- `DB` — same D1 database as the bot Worker.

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

The website displays the Cloudflare Turnstile widget. The bot Worker now performs server-side token verification when `TURNSTILE_SECRET_KEY` is present.

Add the secret paired with the site's public Turnstile key to `world-tg-bot`. Until the secret is added, the server-side verification flag remains off; never assume a browser-only challenge is equivalent to server-side verification.

## Seller onboarding

1. A Telegram user sends `/apply` or taps “Стать продавцом”.
2. The bot issues a random one-time code with a 30-minute expiry.
3. The seller Worker hashes and validates the code, checks the Telegram username, consumes the code once and stores the application in D1.
4. The owner reviews applications with `/sellerapps`, `/sellerapprove ID` and `/sellerreject ID`.
5. Approval creates a one-time seller activation key and sends it to the applicant in Telegram.

## Payments

All payment providers remain disabled. Payment create/manual-transfer APIs return disabled responses, and the legacy provider webhook proxy has been removed. The payment gateway returns HTTP 503 for provider callbacks. No deposit or purchase should be treated as paid based on a client redirect.

Do not add provider secrets or activate callbacks until the owner explicitly requests it and the exact provider integration is tested.

## GitHub checks

GitHub Actions runs syntax validation on the production Worker source snapshots. It does not deploy Workers. Production deployment is performed against the corresponding Cloudflare Worker and verified by reading its deployed version and settings.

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
