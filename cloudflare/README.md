# WORLD TG SHOP — Cloudflare Telegram Worker

## Runtime
- Worker: `world-tg-bot`
- D1 binding: `DB`
- D1 database: `world-shop-db-migration` (`977780c2-22ee-4b79-bbed-9f7da2683433`)
- Telegram webhook: `/webhooks/telegram`
- Health check: `/health`

This Worker is the Cloudflare-native Telegram bot entrypoint. It uses D1 directly; it does not use PostgreSQL, Express, or the Render database.

## Required Worker secrets
Add these under **Workers & Pages → world-tg-bot → Settings → Variables and Secrets**:
- `BOT_TOKEN`: token from @BotFather.
- `TELEGRAM_WEBHOOK_SECRET`: a random string of 32–64 characters. Use the same value to authorize the one-time setup request.

Do not put secrets in Git or send them in chat.

## Register Telegram webhook
After both secrets are saved, open:
`https://world-tg-bot.worldtgshop.workers.dev/health`

The health request automatically checks and registers the Telegram webhook and command list. Telegram then posts updates to `/webhooks/telegram`. The `/setup-webhook` POST endpoint is also available for a manual setup request with the `x-setup-secret` header.

The bot must be an administrator of `@world_tg_shop` so Telegram allows it to reliably check channel membership.

## Current migrated bot functions
- /start and main menu
- channel subscription gate and one-time +10 RUB reward
- catalog and product cards
- buyer and seller balance display
- orders and transaction history
- support ticket/message capture
- account ban enforcement
- links to the existing Cloudflare Mini App for checkout and full account management

The full Render application includes many additional API, payment, seller, moderation, and support workflows. Those are not automatically migrated by this Worker and must be ported and tested separately before switching all shop traffic.
