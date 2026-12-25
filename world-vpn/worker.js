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
const GUIDE_HTML = "<!doctype html>\n<html lang=\"ru\">\n<head>\n<meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">\n<meta name=\"theme-color\" content=\"#07111f\"><meta name=\"description\" content=\"WORLD VPN — установка INCY и Happ, настройка и подключение к VPN.\">\n<title>WORLD VPN — подключение</title>\n<style>\n:root{color-scheme:dark;--bg:#06101d;--panel:#0d1b2b;--panel2:#10243a;--line:#1e3852;--text:#eef7ff;--muted:#9bb0c5;--cyan:#37d6e8;--blue:#3985ff;--green:#57e0ae}\n*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:radial-gradient(ellipse at 50% -20%,#123b5a 0,transparent 55%),var(--bg);color:var(--text);font:16px/1.55 Inter,system-ui,-apple-system,Segoe UI,sans-serif}\na{color:inherit;text-decoration:none}.wrap{width:min(980px,calc(100% - 32px));margin:auto}\nheader{padding:22px 0;border-bottom:1px solid #ffffff12}.nav{display:flex;align-items:center;justify-content:space-between;gap:12px}.brand{display:flex;align-items:center;gap:11px;font-weight:850;letter-spacing:.08em}.logo{width:38px;height:38px;border-radius:13px;background:linear-gradient(135deg,var(--cyan),var(--blue));display:grid;place-items:center;color:#03111e;font-weight:950;box-shadow:0 0 28px #37d6e844}.status{font-size:12px;color:var(--green);border:1px solid #57e0ae44;background:#57e0ae12;border-radius:99px;padding:7px 11px}\n.hero{text-align:center;padding:64px 0 42px}.eyebrow{display:inline-flex;gap:8px;align-items:center;color:var(--cyan);font-size:12px;font-weight:800;letter-spacing:.16em;text-transform:uppercase}.hero h1{font-size:clamp(36px,7vw,64px);line-height:1.04;letter-spacing:-.045em;margin:18px 0 15px}.gradient{background:linear-gradient(90deg,#f5fbff,#5ee8f2 55%,#6ca8ff);-webkit-background-clip:text;background-clip:text;color:transparent}.hero p{max-width:620px;margin:0 auto;color:var(--muted);font-size:17px}\n.section{padding:22px 0 34px}.section-head{margin:0 0 17px}.section-head h2{font-size:25px;margin:0 0 5px;letter-spacing:-.02em}.section-head p{margin:0;color:var(--muted);font-size:14px}\n.apps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.card{background:linear-gradient(145deg,#10243a,#0a1726);border:1px solid var(--line);border-radius:22px;padding:22px;box-shadow:0 18px 45px #0003}.app-top{display:flex;align-items:center;gap:13px;margin-bottom:15px}.app-icon{width:54px;height:54px;border-radius:17px;background:#183650;display:grid;place-items:center;font-size:23px;font-weight:900;color:var(--cyan)}.app-name{font-size:21px;font-weight:800}.app-sub{color:var(--muted);font-size:13px}.card p{color:#bdcada;font-size:14px;min-height:44px}\n.btn{display:flex;justify-content:center;align-items:center;gap:9px;width:100%;border:0;border-radius:13px;padding:14px 16px;font-weight:800;font-size:15px;cursor:pointer;background:linear-gradient(100deg,var(--cyan),#579cff);color:#04121e;box-shadow:0 8px 25px #37d6e82b;transition:transform .18s,filter .18s}.btn:hover{transform:translateY(-2px);filter:brightness(1.08)}.btn.secondary{background:#142c43;border:1px solid #31516d;color:var(--text);box-shadow:none}.tiny{color:var(--muted);font-size:12px;margin-top:10px}\n.steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.step{background:#0b1928;border:1px solid var(--line);border-radius:17px;padding:18px}.num{width:30px;height:30px;border-radius:10px;background:#153a51;color:var(--cyan);display:grid;place-items:center;font-weight:900;margin-bottom:12px}.step b{display:block;margin-bottom:5px}.step p{margin:0;color:var(--muted);font-size:13px}\n.keybox{border:1px solid #2b6477;background:linear-gradient(145deg,#0d2635,#0b1928);border-radius:22px;padding:22px}.keybox h2{margin:0 0 6px;font-size:24px}.keybox>p{margin:0 0 16px;color:var(--muted);font-size:14px}.keyinput{width:100%;min-height:100px;resize:vertical;border-radius:13px;border:1px solid #31516d;background:#06111d;color:#eaf7ff;padding:14px;font:13px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;outline:none}.keyinput:focus{border-color:var(--cyan);box-shadow:0 0 0 3px #37d6e822}.key-actions{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}.qrwrap{display:none;margin:18px auto 0;background:#fff;border-radius:16px;padding:14px;width:max-content;max-width:100%}.qrwrap canvas{max-width:100%;height:auto!important}.hint{font-size:12px;color:#a8c0d0;margin-top:12px}\n.notice{border:1px solid #3d5066;background:#0b1928;border-radius:15px;padding:15px;color:#c5d5e4;font-size:13px;margin-top:15px}\nfooter{padding:28px 0 38px;text-align:center;color:#71869b;font-size:12px;border-top:1px solid #ffffff12;margin-top:26px}\n@media(max-width:680px){.hero{padding:48px 0 30px}.apps{grid-template-columns:1fr}.steps{grid-template-columns:1fr}.step{display:flex;gap:12px;align-items:flex-start}.num{flex:0 0 30px}.step p{font-size:13px}.card p{min-height:0}.key-actions{grid-template-columns:1fr}.status{font-size:11px}}\n</style>\n<script src=\"https://cdnjs.cloudflare.com/ajax/libs/qrcode/1.5.3/qrcode.min.js\" defer></script>\n</head>\n<body>\n<header><div class=\"wrap nav\"><div class=\"brand\"><div class=\"logo\">W</div><span>WORLD VPN</span></div><div class=\"status\">● Инструкция подключения</div></div></header>\n<main class=\"wrap\">\n<section class=\"hero\"><div class=\"eyebrow\">● Ваш доступ к сети</div><h1>Подключиться к <span class=\"gradient\">WORLD VPN</span></h1><p>Установите приложение, добавьте персональную ссылку подключения и активируйте VPN. Всё займёт несколько минут.</p></section>\n<section class=\"section\"><div class=\"section-head\"><h2>1. Установите приложение</h2><p>Выберите один из поддерживаемых клиентов для Android.</p></div>\n<div class=\"apps\">\n<article class=\"card\"><div class=\"app-top\"><div class=\"app-icon\">I</div><div><div class=\"app-name\">INCY</div><div class=\"app-sub\">Google Play · Android</div></div></div><p>Установите INCY из Google Play. Приложение поддерживает импорт конфигураций по ссылке и QR-коду.</p><a class=\"btn\" href=\"https://play.google.com/store/apps/details?id=llc.itdev.incy\" target=\"_blank\" rel=\"noopener\">Установить INCY ↗</a><div class=\"tiny\">Официальная страница приложения</div></article>\n<article class=\"card\"><div class=\"app-top\"><div class=\"app-icon\">H</div><div><div class=\"app-name\">Happ</div><div class=\"app-sub\">Официальный APK · Android</div></div></div><p>Скачайте APK Happ из официального репозитория разработчика и установите файл на устройство.</p><a class=\"btn\" href=\"https://github.com/Happ-proxy/happ-android/releases/latest/download/Happ.apk\" target=\"_blank\" rel=\"noopener\">Скачать Happ APK ↓</a><div class=\"tiny\">Если Android запросит разрешение на установку APK, разрешите его для браузера только на время установки.</div></article>\n</div></section>\n<section class=\"section\"><div class=\"section-head\"><h2>2. Добавьте ключ подключения</h2><p>Вставьте персональную ссылку, которую вы получили после покупки WORLD VPN.</p></div>\n<div class=\"keybox\"><h2>Мой ключ подключения</h2><p>Ключ индивидуальный. Не отправляйте его посторонним и не публикуйте в открытом доступе.</p><textarea id=\"vpnKey\" class=\"keyinput\" placeholder=\"Вставьте сюда вашу персональную VPN-ссылку…\"></textarea>\n<div class=\"key-actions\"><button class=\"btn\" id=\"copyKey\" type=\"button\">Скопировать ключ</button><button class=\"btn secondary\" id=\"makeQr\" type=\"button\">Показать QR-код</button></div><div class=\"qrwrap\" id=\"qrWrap\"><canvas id=\"qrCanvas\"></canvas></div><div class=\"hint\" id=\"keyHint\">После вставки ключа скопируйте его или покажите QR-код для импорта в приложении.</div></div>\n</section>\n<section class=\"section\"><div class=\"section-head\"><h2>3. Подключитесь</h2><p>Откройте установленное приложение и добавьте полученную подписку.</p></div>\n<div class=\"steps\">\n<div class=\"step\"><div class=\"num\">1</div><div><b>Откройте INCY или Happ</b><p>Запустите приложение и найдите добавление профиля или подписки — обычно это кнопка «+».</p></div></div>\n<div class=\"step\"><div class=\"num\">2</div><div><b>Импортируйте ключ</b><p>Вставьте скопированную ссылку в поле импорта подписки либо отсканируйте QR-код с этой страницы.</p></div></div>\n<div class=\"step\"><div class=\"num\">3</div><div><b>Обновите и подключитесь</b><p>Сохраните профиль, обновите список серверов и нажмите кнопку подключения. Подтвердите системный запрос Android.</p></div></div>\n</div>\n<div class=\"notice\">Если ссылка не добавляется, проверьте, что скопировали её полностью. Не публикуйте ключ в чатах и не передавайте его другим людям. При проблеме обратитесь в поддержку WORLD TG SHOP.</div>\n</section>\n</main>\n<footer><div class=\"wrap\">WORLD VPN · Инструкция по установке и подключению<br>Ссылки на приложения ведут на официальные ресурсы разработчиков.</div></footer>\n<script>\n(function(){\nconst key=document.getElementById('vpnKey'),hint=document.getElementById('keyHint'),wrap=document.getElementById('qrWrap');\nconst params=new URLSearchParams(location.hash.slice(1));\nconst fromLink=params.get('key');\nif(fromLink){try{key.value=decodeURIComponent(fromLink)}catch(e){key.value=fromLink}history.replaceState(null,'',location.pathname+location.search);hint.textContent='Персональный ключ загружен. Скопируйте его или покажите QR-код.'}\ndocument.getElementById('copyKey').addEventListener('click',async()=>{\nconst value=key.value.trim();if(!value){hint.textContent='Сначала вставьте персональную VPN-ссылку.';return}\ntry{await navigator.clipboard.writeText(value);hint.textContent='Ключ скопирован. Теперь вставьте его в приложение.'}catch(e){key.focus();key.select();hint.textContent='Выделите ссылку и скопируйте её вручную.'}\n});\ndocument.getElementById('makeQr').addEventListener('click',()=>{\nconst value=key.value.trim();if(!value){hint.textContent='Сначала вставьте персональную VPN-ссылку.';return}\nif(!window.QRCode){hint.textContent='Генератор QR ещё загружается. Попробуйте через секунду.';return}\nwrap.style.display='block';QRCode.toCanvas(document.getElementById('qrCanvas'),value,{width:220,margin:2,errorCorrectionLevel:'M'},err=>{hint.textContent=err?'Не удалось создать QR-код. Используйте копирование ссылки.':'Отсканируйте QR-код камерой импорта в INCY или Happ.'});\n});\n})();\n</script>\n</body></html>";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if ((url.pathname === "/" || url.pathname === "/guide") && request.method === "GET") return new Response(GUIDE_HTML, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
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
