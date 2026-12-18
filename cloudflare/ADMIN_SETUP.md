# WORLD TG SHOP Control Center

The separate owner dashboard is deployed as the Cloudflare Worker world-tg-admin and uses the existing world-shop-db-migration D1 database through the DB binding.

## Required Worker secrets

Open Cloudflare Dashboard → Workers & Pages → world-tg-admin → Settings → Variables and Secrets. Add these as **Secrets**, not source-code values:

- ADMIN_EMAIL: the owner's sign-in email, lowercased before comparison.
- ADMIN_PASSWORD: a strong unique password. Do not reuse the Telegram, GitHub, or Cloudflare password.
- ADMIN_SESSION_SECRET: at least 32 random characters; used to sign the eight-hour HttpOnly session cookie.

Until all three secrets are configured, login intentionally fails closed. Never commit these values or send them in a public issue.

## Dashboard sections

- Overview: users, turnover, shop commission, seller balances, open orders, staff count and support queue.
- Orders: order list and workflow status controls (paid, processing, delivered, completed, disputed).
- Users: Telegram IDs, roles and balances.
- Staff: seller sales, seller commission, earned amount and current seller balance.
- Products: catalogue type and publication status.
- Finance: payment providers, shop wallet and seller withdrawal requests.
- Support: ticket queue.
- Sellers: applications and seller performance.
- Services: bot and Mini App health checks.

The dashboard does not invent payroll for support/admin staff. Their compensation needs explicit rates or a commission policy before it can be calculated. Worker health checks show reachability and latency; exact CPU/request analytics require a separate Cloudflare Analytics API integration.

## Data safety

The dashboard reuses the current D1 database. It does not reset users, balances, products, orders, payments, seller applications or support records. Order status changes are operational only and do not perform refunds or alter balances.
