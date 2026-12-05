// WORLD TG SHOP production data is stored in Cloudflare D1.
// The previous PostgreSQL migration runner is intentionally disabled.
// Never run PostgreSQL migrations against Cloudflare D1.
console.error("WORLD TG SHOP: PostgreSQL migrations are disabled. Use reviewed additive D1 migrations in cloudflare/migrations/.");
process.exitCode = 1;
