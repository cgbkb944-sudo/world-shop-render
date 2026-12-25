const PANEL_API = "https://s-25645.es1.hopnode.icu/api";
const TARIFFS = {
  "1d": { rub: 1, days: 1, months: 0 },
  "1w": { rub: 29, days: 7, months: 0 },
  "1m": { rub: 119, days: 0, months: 1 },
  "2m": { rub: 219, days: 0, months: 2 },
  "3m": { rub: 309, days: 0, months: 3 },
  "4m": { rub: 399, days: 0, months: 4 },
  "5m": { rub: 479, days: 0, months: 5 },
  "6m": { rub: 549, days: 0, months: 6 }
};

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const hex = bytes => [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}
async function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function panel(env, path, method = "GET", body) {
  if (!env.H1_PANEL_API_TOKEN) throw new Error("H1_PANEL_API_TOKEN is not configured");
  const response = await fetch(PANEL_API + path, {
    method,
    headers: { "authorization": "Bearer " + env.H1_PANEL_API_TOKEN, "content-type": "application/json", "accept": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    const error = new Error("H1Cloud API request failed (" + response.status + ")");
    error.status = response.status;
    throw error;
  }
  return data;
}
function clientFrom(data) { return data?.client || data?.data?.client || data?.data || data; }
function clientUrl(client) { return client?.subscription_url || client?.sub_url || client?.subscriptionUrl || null; }
function expiryOf(client) {
  const raw = client?.expires_at ?? client?.expiry_time ?? client?.expiryTime;
  if (raw == null) return 0;
  const n = Number(raw);
  if (Number.isFinite(n)) return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}
function addTerm(baseSeconds, term) {
  const date = new Date(baseSeconds * 1000);
  if (term.days) date.setUTCDate(date.getUTCDate() + term.days);
  if (term.months) {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + term.months);
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(day, last));
  }
  return Math.floor(date.getTime() / 1000);
}
async function getClient(name, env) {
  try { return clientFrom(await panel(env, "/clients/" + encodeURIComponent(name))); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
async function provision(env, { name, telegramId, orderId, termCode, isTest = false, targetExpiresAt = null }) {
  const term = isTest ? { rub: 0, days: 1, months: 0 } : TARIFFS[termCode];
  if (!term) throw new Error("Unsupported tariff");
  if (!isTest && (!Number.isInteger(Number(env.VPN_DEVICE_LIMIT)) || Number(env.VPN_DEVICE_LIMIT) < 1 || !Number.isFinite(Number(env.VPN_TRAFFIC_LIMIT_GB)) || Number(env.VPN_TRAFFIC_LIMIT_GB) < 0)) {
    throw new Error("Customer device and traffic limits must be configured before sales");
  }
  const existing = await getClient(name, env);
  const now = Math.floor(Date.now() / 1000);
  const nextExpiry = Number(targetExpiresAt) || addTerm(Math.max(now, expiryOf(existing)), term);
  let result;
  if (existing) {
    result = await panel(env, "/clients/" + encodeURIComponent(name), "PATCH", { expires_at: nextExpiry });
  } else {
    result = await panel(env, "/create", "POST", {
      name, expires_at: nextExpiry, device_limit: isTest ? 1 : Number(env.VPN_DEVICE_LIMIT),
      traffic_limit_gb: Number(env.VPN_TRAFFIC_LIMIT_GB), manual: false
    });
  }
  const client = clientFrom(result);
  const url = clientUrl(client) || clientUrl(await getClient(name, env));
  if (!url) throw new Error("H1Cloud did not return a subscription URL");
  await env.DB.prepare(
    "INSERT INTO vpn_clients (telegram_id, client_name, subscription_url, expires_at, updated_at) VALUES (?, ?, ?, ?, datetime('now')) ON CONFLICT(telegram_id) DO UPDATE SET client_name=excluded.client_name, subscription_url=excluded.subscription_url, expires_at=excluded.expires_at, updated_at=datetime('now')"
  ).bind(String(telegramId), name, url, nextExpiry).run();
  return { subscription_url: url, expires_at: nextExpiry, client_name: name, order_id: orderId || null };
}
async function tg(env, method, payload) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  const r = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) throw new Error("Telegram API request failed");
  return d.result;
}
function admins(env) {
  return new Set(String(env.ADMIN_TELEGRAM_IDS || "").split(",").map(x => x.trim()).filter(Boolean));
}
async function handleTelegram(request, env) {
  if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) return json({ ok: false }, 401);
  const update = await request.json().catch(() => ({}));
  const msg = update.message;
  if (!msg?.chat?.id || !msg?.from?.id || typeof msg.text !== "string") return json({ ok: true });
  const userId = String(msg.from.id), chatId = msg.chat.id, command = msg.text.trim().split(/\s+/)[0].split("@")[0];
  if (!admins(env).has(userId)) {
    await tg(env, "sendMessage", { chat_id: chatId, text: "Доступ закрыт. Этот бот предназначен только для администраторов WORLD VPN." });
    return json({ ok: true });
  }
  if (command === "/start") {
    await tg(env, "sendMessage", { chat_id: chatId, text: "WORLD VPN ADMIN\n\nКоманды:\n/inbounds — проверить доступные подключения\n/testkey — создать тестовый ключ на 1 день (1 устройство)." });
  } else if (command === "/inbounds") {
    const data = await panel(env, "/inbounds");
    const list = data.inbounds || data.items || data.data || [];
    const lines = Array.isArray(list) ? list.map(x => "• " + String(x.name || x.tag || x.id || "Подключение") + " (ID: " + String(x.id ?? "—") + ")") : [];
    await tg(env, "sendMessage", { chat_id: chatId, text: "Подключения H1Cloud:\n" + (lines.join("\n") || "Панель не вернула список. Проверьте API.") });
  } else if (command === "/testkey") {
    const name = "worldvpn_test_" + userId;
    const existing = await env.DB.prepare("SELECT subscription_url, expires_at FROM vpn_clients WHERE telegram_id=?").bind(userId).first();
    if (existing?.subscription_url && Number(existing.expires_at) > Math.floor(Date.now()/1000)) {
      await tg(env, "sendMessage", { chat_id: chatId, text: "У вас уже есть активный тестовый ключ:\n" + existing.subscription_url });
    } else {
      const created = await provision(env, { name, telegramId: userId, isTest: true });
      await tg(env, "sendMessage", { chat_id: chatId, text: "Тестовый ключ создан на 1 день. Лимит устройств: 1.\n\nСсылка подключения:\n" + created.subscription_url + "\n\nПроверьте подключение в совместимом VPN-клиенте." });
    }
  } else {
    await tg(env, "sendMessage", { chat_id: chatId, text: "Неизвестная команда. Используйте /start." });
  }
  return json({ ok: true });
}
async function activatePaidOrder(request, env) {
  if (!env.WORLD_SHOP_WEBHOOK_SECRET) return json({ error: "Shop integration is not configured" }, 503);
  const raw = await request.text();
  const supplied = (request.headers.get("X-WORLD-SHOP-SIGNATURE") || "").replace(/^sha256=/, "");
  const expected = await hmac(env.WORLD_SHOP_WEBHOOK_SECRET, raw);
  if (!await safeEqual(supplied, expected)) return json({ error: "Invalid signature" }, 401);
  const body = JSON.parse(raw);
  const orderId = String(body.order_id || "");
  const telegramId = String(body.telegram_id || "");
  const termCode = String(body.term_code || "");
  const tariff = TARIFFS[termCode];
  if (!orderId || !/^\d+$/.test(telegramId) || !tariff || body.payment_status !== "paid" || Number(body.amount_rub) !== tariff.rub) {
    return json({ error: "Invalid paid order payload" }, 400);
  }
  const old = await env.DB.prepare("SELECT status, result_json, target_expires_at FROM vpn_orders WHERE order_id=?").bind(orderId).first();
  if (old?.status === "completed" && old.result_json) return json(JSON.parse(old.result_json));
  if (old?.status === "processing") return json({ status: "processing", order_id: orderId }, 202);
  const name = "tg_" + telegramId;
  const currentClient = await getClient(name, env);
  const proposedExpiry = Number(old?.target_expires_at) || addTerm(Math.max(Math.floor(Date.now()/1000), expiryOf(currentClient)), tariff);
  await env.DB.prepare("INSERT INTO vpn_orders(order_id,telegram_id,term_code,amount_rub,status,target_expires_at,created_at) VALUES(?,?,?,?, 'pending', ?, datetime('now')) ON CONFLICT(order_id) DO NOTHING")
    .bind(orderId, telegramId, termCode, tariff.rub, proposedExpiry).run();
  const claim = await env.DB.prepare("UPDATE vpn_orders SET status='processing',updated_at=datetime('now') WHERE order_id=? AND status IN ('pending','failed')").bind(orderId).run();
  if (!Number(claim.meta?.changes || 0)) return json({ status: "processing", order_id: orderId }, 202);
  const persisted = await env.DB.prepare("SELECT target_expires_at FROM vpn_orders WHERE order_id=?").bind(orderId).first();
  const targetExpiresAt = Number(persisted?.target_expires_at);
  try {
    const result = await provision(env, { name, telegramId, orderId, termCode, targetExpiresAt });
    await env.DB.prepare("UPDATE vpn_orders SET status='completed',result_json=?,updated_at=datetime('now') WHERE order_id=?")
      .bind(JSON.stringify(result), orderId).run();

    return json(result);
  } catch (e) {
    await env.DB.prepare("UPDATE vpn_orders SET status='failed',updated_at=datetime('now') WHERE order_id=?").bind(orderId).run();
    console.error("vpn_order_provision_failed", orderId, String(e?.message || e));
    return json({ error: "VPN provisioning failed", order_id: orderId }, 502);
  }
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") return json({ ok: true, service: "world-vpn-api" });
    if (url.pathname === "/telegram/webhook" && request.method === "POST") {
      try { return await handleTelegram(request, env); }
      catch (e) { console.error("vpn_telegram_webhook_failed", String(e?.message || e)); return json({ error: "Webhook failed" }, 500); }
    }
    if (url.pathname === "/api/shop/activate" && request.method === "POST") {
      try { return await activatePaidOrder(request, env); }
      catch (e) { console.error("vpn_shop_activation_failed", String(e?.message || e)); return json({ error: "Activation failed" }, 500); }
    }
    return json({ error: "Not found" }, 404);
  }
};
