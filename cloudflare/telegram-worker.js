const OWNER_ID = "8127900151";
const CHANNEL = "@world_tg_shop";
const APP_URL = "https://world-tg-miniapp.worldtgshop.workers.dev/";
const SITE_URL = "https://world-tg-site.worldtgshop.workers.dev/";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}
async function tg(env, method, payload = {}) {
  if (!env.BOT_TOKEN) throw new Error("BOT_TOKEN is not configured");
  const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error("Telegram API " + method + " failed");
  return result.result;
}
async function send(env, chatId, text, replyMarkup) {
  return tg(env, "sendMessage", {
    chat_id: chatId, text: String(text).slice(0, 3900),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    disable_web_page_preview: true
  });
}
function homeMarkup() {
  return { inline_keyboard: [
    [{ text: "✨ ОТКРЫТЬ WORLD TG SHOP", web_app: { url: APP_URL } }],
    [{ text: "🛍 Каталог товаров", callback_data: "bot:catalog" }, { text: "📦 Мои заказы", callback_data: "bot:orders" }],
    [{ text: "💳 Мой баланс", callback_data: "bot:balance" }, { text: "👤 Профиль", callback_data: "bot:profile" }],
    [{ text: "⚡ Пополнить", callback_data: "bot:topup" }, { text: "💬 Поддержка", callback_data: "bot:support" }],
    [{ text: "🌐 О магазине", callback_data: "bot:help" }]
  ] };
}
async function isMember(env, id) {
  try {
    const m = await tg(env, "getChatMember", { chat_id: CHANNEL, user_id: id });
    return ["creator", "administrator", "member"].includes(m.status) || (m.status === "restricted" && m.is_member === true);
  } catch { return false; }
}
async function rewardOnce(env, id) {
  const inserted = await env.DB.prepare(
    "INSERT INTO channel_subscription_rewards(telegram_id,amount) VALUES(?,10) ON CONFLICT(telegram_id) DO NOTHING RETURNING telegram_id"
  ).bind(id).first();
  if (!inserted) return false;
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET balance=balance+10,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=?").bind(id),
    env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) VALUES(?,10,'topup',?,'Бонус за первую подписку на канал')").bind(id, "channel_reward_" + id)
  ]);
  return true;
}
async function upsertUser(env, from) {
  const id = Number(from.id);
  const username = String(from.username || "").slice(0, 64) || null;
  await env.DB.prepare(
    "INSERT INTO users(telegram_id,username,role,bot_started_at) VALUES(?,?,?,CURRENT_TIMESTAMP) " +
    "ON CONFLICT(telegram_id) DO UPDATE SET username=excluded.username,role=CASE WHEN users.telegram_id=? THEN 'owner' ELSE users.role END,bot_started_at=COALESCE(users.bot_started_at,CURRENT_TIMESTAMP),updated_at=CURRENT_TIMESTAMP"
  ).bind(id, username, id === Number(OWNER_ID) ? "owner" : "user", Number(OWNER_ID)).run();
  return id;
}
function gateMarkup() {
  return { inline_keyboard: [
    [{ text: "📢 Подписаться на канал", url: "https://t.me/world_tg_shop" }],
    [{ text: "🔄 Проверить подписку", callback_data: "bot:check_subscription" }]
  ] };
}
async function requireMembership(env, id, chatId) {
  if (String(id) === OWNER_ID) return true;
  const account = await env.DB.prepare("SELECT is_banned,banned_until,banned_reason FROM users WHERE telegram_id=?").bind(id).first();
  if (account?.is_banned && (!account.banned_until || new Date(account.banned_until).getTime() > Date.now())) {
    await send(env, chatId, "⛔ Доступ к магазину ограничен администрацией." + (account.banned_reason ? "\\nПричина: " + String(account.banned_reason).slice(0, 300) : ""));
    return false;
  }
  if (env.SUBSCRIPTION_GATE === "false") return true;
  if (!(await isMember(env, id))) {
    await send(env, chatId, "🔒 Чтобы пользоваться WORLD TG SHOP, сначала подпишитесь на наш Telegram-канал. После проверки откроется полный доступ, а на баланс один раз начислится бонус 10 ₽.", gateMarkup());
    return false;
  }
  await rewardOnce(env, id);
  return true;
}
async function profileText(env, id) {
  const u = await env.DB.prepare("SELECT username,role,balance,seller_balance FROM users WHERE telegram_id=?").bind(id).first() || {};
  const roles = { owner: "Владелец", admin: "Администратор", support: "Поддержка", seller: "Продавец", user: "Покупатель" };
  return "👤 ВАШ ПРОФИЛЬ\n\nTelegram: " + (u.username ? "@" + u.username : "не указан") +
    "\nСтатус: " + (roles[u.role] || "Пользователь") +
    "\n\n💳 Баланс покупателя: " + Number(u.balance || 0).toFixed(2) + " ₽" +
    "\n🏪 Баланс продавца: " + Number(u.seller_balance || 0).toFixed(2) + " ₽";
}
async function screen(env, action, id) {
  if (action === "home") return { text: "✨ WORLD TG SHOP\n\nТвой цифровой магазин прямо в Telegram.\n\nВыбирай товары, следи за заказами и управляй балансом в одном месте.", markup: homeMarkup() };
  if (action === "profile") return { text: await profileText(env, id), markup: { inline_keyboard: [
    [{ text: "💳 Перейти к балансу", callback_data: "bot:balance" }],
    [{ text: "🚀 Открыть приложение", web_app: { url: APP_URL } }],
    [{ text: "⬅️ Главное меню", callback_data: "bot:home" }]
  ] } };
  if (action === "balance") {
    const u = await env.DB.prepare("SELECT balance,seller_balance FROM users WHERE telegram_id=?").bind(id).first() || {};
    return { text: "💳 ВАШ БАЛАНС\n\nБаланс покупателя: " + Number(u.balance || 0).toFixed(2) + " ₽\nБаланс продавца: " + Number(u.seller_balance || 0).toFixed(2) + " ₽\n\nВыберите действие:", markup: { inline_keyboard: [
      [{ text: "➕ Пополнить баланс", callback_data: "bot:topup" }, { text: "📜 История операций", callback_data: "bot:history" }],
      [{ text: "🚀 Все способы пополнения", web_app: { url: APP_URL } }],
      [{ text: "⬅️ Главное меню", callback_data: "bot:home" }]
    ] } };
  }
  if (action === "catalog") {
    const q = await env.DB.prepare("SELECT id,title,price,status FROM products WHERE status IN ('active','pending','paused','frozen','sold') ORDER BY CASE WHEN status='active' THEN 0 ELSE 1 END,created_at DESC LIMIT 12").all();
    const rows = (q.results || []).map(p => p.status === "active"
      ? [{ text: "🟢 " + String(p.title).slice(0, 30) + " — " + Number(p.price).toFixed(2) + " ₽", callback_data: "bot:product:" + p.id }]
      : [{ text: "🔴 " + String(p.title).slice(0, 27) + " — " + (p.status === "sold" ? "Продан" : "Нет в наличии"), callback_data: "bot:unavailable" }]);
    const names = (q.results || []).map(p => String(p.title || "").toLowerCase());
    if (!names.some(n => n.includes("vpn"))) rows.push([{ text: "🔴 VPN — СКОРО", callback_data: "bot:unavailable" }]);
    if (!names.some(n => n.includes("esim") || n.includes("e-sim") || n.includes("e sim"))) rows.push([{ text: "🔴 eSIM — СКОРО", callback_data: "bot:unavailable" }]);
    if (!rows.length) rows.push([{ text: "🔴 Пока нет доступных товаров", callback_data: "bot:unavailable" }]);
    rows.push([{ text: "🚀 Полный каталог и покупка", web_app: { url: APP_URL } }]);
    rows.push([{ text: "⬅️ Главное меню", callback_data: "bot:home" }]);
    return { text: "🛍 КАТАЛОГ WORLD TG SHOP\n\n🟢 В наличии — можно открыть товар.\n🔴 Нет в наличии / скоро — покупка закрыта.\n\nВыберите товар:", markup: { inline_keyboard: rows } };
  }
  if (action === "unavailable") return { text: "🔴 ЭТОТ ТОВАР ПОКА НЕДОСТУПЕН\n\nОн ещё не поступил в продажу или временно отсутствует.", markup: { inline_keyboard: [[{ text: "⬅️ Вернуться в каталог", callback_data: "bot:catalog" }]] } };
  if (action.startsWith("product:")) {
    const productId = Number(action.slice(8));
    const p = await env.DB.prepare("SELECT p.id,p.title,p.description,p.price,COALESCE(u.display_name,u.username,'Продавец') AS seller_name FROM products p JOIN users u ON u.telegram_id=p.seller_id WHERE p.id=? AND p.status='active'").bind(productId).first();
    if (!p) return { text: "Товар больше недоступен.", markup: { inline_keyboard: [[{ text: "⬅️ Каталог", callback_data: "bot:catalog" }]] } };
    return { text: "🛍 " + p.title + "\n\n" + String(p.description || "Описание не добавлено").slice(0, 650) + "\n\nЦена: " + Number(p.price).toFixed(2) + " ₽\nПродавец: " + p.seller_name, markup: { inline_keyboard: [
      [{ text: "🛒 Купить / оформить заказ", web_app: { url: APP_URL } }],
      [{ text: "⬅️ Назад к каталогу", callback_data: "bot:catalog" }]
    ] } };
  }
  if (action === "orders") {
    const q = await env.DB.prepare("SELECT o.id,o.amount,o.status,p.title FROM orders o JOIN products p ON p.id=o.product_id WHERE o.buyer_id=? ORDER BY o.created_at DESC LIMIT 8").bind(id).all();
    const status = { paid: "Оплачен", delivered: "Выдан", completed: "Завершён", disputed: "Спор", refunded: "Возврат" };
    const lines = (q.results || []).map(o => "• Заказ #" + o.id + " — " + o.title + "\n  " + Number(o.amount).toFixed(2) + " ₽ · " + (status[o.status] || o.status));
    return { text: "📦 МОИ ЗАКАЗЫ\n\n" + (lines.join("\n") || "Пока заказов нет."), markup: { inline_keyboard: [
      [{ text: "🚀 Открыть детали заказов", web_app: { url: APP_URL } }],
      [{ text: "⬅️ Главное меню", callback_data: "bot:home" }]
    ] } };
  }
  if (action === "history") {
    const q = await env.DB.prepare("SELECT amount,type,description FROM transactions WHERE telegram_id=? ORDER BY created_at DESC LIMIT 8").bind(id).all();
    const lines = (q.results || []).map(t => "• " + (t.description || t.type) + ": " + (Number(t.amount) > 0 ? "+" : "") + Number(t.amount).toFixed(2) + " ₽");
    return { text: "📜 ИСТОРИЯ ОПЕРАЦИЙ\n\n" + (lines.join("\n") || "Операций пока нет."), markup: { inline_keyboard: [[{ text: "⬅️ К балансу", callback_data: "bot:balance" }]] } };
  }
  if (action === "topup") return { text: "➕ ПОПОЛНЕНИЕ БАЛАНСА\n\nВ приложении доступны подключённые способы оплаты и проверка платежа.", markup: { inline_keyboard: [
    [{ text: "💳 Перейти к пополнению", web_app: { url: APP_URL } }],
    [{ text: "⬅️ К балансу", callback_data: "bot:balance" }]
  ] } };
  if (action === "support") return { text: "🆘 ПОДДЕРЖКА\n\nНапишите сюда сообщение с описанием проблемы. Укажите номер заказа или платежа, если он есть. Также можно открыть поддержку в приложении.", markup: { inline_keyboard: [
    [{ text: "💬 Открыть поддержку", web_app: { url: APP_URL } }],
    [{ text: "⬅️ Главное меню", callback_data: "bot:home" }]
  ] } };
  return { text: "ℹ️ ПОМОЩЬ WORLD TG SHOP\n\n🛍 Каталог — доступные товары.\n💳 Баланс — баланс и история.\n➕ Пополнение — способы оплаты.\n📦 Заказы — последние покупки.\n👤 Профиль — ваши данные.\n🆘 Поддержка — помощь по оплате и заказам.", markup: homeMarkup() };
}
async function editOrSend(env, query, result) {
  try {
    await tg(env, "editMessageText", {
      chat_id: query.message.chat.id, message_id: query.message.message_id,
      text: result.text, reply_markup: result.markup, disable_web_page_preview: true
    });
  } catch {
    await send(env, query.message.chat.id, result.text, result.markup);
  }
}
async function handleMessage(env, message) {
  if (!message.from || !message.chat) return;
  const id = await upsertUser(env, message.from);
  const chatId = message.chat.id;
  const text = String(message.text || "").trim();
  const command = (text.split(/\s+/)[0] || "").split("@")[0].toLowerCase();
  if (["/start", "/shop", "/help", "/balance", "/profile", "/orders", "/support"].includes(command)) {
    if (!(await requireMembership(env, id, chatId))) return;
    if (command === "/start" || command === "/shop") {
      const first = String(message.from.first_name || "").slice(0, 60);
      const setting = await env.DB.prepare("SELECT setting_value FROM bot_settings WHERE setting_key='welcome_text'").first();
      const greeting = setting?.setting_value ? setting.setting_value.replace(/\{name\}/g, first || "друг") :
        "✨ WORLD TG SHOP\n\n" + (first ? "Привет, " + first + "! " : "Добро пожаловать! ") +
        "Твой цифровой магазин прямо в Telegram.\n\n🛍 Выбирай товары, следи за заказами и управляй балансом в одном месте.\n⚡ Новинки и специальные предложения появляются в каталоге.\n\nВыбери нужный раздел ниже:";
      await send(env, chatId, greeting, homeMarkup());
      return;
    }
    const action = ({ "/balance": "balance", "/profile": "profile", "/orders": "orders", "/support": "support", "/help": "help" })[command];
    const result = await screen(env, action, id);
    await send(env, chatId, result.text, result.markup);
    return;
  }
  if (text && !text.startsWith("/")) {
    if (!(await requireMembership(env, id, chatId))) return;
    const ticket = await env.DB.prepare("SELECT id FROM support_tickets WHERE user_id=? AND status IN ('ai','active','open') ORDER BY created_at DESC LIMIT 1").bind(id).first();
    let ticketId = ticket?.id;
    if (!ticketId) {
      const created = await env.DB.prepare("INSERT INTO support_tickets(user_id,source,status,subject) VALUES(?,'bot','ai','Обращение из Telegram') RETURNING id").bind(id).first();
      ticketId = created?.id;
    }
    if (ticketId) await env.DB.prepare("INSERT INTO support_messages(ticket_id,sender_id,sender_role,body) VALUES(?,?,'user',?)").bind(ticketId, id, text.slice(0, 4000)).run();
    await send(env, chatId, "✅ Сообщение передано в поддержку. Если потребуется решение владельца магазина, обращение будет передано администрации.", homeMarkup());
  }
}
async function handleCallback(env, query) {
  const id = await upsertUser(env, query.from);
  const chatId = query.message?.chat?.id;
  const action = String(query.data || "").replace(/^bot:/, "");
  if (!chatId) return;
  if (action === "check_subscription") {
    if (String(id) !== OWNER_ID && env.SUBSCRIPTION_GATE !== "false" && !(await isMember(env, id))) {
      await tg(env, "answerCallbackQuery", { callback_query_id: query.id, text: "Подписка пока не найдена. Подпишитесь и попробуйте ещё раз.", show_alert: true });
      return;
    }
    if (String(id) !== OWNER_ID) await rewardOnce(env, id);
    await tg(env, "answerCallbackQuery", { callback_query_id: query.id, text: "Подписка подтверждена!" });
    const result = await screen(env, "home", id);
    await editOrSend(env, query, result);
    return;
  }
  if (!(await requireMembership(env, id, chatId))) {
    await tg(env, "answerCallbackQuery", { callback_query_id: query.id, text: "Сначала подпишитесь на канал.", show_alert: true });
    return;
  }
  const allowed = ["home", "profile", "balance", "catalog", "topup", "history", "help", "support", "orders", "unavailable"];
  if (!allowed.includes(action) && !action.startsWith("product:")) {
    await tg(env, "answerCallbackQuery", { callback_query_id: query.id, text: "Неизвестный раздел." });
    return;
  }
  await tg(env, "answerCallbackQuery", { callback_query_id: query.id });
  const result = await screen(env, action, id);
  await editOrSend(env, query, result);
}
async function setupWebhook(request, env, url) {
  if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get("x-setup-secret") !== env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "Unauthorized" }, 401);
  if (!env.BOT_TOKEN) return json({ error: "BOT_TOKEN secret is missing" }, 503);
  const hookUrl = url.origin + "/webhooks/telegram";
  await tg(env, "setWebhook", {
    url: hookUrl, secret_token: env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ["message", "callback_query", "pre_checkout_query"],
    drop_pending_updates: false
  });
  await tg(env, "setMyCommands", { commands: [
    { command: "start", description: "Главное меню WORLD TG SHOP" },
    { command: "shop", description: "Открыть магазин" },
    { command: "profile", description: "Профиль и оба баланса" },
    { command: "balance", description: "Проверить баланс" },
    { command: "orders", description: "Мои заказы" },
    { command: "help", description: "Помощь" },
    { command: "support", description: "Поддержка" }
  ] });
  return json({ ok: true, webhook: hookUrl });
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      let db = false, counts = {};
      try {
        const r = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM users) AS users,(SELECT COUNT(*) FROM products) AS products,(SELECT COUNT(*) FROM orders) AS orders").first();
        counts = r || {}; db = true;
      } catch {}
      let webhookConfigured = false;
      if (env.BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET) {
        try {
          const expectedUrl = url.origin + "/webhooks/telegram";
          const current = await tg(env, "getWebhookInfo");
          if (current.url !== expectedUrl) {
            await tg(env, "setWebhook", {
              url: expectedUrl, secret_token: env.TELEGRAM_WEBHOOK_SECRET,
              allowed_updates: ["message", "callback_query", "pre_checkout_query"],
              drop_pending_updates: false
            });
            await tg(env, "setMyCommands", { commands: [
              { command: "start", description: "Главное меню WORLD TG SHOP" },
              { command: "shop", description: "Открыть магазин" },
              { command: "profile", description: "Профиль и оба баланса" },
              { command: "balance", description: "Проверить баланс" },
              { command: "orders", description: "Мои заказы" },
              { command: "help", description: "Помощь" },
              { command: "support", description: "Поддержка" }
            ] });
          }
          webhookConfigured = true;
        } catch (error) {
          console.error("webhook_auto_setup_failed", String(error?.message || error));
        }
      }
      return json({ ok: true, service: "WORLD TG SHOP Telegram Worker", database: db, counts, bot_token_configured: Boolean(env.BOT_TOKEN), webhook_secret_configured: Boolean(env.TELEGRAM_WEBHOOK_SECRET), webhook_configured: webhookConfigured });
    }
    if (request.method === "POST" && url.pathname === "/setup-webhook") {
      try { return await setupWebhook(request, env, url); } catch { return json({ error: "Webhook setup failed. Check bot token and Telegram bot permissions." }, 502); }
    }
    if (request.method !== "POST" || url.pathname !== "/webhooks/telegram") return json({ error: "Not found" }, 404);
    if (!env.BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "Bot secrets are not configured" }, 503);
    if (request.headers.get("x-telegram-bot-api-secret-token") !== env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "Unauthorized" }, 401);
    try {
      const update = await request.json();
      if (update.message) await handleMessage(env, update.message);
      else if (update.callback_query) await handleCallback(env, update.callback_query);
      return json({ ok: true });
    } catch (error) {
      console.error("telegram_update_failed", String(error?.message || error));
      return json({ ok: true });
    }
  }
};