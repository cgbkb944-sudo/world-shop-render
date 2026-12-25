# WORLD VPN — isolated service scaffold

This directory is an isolated build area. It does not modify the live WORLD TG SHOP Workers or its D1 database.

## Agreed tariffs

| Plan | Price |
|---|---:|
| 1 day test | 1 ₽ |
| 1 week | 29 ₽ |
| 1 month | 119 ₽ |
| 2 months | 219 ₽ |
| 3 months | 309 ₽ |
| 4 months | 399 ₽ |
| 5 months | 479 ₽ |
| 6 months | 549 ₽ |

Month terms are calendar-month additions in UTC, clamped to the last day of the target month.

## Runtime secrets and bindings

Required Worker secrets:
- `H1_PANEL_API_TOKEN` — rotated H1Cloud Panel API token.
- `TELEGRAM_BOT_TOKEN` — dedicated WORLD VPN ADMIN bot token.
- `TELEGRAM_WEBHOOK_SECRET` — random Telegram webhook secret.
- `WORLD_SHOP_WEBHOOK_SECRET` — shared secret for signed paid-order events.

Worker variables:
- `ADMIN_TELEGRAM_IDS` — comma-separated numeric Telegram IDs allowed to administer the bot.
- `VPN_DEVICE_LIMIT` — required customer device limit (positive integer).
- `VPN_TRAFFIC_LIMIT_GB` — required customer traffic cap in GB (0 means unlimited). These values must be explicitly chosen before customer sales; the admin test key always uses 1 device.

Binding:
- `DB` — a dedicated D1 database for WORLD VPN only.

Never put secrets in GitHub, source files, issues, or chat.

## Routes

- `GET /` and `GET /guide` — responsive customer setup page with official INCY Google Play and Happ APK download links, key paste/import, copy and QR tools.
- `GET /health` — health check.
- `POST /telegram/webhook` — Telegram webhook with secret-token validation.
- `POST /api/shop/activate` — accepts only HMAC-signed events from the shop backend after confirmed payment. It checks the tariff amount, is idempotent by order ID, provisions through H1Cloud and sends the subscription URL to the buyer.

The Worker never accepts payment success from a browser/client. The shop must call the activation endpoint only after its own trusted balance deduction/order creation. The shop Worker signs the exact JSON body with the shared HMAC secret and delivers the returned subscription URL to the buyer. On the shop side, `WORLD_SHOP_WEBHOOK_SECRET` must be configured as a Worker secret on `world-tg-bot`; use the same value as `WORLD_SHOP_WEBHOOK_SECRET` on this Worker.

## Admin commands

- `/start`
- `/inbounds` — reads available H1Cloud inbounds.
- `/testkey` — creates a 1-day admin test client with a 1-device limit. It does not charge the admin.

## Important implementation gate

The H1Cloud token previously shared in chat must be revoked and replaced before any live API request. After setting the new token as a Worker secret, verify the inbounds response and the returned subscription format before connecting customer orders. The test flow currently relies on H1Cloud panel defaults (`manual:false`) because the actual inbound IDs and protocol have not yet been verified.

Do not deploy this Worker or change the live shop until the isolated D1 database, secrets, webhook, and H1Cloud test client have been verified.


## Customer guide and key delivery

The guide is served by `world-vpn-api` at `/` and `/guide`. It accepts a customer-specific guide URL with the subscription in the URL fragment (`#key=...`); the browser reads the fragment locally and removes it from the address bar. The fragment is not sent in the HTTP request. Treat the full customer link as a password: anyone who receives it can use that subscription until it is revoked or expires. The shop Worker branch formats the paid-order delivery as this guide URL instead of printing the raw key in the message. This shop-side change remains in the draft PR and is not live until reviewed, merged, and the required integration secrets are configured.
