export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let normalizedPath = url.pathname;
    while (normalizedPath.length > 1 && normalizedPath.endsWith("/")) normalizedPath = normalizedPath.slice(0, -1);
    const aliases = {
      "/api/payments/rollypay/webhook": "/webhooks/rollypay",
      "/api/webhooks/rollypay": "/webhooks/rollypay",
      "/webhook/rollypay": "/webhooks/rollypay",
      "/api/payments/cryptobot/webhook": "/webhooks/cryptobot",
      "/api/webhooks/cryptobot": "/webhooks/cryptobot",
      "/webhook/cryptobot": "/webhooks/cryptobot",
      "/api/payments/xrocket/webhook": "/webhooks/xrocket",
      "/api/webhooks/xrocket": "/webhooks/xrocket",
      "/webhook/xrocket": "/webhooks/xrocket",
      "/api/telegram/webhook": "/webhooks/telegram",
      "/telegram/webhook": "/webhooks/telegram"
    };
    const path = normalizedPath;
    const destination = aliases[path] || path;
    const respond = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
    if (path === "/health" && (request.method === "GET" || request.method === "HEAD")) {
      if (!env.BACKEND?.fetch) return respond({ ok: false, service: "WORLD TG SHOP payment gateway", mode: "backend_binding_missing" }, 503);
      const response = await env.BACKEND.fetch(new Request("https://world-tg-bot.worldtgshop.workers.dev/health/payments", { method: "GET" }));
      const data = await response.json().catch(() => ({}));
      const out = new Response(JSON.stringify({ ok: response.ok, service: "WORLD TG SHOP payment gateway", mode: data.ready ? "provider_credentials_present" : "awaiting_provider_credentials", ...data }), {
        status: response.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
      });
      return request.method === "HEAD" ? new Response(null,{status:out.status,headers:out.headers}) : out;
    }
    if (path === "/health/telegram" && (request.method === "GET" || request.method === "HEAD")) {
      if (!env.BACKEND?.fetch) return respond({ ok: false, error: "backend_binding_missing" }, 503);
      const response = await env.BACKEND.fetch(new Request("https://world-tg-bot.worldtgshop.workers.dev/health.json", { method: "GET" }));
      return new Response(request.method === "HEAD" ? null : await response.text(), {
        status: response.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
      });
    }
    const webhookPaths = ["/webhooks/telegram", "/webhooks/rollypay", "/webhooks/cryptobot", "/webhooks/xrocket"];
    if ((request.method === "GET" || request.method === "HEAD") && webhookPaths.includes(destination)) {
      const out = respond({ ok:true, endpoint:destination, accepts:"POST", method_required:"POST", forwards_to:"world-tg-bot" });
      return request.method === "HEAD" ? new Response(null,{status:out.status,headers:out.headers}) : out;
    }
    if (webhookPaths.includes(destination) && !["GET","HEAD","POST"].includes(request.method)) {
      return new Response(JSON.stringify({ok:false,error:"method_not_allowed",allowed:["GET","HEAD","POST"]}),{
        status:405,headers:{"content-type":"application/json; charset=utf-8","allow":"GET, HEAD, POST","cache-control":"no-store"}
      });
    }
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
