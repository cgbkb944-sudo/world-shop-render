export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const respond = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
    if (path === "/health" && (request.method === "GET" || request.method === "HEAD")) {
      if (!env.BACKEND?.fetch) return respond({ ok: false, service: "WORLD TG SHOP payment gateway", mode: "backend_binding_missing" }, 503);
      const response = await env.BACKEND.fetch(new Request("https://world-tg-bot.worldtgshop.workers.dev/health/payments", { method: "GET" }));
      const data = await response.json().catch(() => ({}));
      return new Response(JSON.stringify({ ok: response.ok, service: "WORLD TG SHOP payment gateway", mode: data.ready ? "provider_credentials_present" : "awaiting_provider_credentials", ...data }), {
        status: response.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
      });
    }
    if (path === "/health/telegram" && (request.method === "GET" || request.method === "HEAD")) {
      if (!env.BACKEND?.fetch) return respond({ ok: false, error: "backend_binding_missing" }, 503);
      const response = await env.BACKEND.fetch(new Request("https://world-tg-bot.worldtgshop.workers.dev/health.json", { method: "GET" }));
      return new Response(request.method === "HEAD" ? null : await response.text(), {
        status: response.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
      });
    }
    const webhookPaths = ["/webhooks/telegram", "/webhooks/rollypay", "/webhooks/cryptobot", "/webhooks/xrocket"];
    if (request.method === "GET" && webhookPaths.includes(path)) {
      return respond({ ok:true, endpoint:path, accepts:"POST", forwards_to:"world-tg-bot", message:"Webhook endpoint is active. Provider callbacks must use POST." });
    }
    const aliases = {
      "/api/payments/rollypay/webhook": "/webhooks/rollypay",
      "/api/payments/cryptobot/webhook": "/webhooks/cryptobot",
      "/api/payments/xrocket/webhook": "/webhooks/xrocket"
    };
    const destination = aliases[path] || path;
    const allowed = ["/webhooks/telegram", "/webhooks/rollypay", "/webhooks/cryptobot", "/webhooks/xrocket"];
    if (request.method === "POST" && allowed.includes(destination)) {
      if (!env.BACKEND?.fetch) return respond({ ok: false, error: "backend_service_binding_missing" }, 503);
      const headers = new Headers(request.headers);
      headers.delete("host");
      return await env.BACKEND.fetch(new Request("https://world-tg-bot.worldtgshop.workers.dev" + destination, {
        method: "POST", headers, body: request.body, redirect: "manual"
      }));
    }
    if (path === "/webhooks/ton" && request.method === "POST") {
      return respond({ ok: false, error: "ton_chain_monitor_not_configured", message: "TON/USDT direct payments are disabled; no automatic wallet monitor is configured." }, 503);
    }
    return new Response("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
  }
};
