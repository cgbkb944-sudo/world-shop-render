// WORLD TG SHOP support now runs inside the Cloudflare bot Worker.
// The old Node.js/PostgreSQL support service is intentionally disabled.
throw new Error("Legacy support-service.js is disabled. Use the Cloudflare Worker support API.");
