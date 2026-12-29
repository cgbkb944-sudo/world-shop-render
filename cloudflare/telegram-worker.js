const OWNER_ID = "8127900151";
const CHANNEL = "@world_tg_shop";
const APP_URL = "https://world-tg-miniapp.worldtgshop.workers.dev/";
const SITE_URL = "https://world-tg-site.worldtgshop.workers.dev/";
const ADMIN_URL = "https://world-tg-admin.worldtgshop.workers.dev/";
const VPN_TARIFFS = Object.freeze({"1d":1,"1w":29,"1m":119,"2m":219,"3m":309,"4m":399,"5m":479,"6m":549});

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}
function digitalB64(bytes){let s='';for(let i=0;i<bytes.length;i++)s+=String.fromCharCode(bytes[i]);return btoa(s);}
function digitalUnb64(value){const s=atob(String(value||''));const out=new Uint8Array(s.length);for(let i=0;i<s.length;i++)out[i]=s.charCodeAt(i);return out;}
async function digitalCryptoKey(env){const raw=digitalUnb64(env.DIGITAL_DATA_ENCRYPTION_KEY||'');if(raw.length!==32)throw new Error('digital_encryption_key_invalid');return crypto.subtle.importKey('raw',raw,{name:'AES-GCM'},false,['encrypt','decrypt']);}
async function sealDigitalData(env,value){const iv=crypto.getRandomValues(new Uint8Array(12));const key=await digitalCryptoKey(env);const plain=new TextEncoder().encode(JSON.stringify(value));const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,plain);return JSON.stringify({v:1,alg:'A256GCM',iv:digitalB64(iv),data:digitalB64(new Uint8Array(cipher))});}
async function openDigitalData(env,value){const box=JSON.parse(String(value||'{}'));if(box.v!==1||box.alg!=='A256GCM'||typeof box.iv!=='string'||typeof box.data!=='string')throw new Error('digital_data_invalid');const key=await digitalCryptoKey(env);const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:digitalUnb64(box.iv)},key,digitalUnb64(box.data));return JSON.parse(new TextDecoder().decode(plain));}

async function encryptDigitalDeliveryCode(env,code){const box=JSON.parse(await sealDigitalData(env,{code}));return {ciphertext:box.data,iv:box.iv};}
async function decryptDigitalDeliveryCode(env,ciphertext,iv){const value=await openDigitalData(env,JSON.stringify({v:1,alg:"A256GCM",iv,data:ciphertext}));if(!value||typeof value.code!=="string")throw new Error("digital_code_payload_invalid");return value.code;}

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
function homeMarkup(isAdmin = false) {
  const rows = [
    [{ text: "✦ ОТКРЫТЬ WORLD TG SHOP", web_app: { url: APP_URL } }],
    [{ text: "🛍 Каталог товаров", callback_data: "bot:catalog" }, { text: "📦 Мои заказы", callback_data: "bot:orders" }],
    [{ text: "💳 Мой баланс", callback_data: "bot:balance" }, { text: "👤 Профиль", callback_data: "bot:profile" }],
    [{ text: "➕ Пополнить", callback_data: "bot:topup" }, { text: "🎟 Промокод", callback_data: "bot:promo" }],
    [{ text: "🎧 Поддержка", web_app: { url: APP_URL + "?tab=support" } }, { text: "🏪 Стать продавцом", callback_data: "bot:apply" }],
    [{ text: "ℹ️ Помощь и правила", callback_data: "bot:help" }]
  ];
  if (isAdmin) rows.splice(1, 0, [{ text: "🛠 Панель управления", url: ADMIN_URL }]);
  return { inline_keyboard: rows };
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
async function latestPromoRedemption(env,userId) {
  return env.DB.prepare("SELECT created_at,datetime(created_at,'+24 hours') AS available_at FROM promo_redemptions WHERE user_id=? AND created_at>=datetime('now','-24 hours') ORDER BY created_at DESC LIMIT 1").bind(userId).first();
}
function promoCooldownMessage() {
  return "С этого Telegram-аккаунта уже активировали промокод за последние 24 часа. Следующий промокод можно будет использовать после окончания этого периода.";
}
async function redeemTopupPromo(env,userId,rawCode) {
  const code=String(rawCode||"").trim().toUpperCase();
  if(!/^[A-Z0-9-]{4,40}$/.test(code))return {ok:false,status:400,error:"Введите команду в формате /promo КОД."};
  const promo=await env.DB.prepare("SELECT * FROM promo_codes WHERE code=? AND is_active=1").bind(code).first();
  if(!promo)return {ok:false,status:400,error:"Промокод не найден или отключён."};
  if(promo.promo_type!=="topup")return {ok:false,status:400,error:"Этот промокод предназначен для скидки при покупке, а не для пополнения баланса."};
  if(promo.expires_at&&Date.parse(promo.expires_at)<=Date.now())return {ok:false,status:400,error:"Срок действия промокода истёк."};
  if(Number(promo.uses_count)>=Number(promo.max_uses))return {ok:false,status:400,error:"Лимит активаций исчерпан."};
  if(await latestPromoRedemption(env,userId))return {ok:false,status:429,error:promoCooldownMessage()};
  const result=await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO promo_redemptions(promo_id,user_id,reward_amount) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM promo_codes WHERE id=? AND is_active=1 AND uses_count<max_uses AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP)) AND NOT EXISTS(SELECT 1 FROM promo_redemptions WHERE user_id=? AND created_at>=datetime('now','-24 hours'))").bind(promo.id,userId,promo.value,promo.id,userId),
    env.DB.prepare("UPDATE users SET balance=balance+?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND changes()=1").bind(promo.value,userId),
    env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT ?,?,'topup','promo_'||?||'_'||?,'Пополнение баланса по промокоду '||? WHERE changes()=1").bind(userId,promo.value,promo.id,userId,code),
    env.DB.prepare("UPDATE promo_codes SET uses_count=uses_count+1 WHERE id=? AND EXISTS(SELECT 1 FROM promo_redemptions WHERE promo_id=? AND user_id=?) AND uses_count<max_uses AND changes()=1").bind(promo.id,promo.id,userId)
  ]);
  if(!Number(result?.[0]?.meta?.changes||0)){
    if(await latestPromoRedemption(env,userId))return {ok:false,status:429,error:promoCooldownMessage()};
    return {ok:false,status:409,error:"Промокод уже использован или лимит активаций исчерпан."};
  }
  const amount=Number(promo.value);
  return {ok:true,amount,message:"На баланс начислено "+amount.toFixed(2)+" ₽."};
}
async function createCrystalPayInvoice(env,amount,paymentId){
 if(!env.CRYSTALPAY_LOGIN||!env.CRYSTALPAY_SECRET||!env.CRYSTALPAY_SALT)throw new Error("crystalpay_credentials_not_configured");
 const payload={auth_login:env.CRYSTALPAY_LOGIN,auth_secret:env.CRYSTALPAY_SECRET,amount:Number(amount),type:"purchase",lifetime:60,currency:"RUB",description:"Пополнение WORLD TG SHOP #"+paymentId,extra:String(paymentId),callback_url:"https://world-tg-bot.worldtgshop.workers.dev/webhooks/crystalpay",redirect_url:APP_URL+"?tab=profile&payment=success"};
 const response=await fetch("https://api.crystalpay.io/v3/invoice/create/",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
 const data=await response.json().catch(()=>({}));
 if(!response.ok||data.error||!data.id||!/^https:\/\//i.test(String(data.url||"")))throw new Error("crystalpay_invoice_creation_failed");
 return {id:String(data.id),url:String(data.url),data};
}
async function createBotCrystalPayTopup(env,chatId,userId,rawAmount){
 if(!env.CRYSTALPAY_LOGIN||!env.CRYSTALPAY_SECRET||!env.CRYSTALPAY_SALT){await send(env,chatId,"Crystal Pay пока не подключён. Попробуйте другой способ оплаты.");return;}
 const amount=Number(rawAmount);
 if(!Number.isSafeInteger(amount)||amount<10||amount>100000){await send(env,chatId,"⚠️ Сумма должна быть целым числом от 10 до 100 000 ₽.");return;}
 const idempotency="bot_crystalpay_"+crypto.randomUUID();
 const created=await env.DB.prepare("INSERT INTO payments(provider,telegram_id,amount,currency,status,idempotency_key,expires_at) VALUES('crystalpay',?,?,'RUB','pending',?,datetime('now','+1 hour')) RETURNING id").bind(userId,amount,idempotency).first();
 const paymentId=Number(created?.id||0);
 if(!paymentId){await send(env,chatId,"Не удалось создать платёж. Баланс не изменён.");return;}
 try{
  const invoice=await createCrystalPayInvoice(env,amount,paymentId);
  await env.DB.prepare("UPDATE payments SET provider_payment_id=?,provider_payload=? WHERE id=? AND status='pending'").bind(invoice.id,JSON.stringify(invoice.data).slice(0,12000),paymentId).run();
  await send(env,chatId,"💳 СЧЁТ CRYSTAL PAY\n\nСумма: "+amount.toFixed(2)+" ₽\nПлатёж №"+paymentId+"\n\nБаланс пополнится автоматически только после подтверждения оплаты платёжной системой.",{inline_keyboard:[[{text:"💳 Оплатить "+amount+" ₽",url:invoice.url}],[{text:"💳 Проверить баланс",callback_data:"bot:balance"}]]});
 }catch(error){
  await env.DB.prepare("UPDATE payments SET status='failed',provider_payload=? WHERE id=? AND status='pending'").bind(JSON.stringify({error:"crystalpay_invoice_creation_failed"}),paymentId).run().catch(()=>{});
  console.error("bot_crystalpay_invoice_failed",paymentId,String(error?.message||error));
  await send(env,chatId,"Не удалось создать счёт Crystal Pay. Деньги не списаны. Проверьте настройки оплаты и попробуйте позже.");
 }
}

async function createBotStarsTopup(env,chatId,userId,rawAmount){
 const amount=Number(rawAmount);
 if(!Number.isSafeInteger(amount)||amount<10||amount>100000){await send(env,chatId,"⚠️ Сумма должна быть целым числом от 10 до 100 000 ₽.");return;}
 const idempotency="bot_"+crypto.randomUUID();
 const created=await env.DB.prepare("INSERT INTO payments(provider,telegram_id,amount,currency,status,idempotency_key,expires_at) VALUES('telegram_stars',?,?,'XTR','pending',?,datetime('now','+1 hour')) RETURNING id").bind(userId,amount,idempotency).first();
 const paymentId=Number(created?.id||0);
 if(!paymentId){await send(env,chatId,"Не удалось создать платёж. Баланс не изменён. Попробуйте позже.");return;}
 try{
  const invoiceLink=await tg(env,"createInvoiceLink",{title:"Пополнение WORLD TG SHOP",description:"Пополнение баланса на "+amount+" ₽",payload:String(paymentId),provider_token:"",currency:"XTR",prices:[{label:"Пополнение баланса",amount}]});
  if(typeof invoiceLink!=="string"||!invoiceLink.startsWith("https://t.me/"))throw new Error("Telegram не вернул ссылку на счёт Stars.");
  await env.DB.prepare("UPDATE payments SET provider_payload=? WHERE id=? AND status='pending'").bind(JSON.stringify({invoiceLink,currency:"XTR",stars:amount,source:"telegram_bot"}),paymentId).run();
  await send(env,chatId,"⭐ СЧЁТ НА ПОПОЛНЕНИЕ\n\nСумма: "+amount+" ⭐\nЗачисление: "+amount+" ₽\nНомер платежа: #"+paymentId+"\n\nБаланс пополнится автоматически после подтверждения оплаты Telegram.",{inline_keyboard:[[{text:"⭐ Оплатить "+amount+" Stars",url:invoiceLink}],[{text:"💳 Проверить баланс",callback_data:"bot:balance"}]]});
 }catch(error){
  await env.DB.prepare("UPDATE payments SET status='failed',provider_payload=? WHERE id=? AND status='pending'").bind(JSON.stringify({error:"invoice_creation_failed"}),paymentId).run().catch(()=>{});
  console.error("bot_stars_invoice_failed",paymentId,String(error?.message||error));
  await send(env,chatId,"Не удалось создать счёт Telegram Stars. Деньги не списаны. Попробуйте ещё раз позже.");
 }
}
async function screen(env, action, id) {
  if (action === "home") { const account = await env.DB.prepare("SELECT role FROM users WHERE telegram_id=?").bind(id).first(); return { text: "✦ WORLD TG SHOP\nТВОЙ МАГАЗИН ПРЯМО В TELEGRAM\n\nЦифровые товары, безопасные покупки и поддержка в одном месте.\n\nВыбери нужный раздел ниже или открой Mini App для полного каталога.", markup: homeMarkup(["owner","admin"].includes(account?.role)) }; }
  if (action === "profile") return { text: await profileText(env, id), markup: { inline_keyboard: [
    [{ text: "💳 Перейти к балансу", callback_data: "bot:balance" }],
    [{ text: "🚀 Открыть приложение", web_app: { url: APP_URL } }],
    [{ text: "⬅️ Главное меню", callback_data: "bot:home" }]
  ] } };
  if (action === "balance") {
    const u = await env.DB.prepare("SELECT balance,seller_balance FROM users WHERE telegram_id=?").bind(id).first() || {};
    return { text: "💳 ВАШ БАЛАНС\n\nБаланс покупателя: " + Number(u.balance || 0).toFixed(2) + " ₽\nБаланс продавца: " + Number(u.seller_balance || 0).toFixed(2) + " ₽\n\nВыберите действие:", markup: { inline_keyboard: [
      [{ text: "➕ Пополнить баланс", callback_data: "bot:topup" }, { text: "📜 История операций", callback_data: "bot:history" }],
      [{ text: "⭐ Пополнить через Telegram Stars", callback_data: "bot:topup" }],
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
  if (action === "topup") {
    const rows=[
      [{text:"⭐ Stars · 100 ₽",callback_data:"bot:topup:100"},{text:"⭐ Stars · 300 ₽",callback_data:"bot:topup:300"}],
      [{text:"⭐ Stars · 500 ₽",callback_data:"bot:topup:500"},{text:"⭐ Stars · 1 000 ₽",callback_data:"bot:topup:1000"}]
    ];
    if(env.CRYSTALPAY_LOGIN&&env.CRYSTALPAY_SECRET&&env.CRYSTALPAY_SALT){
      rows.push([{text:"💳 Crystal Pay · 100 ₽",callback_data:"bot:topup:crystalpay:100"},{text:"💳 Crystal Pay · 300 ₽",callback_data:"bot:topup:crystalpay:300"}]);
      rows.push([{text:"💳 Crystal Pay · 500 ₽",callback_data:"bot:topup:crystalpay:500"},{text:"💳 Crystal Pay · 1 000 ₽",callback_data:"bot:topup:crystalpay:1000"}]);
    }
    rows.push([{text:"⬅️ К балансу",callback_data:"bot:balance"}]);
    return {text:"➕ ПОПОЛНЕНИЕ БАЛАНСА\\n\\nВыберите способ и сумму.\\n\\nTelegram Stars: 1 ⭐ = 1 ₽.",markup:{inline_keyboard:rows}};
  }
  if (action === "promo") return { text: "🎟 АКТИВАЦИЯ ПРОМОКОДА\n\nОтправьте команду в таком формате:\n/promo ВАШ_КОД\n\nОдин Telegram-аккаунт может активировать только один промокод за 24 часа. Промокоды на скидку при покупке вводятся при оформлении заказа.", markup: { inline_keyboard: [
    [{ text: "⬅️ Главное меню", callback_data: "bot:home" }]
  ] } };
  if (action === "support") return { text: "🆘 ПОДДЕРЖКА\n\nНапишите сюда сообщение с описанием проблемы. Укажите номер заказа или платежа, если он есть. Также можно открыть поддержку в приложении.", markup: { inline_keyboard: [
    [{ text: "💬 Открыть поддержку", web_app: { url: APP_URL + "?tab=support" } }],
    [{ text: "⬅️ Главное меню", callback_data: "bot:home" }]
  ] } };
  return { text: "ℹ️ ПОМОЩЬ WORLD TG SHOP\n\n🛍 Каталог — доступные товары.\n💳 Баланс — баланс и история.\n➕ Пополнение — способы оплаты.\n🎟 Промокод — команда /promo КОД (один раз в 24 часа).\n📦 Заказы — последние покупки.\n👤 Профиль — ваши данные.\n🛠 Продавец услуги: /service_done НОМЕР_ЗАКАЗА, затем прикрепите скриншот.\n🆘 Поддержка — помощь по оплате и заказам.", markup: homeMarkup() };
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
async function createSellerApplicationLink(env,id,chatId){
  const bytes=crypto.getRandomValues(new Uint8Array(6)),code="WTS-APPLY-"+[...bytes].map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase(),hash=siteHex(await siteSha(code));
  await env.DB.prepare("UPDATE seller_application_codes SET used_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND used_at IS NULL").bind(id).run();
  await env.DB.prepare("INSERT INTO seller_application_codes(code_hash,telegram_id,expires_at) VALUES(?,?,datetime('now','+30 minutes'))").bind(hash,id).run();
  const link="https://world-shop-sellers.worldtgshop.workers.dev/?application_token="+encodeURIComponent(code);
  await send(env,chatId,"🏪 ЗАЯВКА ПРОДАВЦА\n\nПерсональная ссылка действует 30 минут и используется один раз. Укажите свой Telegram-юзернейм в анкете.",{inline_keyboard:[[{text:"📝 Открыть анкету продавца",url:link}]]});
}
async function handleSellerAdminCommand(env,chatId,id,command,text){
  if(String(id)!==OWNER_ID){await send(env,chatId,"⛔ Эта команда доступна только владельцу.");return;}
  if(command==="/sellerapps"){
    const q=await env.DB.prepare("SELECT id,shop_name,telegram_username,categories,min_price,max_price,currency,created_at,applicant_telegram_id FROM seller_applications WHERE status='pending' ORDER BY created_at ASC LIMIT 15").all();
    const lines=(q.results||[]).map(a=>"#"+a.id+" · "+a.shop_name+"\n"+a.telegram_username+" · "+a.categories+"\n"+Number(a.min_price||0)+"–"+Number(a.max_price||0)+" "+a.currency+" · Telegram ID: "+(a.applicant_telegram_id||"не указан"));
    await send(env,chatId,"📋 ЗАЯВКИ ПРОДАВЦОВ\n\n"+(lines.join("\n\n")||"Новых заявок нет.")+"\n\nПринять: /sellerapprove ID\nОтклонить: /sellerreject ID");
    return;
  }
  const appId=Number(text.split(/\s+/)[1]||0);
  if(!Number.isSafeInteger(appId)||appId<1){await send(env,chatId,"Укажите номер заявки. Например: "+command+" 12");return;}
  const app=await env.DB.prepare("SELECT id,shop_name,applicant_telegram_id FROM seller_applications WHERE id=? AND status='pending'").bind(appId).first();
  if(!app){await send(env,chatId,"Ожидающая заявка с таким номером не найдена.");return;}
  if(command==="/sellerreject"){
    const result=await env.DB.prepare("UPDATE seller_applications SET status='rejected',reviewed_at=CURRENT_TIMESTAMP,review_token_hash=NULL WHERE id=? AND status='pending'").bind(appId).run();
    const changed=Number(result?.meta?.changes||0)>0;
    await send(env,chatId,changed?"Заявка #"+appId+" отклонена.":"Заявка уже была обработана.");
    if(changed&&app.applicant_telegram_id)await send(env,app.applicant_telegram_id,"Ваша заявка продавца в WORLD TG SHOP отклонена. По вопросам обратитесь в поддержку.").catch(()=>{});
    return;
  }
  const bytes=crypto.getRandomValues(new Uint8Array(9)),key="WTS-SELLER-"+[...bytes].map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase(),hash=siteHex(await siteSha(key));
  const result=await env.DB.batch([
    env.DB.prepare("UPDATE seller_applications SET status='approved',reviewed_at=CURRENT_TIMESTAMP,review_token_hash=NULL,issued_key_hash=? WHERE id=? AND status='pending'").bind(hash,appId),
    env.DB.prepare("INSERT INTO activation_keys(key_hash,role,created_by) SELECT ?, 'seller', ? WHERE EXISTS(SELECT 1 FROM seller_applications WHERE id=? AND status='approved' AND issued_key_hash=?)").bind(hash,Number(OWNER_ID),appId,hash)
  ]);
  if(!Number(result?.[0]?.meta?.changes||0)||!Number(result?.[1]?.meta?.changes||0)){await send(env,chatId,"Не удалось обработать заявку. Проверьте её статус.");return;}
  await send(env,chatId,"✅ Заявка #"+appId+" («"+app.shop_name+"») одобрена.\n\nКлюч продавца: "+key+"\n\nКлюч одноразовый, его нужно активировать в профиле магазина.");
  if(app.applicant_telegram_id)await send(env,app.applicant_telegram_id,"🎉 Ваша заявка продавца одобрена!\n\nКлюч активации роли продавца:\n"+key+"\n\nОткройте WORLD TG SHOP → Профиль → Активация ключа.").catch(()=>{});
}
async function sendDocument(env, chatId, filename, content, caption) {
  if (!env.BOT_TOKEN) throw new Error("BOT_TOKEN is not configured");
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("caption", String(caption || "").slice(0, 900));
  form.set("document", new Blob([content], { type: "text/csv;charset=utf-8" }), filename);
  const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendDocument", { method: "POST", body: form });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error("Telegram sendDocument failed");
  return result.result;
}
function csvCell(value) {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
async function exportUsersCsv(env, chatId, actorId) {
  const actor = await env.DB.prepare("SELECT role FROM users WHERE telegram_id=?").bind(actorId).first();
  if (String(actorId) !== OWNER_ID && actor?.role !== "admin") {
    await send(env, chatId, "⛔ Выгрузка доступна только владельцу и администраторам.");
    return;
  }
  await send(env, chatId, "⏳ Формирую отдельные CSV-таблицы: пользователи, история пополнений и заказы. Это может занять некоторое время.");
  const encoder = new TextEncoder();
  const maxChunkBytes = 8 * 1024 * 1024;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  let totalFiles = 0;
  let totalRows = { users: 0, topups: 0, orders: 0 };

  async function exportTable(config) {
    const headerLine = config.headers.map(csvCell).join(",");
    let chunk = [headerLine];
    let chunkBytes = encoder.encode(headerLine).length + 3;
    let offset = 0, part = 0;
    async function flush() {
      if (chunk.length <= 1) return;
      part++;
      const csv = "\uFEFF" + chunk.join("\r\n");
      await sendDocument(env, chatId,
        "world-tg-shop-" + config.file + "-" + stamp + "-part-" + String(part).padStart(3,"0") + ".csv",
        csv,
        "🔐 WORLD TG SHOP · " + config.caption + " · часть " + part);
      totalFiles++;
      chunk = [headerLine];
      chunkBytes = encoder.encode(headerLine).length + 3;
    }
    const pageSize = 1000;
    while (true) {
      const page = await env.DB.prepare(config.sql).bind(pageSize, offset).all();
      const items = page.results || [];
      if (!items.length) break;
      for (const item of items) {
        const row = config.values(item).map(csvCell).join(",");
        const rowBytes = encoder.encode(row).length + 2;
        if (chunkBytes + rowBytes > maxChunkBytes) await flush();
        chunk.push(row);
        chunkBytes += rowBytes;
        totalRows[config.key]++;
      }
      offset += items.length;
      if (items.length < pageSize) break;
    }
    await flush();
  }

  try {
    await exportTable({
      key: "users", file: "users", caption: "ПОЛЬЗОВАТЕЛИ",
      headers: ["Telegram ID","Username","Роль","Баланс покупателя (RUB)","Баланс продавца (RUB)","Дата запуска бота"],
      sql: "SELECT telegram_id,username,role,balance,seller_balance,bot_started_at FROM users ORDER BY telegram_id ASC LIMIT ? OFFSET ?",
      values: u => [u.telegram_id,u.username ? "@" + u.username : "",u.role,Number(u.balance || 0).toFixed(2),Number(u.seller_balance || 0).toFixed(2),u.bot_started_at]
    });
    await exportTable({
      key: "topups", file: "topups", caption: "ИСТОРИЯ ПОПОЛНЕНИЙ БАЛАНСА",
      headers: ["Telegram ID","Username","Сумма пополнения (RUB)","Тип операции","Номер операции","Описание","Дата"],
      sql: "SELECT t.telegram_id,u.username,t.amount,t.type,t.reference,t.description,t.created_at FROM transactions t LEFT JOIN users u ON u.telegram_id=t.telegram_id WHERE t.type='topup' ORDER BY t.created_at DESC,t.telegram_id ASC LIMIT ? OFFSET ?",
      values: t => [t.telegram_id,t.username ? "@" + t.username : "",Number(t.amount || 0).toFixed(2),t.type,t.reference,t.description,t.created_at]
    });
    await exportTable({
      key: "orders", file: "orders", caption: "ИСТОРИЯ ЗАКАЗОВ",
      headers: ["ID заказа","Telegram ID покупателя","Username покупателя","Telegram ID продавца","Username продавца","ID товара","Название товара","Сумма (RUB)","Статус","Дата заказа"],
      sql: "SELECT o.id,o.buyer_id,bu.username AS buyer_username,o.seller_id,su.username AS seller_username,o.product_id,p.title AS product_title,o.amount,o.status,o.created_at FROM orders o LEFT JOIN users bu ON bu.telegram_id=o.buyer_id LEFT JOIN users su ON su.telegram_id=o.seller_id LEFT JOIN products p ON p.id=o.product_id ORDER BY o.created_at DESC,o.id DESC LIMIT ? OFFSET ?",
      values: o => [o.id,o.buyer_id,o.buyer_username ? "@" + o.buyer_username : "",o.seller_id,o.seller_username ? "@" + o.seller_username : "",o.product_id,o.product_title,o.amount === null || o.amount === undefined ? "" : Number(o.amount).toFixed(2),o.status,o.created_at]
    });
    await send(env, chatId,
      "✅ Выгрузка завершена. Отправлены отдельные таблицы CSV:\n" +
      "• Пользователи: " + totalRows.users + " строк\n" +
      "• Пополнения баланса: " + totalRows.topups + " строк\n" +
      "• Заказы: " + totalRows.orders + " строк\n" +
      "• Всего файлов: " + totalFiles);
    console.info("admin_user_export_completed", JSON.stringify({ actor_id: String(actorId), ...totalRows, files: totalFiles }));
  } catch (error) {
    console.error("admin_user_export_failed", String(error?.message || error));
    await send(env, chatId, "⚠️ Не удалось полностью сформировать выгрузку. Проверьте журналы Worker; неполный экспорт не считается успешным.");
  }
}

async function botSetting(env,key){const r=await env.DB.prepare("SELECT setting_value FROM bot_settings WHERE setting_key=?").bind(key).first();return r?.setting_value??null;}
async function putBotSetting(env,key,value){await env.DB.prepare("INSERT INTO bot_settings(setting_key,setting_value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=CURRENT_TIMESTAMP").bind(key,String(value)).run();}
async function deleteBotSetting(env,key){await env.DB.prepare("DELETE FROM bot_settings WHERE setting_key=?").bind(key).run();}
async function sendEntities(env,chatId,text,entities,replyMarkup){return tg(env,"sendMessage",{chat_id:chatId,text:String(text||"").slice(0,3900),...(Array.isArray(entities)&&entities.length?{entities}:{}),...(replyMarkup?{reply_markup:replyMarkup}:{}),disable_web_page_preview:true});}
async function handlePromoAdminCommand(env,chatId,id,command,text){
 const actor=await env.DB.prepare("SELECT role FROM users WHERE telegram_id=?").bind(id).first();
 if(!["owner","admin","support"].includes(actor?.role)){await send(env,chatId,"⛔ Команда доступна владельцу, администраторам и поддержке.");return true;}
 if(command==="/promocreate"){
  const p=text.split(/\s+/),type=String(p[1]||""),value=Number(p[2]),maxUses=Number(p[3]),hours=Number(p[4]||0);
  if(!["topup","discount_percent","discount_fixed"].includes(type)||!Number.isFinite(value)||value<=0||value>1000000||!Number.isInteger(maxUses)||maxUses<1||maxUses>10000||!Number.isInteger(hours)||hours<0||hours>8760||(type==="discount_percent"&&value>100)){await send(env,chatId,"Формат:\n/promocreate topup СУММА ЛИМИТ ЧАСЫ\n/promocreate discount_percent ПРОЦЕНТ ЛИМИТ ЧАСЫ\n/promocreate discount_fixed СУММА ЛИМИТ ЧАСЫ\n\nУкажите срок 0 для бессрочного промокода.");return true;}
  const bytes=crypto.getRandomValues(new Uint8Array(6)),code="WTS-"+[...bytes].map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase(),expiry=hours?new Date(Date.now()+hours*3600000).toISOString():null;
  const row=await env.DB.prepare("INSERT INTO promo_codes(code,promo_type,value,max_uses,expires_at,is_active,created_by) VALUES(?,?,?,?,?,1,?) RETURNING id,code,promo_type,value,max_uses,expires_at").bind(code,type,value,maxUses,expiry,id).first();
  await send(env,chatId,"✅ Промокод создан\n\nКод: "+row.code+"\nТип: "+type+"\nЗначение: "+value+"\nЛимит активаций: "+maxUses+"\nСрок: "+(hours?hours+" ч.":"без ограничения"));return true;
 }
 if(command==="/promos"){
  const q=await env.DB.prepare("SELECT code,promo_type,value,max_uses,uses_count,expires_at,is_active FROM promo_codes ORDER BY created_at DESC LIMIT 25").all();
  const lines=(q.results||[]).map(x=>"• "+x.code+" · "+x.promo_type+" "+x.value+" · "+x.uses_count+"/"+x.max_uses+" · "+(x.is_active?"активен":"отключён")+(x.expires_at?" · до "+x.expires_at:""));
  await send(env,chatId,"🎟 ПРОМОКОДЫ\n\n"+(lines.join("\n")||"Промокодов пока нет."));return true;
 }
 return false;
}
async function buildSalesReport(env,chatId,daysAgo){
 const dateExpr=daysAgo===1?"date('now','-1 day')":"date('now')";
 const day=await env.DB.prepare("SELECT COUNT(*) AS orders_count,COALESCE(SUM(amount),0) AS turnover,COALESCE(SUM(commission),0) AS commission FROM orders WHERE date(created_at)="+dateExpr+" AND status NOT IN ('cancelled','refunded')").first();
 const status=await env.DB.prepare("SELECT status,COUNT(*) AS n FROM orders WHERE date(created_at)="+dateExpr+" GROUP BY status ORDER BY n DESC").all();
 const topups=await env.DB.prepare("SELECT COALESCE(SUM(amount),0) AS total,COUNT(*) AS n FROM transactions WHERE type='topup' AND date(created_at)="+dateExpr).first();
 const label=daysAgo===1?"за вчера":"за сегодня";
 const lines=(status.results||[]).map(x=>"• "+x.status+": "+x.n);
 const report="📊 ОТЧЁТ WORLD TG SHOP "+(daysAgo===1?"ЗА ВЧЕРА":"ЗА СЕГОДНЯ")+"\n\nЗаказы: "+Number(day?.orders_count||0)+"\nОборот: "+Number(day?.turnover||0).toFixed(2)+" ₽\nКомиссия магазина: "+Number(day?.commission||0).toFixed(2)+" ₽\nПополнения баланса: "+Number(topups?.total||0).toFixed(2)+" ₽ ("+Number(topups?.n||0)+" операций)\n\nСтатусы заказов:\n"+(lines.join("\n")||"• Заказов нет.")+"\n\nДата отчёта: "+label;
 const target=await botSetting(env,"report_group_id");
 await send(env,target||chatId,report);
 if(target&&String(target)!==String(chatId))await send(env,chatId,"✅ Отчёт отправлен в назначенную группу.");
}
async function startBroadcastDraft(env,chatId,id,mode){
 const actor=await env.DB.prepare("SELECT role FROM users WHERE telegram_id=?").bind(id).first();
 const isSeller=actor?.role==="seller";
 if(mode==="discount"&&!(isSeller||["owner","admin","support"].includes(actor?.role))){await send(env,chatId,"⛔ Команда /discount доступна продавцам, владельцу, администраторам и поддержке.");return;}
 if(mode==="broadcast"&&!(["owner","admin","support"].includes(actor?.role))){await send(env,chatId,"⛔ Общая рассылка доступна только владельцу, администраторам и поддержке.");return;}
 if(mode==="discount"&&isSeller){
  const last=await env.DB.prepare("SELECT last_sent_at FROM seller_discount_broadcasts WHERE seller_id=?").bind(id).first();
  if(last&&Date.parse(last.last_sent_at+"Z")>Date.now()-24*60*60*1000){await send(env,chatId,"⏳ Вы уже отправляли скидочное сообщение за последние 24 часа. Попробуйте позже.");return;}
 }
 await putBotSetting(env,"broadcast_mode_"+id,JSON.stringify({mode,chat_id:String(chatId),created_at:Date.now(),seller_id:isSeller?id:null}));
 await send(env,chatId,mode==="broadcast"?"📣 Отправьте следующим сообщением текст общей рассылки. Я покажу предпросмотр, а отправка начнётся только после подтверждения.\n\nДля отмены отправьте /cancel.":"🏷 Отправьте следующим сообщением текст скидочного предложения. Я покажу предпросмотр, а рассылка начнётся только после подтверждения.\n\nДля отмены отправьте /cancel.");
}
async function captureBroadcastMessage(env,message,id,text){
 const raw=await botSetting(env,"broadcast_mode_"+id);if(!raw)return false;
 let mode;try{mode=JSON.parse(raw);}catch{await deleteBotSetting(env,"broadcast_mode_"+id);return false;}
 if(Date.now()-Number(mode.created_at||0)>30*60*1000){await deleteBotSetting(env,"broadcast_mode_"+id);await send(env,message.chat.id,"⌛ Черновик рассылки устарел. Запустите команду ещё раз.");return true;}
 if(!text){await send(env,message.chat.id,"Для рассылки отправьте текстовое сообщение.");return true;}
 if(text.length>3900){await send(env,message.chat.id,"Сообщение слишком длинное. Максимум 3900 символов.");return true;}
 const draft={mode:mode.mode,actor_id:String(id),chat_id:String(mode.chat_id),seller_id:mode.seller_id,text,entities:Array.isArray(message.entities)?message.entities:[],offset:0,sent:0,failed:0,status:"preview"};
 await putBotSetting(env,"broadcast_draft_"+id,JSON.stringify(draft));await deleteBotSetting(env,"broadcast_mode_"+id);
 await sendEntities(env,mode.chat_id,"👁 ПРЕДПРОСМОТР РАССЫЛКИ\n\n"+text,draft.entities.map(e=>({...e,offset:e.offset+26})),{inline_keyboard:[[{text:"✅ Подтвердить отправку",callback_data:"bc:confirm"},{text:"✖ Отмена",callback_data:"bc:cancel"}]]});
 await send(env,mode.chat_id,"Проверьте текст выше. Ничего не отправлено пользователям. Для запуска нажмите «Подтвердить отправку».");
 return true;
}
async function processBroadcastBatch(env,chatId,id){
 const raw=await botSetting(env,"broadcast_draft_"+id);if(!raw){await send(env,chatId,"Черновик рассылки не найден. Создайте новую рассылку.");return;}
 let d;try{d=JSON.parse(raw);}catch{await send(env,chatId,"Черновик рассылки повреждён.");return;}
 if(!["running","preview"].includes(d.status)){await send(env,chatId,"Эта рассылка уже завершена или отменена.");return;}
 const actor=await env.DB.prepare("SELECT role FROM users WHERE telegram_id=?").bind(id).first();
 if(String(id)!==String(d.actor_id)||!(["owner","admin","support","seller"].includes(actor?.role))){await send(env,chatId,"⛔ Нет доступа к этой рассылке.");return;}
 if(d.mode==="discount"&&d.seller_id){
  const last=await env.DB.prepare("SELECT last_sent_at FROM seller_discount_broadcasts WHERE seller_id=?").bind(id).first();
  if(last&&Date.parse(last.last_sent_at+"Z")>Date.now()-24*60*60*1000){await send(env,chatId,"⏳ Лимит продавца: одна скидочная рассылка за 24 часа.");return;}
  await env.DB.prepare("INSERT INTO seller_discount_broadcasts(seller_id,last_sent_at) VALUES(?,CURRENT_TIMESTAMP) ON CONFLICT(seller_id) DO UPDATE SET last_sent_at=CURRENT_TIMESTAMP").bind(id).run();
 }
 d.status="running";await putBotSetting(env,"broadcast_draft_"+id,JSON.stringify(d));
 const limit=30,offset=Number(d.offset||0);
 const page=d.mode==="discount"&&d.seller_id
  ?await env.DB.prepare("SELECT DISTINCT u.telegram_id FROM orders o JOIN users u ON u.telegram_id=o.buyer_id WHERE o.seller_id=? AND u.bot_started_at IS NOT NULL AND u.is_banned=0 ORDER BY u.telegram_id LIMIT ? OFFSET ?").bind(d.seller_id,limit,offset).all()
  :await env.DB.prepare("SELECT telegram_id FROM users WHERE bot_started_at IS NOT NULL AND is_banned=0 ORDER BY telegram_id LIMIT ? OFFSET ?").bind(limit,offset).all();
 const recipients=page.results||[];
 if(!recipients.length){await deleteBotSetting(env,"broadcast_draft_"+id);await send(env,chatId,"✅ Рассылка завершена. Отправлено: "+d.sent+"; ошибок доставки: "+d.failed+".");return;}
 for(const recipient of recipients){
  try{await tg(env,"sendMessage",{chat_id:recipient.telegram_id,text:d.text,...(d.entities?.length?{entities:d.entities}:{}),disable_web_page_preview:true});d.sent++;}
  catch{d.failed++;}
  await new Promise(resolve=>setTimeout(resolve,40));
 }
 d.offset=offset+recipients.length;d.status="running";await putBotSetting(env,"broadcast_draft_"+id,JSON.stringify(d));
 const more=recipients.length===limit;
 if(more)await send(env,chatId,"📨 Обработана часть рассылки.\nОтправлено: "+d.sent+"\nОшибок: "+d.failed+"\n\nНажмите продолжить для следующей группы получателей.",{inline_keyboard:[[{text:"➡️ Продолжить рассылку",callback_data:"bc:next"}],[{text:"✖ Остановить",callback_data:"bc:cancel"}]]});
 else{await deleteBotSetting(env,"broadcast_draft_"+id);await send(env,chatId,"✅ Рассылка завершена.\nУспешно отправлено: "+d.sent+"\nОшибок доставки: "+d.failed+".");}
}
async function handleBroadcastCallback(env,query,id){
 const action=String(query.data||"").slice(3),chatId=query.message?.chat?.id;
 if(action==="cancel"){await deleteBotSetting(env,"broadcast_draft_"+id);await deleteBotSetting(env,"broadcast_mode_"+id);await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Рассылка отменена."});await send(env,chatId,"✖ Рассылка отменена. Сообщения пользователям не отправлялись.");return true;}
 if(action==="confirm"||action==="next"){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:action==="confirm"?"Запускаю рассылку…":"Продолжаю рассылку…"});await processBroadcastBatch(env,chatId,id);return true;}
 return false;
}

async function serviceSendBuyerReview(env,orderId,buyerId,title,amount,photoId){const caption="📬 ПРОВЕРЬТЕ РЕЗУЛЬТАТ УСЛУГИ\n\nЗаказ #"+orderId+" · "+title+"\nСумма: "+Number(amount||0).toFixed(2)+" ₽\n\nЕсли всё выполнено, подтвердите заказ. Если результат не подходит, отклоните его и укажите причину. До решения деньги остаются удержанными.";const markup={inline_keyboard:[[{text:"✅ Подтвердить выполнение",callback_data:"service:buyer_confirm:"+orderId}],[{text:"⚠️ Отклонить результат",callback_data:"service:buyer_dispute:"+orderId}]]};if(photoId)await tg(env,"sendPhoto",{chat_id:buyerId,photo:photoId,caption,reply_markup:markup});else await send(env,buyerId,caption,markup);}
async function handleServicePhoto(env,message,id,chatId){const draft=await env.DB.prepare("SELECT order_id,action FROM service_order_drafts WHERE telegram_id=?").bind(id).first();if(!draft||draft.action!=="seller_proof")return false;const photo=Array.isArray(message.photo)?message.photo[message.photo.length-1]:null;if(!photo?.file_id){await send(env,chatId,"Пришлите скриншот результата изображением.");return true;}const order=await env.DB.prepare("SELECT o.id,o.buyer_id,o.seller_id,o.amount,p.title,e.state FROM orders o JOIN products p ON p.id=o.product_id JOIN service_order_escrow e ON e.order_id=o.id WHERE o.id=?").bind(draft.order_id).first();if(!order||Number(order.seller_id)!==Number(id)||order.state!=="awaiting_seller"){await env.DB.prepare("DELETE FROM service_order_drafts WHERE telegram_id=?").bind(id).run();await send(env,chatId,"Заказ не найден или уже перешёл на следующий этап.");return true;}const saved=await env.DB.prepare("UPDATE service_order_escrow SET state='awaiting_buyer',seller_proof_file_id=?,seller_proof_caption=?,updated_at=CURRENT_TIMESTAMP WHERE order_id=? AND state='awaiting_seller' RETURNING order_id").bind(photo.file_id,String(message.caption||"").slice(0,800),order.id).first();if(!saved){await send(env,chatId,"Не удалось прикрепить результат. Заказ уже обновлён.");return true;}await env.DB.batch([env.DB.prepare("UPDATE orders SET status='delivered' WHERE id=? AND status IN ('paid','processing')").bind(order.id),env.DB.prepare("DELETE FROM service_order_drafts WHERE telegram_id=?").bind(id)]);await serviceSendBuyerReview(env,order.id,order.buyer_id,order.title,order.amount,photo.file_id);await send(env,chatId,"✅ Скриншот прикреплён. Покупатель получил уведомление и может подтвердить выполнение или открыть спор. Средства пока удерживаются.");return true;}
async function handleServiceIntakeText(env,message,id,chatId,textValue){
 const draft=await env.DB.prepare("SELECT order_id FROM service_order_intake_drafts WHERE telegram_id=?").bind(id).first();if(!draft)return false;
 const raw=String(textValue||"").trim();if(raw.length<4||raw.length>1800){await send(env,chatId,"Отправьте данные одним сообщением (до 1800 символов).");return true;}
 if(/(?:парол\w*|password|passcode|одноразов\w* код|код\s*(?:из\s*)?(?:sms|смс|telegram|почт)|2fa|двухфактор|authenticator|recovery\s*code|seed\s*phrase|секретн\w* ключ)/i.test(raw)){await send(env,chatId,"⛔ Не отправляйте пароль, коды входа, 2FA, seed-фразу или секретные ключи. Нужны только публичный @username/ID аккаунта и описание задачи.");return true;}
 const order=await env.DB.prepare("SELECT o.id,o.buyer_id,o.seller_id,o.amount,p.title,e.state FROM orders o JOIN products p ON p.id=o.product_id JOIN service_order_escrow e ON e.order_id=o.id WHERE o.id=?").bind(draft.order_id).first();
 if(!order||Number(order.buyer_id)!==Number(id)||order.state!=="awaiting_seller"){await env.DB.prepare("DELETE FROM service_order_intake_drafts WHERE telegram_id=?").bind(id).run();await send(env,chatId,"Этот заказ уже изменён или не найден.");return true;}
 await env.DB.prepare("INSERT INTO service_order_intake(order_id,buyer_id,seller_id,details,submitted_at) VALUES(?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(order_id) DO UPDATE SET details=excluded.details,submitted_at=CURRENT_TIMESTAMP").bind(order.id,order.buyer_id,order.seller_id,raw).run();
 await env.DB.prepare("DELETE FROM service_order_intake_drafts WHERE telegram_id=?").bind(id).run();
 await send(env,order.seller_id,"📥 ДАННЫЕ ПО ЗАКАЗУ #"+order.id+"\n"+order.title+"\n\nДанные покупателя:\n"+raw+"\n\nОткройте заказ в WORLD TG SHOP, чтобы вести переписку с покупателем внутри магазина. Не запрашивайте пароли и коды входа.",{inline_keyboard:[[{text:"💬 Открыть чат заказа",web_app:{url:APP_URL+"?tab=orders&chat="+order.id}}],[{text:"✅ Заказ выполнен",callback_data:"service:seller_done:"+order.id}]]});
 await send(env,chatId,"✅ Данные по заказу #"+order.id+" отправлены продавцу. Переписка доступна внутри WORLD TG SHOP.",{inline_keyboard:[[{text:"💬 Открыть чат заказа",web_app:{url:APP_URL+"?tab=orders&chat="+order.id}}]]});return true;
}
async function handleServiceReasonText(env,message,id,chatId,textValue){const draft=await env.DB.prepare("SELECT order_id,action FROM service_order_drafts WHERE telegram_id=?").bind(id).first();if(!draft||draft.action!=="buyer_dispute")return false;const reason=String(textValue||"").trim().slice(0,1500);if(reason.length<5){await send(env,chatId,"Опишите причину подробнее (не менее 5 символов).");return true;}const order=await env.DB.prepare("SELECT o.id,o.buyer_id,o.seller_id,o.amount,p.title,e.seller_proof_file_id,e.state FROM orders o JOIN products p ON p.id=o.product_id JOIN service_order_escrow e ON e.order_id=o.id WHERE o.id=?").bind(draft.order_id).first();if(!order||Number(order.buyer_id)!==Number(id)||order.state!=="awaiting_buyer"){await env.DB.prepare("DELETE FROM service_order_drafts WHERE telegram_id=?").bind(id).run();await send(env,chatId,"Заказ уже изменён или не найден.");return true;}const updated=await env.DB.prepare("UPDATE service_order_escrow SET state='disputed',dispute_reason=?,updated_at=CURRENT_TIMESTAMP WHERE order_id=? AND state='awaiting_buyer' RETURNING order_id").bind(reason,order.id).first();if(!updated){await send(env,chatId,"Спор уже открыт или заказ изменён.");return true;}await env.DB.batch([env.DB.prepare("UPDATE orders SET status='disputed' WHERE id=? AND status='delivered'").bind(order.id),env.DB.prepare("DELETE FROM service_order_drafts WHERE telegram_id=?").bind(id)]);const buyer=await env.DB.prepare("SELECT username FROM users WHERE telegram_id=?").bind(order.buyer_id).first();const seller=await env.DB.prepare("SELECT username FROM users WHERE telegram_id=?").bind(order.seller_id).first();const caption="⚠️ СПОР ПО ЗАКАЗУ #"+order.id+"\nТовар: "+order.title+"\nСумма: "+Number(order.amount).toFixed(2)+" ₽\nПокупатель: "+(buyer?.username?"@"+buyer.username:order.buyer_id)+"\nПродавец: "+(seller?.username?"@"+seller.username:order.seller_id)+"\n\nПричина отказа: "+reason+"\n\nВыберите решение. Деньги остаются удержанными.";const markup={inline_keyboard:[[{text:"💸 Зачислить продавцу",callback_data:"service:owner_release:"+order.id}],[{text:"↩️ Вернуть покупателю",callback_data:"service:owner_refund:"+order.id}]]};if(order.seller_proof_file_id)await tg(env,"sendPhoto",{chat_id:OWNER_ID,photo:order.seller_proof_file_id,caption:caption.slice(0,1000),reply_markup:markup});else await send(env,OWNER_ID,caption,markup);await send(env,chatId,"✅ Жалоба передана владельцу. Деньги остаются удержанными до решения.");return true;}
async function handleServiceWorkflowCallback(env,query,id){const parts=String(query.data||"").split(":"),action=parts[1],orderId=Number(parts[2]||0),chatId=query.message?.chat?.id;if(!Number.isSafeInteger(orderId)||orderId<1){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Некорректный номер заказа.",show_alert:true});return true;}if(action==="seller_done"){const order=await env.DB.prepare("SELECT o.id,o.seller_id,e.state,p.product_type FROM orders o JOIN products p ON p.id=o.product_id JOIN service_order_escrow e ON e.order_id=o.id WHERE o.id=?").bind(orderId).first();if(!order||Number(order.seller_id)!==Number(id)||order.product_type!=="service_task"||order.state!=="awaiting_seller"){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Заказ не найден или уже отправлен покупателю.",show_alert:true});return true;}await env.DB.prepare("INSERT INTO service_order_drafts(telegram_id,order_id,action) VALUES(?,?,'seller_proof') ON CONFLICT(telegram_id) DO UPDATE SET order_id=excluded.order_id,action=excluded.action,created_at=CURRENT_TIMESTAMP").bind(id,orderId).run();await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Отправьте скриншот результата."});await send(env,chatId,"📸 Отправьте скриншот результата по заказу #"+orderId+" одним сообщением. Не прикладывайте пароли, коды входа или документы.");return true;}if(action==="buyer_confirm"||action==="buyer_dispute"){const order=await env.DB.prepare("SELECT o.id,o.buyer_id,o.amount,p.title,e.state FROM orders o JOIN products p ON p.id=o.product_id JOIN service_order_escrow e ON e.order_id=o.id WHERE o.id=?").bind(orderId).first();if(!order||Number(order.buyer_id)!==Number(id)||order.state!=="awaiting_buyer"){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Заказ уже обработан или недоступен.",show_alert:true});return true;}if(action==="buyer_dispute"){await env.DB.prepare("INSERT INTO service_order_drafts(telegram_id,order_id,action) VALUES(?,?,'buyer_dispute') ON CONFLICT(telegram_id) DO UPDATE SET order_id=excluded.order_id,action=excluded.action,created_at=CURRENT_TIMESTAMP").bind(id,orderId).run();await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Укажите причину отказа."});await send(env,chatId,"⚠️ Напишите причину отказа по заказу #"+orderId+". Деньги пока удерживаются.");return true;}const results=await env.DB.batch([env.DB.prepare("UPDATE service_order_escrow SET state='released',decided_by=?,decided_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE order_id=? AND state='awaiting_buyer'").bind(Number(id),orderId),env.DB.prepare("UPDATE users SET seller_balance=seller_balance+(SELECT seller_amount FROM service_order_escrow WHERE order_id=? AND state='released'),updated_at=CURRENT_TIMESTAMP WHERE telegram_id=(SELECT seller_id FROM orders WHERE id=?) AND changes()=1").bind(orderId,orderId),env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT seller_id,seller_amount,'sale','service_order_'||order_id||'_seller','Выплата за выполненную услугу #'||order_id FROM service_order_escrow JOIN orders ON orders.id=service_order_escrow.order_id WHERE service_order_escrow.order_id=? AND service_order_escrow.state='released' AND changes()=1").bind(orderId),env.DB.prepare("INSERT INTO shop_wallet(id,balance,updated_at) SELECT 1,commission,CURRENT_TIMESTAMP FROM service_order_escrow WHERE order_id=? AND state='released' AND changes()=1 ON CONFLICT(id) DO UPDATE SET balance=shop_wallet.balance+excluded.balance,updated_at=CURRENT_TIMESTAMP").bind(orderId),env.DB.prepare("INSERT INTO shop_ledger(amount,kind,reference,description) SELECT commission,'commission','service_order_'||order_id||'_fee','Комиссия 3% по заказу #'||order_id FROM service_order_escrow WHERE order_id=? AND state='released' AND changes()=1").bind(orderId),env.DB.prepare("UPDATE orders SET status='completed' WHERE id=? AND changes()=1").bind(orderId)]);if(!Number(results?.[0]?.meta?.changes||0)){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Заказ уже обработан.",show_alert:true});return true;}const done=await env.DB.prepare("SELECT buyer_id,seller_id,amount,seller_amount FROM orders JOIN service_order_escrow ON service_order_escrow.order_id=orders.id WHERE orders.id=?").bind(orderId).first();await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Выполнение подтверждено."});await send(env,done.seller_id,"✅ Покупатель подтвердил выполнение заказа #"+orderId+". На баланс продавца зачислено "+Number(done.seller_amount).toFixed(2)+" ₽.");await send(env,done.buyer_id,"✅ Заказ #"+orderId+" завершён. Спасибо за покупку!");if(chatId&&query.message?.message_id)await tg(env,"editMessageReplyMarkup",{chat_id:chatId,message_id:query.message.message_id,reply_markup:{inline_keyboard:[]}}).catch(()=>{});return true;}if(action==="owner_release"||action==="owner_refund"){if(String(id)!==OWNER_ID){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Решение доступно только владельцу.",show_alert:true});return true;}const target=action==="owner_release"?"released":"refunded";const results=action==="owner_release"?await env.DB.batch([env.DB.prepare("UPDATE service_order_escrow SET state='released',decided_by=?,decided_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE order_id=? AND state='disputed'").bind(Number(id),orderId),env.DB.prepare("UPDATE users SET seller_balance=seller_balance+(SELECT seller_amount FROM service_order_escrow WHERE order_id=? AND state='released'),updated_at=CURRENT_TIMESTAMP WHERE telegram_id=(SELECT seller_id FROM orders WHERE id=?) AND changes()=1").bind(orderId,orderId),env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT seller_id,seller_amount,'sale','service_order_'||order_id||'_seller','Выплата по решению владельца: заказ #'||order_id FROM service_order_escrow JOIN orders ON orders.id=service_order_escrow.order_id WHERE service_order_escrow.order_id=? AND service_order_escrow.state='released' AND changes()=1").bind(orderId),env.DB.prepare("INSERT INTO shop_wallet(id,balance,updated_at) SELECT 1,commission,CURRENT_TIMESTAMP FROM service_order_escrow WHERE order_id=? AND state='released' AND changes()=1 ON CONFLICT(id) DO UPDATE SET balance=shop_wallet.balance+excluded.balance,updated_at=CURRENT_TIMESTAMP").bind(orderId),env.DB.prepare("INSERT INTO shop_ledger(amount,kind,reference,description) SELECT commission,'commission','service_order_'||order_id||'_fee','Комиссия 3% по заказу #'||order_id FROM service_order_escrow WHERE order_id=? AND state='released' AND changes()=1").bind(orderId),env.DB.prepare("UPDATE orders SET status='completed' WHERE id=? AND changes()=1").bind(orderId)]):await env.DB.batch([env.DB.prepare("UPDATE service_order_escrow SET state='refunded',decided_by=?,decided_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE order_id=? AND state='disputed'").bind(Number(id),orderId),env.DB.prepare("UPDATE users SET balance=balance+(SELECT amount FROM service_order_escrow WHERE order_id=? AND state='refunded'),updated_at=CURRENT_TIMESTAMP WHERE telegram_id=(SELECT buyer_id FROM orders WHERE id=?) AND changes()=1").bind(orderId,orderId),env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT buyer_id,amount,'refund','service_order_'||order_id||'_buyer_refund','Возврат по решению владельца: заказ #'||order_id FROM service_order_escrow JOIN orders ON orders.id=service_order_escrow.order_id WHERE service_order_escrow.order_id=? AND service_order_escrow.state='refunded' AND changes()=1").bind(orderId),env.DB.prepare("UPDATE orders SET status='refunded' WHERE id=? AND changes()=1").bind(orderId)]);if(!Number(results?.[0]?.meta?.changes||0)){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Спор уже обработан.",show_alert:true});return true;}const done=await env.DB.prepare("SELECT buyer_id,seller_id,amount,seller_amount FROM orders JOIN service_order_escrow ON service_order_escrow.order_id=orders.id WHERE orders.id=?").bind(orderId).first();await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:target==="released"?"Средства зачислены продавцу.":"Средства возвращены покупателю."});await send(env,done.buyer_id,target==="released"?"Решение владельца по заказу #"+orderId+": жалоба отклонена. Средства зачислены продавцу.":"Решение владельца по заказу #"+orderId+": жалоба подтверждена. На баланс возвращено "+Number(done.amount).toFixed(2)+" ₽.");await send(env,done.seller_id,target==="released"?"Решение владельца: жалоба по заказу #"+orderId+" отклонена. На баланс зачислено "+Number(done.seller_amount).toFixed(2)+" ₽.":"Решение владельца: жалоба по заказу #"+orderId+" подтверждена. Средства возвращены покупателю.");if(chatId&&query.message?.message_id)await tg(env,"editMessageReplyMarkup",{chat_id:chatId,message_id:query.message.message_id,reply_markup:{inline_keyboard:[]}}).catch(()=>{});return true;}return false;}

async function recordReferralReward(env,orderId,buyerId){
 const referral=await env.DB.prepare("SELECT referrer_id FROM referrals WHERE referred_id=? AND referrer_id<>?").bind(buyerId,buyerId).first();
 if(!referral)return;
 const order=await env.DB.prepare("SELECT amount,commission FROM orders WHERE id=? AND buyer_id=? AND status NOT IN ('refunded','cancelled')").bind(orderId,buyerId).first();
 if(!order)return;
 const commission=Math.max(0,Number(order.commission||0)),reward=Math.round(commission*0.25*100)/100;
 if(reward<0.01)return;
 await env.DB.prepare("INSERT OR IGNORE INTO referral_rewards(referrer_id,referred_id,order_id,order_amount,shop_commission,reward_amount,status,available_at) VALUES(?,?,?,?,?,?,'pending',datetime('now','+7 days'))").bind(referral.referrer_id,buyerId,orderId,Number(order.amount||0),commission,reward).run();
}

async function releaseMatureReferralRewards(env,referrerId=null){
 await env.DB.prepare("UPDATE referral_rewards SET status='void' WHERE status='pending' AND (? IS NULL OR referrer_id=?) AND EXISTS(SELECT 1 FROM orders o WHERE o.id=referral_rewards.order_id AND o.status IN ('refunded','cancelled'))").bind(referrerId,referrerId).run();
 const due=await env.DB.prepare("SELECT id,referrer_id,order_id FROM referral_rewards WHERE status='pending' AND available_at<=CURRENT_TIMESTAMP AND (? IS NULL OR referrer_id=?) AND EXISTS(SELECT 1 FROM orders o WHERE o.id=referral_rewards.order_id AND o.status NOT IN ('refunded','cancelled') AND NOT EXISTS(SELECT 1 FROM service_order_escrow e WHERE e.order_id=o.id AND e.state<>'released')) ORDER BY id ASC LIMIT 250").bind(referrerId,referrerId).all();
 for(const reward of due.results||[]){
  await env.DB.batch([
   env.DB.prepare("UPDATE referral_rewards SET status='paid',paid_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending' AND available_at<=CURRENT_TIMESTAMP AND EXISTS(SELECT 1 FROM orders o WHERE o.id=referral_rewards.order_id AND o.status NOT IN ('refunded','cancelled') AND NOT EXISTS(SELECT 1 FROM service_order_escrow e WHERE e.order_id=o.id AND e.state<>'released'))").bind(reward.id),
   env.DB.prepare("UPDATE users SET balance=balance+(SELECT reward_amount FROM referral_rewards WHERE id=? AND status='paid') WHERE telegram_id=? AND changes()=1").bind(reward.id,reward.referrer_id),
   env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT ?,reward_amount,'referral_reward','referral_reward_'||id,'Реферальное вознаграждение за заказ #'||order_id FROM referral_rewards WHERE id=? AND status='paid' AND changes()=1 ON CONFLICT(reference) DO NOTHING").bind(reward.referrer_id,reward.id)
  ]);
 }
 return (due.results||[]).length;
}

async function handleMessage(env, message) {
  if (!message.from || !message.chat) return;
  const firstStart = await env.DB.prepare("SELECT bot_started_at FROM users WHERE telegram_id=?").bind(Number(message.from.id)).first();
  const id = await upsertUser(env, message.from);
  const chatId = message.chat.id;
  const startPayload = String(message.text || "").trim().split(/\s+/)[1] || "";
  if (/^ref_[A-F0-9]{12}$/i.test(startPayload) && !firstStart?.bot_started_at) {
    const referralCode = startPayload.slice(4).toUpperCase();
    const referrer = await env.DB.prepare("SELECT user_id FROM referral_codes WHERE code=?").bind(referralCode).first();
    if (referrer && Number(referrer.user_id) !== Number(id)) {
      await env.DB.prepare("INSERT OR IGNORE INTO referrals(referrer_id,referred_id) SELECT ?,? WHERE ?<>? AND NOT EXISTS(SELECT 1 FROM orders WHERE buyer_id=?)").bind(referrer.user_id,id,referrer.user_id,id,id).run();
    }
  }
  if (message.successful_payment) {
    const paid = message.successful_payment;
    const paymentId = Number(paid.invoice_payload);
    const result = await applyProviderPayment(env, "telegram_stars", paid.telegram_payment_charge_id, paid.total_amount, paid.currency, "paid", paid, paymentId);
    if (!result.found || result.mismatch) {
      await send(env, OWNER_ID, "⚠️ Не удалось автоматически сверить оплату Telegram Stars. Payment ID: " + paymentId + ". Проверьте платёж вручную.");
      await send(env, chatId, "Оплата получена Telegram, но автоматическая сверка не завершилась. Не оплачивайте повторно. Обратитесь в поддержку.");
      return;
    }
    await send(env, chatId, result.credited ? "✅ Оплата Telegram Stars подтверждена. На баланс зачислено " + Number(paid.total_amount).toFixed(0) + " ₽." : "✅ Этот платёж уже был обработан. Повторного зачисления не было.", homeMarkup());
    return;
  }
  if(Array.isArray(message.photo)&&await handleServicePhoto(env,message,id,chatId))return;
  const text = String(message.text || "").trim();
  if(text&&!text.startsWith("/")&&await handleServiceIntakeText(env,message,id,chatId,text))return;
  if(text&&!text.startsWith("/")&&await handleServiceReasonText(env,message,id,chatId,text))return;
  const command = (text.split(/\s+/)[0] || "").split("@")[0].toLowerCase();

  if(command==="/service_done"){const orderId=Number(text.split(/\s+/)[1]||0);if(!Number.isSafeInteger(orderId)||orderId<1){await send(env,chatId,"Формат: /service_done НОМЕР_ЗАКАЗА");return;}const order=await env.DB.prepare("SELECT o.id,o.seller_id,e.state,p.product_type FROM orders o JOIN products p ON p.id=o.product_id JOIN service_order_escrow e ON e.order_id=o.id WHERE o.id=?").bind(orderId).first();if(!order||Number(order.seller_id)!==Number(id)||order.product_type!=="service_task"||order.state!=="awaiting_seller"){await send(env,chatId,"Заказ не найден, не принадлежит вам или уже отправлен на проверку.");return;}await env.DB.prepare("INSERT INTO service_order_drafts(telegram_id,order_id,action) VALUES(?,?,'seller_proof') ON CONFLICT(telegram_id) DO UPDATE SET order_id=excluded.order_id,action=excluded.action,created_at=CURRENT_TIMESTAMP").bind(id,orderId).run();await send(env,chatId,"📸 Теперь отправьте одним сообщением скриншот результата по заказу #"+orderId+". Не прикладывайте пароли, коды входа или документы.");return;}
  if(command==="/staffkey"){
   if(String(id)!==OWNER_ID){await send(env,chatId,"⛔ Команда доступна только владельцу.");return;}
   const role=String(text.split(/\s+/)[1]||"").toLowerCase();
   if(!["admin","seller","support"].includes(role)){await send(env,chatId,"Использование: /staffkey admin, /staffkey seller или /staffkey support");return;}
   const bytes=crypto.getRandomValues(new Uint8Array(9)),key="WTS-"+role.toUpperCase()+"-"+[...bytes].map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase(),hash=siteHex(await siteSha(key));
   await env.DB.prepare("INSERT INTO activation_keys(key_hash,role,created_by) VALUES(?,?,?)").bind(hash,role,Number(OWNER_ID)).run();
   await send(env,chatId,"🔐 НОВЫЙ ОДНОРАЗОВЫЙ КЛЮЧ СОТРУДНИКА\n\nРоль: "+role+"\nКлюч: "+key+"\n\nИспользуйте его в форме регистрации панели. После отправки заявки ключ будет зарезервирован, а после одобрения станет использованным.");
   return;
  }
  if(command==="/cancel"){await deleteBotSetting(env,"broadcast_mode_"+id);await deleteBotSetting(env,"broadcast_draft_"+id);await send(env,chatId,"Черновик отменён.");return;}
  if(["/promocreate","/promos"].includes(command)){if(await handlePromoAdminCommand(env,chatId,id,command,text))return;}
  if(command==="/report"||command==="/salesreport"||command==="/reportyesterday"){
   const actor=await env.DB.prepare("SELECT role FROM users WHERE telegram_id=?").bind(id).first();
   if(!["owner","admin","support"].includes(actor?.role)){await send(env,chatId,"⛔ Отчёты доступны владельцу, администраторам и поддержке.");return;}
   await buildSalesReport(env,chatId,command==="/reportyesterday"?1:0);return;
  }
  if(command==="/setreportgroup"){
   const actor=await env.DB.prepare("SELECT role FROM users WHERE telegram_id=?").bind(id).first();
   if(!["owner","admin"].includes(actor?.role)){await send(env,chatId,"⛔ Назначить группу отчётов может только владелец или администратор.");return;}
   if(!["group","supergroup"].includes(message.chat.type)){await send(env,chatId,"Добавьте бота в нужную группу и выполните /setreportgroup прямо в ней.");return;}
   await putBotSetting(env,"report_group_id",String(chatId));await putBotSetting(env,"report_group_title",String(message.chat.title||"Группа отчётов"));
   await send(env,chatId,"✅ Эта группа назначена для ежедневных отчётов. Проверьте, что у бота есть право отправлять сообщения.");return;
  }
  if(command==="/broadcast"||command==="/discount"){await startBroadcastDraft(env,chatId,id,command==="/broadcast"?"broadcast":"discount");return;}
  if(command==="/clearwelcome"||command==="/setemojis"||command==="/clearemojis"||command==="/setwelcome"){
   if(String(id)!==OWNER_ID){await send(env,chatId,"⛔ Настройки приветствия доступны только владельцу.");return;}
   if(command==="/clearwelcome"){await deleteBotSetting(env,"welcome_sticker_id");await send(env,chatId,"✅ Приветственный стикер удалён. Текст приветствия сохранён.");return;}
   if(command==="/clearemojis"){await deleteBotSetting(env,"welcome_emojis");await send(env,chatId,"✅ Сохранённые Premium Emoji очищены.");return;}
   if(command==="/setemojis"){
    const src=message.reply_to_message,emojiText=String(src?.text||src?.caption||"");
    const entities=src?.entities||src?.caption_entities||[];
    if(!emojiText||!entities.some(e=>e.type==="custom_emoji")){await send(env,chatId,"Ответьте командой /setemojis на сообщение, в котором есть Premium Emoji. Я сохраню его текст и оформление для приветствия.");return;}
    await putBotSetting(env,"welcome_emojis",JSON.stringify({text:emojiText,entities}));await send(env,chatId,"✅ Premium Emoji сохранены. Они будут показываться в приветствии бота.");return;
   }
   if(command==="/setwelcome"){
    const sticker=message.reply_to_message?.sticker?.file_id;
    if(!sticker){await send(env,chatId,"Ответьте командой /setwelcome на отправленный боту стикер.");return;}
    await putBotSetting(env,"welcome_sticker_id",sticker);await send(env,chatId,"✅ Приветственный стикер сохранён.");return;
   }
  }
  if(text&&!text.startsWith("/")&&await captureBroadcastMessage(env,message,id,text))return;
  if(command==="/exportusers"){if(message.chat.type!=="private"||String(chatId)!==String(id)){await send(env,chatId,"⛔ Команду выгрузки можно использовать только в личном чате с ботом.");return;}await exportUsersCsv(env,chatId,id);return;}  if(command==="/reply"){const parts=text.split(/\s+/),ticketId=Number(parts[1]),answer=parts.slice(2).join(" ").trim();if(String(id)!==OWNER_ID){await send(env,chatId,"Эта команда доступна только владельцу магазина.");return;}if(!Number.isSafeInteger(ticketId)||ticketId<1||!answer){await send(env,chatId,"Формат: /reply НОМЕР_ОБРАЩЕНИЯ текст ответа");return;}const t=await env.DB.prepare("SELECT id,user_id FROM support_tickets WHERE id=?").bind(ticketId).first();if(!t){await send(env,chatId,"Обращение не найдено.");return;}await env.DB.prepare("INSERT INTO support_messages(ticket_id,sender_id,sender_role,body) VALUES(?,?,'owner',?)").bind(ticketId,id,answer.slice(0,4000)).run();await env.DB.prepare("UPDATE support_tickets SET status='human',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(ticketId).run();await send(env,t.user_id,"💬 Ответ поддержки по обращению #"+ticketId+":\n\n"+answer.slice(0,3900),homeMarkup());await send(env,chatId,"✅ Ответ отправлен и сохранён в Mini App.");return;}
  if(["/sellerapps","/sellerapprove","/sellerreject"].includes(command)){await handleSellerAdminCommand(env,chatId,id,command,text);return;}
  if(command==="/topup"){
   if(message.chat.type!=="private"){await send(env,chatId,"Откройте личный чат с @World_tg_shop_bot, чтобы безопасно пополнить баланс.");return;}
   if(!(await requireMembership(env,id,chatId)))return;
   const amount=text.split(/\s+/)[1];
   if(amount){await createBotStarsTopup(env,chatId,id,amount);return;}
   const view=await screen(env,"topup",id);await send(env,chatId,view.text,view.markup);return;
  }
  if(command==="/promo"){
    if(!(await requireMembership(env,id,chatId)))return;
    const code=text.split(/\s+/)[1]||"";
    if(!code){await send(env,chatId,"🎟 Чтобы активировать промокод, отправьте:\n/promo ВАШ_КОД\n\nОдин аккаунт может активировать один промокод за 24 часа.",homeMarkup());return;}
    const result=await redeemTopupPromo(env,id,code);
    await send(env,chatId,result.ok?"✅ "+result.message:"⚠️ "+result.error,homeMarkup());
    return;
  }
  if (["/start", "/shop", "/help", "/balance", "/profile", "/orders", "/support", "/apply"].includes(command)) {
    if (!(await requireMembership(env, id, chatId))) return;
    const startArg=command==="/start"?(text.split(/\s+/)[1]||""):"";
    if(command==="/start"&&/^web_[a-f0-9]{24}$/i.test(startArg)){
      const codeHash=siteHex(await siteSha(startArg.slice(4).toLowerCase()));
      const confirmed=await env.DB.prepare("UPDATE web_login_tokens SET telegram_id=?,confirmed_at=CURRENT_TIMESTAMP WHERE token_hash=? AND telegram_id IS NULL AND used_at IS NULL AND expires_at>CURRENT_TIMESTAMP RETURNING token_hash").bind(id,codeHash).first();
      if(!confirmed){await send(env,chatId,"Ссылка для входа устарела или уже использована. Вернитесь на сайт и создайте новую.");return;}
      await send(env,chatId,"✅ Вход на сайт WORLD TG SHOP подтверждён. Вернитесь в браузер, профиль откроется автоматически.",homeMarkup());
      return;
    }
    if(command==="/start"&&/^site_[a-f0-9]{24}$/i.test(startArg)){
      const codeHash=siteHex(await siteSha(startArg.slice(5).toLowerCase()));
      const linked=await env.DB.prepare("UPDATE telegram_bot_link_tokens SET used_at=CURRENT_TIMESTAMP WHERE token_hash=? AND telegram_id=? AND used_at IS NULL AND expires_at>CURRENT_TIMESTAMP RETURNING telegram_id").bind(codeHash,id).first();
      if(!linked){await send(env,chatId,"Ссылка устарела или уже использована. Вернитесь на сайт и создайте новую.");return;}
      await send(env,chatId,"✅ Telegram успешно подключён к вашему профилю WORLD TG SHOP. Теперь можно получать уведомления о заказах.",homeMarkup());return;
    }
    if(command==="/apply"||(command==="/start"&&/^apply$/i.test(text.split(/\s+/)[1]||""))){await createSellerApplicationLink(env,id,chatId);return;}
    if (command === "/start" || command === "/shop") {
      try {
        await tg(env, "setChatMenuButton", { chat_id: chatId, menu_button: { type: "web_app", text: "Магазин", web_app: { url: APP_URL } } });
        await tg(env, "setMyCommands", { scope: { type: "chat", chat_id: chatId }, commands: [
          { command: "start", description: "Главное меню WORLD TG SHOP" },
          { command: "shop", description: "Открыть магазин" },
          { command: "profile", description: "Профиль и оба баланса" },
          { command: "balance", description: "Проверить баланс" },
    { command: "topup", description: "Пополнить баланс через Telegram Stars" },
          { command: "orders", description: "Мои заказы" },
          { command: "help", description: "Помощь" },
          { command: "support", description: "Поддержка" },
          { command: "apply", description: "Заявка продавца" },
          { command: "promo", description: "Активировать промокод" },
    { command: "service_done", description: "Отправить результат услуги и скриншот" }
        ] });
      } catch (menuError) {
        console.warn("telegram_miniapp_menu_refresh_failed", String(menuError?.message || menuError));
      }
      const first = String(message.from.first_name || "").slice(0, 60);
      const setting = await env.DB.prepare("SELECT setting_value FROM bot_settings WHERE setting_key='welcome_text'").first();
      const greeting = setting?.setting_value ? setting.setting_value.replace(/\{name\}/g, first || "друг") :
        "✨ WORLD TG SHOP\n\n" + (first ? "Привет, " + first + "! " : "Добро пожаловать! ") +
        "Твой цифровой магазин прямо в Telegram.\n\n🛍 Выбирай товары, следи за заказами и управляй балансом в одном месте.\n⚡ Новинки и специальные предложения появляются в каталоге.\n\nВыбери нужный раздел ниже:";
      const welcomeSticker=await botSetting(env,"welcome_sticker_id");
      if(welcomeSticker)await tg(env,"sendSticker",{chat_id:chatId,sticker:welcomeSticker}).catch(()=>{});
      const savedEmojis=await botSetting(env,"welcome_emojis");
      if(savedEmojis){try{const saved=JSON.parse(savedEmojis);if(saved.text)await sendEntities(env,chatId,saved.text,saved.entities||[]);}catch(e){console.warn("welcome_emojis_invalid",String(e?.message||e));}}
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
    const ticket = await env.DB.prepare("SELECT id FROM support_tickets WHERE user_id=? AND status IN ('ai','active','open','human') ORDER BY created_at DESC LIMIT 1").bind(id).first();
    let ticketId = ticket?.id;
    if (!ticketId) { const created = await env.DB.prepare("INSERT INTO support_tickets(user_id,source,status,subject) VALUES(?,'bot','human','Обращение в поддержку') RETURNING id").bind(id).first(); ticketId = created?.id; }
    if (ticketId) { await env.DB.prepare("INSERT INTO support_messages(ticket_id,sender_id,sender_role,body) VALUES(?,?,'user',?)").bind(ticketId,id,text.slice(0,4000)).run(); await env.DB.prepare("UPDATE support_tickets SET status='human',updated_at=CURRENT_TIMESTAMP,owner_notified_at=NULL WHERE id=?").bind(ticketId).run(); const u=await env.DB.prepare("SELECT username FROM users WHERE telegram_id=?").bind(id).first(); try { await send(env,OWNER_ID,"📩 Новое сообщение в поддержке WORLD TG SHOP\nОбращение #"+ticketId+"\nПользователь: "+(u?.username?'@'+u.username:id)+" (ID "+id+")\n\n"+text.slice(0,3000)+"\n\nОтвет: /reply "+ticketId+" текст ответа"); await env.DB.prepare("UPDATE support_tickets SET owner_notified_at=CURRENT_TIMESTAMP WHERE id=?").bind(ticketId).run(); } catch(notifyError) { console.error("support_owner_notify_failed",String(notifyError?.message||notifyError)); } }
    await send(env,chatId,"✅ Сообщение передано владельцу. Ответ придёт сюда и появится в поддержке Mini App.",homeMarkup());
  }
}
async function handleStaffRegistrationCallback(env,query,id){
 const chatId=query.message?.chat?.id;
 if(String(id)!==OWNER_ID){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Только владелец может принимать это решение.",show_alert:true});return;}
 const parts=String(query.data||"").split(":");
 const action=parts[1],requestId=Number(parts[2]||0);
 if(!["approve","reject"].includes(action)||!Number.isSafeInteger(requestId)||requestId<1){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Некорректная заявка.",show_alert:true});return;}
 const r=await env.DB.prepare("SELECT r.id,r.staff_account_id,r.activation_key_hash,r.role,a.email,a.telegram_username FROM staff_registration_requests r JOIN staff_accounts a ON a.id=r.staff_account_id WHERE r.id=? AND r.status='pending'").bind(requestId).first();
 if(!r){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Заявка уже обработана или не найдена.",show_alert:true});return;}
 if(action==="reject"){
  const result=await env.DB.batch([
   env.DB.prepare("UPDATE staff_registration_requests SET status='rejected',decided_at=CURRENT_TIMESTAMP,decided_by=? WHERE id=? AND status='pending'").bind(Number(OWNER_ID),requestId),
   env.DB.prepare("UPDATE staff_accounts SET status='rejected',rejected_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'").bind(r.staff_account_id)
  ]);
  if(!Number(result?.[0]?.meta?.changes||0)||!Number(result?.[1]?.meta?.changes||0)){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Не удалось отклонить заявку.",show_alert:true});return;}
  await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Заявка отклонена."});
  await tg(env,"editMessageText",{chat_id:chatId,message_id:query.message.message_id,text:"❌ ЗАЯВКА СОТРУДНИКА ОТКЛОНЕНА\n\n"+r.telegram_username+" · "+r.email+"\nРоль: "+r.role+"\nНомер: #"+requestId,disable_web_page_preview:true});
  return;
 }
 const result=await env.DB.batch([
  env.DB.prepare("UPDATE staff_registration_requests SET status='approved',decided_at=CURRENT_TIMESTAMP,decided_by=? WHERE id=? AND status='pending' AND EXISTS(SELECT 1 FROM activation_keys WHERE key_hash=? AND used_by IS NULL AND used_at IS NULL)").bind(Number(OWNER_ID),requestId,r.activation_key_hash),
  env.DB.prepare("UPDATE activation_keys SET used_at=CURRENT_TIMESTAMP WHERE key_hash=? AND used_by IS NULL AND used_at IS NULL AND EXISTS(SELECT 1 FROM staff_registration_requests WHERE id=? AND status='approved')").bind(r.activation_key_hash,requestId),
  env.DB.prepare("UPDATE staff_accounts SET status='active',approved_at=CURRENT_TIMESTAMP,approved_by=? WHERE id=? AND status='pending' AND EXISTS(SELECT 1 FROM staff_registration_requests WHERE id=? AND status='approved') AND EXISTS(SELECT 1 FROM activation_keys WHERE key_hash=? AND used_by IS NULL AND used_at IS NOT NULL)").bind(Number(OWNER_ID),r.staff_account_id,requestId,r.activation_key_hash)
 ]);
 if(!Number(result?.[0]?.meta?.changes||0)||!Number(result?.[1]?.meta?.changes||0)||!Number(result?.[2]?.meta?.changes||0)){
  await env.DB.prepare("UPDATE staff_registration_requests SET status='pending',decided_at=NULL,decided_by=NULL WHERE id=? AND status='approved' AND NOT EXISTS(SELECT 1 FROM staff_accounts WHERE id=? AND status='active')").bind(requestId,r.staff_account_id).run();
  await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Ключ уже использован или не удалось активировать аккаунт.",show_alert:true});return;
 }
 await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Аккаунт активирован."});
 await tg(env,"editMessageText",{chat_id:chatId,message_id:query.message.message_id,text:"✅ АККАУНТ СОТРУДНИКА АКТИВИРОВАН\n\n"+r.telegram_username+" · "+r.email+"\nРоль: "+r.role+"\nНомер: #"+requestId+"\n\nВладелец может самостоятельно написать пользователю в Telegram.",disable_web_page_preview:true});
}
async function handleCallback(env, query) {
  const id = await upsertUser(env, query.from);
  const chatId = query.message?.chat?.id;
  const action = String(query.data || "").replace(/^bot:/, "");
  if (!chatId) return;
  if(String(query.data||"").startsWith("staffreg:")){await handleStaffRegistrationCallback(env,query,id);return;}
  if(String(query.data||"").startsWith("service:")){if(await handleServiceWorkflowCallback(env,query,id))return;}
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
  if(String(query.data||"").startsWith("bc:")){await handleBroadcastCallback(env,query,id);return;}
  if (!(await requireMembership(env, id, chatId))) {
    await tg(env, "answerCallbackQuery", { callback_query_id: query.id, text: "Сначала подпишитесь на канал.", show_alert: true });
    return;
  }
  if(action==="apply"){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Готовим персональную ссылку…"});await createSellerApplicationLink(env,id,chatId);return;}
  if(action.startsWith("topup:crystalpay:")){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Создаём счёт Crystal Pay…"});await createBotCrystalPayTopup(env,chatId,id,action.slice("topup:crystalpay:".length));return;}
  if(action.startsWith("topup:")){await tg(env,"answerCallbackQuery",{callback_query_id:query.id,text:"Создаём счёт Telegram Stars…"});await createBotStarsTopup(env,chatId,id,action.slice(6));return;}
  const allowed = ["home", "profile", "balance", "catalog", "topup", "promo", "history", "help", "support", "orders", "unavailable"];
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
  const hookUrl = "https://world-tg-bot.worldtgshop.workers.dev/webhooks/telegram";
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
    { command: "topup", description: "Пополнить баланс через Telegram Stars" },
    { command: "orders", description: "Мои заказы" },
    { command: "help", description: "Помощь" },
    { command: "support", description: "Поддержка" }, { command: "apply", description: "Заявка продавца" }, { command: "promo", description: "Активировать промокод" },
    { command: "service_done", description: "Отправить результат услуги и скриншот" }
  ] });
  return json({ ok: true, webhook: hookUrl });
}

const siteEnc=new TextEncoder(),siteHex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
async function siteSha(v){return crypto.subtle.digest("SHA-256",siteEnc.encode(String(v)));}
async function verifyWebsiteTurnstile(request,env){
 const secret=String(env.TURNSTILE_SECRET_KEY||"").trim();if(!secret)return {ok:true,configured:false};
 const token=String(request.headers.get("x-turnstile-token")||"").trim();if(!token||token.length>2048)return {ok:false,configured:true};
 const params=new URLSearchParams({secret,response:token});const ip=request.headers.get("CF-Connecting-IP");if(ip)params.set("remoteip",ip);
 let result;try{const r=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:params});if(!r.ok)return {ok:false,configured:true};result=await r.json();}catch{return {ok:false,configured:true};}
 const forwarded=String(request.headers.get("x-forwarded-host")||"world-tg-site.worldtgshop.workers.dev").split(":")[0].toLowerCase();const hostname=String(result.hostname||"").toLowerCase();
 if(!result.success||(result.action&&result.action!=="website_login")||(hostname&&hostname!==forwarded))return {ok:false,configured:true};return {ok:true,configured:true};
}
async function validMiniAppUser(request,env){
 const raw=request.headers.get("x-telegram-init-data")||"";
 if(!raw||!env.BOT_TOKEN)return null;
 const params=new URLSearchParams(raw),hash=String(params.get("hash")||"").toLowerCase(),authDate=Number(params.get("auth_date")||0);
 if(!/^[a-f0-9]{64}$/.test(hash)||!Number.isSafeInteger(authDate)||authDate<=0||Date.now()/1000-authDate>86400||authDate>Date.now()/1000+60)return null;
 const pairs=[...params.entries()].filter(([k])=>k!=="hash").sort((a,b)=>a[0].localeCompare(b[0]));
 const check=pairs.map(([k,v])=>k+"="+v).join(String.fromCharCode(10));
 const root=await crypto.subtle.importKey("raw",siteEnc.encode("WebAppData"),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const secret=await crypto.subtle.sign("HMAC",root,siteEnc.encode(env.BOT_TOKEN));
 const key=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const expected=siteHex(await crypto.subtle.sign("HMAC",key,siteEnc.encode(check)));
 let diff=0;for(let i=0;i<64;i++)diff|=expected.charCodeAt(i)^hash.charCodeAt(i);if(diff!==0)return null;
 let data;try{data=JSON.parse(params.get("user")||"null")}catch{return null;}
 const id=Number(data?.id);if(!Number.isSafeInteger(id)||id<=0)return null;
 const username=String(data.username||"").slice(0,64)||null;
 const name=[data.first_name,data.last_name].filter(Boolean).join(" ").slice(0,100)||username||"Пользователь";
 const avatar=String(data.photo_url||"").slice(0,1000)||null;
 await env.DB.prepare("INSERT INTO users(telegram_id,username,role,display_name,avatar_url) VALUES(?,?,?,?,?) ON CONFLICT(telegram_id) DO UPDATE SET username=COALESCE(excluded.username,users.username),display_name=COALESCE(excluded.display_name,users.display_name),avatar_url=COALESCE(excluded.avatar_url,users.avatar_url),role=CASE WHEN users.telegram_id=? THEN 'owner' ELSE users.role END,updated_at=CURRENT_TIMESTAMP").bind(id,username,id===8127900151?"owner":"user",name,avatar,8127900151).run();
 return await env.DB.prepare("SELECT telegram_id,username,role,balance,seller_balance,is_banned,banned_until,banned_reason,display_name,avatar_url,CASE WHEN bot_started_at IS NOT NULL THEN 1 ELSE 0 END AS bot_started FROM users WHERE telegram_id=?").bind(id).first();
}

async function vpnSignature(secret, raw) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(secret)), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  return [...bytes].map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function ensureVpnSubscriptionDelivery(env, orderId) {
  const current = await env.DB.prepare("SELECT v.order_id,v.region,v.term_code,v.amount_rub,v.status,v.subscription_url,v.expires_at,v.attempts,o.buyer_id FROM vpn_subscription_deliveries v JOIN orders o ON o.id=v.order_id WHERE v.order_id=?").bind(orderId).first();
  if (!current) throw new Error("VPN-заказ не найден.");
  if (current.status === "delivered" && current.subscription_url) return {type:"vpn_subscription",region:current.region,term_code:current.term_code,subscription_url:current.subscription_url,expires_at:Number(current.expires_at)};
  const claim = await env.DB.prepare("UPDATE vpn_subscription_deliveries SET status='processing',attempts=attempts+1,updated_at=CURRENT_TIMESTAMP WHERE order_id=? AND (status IN ('pending','failed') OR (status='processing' AND updated_at<=datetime('now','-3 minutes'))) RETURNING region,term_code,amount_rub").bind(orderId).first();
  if (!claim) throw new Error("VPN-доступ ещё создаётся. Откройте заказ через минуту.");
  try {
    if (!env.WORLD_SHOP_WEBHOOK_SECRET) throw new Error("VPN-интеграция не настроена.");
    const payload = JSON.stringify({order_id:String(orderId),telegram_id:String(current.buyer_id),region:claim.region,term_code:claim.term_code,payment_status:"paid",amount_rub:Number(claim.amount_rub)});
    const signature = await vpnSignature(env.WORLD_SHOP_WEBHOOK_SECRET, payload);
    const response = await fetch("https://world-vpn-render.onrender.com/api/shop/activate", {method:"POST",headers:{"content-type":"application/json","x-world-shop-signature":"sha256="+signature},body:payload,signal:AbortSignal.timeout(30000)});
    const responseText = await response.text();
    let result = {};
    try { result = responseText ? JSON.parse(responseText) : {}; } catch { result = { raw_response: responseText.slice(0,500) }; }
    if (!response.ok) throw new Error("vpn_http_" + response.status + ": " + String(result.error || result.message || result.raw_response || "empty_response").slice(0,300));
    if (typeof result.subscription_url !== "string" || !result.subscription_url.startsWith("https://") || !Number(result.expires_at)) throw new Error("vpn_invalid_response: " + JSON.stringify(result).slice(0,300));
    const expiresAt = Number(result.expires_at);
    await env.DB.batch([
      env.DB.prepare("UPDATE vpn_subscription_deliveries SET status='delivered',subscription_url=?,expires_at=?,last_error=NULL,updated_at=CURRENT_TIMESTAMP WHERE order_id=?").bind(result.subscription_url,expiresAt,orderId),
      env.DB.prepare("UPDATE orders SET status='delivered' WHERE id=? AND status='paid'").bind(orderId)
    ]);
    return {type:"vpn_subscription",region:claim.region,term_code:claim.term_code,subscription_url:result.subscription_url,expires_at:expiresAt};
  } catch (error) {
    await env.DB.prepare("UPDATE vpn_subscription_deliveries SET status='failed',last_error=?,updated_at=CURRENT_TIMESTAMP WHERE order_id=? AND status='processing'").bind(String(error?.message||"provisioning_failed").slice(0,500),orderId).run().catch(()=>{});
    throw error;
  }
}

async function siteApi(request,env){
 const url=new URL(request.url),path=url.pathname,reply=(d,s=200,h={})=>new Response(JSON.stringify(d),{status:s,headers:{"content-type":"application/json; charset=utf-8",...h}}),body=async()=>{try{return await request.json()}catch{return {}}};
 const cookie=(request.headers.get("cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("wts_session="))?.slice(12)||"",sessionHash=cookie?siteHex(await siteSha(cookie)):"";
 let user=await validMiniAppUser(request,env);if(!user&&sessionHash)user=await env.DB.prepare("SELECT u.telegram_id,u.username,u.role,u.balance,u.seller_balance,u.is_banned,u.banned_until,u.banned_reason,u.display_name,u.avatar_url,CASE WHEN u.bot_started_at IS NOT NULL THEN 1 ELSE 0 END AS bot_started FROM web_sessions s JOIN users u ON u.telegram_id=s.telegram_id WHERE s.session_hash=? AND s.expires_at>CURRENT_TIMESTAMP").bind(sessionHash).first();if(user&&Number(user.telegram_id)===8127900151&&user.role!=="owner"){await env.DB.prepare("UPDATE users SET role='owner',updated_at=CURRENT_TIMESTAMP WHERE telegram_id=8127900151").run();user.role="owner";}
 if(path==="/api/user"&&request.method==="POST"){if(!user)return reply({error:"Откройте приложение через Telegram.",subscription_required:false},401);if(user.is_banned&&(!user.banned_until||Date.parse(user.banned_until)>Date.now()))return reply({error:"Ваш аккаунт заблокирован.",banned:true},403);return reply({...user,display_name:user.display_name||user.username||"Пользователь"});}
 if(path==="/api/subscription/check"&&request.method==="POST"){if(!user)return reply({error:"Не удалось подтвердить Telegram. Откройте приложение из бота.",subscription_required:false},401);if(String(user.telegram_id)!=="8127900151"&&!(await isMember(env,user.telegram_id)))return reply({subscription_required:true,channel_url:"https://t.me/world_tg_shop"},403);const rewarded=String(user.telegram_id)!=="8127900151"?await rewardOnce(env,user.telegram_id):false;const fresh=await env.DB.prepare("SELECT telegram_id,username,role,balance,seller_balance FROM users WHERE telegram_id=?").bind(user.telegram_id).first();return reply({success:true,rewarded,amount:rewarded?10:0,user:fresh});}
 if(path==="/api/profile"&&request.method==="PUT"){if(!user)return reply({error:"Необходимо войти через Telegram.",},401);const d=await body(),name=String(d.display_name||"").trim().slice(0,40),avatar=String(d.avatar_url||"").trim();if(avatar&&(!avatar.startsWith("https://")||avatar.length>1000))return reply({error:"Ссылка на аватар должна начинаться с https://."},400);await env.DB.prepare("UPDATE users SET display_name=?,avatar_url=?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=?").bind(name||null,avatar||null,user.telegram_id).run();return reply({success:true,display_name:name||null,avatar_url:avatar||null});}
 if(path==="/api/products"&&request.method==="GET"){const q=await env.DB.prepare("SELECT p.id,p.title,p.description,p.price,p.price_from,p.max_price,p.category,p.subcategory,p.product_type,(p.image_data IS NOT NULL) AS has_image,COALESCE(u.display_name,u.username,'Продавец') AS seller_name FROM products p JOIN users u ON u.telegram_id=p.seller_id WHERE p.status='active' AND p.product_type NOT IN ('google_account','playstation_account','roblox_account','telegram_account') ORDER BY p.created_at DESC LIMIT 200").all();return reply(q.results||[]);}
 const seg=path.split("/");if(seg.length===5&&seg[1]==="api"&&seg[2]==="products"&&seg[4]==="image"&&Number.isSafeInteger(Number(seg[3]))&&request.method==="GET"){const p=await env.DB.prepare("SELECT image_data,image_mime FROM products WHERE id=? AND status='active'").bind(Number(seg[3])).first();if(!p?.image_data||!["image/jpeg","image/png","image/webp"].includes(p.image_mime))return new Response("Not found",{status:404});return new Response(Uint8Array.from(atob(p.image_data),c=>c.charCodeAt(0)),{headers:{"content-type":p.image_mime,"cache-control":"public, max-age=3600"}});}
 if(path==="/api/auth/config"&&request.method==="GET")return reply({googleClientId:String(env.GOOGLE_CLIENT_ID||"").trim(),googleConfigured:Boolean(String(env.GOOGLE_CLIENT_ID||"").trim()),telegramConfigured:Boolean(env.BOT_TOKEN),turnstileServerVerification:Boolean(env.TURNSTILE_SECRET_KEY)});
 if(path==="/api/auth/telegram/start"&&request.method==="POST"){
  const token=siteHex(crypto.getRandomValues(new Uint8Array(12)));
  const tokenHash=siteHex(await siteSha(token));
  await env.DB.prepare("DELETE FROM web_login_tokens WHERE expires_at<=CURRENT_TIMESTAMP OR used_at IS NOT NULL").run();
  await env.DB.prepare("INSERT INTO web_login_tokens(token_hash,expires_at) VALUES(?,datetime('now','+10 minutes'))").bind(tokenHash).run();
  return reply({success:true,token,botUrl:"https://t.me/World_tg_shop_bot?start=web_"+token,expiresInSeconds:600});
 }
 if(path==="/api/auth/telegram/status"&&request.method==="GET"){
  const token=String(url.searchParams.get("token")||"").toLowerCase();
  if(!/^[a-f0-9]{24}$/.test(token))return reply({error:"Некорректная ссылка входа."},400);
  const tokenHash=siteHex(await siteSha(token));
  const pending=await env.DB.prepare("SELECT confirmed_at,used_at FROM web_login_tokens WHERE token_hash=? AND expires_at>CURRENT_TIMESTAMP").bind(tokenHash).first();
  if(!pending||pending.used_at)return reply({error:"Ссылка входа истекла или уже использована. Создай новую."},410);
  if(!pending.confirmed_at)return reply({pending:true},202);
  const consumed=await env.DB.prepare("UPDATE web_login_tokens SET used_at=CURRENT_TIMESTAMP WHERE token_hash=? AND used_at IS NULL AND confirmed_at IS NOT NULL AND expires_at>CURRENT_TIMESTAMP RETURNING telegram_id").bind(tokenHash).first();
  if(!consumed?.telegram_id)return reply({error:"Ссылка уже использована. Создай новую."},410);
  const account=await env.DB.prepare("SELECT telegram_id,username,role,balance,seller_balance,is_banned,banned_until,banned_reason,display_name,avatar_url FROM users WHERE telegram_id=?").bind(consumed.telegram_id).first();
  if(!account)return reply({error:"Профиль Telegram не найден."},404);
  if(account.is_banned&&(!account.banned_until||Date.parse(account.banned_until)>Date.now()))return reply({error:"Доступ к аккаунту ограничен администрацией.",banned:true},403);
  const session=siteHex(crypto.getRandomValues(new Uint8Array(32))),digest=siteHex(await siteSha(session));
  await env.DB.prepare("DELETE FROM web_sessions WHERE expires_at<=CURRENT_TIMESTAMP").run();
  await env.DB.prepare("INSERT INTO web_sessions(session_hash,telegram_id,expires_at) VALUES(?,?,datetime('now','+30 days'))").bind(digest,account.telegram_id).run();
  return reply({success:true,user:{telegram_id:account.telegram_id,username:account.username,display_name:account.display_name}},200,{"set-cookie":"wts_session="+session+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000"});
 }
 if(path==="/api/auth/telegram"&&request.method==="POST"){
  if(!env.BOT_TOKEN)return reply({error:"Вход временно недоступен."},503);
  const d=await body(),hash=String(d.hash||"").toLowerCase(),authDate=Number(d.auth_date||0),id=Number(d.id);
  if(!Number.isSafeInteger(id)||id<=0||!/^[a-f0-9]{64}$/.test(hash)||!Number.isSafeInteger(authDate)||authDate<=0||Date.now()/1000-authDate>86400||authDate>Date.now()/1000+60)return reply({error:"Данные входа устарели. Повторите вход через Telegram."},401);
  const check=Object.keys(d).filter(k=>k!=="hash"&&d[k]!==undefined&&d[k]!==null).sort().map(k=>k+"="+String(d[k])).join(String.fromCharCode(10));
  const key=await crypto.subtle.importKey("raw",await siteSha(env.BOT_TOKEN),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const expected=siteHex(await crypto.subtle.sign("HMAC",key,siteEnc.encode(check)));
  let diff=0;for(let i=0;i<64;i++)diff|=expected.charCodeAt(i)^hash.charCodeAt(i);if(diff!==0)return reply({error:"Telegram не подтвердил подлинность входа."},401);
  const username=String(d.username||"").slice(0,64)||null,name=[d.first_name,d.last_name].filter(Boolean).join(" ").slice(0,100)||username||"Пользователь",avatar=String(d.photo_url||"").slice(0,1000)||null;
  if(avatar&&!avatar.startsWith("https://"))return reply({error:"Telegram передал некорректный адрес аватара."},400);
  await env.DB.prepare("INSERT INTO users(telegram_id,username,role,display_name,avatar_url) VALUES(?,?,?,?,?) ON CONFLICT(telegram_id) DO UPDATE SET username=excluded.username,display_name=COALESCE(excluded.display_name,users.display_name),avatar_url=COALESCE(excluded.avatar_url,users.avatar_url),role=CASE WHEN excluded.telegram_id=8127900151 THEN 'owner' ELSE users.role END,updated_at=CURRENT_TIMESTAMP").bind(id,username,id===8127900151?"owner":"user",name,avatar).run();
  const account=await env.DB.prepare("SELECT is_banned,banned_until,banned_reason FROM users WHERE telegram_id=?").bind(id).first();
  if(account?.is_banned&&(!account.banned_until||Date.parse(account.banned_until)>Date.now()))return reply({error:"Доступ к аккаунту ограничен администрацией.",banned:true},403);
  const token=siteHex(crypto.getRandomValues(new Uint8Array(32))),digest=siteHex(await siteSha(token));
  await env.DB.prepare("DELETE FROM web_sessions WHERE expires_at<=CURRENT_TIMESTAMP").run();
  await env.DB.prepare("INSERT INTO web_sessions(session_hash,telegram_id,expires_at) VALUES(?,?,datetime('now','+30 days'))").bind(digest,id).run();
  return reply({success:true,user:{telegram_id:id,username,display_name:name}},200,{"set-cookie":"wts_session="+token+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000"});
}
if(path==="/api/account/link/start"&&request.method==="POST"){
  if(!user)return reply({error:"Сначала войдите в аккаунт через Telegram."},401);
  const bytes=crypto.getRandomValues(new Uint8Array(12)),code=[...bytes].map(x=>x.toString(16).padStart(2,"0")).join(""),hash=siteHex(await siteSha(code));
  await env.DB.prepare("DELETE FROM telegram_bot_link_tokens WHERE expires_at<=CURRENT_TIMESTAMP OR used_at IS NOT NULL").run();
  await env.DB.prepare("INSERT INTO telegram_bot_link_tokens(token_hash,telegram_id,expires_at) VALUES(?,?,datetime('now','+10 minutes'))").bind(hash,user.telegram_id).run();
  return reply({success:true,botUrl:"https://t.me/World_tg_shop_bot?start=site_"+code,expiresInMinutes:10});
}
if(path==="/api/auth/google"&&request.method==="POST"){
  const d=await body(),credential=String(d.credential||"");
  if(!env.GOOGLE_CLIENT_ID)return reply({error:"Вход через Google ещё не настроен: добавьте GOOGLE_CLIENT_ID в Cloudflare Worker."},503);const captcha=await verifyWebsiteTurnstile(request,env);if(!captcha.ok)return reply({error:"Проверка Cloudflare Turnstile не пройдена. Обновите проверку и попробуйте снова."},403);
  if(!credential||credential.length>12000)return reply({error:"Google не передал корректный токен."},400);
  let claims;
  try{const response=await fetch("https://oauth2.googleapis.com/tokeninfo?id_token="+encodeURIComponent(credential));if(!response.ok)return reply({error:"Google не подтвердил вход. Повторите попытку."},401);claims=await response.json();}
  catch{return reply({error:"Не удалось связаться с Google. Попробуйте позже."},502);}
  const now=Math.floor(Date.now()/1000),sub=String(claims.sub||""),email=String(claims.email||"").trim().toLowerCase();
  if(claims.aud!==String(env.GOOGLE_CLIENT_ID).trim()||!["accounts.google.com","https://accounts.google.com"].includes(String(claims.iss||""))||!sub||!email||String(claims.email_verified)!=="true"||Number(claims.exp||0)<now||Number(claims.iat||0)>now+60)return reply({error:"Не удалось проверить подлинность Google-аккаунта."},401);
  let telegramId=user?.telegram_id||null;
  if(telegramId){
   const existing=await env.DB.prepare("SELECT telegram_id FROM google_accounts WHERE google_sub=?").bind(sub).first();
   if(existing&&Number(existing.telegram_id)!==Number(telegramId))return reply({error:"Этот Google-аккаунт уже привязан к другому профилю WORLD TG SHOP."},409);
   try{await env.DB.prepare("INSERT INTO google_accounts(google_sub,telegram_id,email) VALUES(?,?,?) ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email WHERE google_accounts.telegram_id=excluded.telegram_id").bind(sub,telegramId,email).run();}
   catch{return reply({error:"К этому Telegram-профилю уже привязан другой Google-аккаунт."},409);}
  }else{
   const linked=await env.DB.prepare("SELECT telegram_id FROM google_accounts WHERE google_sub=?").bind(sub).first();
   if(!linked)return reply({error:"Этот Google ещё не привязан. Сначала войдите через Telegram, затем подключите Google в профиле."},409);
   telegramId=Number(linked.telegram_id);
  }
  const account=await env.DB.prepare("SELECT telegram_id,username,role,display_name FROM users WHERE telegram_id=?").bind(telegramId).first();
  if(!account)return reply({error:"Связанный профиль магазина не найден. Войдите через Telegram."},404);
  const token=siteHex(crypto.getRandomValues(new Uint8Array(32))),digest=siteHex(await siteSha(token));
  await env.DB.prepare("DELETE FROM web_sessions WHERE expires_at<=CURRENT_TIMESTAMP").run();
  await env.DB.prepare("INSERT INTO web_sessions(session_hash,telegram_id,expires_at) VALUES(?,?,datetime('now','+30 days'))").bind(digest,telegramId).run();
  return reply({success:true,user:{telegram_id:account.telegram_id,username:account.username,display_name:account.display_name,google_email:email}},200,{"set-cookie":"wts_session="+token+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000"});
}if(path==="/api/owner-key/activate"&&request.method==="POST"){
  if(!user||user.role!=="owner"||Number(user.telegram_id)!==8127900151)return reply({error:"Этот ключ предназначен только владельцу магазина."},403);
  const expected=String(env.OWNER_ACCESS_KEY_HASH||"").trim().toLowerCase();
  if(!/^[a-f0-9]{64}$/.test(expected))return reply({error:"Активация ключа владельца не настроена в Cloudflare."},503);
  const d=await body(),key=String(d.key||"").trim();
  if(!key||key.length>120)return reply({error:"Проверьте ключ владельца."},400);
  const actual=siteHex(await siteSha(key));let diff=0;for(let i=0;i<64;i++)diff|=actual.charCodeAt(i)^expected.charCodeAt(i);
  if(diff!==0)return reply({error:"Неверный ключ владельца."},403);
  const result=await env.DB.prepare("INSERT INTO owner_key_activations(platform,telegram_id) VALUES('miniapp',?) ON CONFLICT(platform) DO NOTHING").bind(user.telegram_id).run();
  if(!Number(result?.meta?.changes||0))return reply({error:"Ключ уже активирован в Mini App."},409);
  return reply({success:true,message:"Ключ владельца активирован в Mini App."});
}
if(path==="/api/logout"&&request.method==="POST"){if(sessionHash)await env.DB.prepare("DELETE FROM web_sessions WHERE session_hash=?").bind(sessionHash).run();return reply({success:true},200,{"set-cookie":"wts_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0"});}
 if(path==="/api/me"&&request.method==="GET"){if(!user)return reply({error:"Необходимо войти через Telegram."},401);if(user.is_banned&&(!user.banned_until||Date.parse(user.banned_until)>Date.now()))return reply({error:"Ваш аккаунт заблокирован. "+(user.banned_reason||"Обратитесь в поддержку.")},403);return reply({...user,display_name:user.display_name||user.username||"Пользователь"});}

 if(path==="/api/referrals"&&request.method==="GET"){
  if(!user)return reply({error:"Необходимо войти через Telegram."},401);
  let link=await env.DB.prepare("SELECT code FROM referral_codes WHERE user_id=?").bind(user.telegram_id).first();
  if(!link){
   const bytes=crypto.getRandomValues(new Uint8Array(6)),code=[...bytes].map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase();
   await env.DB.prepare("INSERT OR IGNORE INTO referral_codes(user_id,code) VALUES(?,?)").bind(user.telegram_id,code).run();
   link=await env.DB.prepare("SELECT code FROM referral_codes WHERE user_id=?").bind(user.telegram_id).first();
  }
  await releaseMatureReferralRewards(env,user.telegram_id);
  const [stats,invited,rewards]=await Promise.all([
   env.DB.prepare("SELECT COUNT(*) AS invited_count,(SELECT COUNT(DISTINCT o.id) FROM referrals r JOIN orders o ON o.buyer_id=r.referred_id WHERE r.referrer_id=? AND o.status NOT IN ('refunded','cancelled')) AS purchases_count,COALESCE((SELECT SUM(reward_amount) FROM referral_rewards WHERE referrer_id=? AND status='paid'),0) AS paid_total,COALESCE((SELECT SUM(reward_amount) FROM referral_rewards WHERE referrer_id=? AND status='pending'),0) AS pending_total FROM referrals WHERE referrer_id=?").bind(user.telegram_id,user.telegram_id,user.telegram_id,user.telegram_id,user.telegram_id).first(),
   env.DB.prepare("SELECT r.created_at,u.username,u.display_name,(SELECT COUNT(*) FROM orders o WHERE o.buyer_id=r.referred_id AND o.status NOT IN ('refunded','cancelled')) AS purchases FROM referrals r JOIN users u ON u.telegram_id=r.referred_id WHERE r.referrer_id=? ORDER BY r.created_at DESC LIMIT 50").bind(user.telegram_id).all(),
   env.DB.prepare("SELECT rr.order_id,rr.order_amount,rr.reward_amount,rr.status,rr.created_at,rr.available_at,rr.paid_at FROM referral_rewards rr WHERE rr.referrer_id=? ORDER BY rr.created_at DESC LIMIT 30").bind(user.telegram_id).all()
  ]);
  return reply({code:link?.code||null,link:link?.code?"https://t.me/World_tg_shop_bot?start=ref_"+link.code:null,stats:stats||{},invited:invited.results||[],rewards:rewards.results||[],reward_rule:"25% от комиссии магазина; вознаграждение становится доступно через 7 дней после покупки и проверки заказа."});
 }

 if(path==="/api/history"&&request.method==="GET"){if(!user)return reply({error:"Необходимо войти."},401);const q=await env.DB.prepare("SELECT amount,type,description,created_at FROM transactions WHERE telegram_id=? ORDER BY created_at DESC LIMIT 100").bind(user.telegram_id).all();return reply(q.results||[]);}
 if(path==="/api/my/activity"&&request.method==="GET"){if(!user)return reply({error:"Необходимо войти."},401);const [a,b,c]=await Promise.all([env.DB.prepare("SELECT o.id,o.amount,o.status,o.created_at,p.title,COALESCE(s.display_name,s.username,'Продавец') AS store_name FROM orders o JOIN products p ON p.id=o.product_id JOIN users s ON s.telegram_id=o.seller_id WHERE o.buyer_id=? ORDER BY o.created_at DESC LIMIT 100").bind(user.telegram_id).all(),env.DB.prepare("SELECT o.id,o.amount,o.status,o.created_at,o.buyer_details,p.title,p.product_type FROM orders o JOIN products p ON p.id=o.product_id WHERE o.seller_id=? ORDER BY o.created_at DESC LIMIT 100").bind(user.telegram_id).all(),env.DB.prepare("SELECT id,amount,status,created_at,recipient_id,sender_id,CASE WHEN sender_id=? THEN 'sent' ELSE 'received' END AS direction FROM balance_transfer_codes WHERE sender_id=? OR recipient_id=? ORDER BY created_at DESC LIMIT 100").bind(user.telegram_id,user.telegram_id,user.telegram_id).all()]);return reply({purchases:a.results||[],sales:b.results||[],transfers:c.results||[]});}
 if((path==="/api/orders"||path==="/api/orders/")&&request.method==="GET"){if(!user)return reply({error:"Необходимо войти."},401);const q=await env.DB.prepare("SELECT o.id,o.amount,o.status,o.created_at,p.title,p.product_type FROM orders o JOIN products p ON p.id=o.product_id WHERE o.buyer_id=? ORDER BY o.created_at DESC LIMIT 100").bind(user.telegram_id).all();return reply(q.results||[]);}

 if(path==="/api/transfers/create"&&request.method==="POST"){
  if(!user)return reply({error:"Необходимо войти."},401);
  const d=await body(),amount=Math.round(Number(d.amount)*100)/100;
  if(!Number.isFinite(amount)||amount<=0||amount>1000000)return reply({error:"Введите корректную сумму перевода."},400);
  const bytes=crypto.getRandomValues(new Uint8Array(5)),code="WTS-"+[...bytes].map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase(),hash=siteHex(await siteSha(code));
  const result=await env.DB.batch([
   env.DB.prepare("UPDATE users SET balance=balance-?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND balance>=?").bind(amount,user.telegram_id,amount),
   env.DB.prepare("INSERT INTO balance_transfer_codes(code_hash,sender_id,amount,expires_at) SELECT ?,?,?,datetime('now','+24 hours') WHERE changes()=1").bind(hash,user.telegram_id,amount),
   env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT ?,?,'transfer_out','transfer_'||(SELECT id FROM balance_transfer_codes WHERE code_hash=?)||'_out','Резерв средств для перевода по коду' WHERE changes()=1").bind(user.telegram_id,-amount,hash)
  ]);
  if(!Number(result?.[1]?.meta?.changes||0))return reply({error:"Недостаточно средств. Баланс не может стать отрицательным."},400);
  return reply({success:true,code,amount,expiresInHours:24});
 }
 if(path==="/api/transfers/redeem"&&request.method==="POST"){
  if(!user)return reply({error:"Необходимо войти."},401);
  const d=await body(),code=String(d.code||"").trim().toUpperCase();
  if(!/^WTS-[A-F0-9]{10}$/.test(code))return reply({error:"Проверьте код перевода."},400);
  const hash=siteHex(await siteSha(code)),t=await env.DB.prepare("SELECT id,sender_id,amount,status,expires_at FROM balance_transfer_codes WHERE code_hash=?").bind(hash).first();
  if(!t||t.status!=="pending"||Date.parse(t.expires_at)<=Date.now())return reply({error:"Код недействителен, уже использован или истёк."},400);
  if(Number(t.sender_id)===Number(user.telegram_id))return reply({error:"Нельзя активировать собственный код."},400);
  const result=await env.DB.batch([
   env.DB.prepare("UPDATE balance_transfer_codes SET status='redeemed',recipient_id=?,redeemed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending' AND expires_at>CURRENT_TIMESTAMP").bind(user.telegram_id,t.id),
   env.DB.prepare("UPDATE users SET balance=balance+?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND changes()=1").bind(t.amount,user.telegram_id),
   env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT ?,?,'transfer_in','transfer_'||?||'_in','Получение средств по коду' WHERE changes()=1").bind(user.telegram_id,t.amount,t.id)
  ]);
  if(!Number(result?.[0]?.meta?.changes||0))return reply({error:"Код уже использован или истёк."},409);
  return reply({success:true,amount:Number(t.amount),message:"Баланс успешно пополнен."});
 }
 if(path==="/api/promos/redeem"&&request.method==="POST"){
  if(!user)return reply({error:"Необходимо войти."},401);
  const d=await body();
  const result=await redeemTopupPromo(env,user.telegram_id,d.code);
  if(!result.ok)return reply({error:result.error},result.status||400);
  return reply({success:true,amount:result.amount,message:result.message});
 }
 if(path==="/api/key/activate"&&request.method==="POST"){
  if(!user)return reply({error:"Необходимо войти."},401);
  const d=await body(),key=String(d.key||"").trim();
  if(key.length<8||key.length>128)return reply({error:"Введите корректный ключ или код пополнения."},400);
  const hash=siteHex(await siteSha(key));
  const topup=await env.DB.prepare("SELECT id,amount FROM balance_topup_codes WHERE code_hash=? AND used_by IS NULL AND expires_at>CURRENT_TIMESTAMP").bind(hash).first();
  if(topup){
   const result=await env.DB.batch([
    env.DB.prepare("UPDATE balance_topup_codes SET used_by=?,used_at=CURRENT_TIMESTAMP WHERE id=? AND used_by IS NULL AND expires_at>CURRENT_TIMESTAMP").bind(user.telegram_id,topup.id),
    env.DB.prepare("UPDATE users SET balance=balance+?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND changes()=1").bind(topup.amount,user.telegram_id),
    env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT ?,?,'topup','topup_code_'||?,'Пополнение баланса по одноразовому коду' WHERE changes()=1").bind(user.telegram_id,topup.amount,topup.id)
   ]);
   if(!Number(result?.[0]?.meta?.changes||0))return reply({error:"Код уже использован или просрочен."},400);
   return reply({success:true,type:"topup",amount:Number(topup.amount)});
  }
  const activation=await env.DB.prepare("SELECT role FROM activation_keys WHERE key_hash=? AND used_by IS NULL AND used_at IS NULL AND NOT EXISTS(SELECT 1 FROM staff_registration_requests r WHERE r.activation_key_hash=activation_keys.key_hash AND r.status='pending')").bind(hash).first();
  if(!activation)return reply({error:"Неверный, использованный или просроченный ключ."},400);
  if(user.role==="owner")return reply({error:"У владельца уже есть максимальные права."},400);
  const result=await env.DB.batch([
   env.DB.prepare("UPDATE activation_keys SET used_by=?,used_at=CURRENT_TIMESTAMP WHERE key_hash=? AND used_by IS NULL").bind(user.telegram_id,hash),
   env.DB.prepare("UPDATE users SET role=?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND changes()=1").bind(activation.role,user.telegram_id)
  ]);
  if(!Number(result?.[0]?.meta?.changes||0))return reply({error:"Ключ уже использован."},409);
  return reply({success:true,type:"role",role:activation.role});
 }
 if(path==="/api/key/generate"&&request.method==="POST"){
  if(!user||user.role!=="owner")return reply({error:"Недостаточно прав."},403);
  const d=await body(),role=String(d.role||"");
  if(!["admin","seller","support"].includes(role))return reply({error:"Недопустимая роль."},400);
  const bytes=crypto.getRandomValues(new Uint8Array(9)),key="WTS-"+role.toUpperCase()+"-"+[...bytes].map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase(),hash=siteHex(await siteSha(key));
  await env.DB.prepare("INSERT INTO activation_keys(key_hash,role,created_by) VALUES(?,?,?)").bind(hash,role,user.telegram_id).run();
  return reply({success:true,key});
 }
 if(path==="/api/key/generate-topup"&&request.method==="POST"){
  if(!user||user.role!=="owner")return reply({error:"Недостаточно прав."},403);
  const d=await body(),amount=Math.round(Number(d.amount)*100)/100;
  if(!Number.isFinite(amount)||amount<10||amount>1000000)return reply({error:"Сумма кода должна быть не меньше 10 ₽."},400);
  const bytes=crypto.getRandomValues(new Uint8Array(10)),code="WTS-TOPUP-"+[...bytes].map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase(),hash=siteHex(await siteSha(code));
  await env.DB.prepare("INSERT INTO balance_topup_codes(code_hash,amount,created_by,expires_at) VALUES(?,?,?,datetime('now','+30 days'))").bind(hash,amount,user.telegram_id).run();
  return reply({success:true,code,amount,expiresInDays:30});
 }
 if(path==="/api/owner/keys"&&request.method==="GET"){
  if(!user||user.role!=="owner")return reply({error:"Недостаточно прав."},403);
  const q=await env.DB.prepare("SELECT k.role,k.used_by,k.used_at,k.created_at,u.username AS used_username FROM activation_keys k LEFT JOIN users u ON u.telegram_id=k.used_by ORDER BY k.created_at DESC LIMIT 200").all();
  return reply(q.results||[]);
 }

 
if(path==="/api/products/add"&&request.method==="POST"){
  if(!user||!["seller","admin","owner"].includes(user.role))return reply({error:"Добавлять товары могут только продавцы."},403);
  const d=await body(),title=String(d.title||"").trim(),category=String(d.category||"").trim(),description=String(d.description||"").trim(),price=Math.round(Number(d.price)*100)/100,image=String(d.image_data||""),mime=String(d.image_mime||""),type=String(d.product_type||"standard");
  if(!title||title.length>160||!category||category.length>80||description.length>5000||!Number.isFinite(price)||price<=0||price>10000000)return reply({error:"Проверьте название, категорию и цену."},400);
  if(type==="service_task"&&/(kyc|aml|верификац|идентификац|проверка личности|паспорт|документ|парол|password|2fa|otp|код входа|смс-код|sms|recovery code)/i.test(title+" "+category+" "+description))return reply({error:"Для услуги нельзя запрашивать пароли, коды входа, документы или выполнять проверку личности за покупателя. Разрешена только консультация и помощь с самостоятельными действиями пользователя."},400);
  if(!["standard","service_task","channel_customization","telegram_stars","telegram_premium","robux","digital_key","gift_card","vpn_subscription"].includes(type))return reply({error:"Неизвестный или недоступный тип товара."},400);
  const codes=type==="digital_key"?(Array.isArray(d.delivery_codes)?d.delivery_codes.map(x=>String(x||"").trim()).filter(Boolean):[]):[];
  if(type==="digital_key"){
   if(!codes.length||codes.length>500||codes.some(x=>x.length>500)||codes.reduce((n,x)=>n+x.length,0)>100000)return reply({error:"Добавьте от 1 до 500 цифровых ключей. Один ключ — не более 500 символов."},400);
   if(!env.DIGITAL_DATA_ENCRYPTION_KEY)return reply({error:"Защищённое хранилище цифровых ключей не настроено."},503);
  }
  let storedPrivateData="{}";
  if(type==="vpn_subscription"){const meta=d.private_data&&typeof d.private_data==="object"?d.private_data:{},region=String(meta.region||"").toLowerCase(),term=String(meta.term_code||"");if(!["es","de"].includes(region)||!VPN_TARIFFS[term]||Math.round(price)!==VPN_TARIFFS[term])return reply({error:"Укажите корректный регион, срок и цену VPN-тарифа."},400);storedPrivateData=JSON.stringify({region,term_code:term});}
  if(type==="gift_card"){if(!env.DIGITAL_DATA_ENCRYPTION_KEY)return reply({error:"Защищённое хранилище цифровых данных не настроено."},503);const input=d.private_data&&typeof d.private_data==="object"&&!Array.isArray(d.private_data)?d.private_data:{};const code=String(input.code||"").trim(),region=String(input.region||"").trim(),denomination=String(input.denomination||"").trim();if(!code||code.length>1000||!region||region.length>80||!denomination||denomination.length>60)return reply({error:"Укажите код, номинал и регион подарочной карты."},400);try{storedPrivateData=await sealDigitalData(env,{code,region,denomination});}catch{return reply({error:"Не удалось зашифровать код карты. Товар не сохранён."},503);}}
  const priceFrom=d.price_from===true||d.price_from===1||d.price_from==="true";
  const maxPrice=priceFrom?Math.round(Number(d.max_price)*100)/100:null;
  if(priceFrom&&(!Number.isFinite(maxPrice)||maxPrice<price||maxPrice>10000000))return reply({error:"Укажите максимальную цену не ниже начальной."},400);
  if(image&&(!["image/jpeg","image/png","image/webp"].includes(mime)||image.length>2800000||!/^[A-Za-z0-9+/]+={0,2}$/.test(image)))return reply({error:"Фото должно быть JPG, PNG или WebP размером до 2 МБ."},400);
  const status=user.role==="owner"?"active":"pending";
  const created=await env.DB.prepare("INSERT INTO products(title,description,price,price_from,max_price,category,subcategory,seller_id,status,product_type,private_data,image_data,image_mime) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id").bind(title,description,price,priceFrom?1:0,maxPrice,category,String(d.subcategory||"").slice(0,100),user.telegram_id,status,type,storedPrivateData,image||null,image?mime:null).first();
  if(!created?.id)return reply({error:"Не удалось создать товар."},503);
  try{
   const statements=[];
   for(const code of codes){const encrypted=await encryptDigitalDeliveryCode(env,code);statements.push(env.DB.prepare("INSERT INTO digital_code_inventory(product_id,code_ciphertext,code_iv,status) VALUES(?,?,?,'available')").bind(created.id,encrypted.ciphertext,encrypted.iv));}
   if(user.role!=="owner")statements.push(env.DB.prepare("INSERT INTO moderation_requests(kind,requested_by,product_id,reason) VALUES('product',?,?,?)").bind(user.telegram_id,created.id,"Новый товар на модерацию"));
   if(statements.length)await env.DB.batch(statements);
  }catch(e){await env.DB.prepare("DELETE FROM digital_code_inventory WHERE product_id=?").bind(created.id).run().catch(()=>{});await env.DB.prepare("DELETE FROM products WHERE id=? AND seller_id=?").bind(created.id,user.telegram_id).run().catch(()=>{});console.error("digital_product_create_failed",String(e?.message||e));return reply({error:"Не удалось безопасно сохранить цифровые ключи. Товар не создан."},503);}
  return reply({success:true,product_id:Number(created.id),status,pending:status!=="active",stock:codes.length,message:status==="active"?"Товар опубликован.":"Заявка отправлена на модерацию."});
}
if(path.startsWith("/api/products/")&&path.endsWith("/stock")&&request.method==="POST"){
  if(!user||!["seller","admin","owner"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const id=Number(path.split("/")[3]),d=await body();
  if(!Number.isSafeInteger(id)||id<1)return reply({error:"Неверный товар."},400);
  const product=await env.DB.prepare("SELECT id,seller_id,status,product_type FROM products WHERE id=?").bind(id).first();
  if(!product)return reply({error:"Товар не найден."},404);
  if(user.role==="seller"&&Number(product.seller_id)!==Number(user.telegram_id))return reply({error:"Можно пополнять остатки только своих товаров."},403);
  if(product.product_type!=="digital_key"||["deleted","rejected"].includes(product.status))return reply({error:"Для этого товара нельзя добавить цифровые ключи."},409);
  const codes=Array.isArray(d.delivery_codes)?d.delivery_codes.map(x=>String(x||"").trim()).filter(Boolean):[];
  if(!codes.length||codes.length>500||codes.some(x=>x.length>500)||codes.reduce((n,x)=>n+x.length,0)>100000)return reply({error:"Добавьте от 1 до 500 ключей. Один ключ — не более 500 символов."},400);
  try{const statements=[];for(const code of codes){const encrypted=await encryptDigitalDeliveryCode(env,code);statements.push(env.DB.prepare("INSERT INTO digital_code_inventory(product_id,code_ciphertext,code_iv,status) VALUES(?,?,?,'available')").bind(id,encrypted.ciphertext,encrypted.iv));}await env.DB.batch(statements);if(product.status==="sold")await env.DB.prepare("UPDATE products SET status='active' WHERE id=? AND status='sold'").bind(id).run();}
  catch(e){console.error("digital_stock_add_failed",String(e?.message||e));return reply({error:"Не удалось безопасно пополнить склад ключей."},503);}
  const stock=await env.DB.prepare("SELECT COUNT(*) AS available FROM digital_code_inventory WHERE product_id=? AND status='available'").bind(id).first();
  return reply({success:true,added:codes.length,available:Number(stock?.available||0)});
}

if(path==="/api/products/manage"&&request.method==="GET"){
  if(!user||!["seller","admin","owner","support"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const own=user.role==="seller"||(user.role==="owner"&&url.searchParams.get("mine")==="1");
  const q=await env.DB.prepare("SELECT p.id,p.title,p.description,p.price,p.category,p.subcategory,p.product_type,(p.image_data IS NOT NULL) AS has_image,p.status,p.created_at,COALESCE(u.display_name,u.username,'Продавец') AS seller_name,(SELECT COUNT(*) FROM digital_code_inventory di WHERE di.product_id=p.id AND di.status='available') AS digital_stock FROM products p JOIN users u ON u.telegram_id=p.seller_id "+(own?"WHERE p.seller_id=? ":"")+"ORDER BY p.created_at DESC LIMIT 200").bind(...(own?[user.telegram_id]:[])).all();
  return reply(q.results||[]);
 }
 if(path.startsWith("/api/products/")&&path.endsWith("/delete")&&request.method==="POST"){
  if(!user||!["seller","owner"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const id=Number(path.split("/")[3]);if(!Number.isSafeInteger(id)||id<1)return reply({error:"Неверный товар."},400);
  const product=await env.DB.prepare("SELECT id,seller_id,status FROM products WHERE id=?").bind(id).first();
  if(!product)return reply({error:"Товар не найден."},404);
  if(user.role==="seller"&&Number(product.seller_id)!==Number(user.telegram_id))return reply({error:"Можно удалять только свои товары."},403);
  if(product.status==="deleted")return reply({error:"Товар уже удалён."},400);
  await env.DB.prepare("UPDATE products SET status='deleted' WHERE id=?").bind(id).run();
  return reply({success:true,message:"Товар удалён из каталога."});
 }

 if(path==="/health/payments"&&request.method==="GET"){
  const rolly=Boolean(env.ROLLYPAY_API_KEY&&env.ROLLYPAY_SIGNING_SECRET),cryptoPay=Boolean(env.CRYPTOPAY_API_TOKEN),crystalPay=Boolean(env.CRYSTALPAY_LOGIN&&env.CRYSTALPAY_SECRET&&env.CRYSTALPAY_SALT),stars=Boolean(env.BOT_TOKEN);
  return reply({ready:rolly||cryptoPay||crystalPay||stars,providers:{cryptobot:cryptoPay,rollapay:rolly,sbp:rolly,crypto:rolly,crystalpay:crystalPay,xrocket:false,ton:false,telegram_stars:stars},webhooks:{rollypay:"/webhooks/rollypay",cryptobot:"/webhooks/cryptobot",crystalpay:"/webhooks/crystalpay",xrocket:"/webhooks/xrocket"},missing:{rollypay_api_key:!env.ROLLYPAY_API_KEY,rollypay_signing_secret:!env.ROLLYPAY_SIGNING_SECRET,cryptopay_api_token:!env.CRYPTOPAY_API_TOKEN,crystalpay_login:!env.CRYSTALPAY_LOGIN,crystalpay_secret:!env.CRYSTALPAY_SECRET,crystalpay_salt:!env.CRYSTALPAY_SALT,xrocket_invoice_creation:"not_implemented",xrocket_webhook_secret:!env.XROCKET_WEBHOOK_SECRET},message:"Доступность способов оплаты зависит от настройки секретов. Crystal Pay требует CRYSTALPAY_LOGIN, CRYSTALPAY_SECRET и CRYSTALPAY_SALT."});
 }
 if(path==="/api/promos"&&request.method==="GET"){
  if(!user||!["owner","admin","support"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const q=await env.DB.prepare("SELECT id,code,promo_type,value,max_uses,uses_count,expires_at,is_active,created_at FROM promo_codes ORDER BY created_at DESC LIMIT 200").all();
  return reply(q.results||[]);
 }
 if(path==="/api/promos/create"&&request.method==="POST"){
  if(!user||!["owner","admin","support"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const d=await body(),type=String(d.type||""),value=Math.round(Number(d.value)*100)/100,maxUses=Math.floor(Number(d.max_uses||1)),hours=Math.floor(Number(d.expires_hours||0));
  if(!["topup","discount_fixed","discount_percent"].includes(type)||!Number.isFinite(value)||value<=0||value>1000000||!Number.isInteger(maxUses)||maxUses<1||maxUses>10000||(type==="discount_percent"&&value>100)||hours<0||hours>8760)return reply({error:"Проверьте тип, сумму, лимит активаций и срок действия."},400);
  const bytes=crypto.getRandomValues(new Uint8Array(6)),code="WTS-"+[...bytes].map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase(),expiry=hours?new Date(Date.now()+hours*3600000).toISOString():null;
  const created=await env.DB.prepare("INSERT INTO promo_codes(code,promo_type,value,max_uses,expires_at,is_active,created_by) VALUES(?,?,?,?,?,1,?) RETURNING id,code,promo_type,value,max_uses,uses_count,expires_at,is_active").bind(code,type,value,maxUses,expiry,user.telegram_id).first();
  return reply({success:true,promo:created});
 }
 if(path.startsWith("/api/promos/")&&path.endsWith("/disable")&&request.method==="POST"){
  if(!user||!["owner","admin","support"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const code=decodeURIComponent(path.slice("/api/promos/".length,-"/disable".length));
  const result=await env.DB.prepare("UPDATE promo_codes SET is_active=0 WHERE code=? AND is_active=1").bind(code).run();
  if(!Number(result?.meta?.changes||0))return reply({error:"Промокод не найден или уже отключён."},404);
  return reply({success:true});
 }
 if(path==="/api/owner/overview"&&request.method==="GET"){
  if(!user||user.role!=="owner")return reply({error:"Недостаточно прав."},403);
  const q=await env.DB.prepare("SELECT (SELECT COUNT(*) FROM users) AS total_users,(SELECT COALESCE(SUM(amount),0) FROM orders WHERE status IN ('paid','delivered','completed')) AS sales_volume,(SELECT COALESCE(SUM(amount),0) FROM shop_ledger WHERE kind='commission') AS shop_revenue,(SELECT COALESCE(balance,0) FROM shop_wallet WHERE id=1) AS shop_balance,(SELECT COUNT(*) FROM orders) AS total_orders,(SELECT COUNT(*) FROM payments WHERE status='pending') AS pending_payments,(SELECT COALESCE(SUM(balance),0) FROM users) AS total_balance").first();
  return reply(q||{});
 }
 if(path==="/api/owner/sellers"&&request.method==="GET"){
  if(!user||user.role!=="owner")return reply({error:"Недостаточно прав."},403);
  const q=await env.DB.prepare("SELECT u.telegram_id,u.username,COUNT(DISTINCT o.id) AS orders_count,COALESCE(SUM(CASE WHEN o.status IN ('paid','delivered','completed') THEN o.amount ELSE 0 END),0) AS sales_volume FROM users u LEFT JOIN orders o ON o.seller_id=u.telegram_id WHERE u.role='seller' GROUP BY u.telegram_id,u.username ORDER BY sales_volume DESC").all();
  return reply(q.results||[]);
 }
 if(path.startsWith("/api/owner/sellers/")&&request.method==="GET"){
  if(!user||user.role!=="owner")return reply({error:"Недостаточно прав."},403);
  const id=Number(path.split("/")[4]);if(!Number.isSafeInteger(id)||id<1)return reply({error:"Неверный пользователь."},400);
  const [u,p,o,t]=await Promise.all([
   env.DB.prepare("SELECT telegram_id,username,role,balance,seller_balance FROM users WHERE telegram_id=?").bind(id).first(),
   env.DB.prepare("SELECT id,title,price,status,created_at FROM products WHERE seller_id=? ORDER BY created_at DESC LIMIT 100").bind(id).all(),
   env.DB.prepare("SELECT o.id,o.amount,o.status,o.created_at,p.title FROM orders o JOIN products p ON p.id=o.product_id WHERE o.seller_id=? ORDER BY o.created_at DESC LIMIT 100").bind(id).all(),
   env.DB.prepare("SELECT amount,type,description,created_at FROM transactions WHERE telegram_id=? ORDER BY created_at DESC LIMIT 100").bind(id).all()
  ]);
  if(!u)return reply({error:"Пользователь не найден."},404);
  const totalEarned=(o.results||[]).filter(x=>["paid","delivered","completed"].includes(x.status)).reduce((a,x)=>a+Number(x.amount||0),0);
  return reply({user:u,products:p.results||[],orders:o.results||[],transactions:t.results||[],totalEarned});
 }
 if(path==="/api/withdrawals"&&request.method==="POST"){
  if(!user||!["seller","admin","owner"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const d=await body(),amount=Math.round(Number(d.amount)*100)/100,method=String(d.method||"");
  const details=d.details&&typeof d.details==="object"?d.details:{};
  if(!Number.isFinite(amount)||amount<=0||amount>1000000000)return reply({error:"Введите корректную сумму вывода."},400);
  if(method==="stars"&&!Number.isInteger(amount))return reply({error:"Для вывода в Telegram Stars укажите целое количество."},400);
  if(!["stars","rub","crypto"].includes(method))return reply({error:"Выберите способ вывода."},400);
  let payout={};
  if(method==="stars")payout={currency:"XTR",stars:amount,rate:"1 звезда = 1 ₽"};
  if(method==="rub"){
    const channel=String(details.channel||""),value=String(details.value||"").trim().slice(0,250);
    if(!["phone","ewallet"].includes(channel)||value.length<5)return reply({error:"Укажите номер телефона или реквизиты электронного кошелька."},400);
    payout={channel,value,bank:String(details.bank||"").trim().slice(0,100)};
  }
  if(method==="crypto"){
    const asset=String(details.asset||""),network=String(details.network||""),address=String(details.address||"").trim().slice(0,250);
    if(!["TON","USDT"].includes(asset)||!["TON","TRC20","ERC20","BEP20"].includes(network)||address.length<12)return reply({error:"Укажите криптовалюту, сеть и корректный адрес кошелька."},400);
    if(asset==="TON"&&network!=="TON")return reply({error:"Для TON доступна только сеть TON."},400);
    payout={asset,network,address,settlement:"Криптоэквивалент рассчитывает владелец при выплате"};
  }
  const created=await env.DB.batch([
    env.DB.prepare("UPDATE users SET seller_balance=seller_balance-?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND seller_balance>=? RETURNING seller_balance").bind(amount,user.telegram_id,amount),
    env.DB.prepare("INSERT INTO withdrawal_requests(seller_id,amount,method,payout_details) SELECT ?,?,?,? WHERE changes()=1 RETURNING id").bind(user.telegram_id,amount,method,JSON.stringify(payout)),
    env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT ?,?,'withdrawal','withdrawal_'||id,'Заявка на вывод средств #'||id FROM withdrawal_requests WHERE id=(SELECT MAX(id) FROM withdrawal_requests WHERE seller_id=?) AND changes()=1").bind(user.telegram_id,-amount,user.telegram_id)
  ]);
  const requestId=Number(created?.[1]?.results?.[0]?.id||0);
  if(!requestId)return reply({error:"Недостаточно средств на балансе продавца или не удалось создать заявку."},400);
  const balance=Number(created?.[0]?.results?.[0]?.seller_balance||0);
  const methodName=method==="stars"?"Telegram Stars":method==="rub"?"Рубли":"Криптовалюта";
  const detailText=method==="stars"?"Количество: "+amount+" ⭐ (1 ⭐ = 1 ₽)":method==="rub"?"Канал: "+(payout.channel==="phone"?"телефон":"электронный кошелёк")+"\nРеквизиты: "+payout.value+"\nБанк/сервис: "+(payout.bank||"не указан"):"Актив: "+payout.asset+"\nСеть: "+payout.network+"\nАдрес: "+payout.address;
  await send(env,8127900151,"💸 Заявка на вывод средств #"+requestId+"\nПродавец: "+(user.username?"@"+user.username:"без username")+"\nTelegram ID: "+user.telegram_id+"\nСумма: "+amount.toFixed(2)+" ₽\nСпособ: "+methodName+"\n"+detailText+"\nСтатус: ожидает решения").catch(()=>{});
  return reply({success:true,request_id:requestId,balance,message:"Заявка создана и отправлена владельцу на рассмотрение."});
}
if(path==="/api/owner/withdrawals"&&request.method==="GET"){
  if(!user||user.role!=="owner")return reply({error:"Недостаточно прав."},403);
  const q=await env.DB.prepare("SELECT w.id,w.seller_id,w.amount,w.method,w.payout_details,w.status,w.created_at,w.decided_at,w.decision_note,u.username FROM withdrawal_requests w JOIN users u ON u.telegram_id=w.seller_id ORDER BY w.created_at DESC LIMIT 200").all();
  return reply((q.results||[]).map(x=>({...x,payout_details:(()=>{try{return JSON.parse(x.payout_details||"{}")}catch{return {}}})()})));
 }
 const withdrawalDecision=path.match(/^\/api\/owner\/withdrawals\/(\d+)\/decision$/);
 if(withdrawalDecision&&request.method==="POST"){
  if(!user||user.role!=="owner")return reply({error:"Недостаточно прав."},403);
  const requestId=Number(withdrawalDecision[1]),d=await body(),decision=String(d.decision||"").toLowerCase(),note=String(d.note||"").trim().slice(0,500);
  if(!Number.isSafeInteger(requestId)||requestId<1||!["paid","rejected"].includes(decision))return reply({error:"Некорректное решение по заявке."},400);
  const w=await env.DB.prepare("SELECT id,seller_id,amount,status FROM withdrawal_requests WHERE id=?").bind(requestId).first();
  if(!w)return reply({error:"Заявка на вывод не найдена."},404);
  if(w.status!=="pending")return reply({error:"Эта заявка уже обработана."},409);
  if(decision==="paid"){
   const updated=await env.DB.prepare("UPDATE withdrawal_requests SET status='paid',decided_at=CURRENT_TIMESTAMP,decided_by=?,decision_note=? WHERE id=? AND status='pending' RETURNING id").bind(user.telegram_id,note||"Выплата подтверждена владельцем",requestId).first();
   if(!updated)return reply({error:"Заявка уже была обработана."},409);
   return reply({success:true,status:"paid",message:"Заявка отмечена как выплаченная."});
  }
  const refund=Number(w.amount),sellerId=Number(w.seller_id);
  const result=await env.DB.batch([
   env.DB.prepare("UPDATE withdrawal_requests SET status='rejected',decided_at=CURRENT_TIMESTAMP,decided_by=?,decision_note=? WHERE id=? AND status='pending' AND EXISTS(SELECT 1 FROM users WHERE telegram_id=?)").bind(user.telegram_id,note||"Заявка отклонена владельцем",requestId,sellerId),
   env.DB.prepare("UPDATE users SET seller_balance=seller_balance+?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND changes()=1").bind(refund,sellerId),
   env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT ?,?,'withdrawal_refund',?,'Возврат средств по отклонённой заявке на вывод #'||? WHERE changes()=1").bind(sellerId,refund,"withdrawal_refund_"+requestId,requestId)
  ]);
  if(!Number(result?.[0]?.meta?.changes||0))return reply({error:"Заявка уже обработана или профиль продавца не найден."},409);
  if(!Number(result?.[1]?.meta?.changes||0)){
   console.error("withdrawal_refund_balance_update_failed",requestId,sellerId);
   return reply({error:"Не удалось вернуть средства. Обратитесь к владельцу; заявка отмечена для ручной проверки."},500);
  }
  return reply({success:true,status:"rejected",refunded:refund,message:"Заявка отклонена, средства возвращены продавцу."});
 }

 if(path==="/api/seller/dashboard"&&request.method==="GET"){
  if(!user||!["seller","admin","owner"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const [summary,products,trend,recent,wallet]=await Promise.all([
   env.DB.prepare("SELECT COUNT(*) AS orders_count,COALESCE(SUM(CASE WHEN status NOT IN ('refunded','cancelled') THEN amount ELSE 0 END),0) AS sales_total,COALESCE(SUM(CASE WHEN status IN ('paid','delivered','completed') AND NOT EXISTS(SELECT 1 FROM service_order_escrow e WHERE e.order_id=orders.id AND e.state<>'released') THEN amount-commission ELSE 0 END),0) AS earned_total,SUM(CASE WHEN status IN ('paid','processing') THEN 1 ELSE 0 END) AS open_orders,COUNT(DISTINCT buyer_id) AS buyers FROM orders WHERE seller_id=?").bind(user.telegram_id).first(),
   env.DB.prepare("SELECT COUNT(*) AS total_products,SUM(CASE WHEN status='active' THEN 1 ELSE 0 END) AS active_products,SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending_products,SUM(CASE WHEN status='sold' THEN 1 ELSE 0 END) AS sold_products FROM products WHERE seller_id=?").bind(user.telegram_id).first(),
   env.DB.prepare("SELECT date(created_at) AS day,COUNT(*) AS orders_count,COALESCE(SUM(amount),0) AS sales_total FROM orders WHERE seller_id=? AND created_at>=datetime('now','-29 days') AND status NOT IN ('refunded','cancelled') GROUP BY date(created_at) ORDER BY day ASC").bind(user.telegram_id).all(),
   env.DB.prepare("SELECT o.id,o.amount,o.commission,o.status,o.created_at,p.title,COALESCE(b.username,'Покупатель') AS buyer FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN users b ON b.telegram_id=o.buyer_id WHERE o.seller_id=? ORDER BY o.created_at DESC LIMIT 10").bind(user.telegram_id).all(),
   env.DB.prepare("SELECT seller_balance FROM users WHERE telegram_id=?").bind(user.telegram_id).first()
  ]);
  return reply({summary:summary||{},products:products||{},balance:Number(wallet?.seller_balance||0),trend:trend.results||[],recent:recent.results||[]});
 }

 if(path==="/api/seller/wallet"&&request.method==="GET"){
  if(!user||!["seller","admin","owner"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const [u,w]=await Promise.all([
   env.DB.prepare("SELECT seller_balance FROM users WHERE telegram_id=?").bind(user.telegram_id).first(),
   env.DB.prepare("SELECT id,amount,method,payout_details,status,created_at,decided_at,decision_note FROM withdrawal_requests WHERE seller_id=? ORDER BY created_at DESC LIMIT 50").bind(user.telegram_id).all()
  ]);
  return reply({balance:Number(u?.seller_balance||0),withdrawals:(w.results||[]).map(x=>({...x,payout_details:(()=>{try{return JSON.parse(x.payout_details||"{}")}catch{return {}}})()}))});
 }

 if(request.method==="POST"&&/^\/api\/products\/\d+\/delete$/.test(path)){
  if(!user||!["seller","admin","owner"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const id=Number(path.split("/")[3]),p=await env.DB.prepare("SELECT id,seller_id,status FROM products WHERE id=?").bind(id).first();
  if(!p)return reply({error:"Товар не найден."},404);
  if(user.role==="seller"&&Number(p.seller_id)!==Number(user.telegram_id))return reply({error:"Вы можете удалять только собственные товары."},403);
  if(p.status==="deleted")return reply({error:"Товар уже удалён."},400);
  await env.DB.batch([
    env.DB.prepare("UPDATE products SET status='deleted' WHERE id=?").bind(id),
    env.DB.prepare("UPDATE moderation_requests SET status='rejected',decision_note='Товар удалён владельцем или продавцом до решения',decided_by=?,decided_at=CURRENT_TIMESTAMP WHERE product_id=? AND kind IN ('product','product_delete') AND status='pending'").bind(user.telegram_id,id)
  ]);
  return reply({success:true,message:"Товар удалён из каталога."});
}
if(path==="/api/products/delete-request"&&request.method==="POST"){
  if(!user||user.role!=="support")return reply({error:"Недостаточно прав."},403);
  const d=await body(),id=Number(d.product_id),reason=String(d.reason||"").trim().slice(0,500);
  if(!Number.isSafeInteger(id)||id<1||reason.length<5)return reply({error:"Укажите товар и причину удаления (не менее 5 символов)."},400);
  const p=await env.DB.prepare("SELECT id,title,status FROM products WHERE id=?").bind(id).first();
  if(!p)return reply({error:"Товар не найден."},404);
  if(p.status!=="active")return reply({error:"Запросить удаление можно только для активного товара."},409);
  const prior=await env.DB.prepare("SELECT id FROM moderation_requests WHERE product_id=? AND kind='product_delete' AND status='pending'").bind(id).first();
  if(prior)return reply({error:"Для этого товара уже есть запрос на удаление."},409);
  const r=await env.DB.prepare("INSERT INTO moderation_requests(kind,requested_by,product_id,reason) VALUES('product_delete',?,?,?) RETURNING id").bind(user.telegram_id,id,reason).first();
  await send(env,8127900151,"Запрос поддержки на удаление товара #"+id+" («"+p.title+"»): "+reason).catch(e=>console.error("delete_request_notify",String(e?.message||e)));
  return reply({success:true,request_id:Number(r.id),message:"Запрос отправлен владельцу."});
 }
 if(path.startsWith("/api/moderation/products/")&&path.endsWith("/image")&&request.method==="GET"){
  if(!user||!["owner","admin","support"].includes(user.role))return new Response("Forbidden",{status:403});
  const parts=path.split("/"),id=Number(parts[4]);
  if(!Number.isSafeInteger(id)||id<1)return new Response("Not found",{status:404});
  const p=await env.DB.prepare("SELECT image_data,image_mime FROM products WHERE id=? AND status IN ('pending','active','frozen','rejected')").bind(id).first();
  if(!p?.image_data||!["image/jpeg","image/png","image/webp"].includes(p.image_mime))return new Response("Not found",{status:404});
  return new Response(Uint8Array.from(atob(p.image_data),c=>c.charCodeAt(0)),{headers:{"content-type":p.image_mime,"cache-control":"private, no-store"}});
}
if(path==="/api/moderation/pending"&&request.method==="GET"){
  if(!user||!["owner","admin","support"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const q=await env.DB.prepare("SELECT m.id,m.kind,m.requested_by,m.target_user_id,m.product_id,m.reason,m.duration_hours,m.status,m.created_at,p.title AS product_title,p.category,p.price,(p.image_data IS NOT NULL) AS has_image,u.username AS requested_username FROM moderation_requests m LEFT JOIN products p ON p.id=m.product_id LEFT JOIN users u ON u.telegram_id=m.requested_by WHERE m.status='pending' ORDER BY m.created_at ASC LIMIT 200").all();
  return reply(q.results||[]);
 }
 if(path==="/api/moderation/decision"&&request.method==="POST"){
  if(!user||!["owner","admin","support"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const d=await body(),id=Number(d.request_id),decision=String(d.decision||"");
  if(!Number.isSafeInteger(id)||id<1||!["approve","reject"].includes(decision))return reply({error:"Неверное решение."},400);
  const reqRow=await env.DB.prepare("SELECT id,kind,product_id,target_user_id,status FROM moderation_requests WHERE id=? AND status='pending'").bind(id).first();
  if(!reqRow)return reply({error:"Заявка уже обработана или не найдена."},404);
  if(["ban","product_delete"].includes(reqRow.kind)&&user.role!=="owner")return reply({error:"Это решение может принять только владелец."},403);
  const status=decision==="approve"?"approved":"rejected";
  if(reqRow.kind==="product"&&reqRow.product_id)await env.DB.prepare("UPDATE products SET status=? WHERE id=? AND status IN ('pending','active')").bind(decision==="approve"?"active":"deleted",reqRow.product_id).run();
  if(reqRow.kind==="product_delete"&&reqRow.product_id&&decision==="approve")await env.DB.prepare("UPDATE products SET status='deleted' WHERE id=?").bind(reqRow.product_id).run();
  if(reqRow.kind==="ban"&&reqRow.target_user_id&&decision==="approve"){const m=await env.DB.prepare("SELECT duration_hours,reason FROM moderation_requests WHERE id=?").bind(id).first();await env.DB.prepare("UPDATE users SET is_banned=1,banned_until=CASE WHEN ? IS NULL THEN NULL ELSE datetime('now','+'||?||' hours') END,banned_reason=?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=?").bind(m?.duration_hours??null,m?.duration_hours??null,m?.reason||"Блокировка по запросу поддержки",reqRow.target_user_id).run();}
  await env.DB.prepare("UPDATE moderation_requests SET status=?,decided_by=?,decision_note=?,decided_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'").bind(status,user.telegram_id,String(d.note||"").slice(0,500),id).run();
  return reply({success:true,status});
 }
 if(path==="/api/owner/role"&&request.method==="POST"){
  if(!user||user.role!=="owner")return reply({error:"Недостаточно прав."},403);
  const d=await body(),id=Number(d.telegram_id),role=String(d.role||"");
  if(!Number.isSafeInteger(id)||id<1||!["user","seller","support","admin"].includes(role)||id===8127900151)return reply({error:"Недопустимый пользователь или роль."},400);
  const result=await env.DB.prepare("UPDATE users SET role=?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=?").bind(role,id).run();
  if(!Number(result?.meta?.changes||0))return reply({error:"Пользователь не найден."},404);
  return reply({success:true,role});
 }

 if(path==="/api/support/ban-request"&&request.method==="POST"){
  if(!user||!["owner","support"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const d=await body(),target=Number(d.telegram_id),reason=String(d.reason||"").trim().slice(0,500);
  const hours=d.duration_hours===null||d.duration_hours===undefined||d.duration_hours===""?null:Number(d.duration_hours);
  if(!Number.isSafeInteger(target)||target<1||target===8127900151||!reason||(hours!==null&&(!Number.isInteger(hours)||hours<1||hours>8760)))return reply({error:"Укажите Telegram ID, причину и корректный срок либо оставьте срок пустым для постоянной блокировки."},400);
  const exists=await env.DB.prepare("SELECT telegram_id FROM users WHERE telegram_id=?").bind(target).first();
  if(!exists)return reply({error:"Пользователь не найден."},404);
  const created=await env.DB.prepare("INSERT INTO moderation_requests(kind,requested_by,target_user_id,reason,duration_hours) VALUES('ban',?,?,?,?) RETURNING id").bind(user.telegram_id,target,reason,hours).first();
  await send(env,8127900151,"Запрос на блокировку пользователя. Заявка #"+created.id+"; Telegram ID "+target+"; срок "+(hours===null?"навсегда":hours+" ч.")+"; причина: "+reason).catch(()=>{});
  return reply({success:true,request_id:Number(created.id),message:"Запрос отправлен владельцу. Ожидайте решения."});
}
if(path.startsWith("/api/support/user/")&&request.method==="GET"){
  if(!user||!["owner","support","admin"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const target=Number(path.slice("/api/support/user/".length));
  if(!Number.isSafeInteger(target)||target<1)return reply({error:"Некорректный Telegram ID."},400);
  const [u,ledger,purchases,sales,transfers]=await Promise.all([
    env.DB.prepare("SELECT telegram_id,username,role,balance,is_banned,banned_until,banned_reason,created_at FROM users WHERE telegram_id=?").bind(target).first(),
    env.DB.prepare("SELECT amount,type,description,created_at FROM transactions WHERE telegram_id=? ORDER BY created_at DESC LIMIT 200").bind(target).all(),
    env.DB.prepare("SELECT o.id,o.amount,o.status,o.created_at,p.title,COALESCE(s.display_name,s.username,'Продавец') AS store_name FROM orders o JOIN products p ON p.id=o.product_id JOIN users s ON s.telegram_id=o.seller_id WHERE o.buyer_id=? ORDER BY o.created_at DESC LIMIT 100").bind(target).all(),
    env.DB.prepare("SELECT o.id,o.amount,o.status,o.created_at,p.title,COALESCE(b.display_name,b.username,'Покупатель') AS buyer_name FROM orders o JOIN products p ON p.id=o.product_id JOIN users b ON b.telegram_id=o.buyer_id WHERE o.seller_id=? ORDER BY o.created_at DESC LIMIT 100").bind(target).all(),
    env.DB.prepare("SELECT id,amount,status,created_at,recipient_id,sender_id FROM balance_transfer_codes WHERE sender_id=? OR recipient_id=? ORDER BY created_at DESC LIMIT 100").bind(target,target).all()
  ]);
  if(!u)return reply({error:"Пользователь не найден."},404);
  return reply({user:u,transactions:ledger.results||[],purchases:purchases.results||[],sales:sales.results||[],transfers:transfers.results||[]});
}
if(path.startsWith("/api/support/actions/")&&path.endsWith("/review")&&request.method==="POST"){
  if(!user||!["owner","admin"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const parts=path.split("/"),actionId=Number(parts[4]),d=await body(),decision=String(d.decision||"").toLowerCase();
  const status=["approve","approved"].includes(decision)?"approved":["reject","rejected"].includes(decision)?"rejected":null;
  if(!Number.isSafeInteger(actionId)||actionId<1||!status)return reply({error:"Проверьте заявку и решение."},400);
  const action=await env.DB.prepare("SELECT id,ticket_id,user_id,action_type,status FROM support_action_requests WHERE id=? AND status='pending'").bind(actionId).first();
  if(!action)return reply({error:"Запрос уже обработан или не найден."},404);
  const note=String(d.note||"").trim().slice(0,500);
  const updated=await env.DB.prepare("UPDATE support_action_requests SET status=?,reviewed_by=?,review_note=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'").bind(status,user.telegram_id,note,actionId).run();
  if(!Number(updated?.meta?.changes||0))return reply({error:"Запрос уже обработан."},409);
  const message=status==="approved"?"Запрос поддержки №"+actionId+" одобрен. Дальнейшая обработка будет выполнена сотрудником вручную; автоматического списания или возврата не было.":"Запрос поддержки №"+actionId+" отклонён. "+(note||"По дополнительным вопросам обратитесь в поддержку.");
  await send(env,action.user_id,message).catch(()=>{});
  return reply({success:true,status});
}
if(path==="/api/support/tickets"&&request.method==="GET"){
  if(!user)return reply({error:"Необходимо войти."},401);
  const staff=["owner","admin","support"].includes(user.role);
  const q=staff
   ?await env.DB.prepare("SELECT t.id,t.user_id,t.status,t.subject,t.created_at,t.updated_at,u.username FROM support_tickets t JOIN users u ON u.telegram_id=t.user_id ORDER BY t.updated_at DESC LIMIT 100").all()
   :await env.DB.prepare("SELECT id,user_id,status,subject,created_at,updated_at,NULL AS username FROM support_tickets WHERE user_id=? ORDER BY updated_at DESC LIMIT 50").bind(user.telegram_id).all();
  return reply({tickets:q.results||[],is_staff:staff,can_approve:["owner","admin"].includes(user.role)});
 }
 if(path==="/api/support/tickets"&&request.method==="POST"){
  if(!user)return reply({error:"Необходимо войти."},401);
  const d=await body(),message=String(d.message||"").trim().slice(0,4000);
  if(message.length<2)return reply({error:"Напишите сообщение."},400);
  const ticket=await env.DB.prepare("INSERT INTO support_tickets(user_id,source,status,subject) VALUES(?,'web','human','Обращение в поддержку') RETURNING id").bind(user.telegram_id).first();
  await env.DB.prepare("INSERT INTO support_messages(ticket_id,sender_id,sender_role,body) VALUES(?,?,'user',?)").bind(ticket.id,user.telegram_id,message).run();
  let notificationSent=false;
  try { await send(env,8127900151,"📩 Новое обращение #"+ticket.id+" от "+(user.username?"@"+user.username:user.telegram_id)+" (ID "+user.telegram_id+"):\n"+message+"\n\nОтвет: /reply "+ticket.id+" текст ответа"); await env.DB.prepare("UPDATE support_tickets SET owner_notified_at=CURRENT_TIMESTAMP WHERE id=?").bind(ticket.id).run(); notificationSent=true; }
  catch(e){console.error("support_notify_failed",String(e?.message||e));}
  return reply({success:true,ticket_id:Number(ticket.id),notificationSent});
 }
 if(path.startsWith("/api/support/tickets/")&&path.endsWith("/messages")&&request.method==="GET"){
  if(!user)return reply({error:"Необходимо войти."},401);
  const id=Number(path.split("/")[4]),staff=["owner","admin","support"].includes(user.role);
  if(!Number.isSafeInteger(id)||id<1)return reply({error:"Неверное обращение."},400);
  const ticket=await env.DB.prepare("SELECT id,user_id,status FROM support_tickets WHERE id=?").bind(id).first();
  if(!ticket||(!staff&&Number(ticket.user_id)!==Number(user.telegram_id)))return reply({error:"Обращение не найдено."},404);
  const q=await env.DB.prepare("SELECT sender_id,sender_role,body,created_at FROM support_messages WHERE ticket_id=? ORDER BY created_at ASC,id ASC LIMIT 300").bind(id).all();
  return reply({messages:q.results||[]});
 }
 if(path.startsWith("/api/support/tickets/")&&path.endsWith("/messages")&&request.method==="POST"){
  if(!user)return reply({error:"Необходимо войти."},401);
  const id=Number(path.split("/")[4]),d=await body(),message=String(d.message||"").trim().slice(0,4000),staff=["owner","admin","support"].includes(user.role);
  if(!Number.isSafeInteger(id)||id<1||message.length<2)return reply({error:"Проверьте обращение и сообщение."},400);
  const ticket=await env.DB.prepare("SELECT id,user_id,status FROM support_tickets WHERE id=?").bind(id).first();
  if(!ticket||(!staff&&Number(ticket.user_id)!==Number(user.telegram_id)))return reply({error:"Обращение не найдено."},404);
  if(!staff&&ticket.status==="closed")return reply({error:"Обращение закрыто."},409);
  const role=staff?user.role:"user";
  await env.DB.prepare("INSERT INTO support_messages(ticket_id,sender_id,sender_role,body) VALUES(?,?,?,?)").bind(id,user.telegram_id,role,message).run();
  await env.DB.prepare("UPDATE support_tickets SET status=CASE WHEN status='closed' THEN status ELSE 'human' END,updated_at=CURRENT_TIMESTAMP,owner_notified_at=CASE WHEN ?=1 THEN owner_notified_at ELSE NULL END WHERE id=?").bind(staff?1:0,id).run();
  if(staff){await send(env,ticket.user_id,"💬 Ответ поддержки по обращению #"+id+":\n\n"+message).catch(e=>console.error("support_user_notice",String(e?.message||e)));}
  else{const u=await env.DB.prepare("SELECT username FROM users WHERE telegram_id=?").bind(user.telegram_id).first();try{await send(env,8127900151,"📩 Новое сообщение в обращении #"+id+" от "+(u?.username?"@"+u.username:user.telegram_id)+":\n"+message+"\n\nОтвет: /reply "+id+" текст ответа");await env.DB.prepare("UPDATE support_tickets SET owner_notified_at=CURRENT_TIMESTAMP WHERE id=?").bind(id).run();}catch(e){console.error("support_notify_failed",String(e?.message||e));}}
  return reply({success:true});
 }
 if(path.startsWith("/api/support/tickets/")&&path.endsWith("/actions")&&request.method==="GET"){
  if(!user||!["owner","admin","support"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const id=Number(path.split("/")[4]);if(!Number.isSafeInteger(id)||id<1)return reply({error:"Неверное обращение."},400);
  const q=await env.DB.prepare("SELECT id,action_type,details,status,created_at,review_note FROM support_action_requests WHERE ticket_id=? ORDER BY created_at DESC").bind(id).all();
  return reply({actions:q.results||[]});
 }

 if(path==="/api/admin/action"&&request.method==="POST"){
  if(!user||!["owner","admin"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  const d=await body(),action=String(d.action||"");
  if(action==="stats"){
   const q=await env.DB.prepare("SELECT (SELECT COUNT(*) FROM users) AS totalUsers,(SELECT COALESCE(SUM(balance),0) FROM users) AS totalBalance").first();
   return reply(q||{totalUsers:0,totalBalance:0});
  }
  if(action==="balance")return reply({error:"Ручная корректировка баланса временно отключена до восстановления полного журнала операций."},503);
  if(!["ban","unban"].includes(action))return reply({error:"Неизвестное действие."},400);
  if(user.role!=="owner")return reply({error:"Блокировать и разблокировать пользователей может только владелец."},403);
  const id=Number(d.target_id);
  if(!Number.isSafeInteger(id)||id<1||id===8127900151)return reply({error:"Недопустимый Telegram ID."},400);
  if(action==="unban"){
   const r=await env.DB.prepare("UPDATE users SET is_banned=0,banned_until=NULL,banned_reason=NULL,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=?").bind(id).run();
   if(!Number(r?.meta?.changes||0))return reply({error:"Пользователь не найден."},404);
   return reply({success:true,message:"Блокировка снята."});
  }
  const hours=d.duration_hours===null||d.duration_hours===undefined||d.duration_hours===""?null:Math.floor(Number(d.duration_hours));
  if(hours!==null&&(!Number.isInteger(hours)||hours<1||hours>8760))return reply({error:"Срок блокировки должен быть от 1 до 8760 часов или пустым для бессрочной блокировки."},400);
  const reason=String(d.reason||"Нарушение правил магазина").trim().slice(0,500);
  const r=await env.DB.prepare("UPDATE users SET is_banned=1,banned_until=CASE WHEN ? IS NULL THEN NULL ELSE datetime('now','+'||?||' hours') END,banned_reason=?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=?").bind(hours,hours,reason,id).run();
  if(!Number(r?.meta?.changes||0))return reply({error:"Пользователь не найден."},404);
  return reply({success:true,message:"Пользователь заблокирован."});
 }
 if(path==="/api/payment/create"&&request.method==="POST"){
  if(!user)return reply({error:"Необходимо войти через Telegram."},401);
  const d=await body(),method=String(d.method||"").toLowerCase(),amount=Math.round(Number(d.amount)*100)/100;
  if(!Number.isFinite(amount)||amount<10||amount>100000)return reply({error:"Сумма должна быть от 10 до 100 000 ₽."},400);
  if(method==="telegram_stars"&&!Number.isInteger(amount))return reply({error:"Для оплаты Stars укажите целое количество рублей. 1 ⭐ = 1 ₽."},400);
  if(!["cryptobot","sbp","crypto","telegram_stars","crystalpay"].includes(method))return reply({error:"Этот способ оплаты пока недоступен."},400);
  if(method==="cryptobot"&&!env.CRYPTOPAY_API_TOKEN)return reply({error:"Crypto Pay ещё не настроен в Cloudflare Secrets. Платёж не создан."},503);
  if(method==="crystalpay"&&(!env.CRYSTALPAY_LOGIN||!env.CRYSTALPAY_SECRET||!env.CRYSTALPAY_SALT))return reply({error:"Crystal Pay ещё не настроен в Cloudflare Secrets. Платёж не создан."},503);
  if((method==="sbp"||method==="crypto")&&(!env.ROLLYPAY_API_KEY||!env.ROLLYPAY_SIGNING_SECRET))return reply({error:"RollyPay ещё не настроен в Cloudflare Secrets. Платёж не создан."},503);
  const provider=method,currency=method==="telegram_stars"?"XTR":"RUB",idem="wts_"+siteHex(crypto.getRandomValues(new Uint8Array(16)));
  const created=await env.DB.prepare("INSERT INTO payments(provider,telegram_id,amount,currency,status,idempotency_key,expires_at) VALUES(?,?,?,?,'pending',?,datetime('now','+1 hour')) RETURNING id").bind(provider,user.telegram_id,amount,currency,idem).first();
  const paymentId=Number(created?.id||0);if(!paymentId)return reply({error:"Не удалось создать запись платежа."},503);
  try{
   let externalId="",paymentUrl="",providerResult={};
   if(method==="telegram_stars"){
    const invoiceLink=await tg(env,"createInvoiceLink",{
     title:"Пополнение WORLD TG SHOP",
     description:"Пополнение баланса на "+Math.trunc(amount)+" ₽",
     payload:String(paymentId),
     provider_token:"",
     currency:"XTR",
     prices:[{label:"Пополнение баланса",amount:Math.trunc(amount)}]
    });
    if(typeof invoiceLink!=="string"||!invoiceLink.startsWith("https://t.me/"))throw new Error("Telegram не вернул ссылку на счёт Stars.");
    await env.DB.prepare("UPDATE payments SET provider_payload=? WHERE id=?").bind(JSON.stringify({invoiceLink,currency:"XTR",stars:Math.trunc(amount)}),paymentId).run();
    return reply({success:true,paymentId,invoiceLink,paymentUrl:invoiceLink});
   }
   if(method==="crystalpay"){
    const invoice=await createCrystalPayInvoice(env,amount,paymentId);
    externalId=invoice.id;paymentUrl=invoice.url;providerResult=invoice.data;
   }else if(method==="cryptobot"){
    const payload={currency_type:"fiat",fiat:"RUB",amount:amount.toFixed(2),accepted_assets:"USDT,TON,BTC,ETH,LTC,BNB,TRX,USDC",description:"Пополнение WORLD TG SHOP #"+paymentId,payload:String(paymentId),expires_in:3600,allow_comments:false,allow_anonymous:false};
    const response=await fetch("https://pay.crypt.bot/api/createInvoice",{method:"POST",headers:{"content-type":"application/json","Crypto-Pay-API-Token":env.CRYPTOPAY_API_TOKEN},body:JSON.stringify(payload)});
    providerResult=await response.json().catch(()=>({}));
    if(!response.ok||!providerResult.ok||!providerResult.result?.invoice_id)throw new Error("Crypto Pay не создал счёт.");
    externalId=String(providerResult.result.invoice_id);
    paymentUrl=String(providerResult.result.bot_invoice_url||providerResult.result.web_app_invoice_url||"");
   }else{
    const nonce=siteHex(crypto.getRandomValues(new Uint8Array(16)));
    const payload={amount:amount.toFixed(2),payment_currency:"RUB",payment_method:method,order_id:"wts_"+paymentId,description:"Пополнение WORLD TG SHOP #"+paymentId,success_redirect_url:SITE_URL+"profile?payment=success",fail_redirect_url:SITE_URL+"profile?payment=failed"};
    const response=await fetch("https://rollypay.io/api/v1/payments",{method:"POST",headers:{"content-type":"application/json","X-API-Key":env.ROLLYPAY_API_KEY,"X-Nonce":nonce},body:JSON.stringify(payload)});
    providerResult=await response.json().catch(()=>({}));
    if(!response.ok||!providerResult.payment_id)throw new Error("RollyPay не создал счёт.");
    externalId=String(providerResult.payment_id);paymentUrl=String(providerResult.pay_url||"");
   }
   if(!/^https:\/\//i.test(paymentUrl))throw new Error("Провайдер не вернул безопасную HTTPS-ссылку на оплату.");
   await env.DB.prepare("UPDATE payments SET provider_payment_id=?,provider_payload=? WHERE id=?").bind(externalId,JSON.stringify(providerResult).slice(0,12000),paymentId).run();
   return reply({success:true,paymentId,paymentUrl});
  }catch(error){
   await env.DB.prepare("UPDATE payments SET status='failed',provider_payload=? WHERE id=? AND status='pending'").bind(JSON.stringify({error:String(error?.message||error)}),paymentId).run();
   console.error("payment_create_failed",method,paymentId,String(error?.message||error));
   return reply({error:"Не удалось создать платёж у провайдера. Деньги не списаны. Попробуй позже."},502);
  }
 }
 if(path==="/api/payment/manual-transfer"&&request.method==="POST")return reply({error:"Ручное подтверждение платежей временно отключено."},503);
 if(path.startsWith("/api/payment/status/")&&request.method==="GET"){
  if(!user)return reply({error:"Необходимо войти."},401);
  const id=Number(path.split("/")[4]);if(!Number.isSafeInteger(id)||id<1)return reply({error:"Неверный номер платежа."},400);
  const p=await env.DB.prepare("SELECT id,amount,currency,status,provider,expires_at,created_at FROM payments WHERE id=? AND telegram_id=?").bind(id,user.telegram_id).first();
  if(!p)return reply({error:"Платёж не найден."},404);
  return reply(p);
 }

 if(path.startsWith("/api/orders/")&&path.endsWith("/refund")&&request.method==="POST"){
  if(!user||!["owner","support"].includes(user.role))return reply({error:"Недостаточно прав."},403);
  return reply({error:"Автоматический возврат временно отключён до сверки финансового журнала. Заказ и баланс не изменены; передайте запрос владельцу на ручную проверку."},503);
}
if(path==="/api/buy"&&request.method==="POST"){
  if(!user)return reply({error:"Необходимо войти через Telegram."},401);
  if(user.is_banned&&(!user.banned_until||Date.parse(user.banned_until)>Date.now()))return reply({error:"Ваш аккаунт заблокирован."},403);
  const d=await body(),productId=Number(d.product_id);
  if(!Number.isSafeInteger(productId)||productId<1)return reply({error:"Неверный товар."},400);
  const product=await env.DB.prepare("SELECT p.id,p.title,p.description,p.price,p.category,p.product_type,p.private_data,p.seller_id,p.status,COALESCE(u.display_name,u.username,'Продавец') AS seller_name FROM products p JOIN users u ON u.telegram_id=p.seller_id WHERE p.id=?").bind(productId).first();
  if(!product)return reply({error:"Товар не найден."},404);
  if(product.status==="frozen")return reply({error:"Товар временно заморожен."},409);
  if(product.status!=="active")return reply({error:"Товар больше недоступен для покупки."},404);
  if(Number(product.seller_id)===Number(user.telegram_id)&&!(product.product_type==="vpn_subscription"&&String(user.telegram_id)===OWNER_ID))return reply({error:"Нельзя купить собственный товар."},400);
  const type=product.product_type||"standard";
  let vpnMeta=null;
  if(type==="vpn_subscription"){try{vpnMeta=JSON.parse(String(product.private_data||"{}"));}catch{return reply({error:"Настройки VPN-товара повреждены. Обратитесь в поддержку."},503);}const requestedRegion=String(d.details?.region||vpnMeta.region||"").toLowerCase();if(!["es","de"].includes(requestedRegion)||!VPN_TARIFFS[vpnMeta.term_code]||Math.round(Number(product.price))!==VPN_TARIFFS[vpnMeta.term_code])return reply({error:"Выберите доступный регион VPN и проверьте тариф."},409);vpnMeta.region=requestedRegion;}
  if(["google_account","playstation_account","roblox_account","telegram_account"].includes(type))return reply({error:"Продажа и передача учётных данных отключены. Используйте официальные подарочные карты и цифровые коды.",delivery_unavailable:true},403);if(type==="digital_key"){if(!env.DIGITAL_DATA_ENCRYPTION_KEY)return reply({error:"Защищённая выдача цифровых ключей временно недоступна. Деньги не списаны."},503);const stock=await env.DB.prepare("SELECT id FROM digital_code_inventory WHERE product_id=? AND status='available' LIMIT 1").bind(productId).first();if(!stock)return reply({error:"Цифровые ключи закончились. Попробуйте позже."},409);}
  let autoGiftCard=null;if(type==="gift_card"){try{autoGiftCard=await openDigitalData(env,product.private_data);if(!autoGiftCard.code||!autoGiftCard.region||!autoGiftCard.denomination)throw new Error("gift_card_fields_missing");}catch{return reply({error:"Данные подарочной карты не готовы к выдаче. Деньги не списаны.",delivery_unavailable:true},503);}}
  const quantity=["telegram_stars","telegram_premium","robux"].includes(type)?Number(d.quantity):1;
  if(type==="telegram_stars"&&(!Number.isInteger(quantity)||quantity<50||quantity>10000))return reply({error:"Количество Telegram Stars должно быть от 50 до 10 000."},400);
  if(type==="telegram_premium"&&![3,6,12].includes(quantity))return reply({error:"Telegram Premium доступен на 3, 6 или 12 месяцев."},400);
  if(type==="robux"&&(!Number.isInteger(quantity)||quantity<10||quantity>100000))return reply({error:"Количество Robux должно быть от 10 до 100 000."},400);
  const details=d.details&&typeof d.details==="object"&&!Array.isArray(d.details)?d.details:{},clean={};
  if(type==="robux"){
   const roblox=String(details.roblox_username||"").trim(),telegram=String(details.telegram_username||"").trim().replace(/^@/,"");
   if(!/^[A-Za-z0-9_]{3,20}$/.test(roblox)||!/^[A-Za-z0-9_]{5,32}$/.test(telegram))return reply({error:"Укажите корректные username Roblox и Telegram."},400);
   clean.roblox_username=roblox;clean.telegram_username="@"+telegram;clean.robux_quantity=quantity;
  }else if(type==="channel_customization"){
   const owner=String(details.owner_username||"").trim().replace(/^@/,""),channel=String(details.channel_url||"").trim();
   if(!/^[A-Za-z0-9_]{5,32}$/.test(owner)||!/^https:\/\/(t\.me|telegram\.me)\//i.test(channel)||channel.length>300)return reply({error:"Укажите Telegram username владельца и ссылку на канал."},400);
   clean.owner_username="@"+owner;clean.channel_url=channel;
  }else if(type==="telegram_stars"||type==="telegram_premium"){
   const recipient=String(details.recipient_username||"").trim().replace(/^@/,"");
   if(!/^[A-Za-z0-9_]{5,32}$/.test(recipient))return reply({error:"Укажите корректный username получателя Telegram."},400);
   clean.recipient_username="@"+recipient;
   if(type==="telegram_stars")clean.quantity=quantity;else clean.duration_months=quantity;
  }else if(type==="vpn_subscription"){const region=String(details.region||"").toLowerCase();if(region){if(!["es","de"].includes(region))return reply({error:"Выберите регион подключения: Германия или Испания."},400);clean.region=region;}}else if(type==="subscription"||type==="loyalty_points"){
   const accountName=String(details.account||"").trim().slice(0,120);
   if(accountName.length<3)return reply({error:"Укажите аккаунт или идентификатор для зачисления."},400);
   clean.account=accountName;
  }
  const premiumPrice=({3:1143.68,6:1470.45,12:2614.13})[quantity];const originalAmount=type==="telegram_premium"&&Number(product.seller_id)===8127900151?premiumPrice:Math.round(Number(product.price)*quantity*100)/100;
  if(!Number.isFinite(originalAmount)||originalAmount<=0||originalAmount>1e7)return reply({error:"Некорректная стоимость заказа."},400);
  const promoCode=String(d.promo_code||"").trim().toUpperCase();if(type==="vpn_subscription"&&promoCode)return reply({error:"Для VPN-подписок промокоды пока не применяются."},400);let promoRecord=null,promoDiscount=0;if(promoCode){if(!/^[A-Z0-9-]{4,40}$/.test(promoCode))return reply({error:"Проверьте промокод."},400);promoRecord=await env.DB.prepare("SELECT id,code,promo_type,value,max_uses,uses_count,expires_at,is_active FROM promo_codes WHERE code=? AND is_active=1").bind(promoCode).first();if(!promoRecord)return reply({error:"Промокод не найден или отключён."},400);if(!["discount_fixed","discount_percent"].includes(promoRecord.promo_type))return reply({error:"Этот промокод предназначен для пополнения баланса, а не для покупки."},400);if(promoRecord.expires_at&&Date.parse(promoRecord.expires_at)<=Date.now())return reply({error:"Срок действия промокода истёк."},400);if(Number(promoRecord.uses_count)>=Number(promoRecord.max_uses))return reply({error:"Лимит активаций промокода исчерпан."},400);if(await latestPromoRedemption(env,user.telegram_id))return reply({error:promoCooldownMessage()},429);const used=await env.DB.prepare("SELECT 1 AS used FROM promo_redemptions WHERE promo_id=? AND user_id=?").bind(promoRecord.id,user.telegram_id).first();if(used)return reply({error:"Вы уже использовали этот промокод."},400);promoDiscount=promoRecord.promo_type==="discount_percent"?Math.round(originalAmount*Number(promoRecord.value))/100:Math.round(Number(promoRecord.value)*100)/100;promoDiscount=Math.min(promoDiscount,Math.max(0,originalAmount-0.01));}const amount=Math.round((originalAmount-promoDiscount)*100)/100,fee=Math.round(amount*3)/100,sellerAmount=Math.round((amount-fee)*100)/100;
  let idem=String(request.headers.get("idempotency-key")||"").trim();
  if(!/^[A-Za-z0-9._:-]{8,120}$/.test(idem))idem=siteHex(crypto.getRandomValues(new Uint8Array(16)));
  const prior=await env.DB.prepare("SELECT order_id FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=?").bind(user.telegram_id,idem).first();
  if(prior?.order_id)return reply({success:true,order_id:Number(prior.order_id),total:amount,quantity,duplicate:true});
  if(type==="vpn_subscription"&&vpnMeta?.term_code==="1d"){const trialUsed=await env.DB.prepare("SELECT 1 AS used FROM vpn_trial_claims WHERE telegram_id=?").bind(user.telegram_id).first();if(trialUsed)return reply({error:"Пробную VPN-подписку на 1 день можно купить только один раз на аккаунт. Выберите платный тариф."},409);}
  const buyerDetails=JSON.stringify(clean),single=["gift_card"].includes(type),serviceTask=type==="service_task";
  // VPN purchases use a dedicated minimal transaction. This avoids unrelated
  // product-delivery statements aborting the entire order batch.
  if(type==="vpn_subscription"){
   try{
    await env.DB.batch([
     env.DB.prepare("INSERT OR IGNORE INTO vpn_trial_claims(telegram_id,idempotency_key) SELECT ?,? WHERE ?='1d' AND EXISTS(SELECT 1 FROM users WHERE telegram_id=? AND balance>=?) AND NOT EXISTS(SELECT 1 FROM vpn_trial_claims WHERE telegram_id=?)").bind(user.telegram_id,idem,vpnMeta.term_code,user.telegram_id,amount,user.telegram_id),
     env.DB.prepare("UPDATE users SET balance=balance-?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND balance>=? AND EXISTS(SELECT 1 FROM products WHERE id=? AND status='active' AND product_type='vpn_subscription' AND (seller_id<>? OR (?='vpn_subscription' AND ?=?))) AND (?<>'1d' OR EXISTS(SELECT 1 FROM vpn_trial_claims WHERE telegram_id=? AND idempotency_key=?))").bind(amount,user.telegram_id,amount,productId,user.telegram_id,type,user.telegram_id,OWNER_ID,vpnMeta.term_code,user.telegram_id,idem),
     env.DB.prepare("INSERT INTO orders(buyer_id,seller_id,product_id,amount,commission,status,buyer_details) SELECT ?,p.seller_id,p.id,?,?,'paid',? FROM products p WHERE p.id=? AND p.status='active' AND changes()=1 RETURNING id").bind(user.telegram_id,amount,fee,buyerDetails,productId),
     env.DB.prepare("INSERT INTO web_purchase_keys(telegram_id,idempotency_key,order_id) SELECT ?,?,last_insert_rowid() WHERE changes()=1").bind(user.telegram_id,idem),
     env.DB.prepare("INSERT INTO vpn_subscription_deliveries(order_id,region,term_code,amount_rub,status) SELECT order_id,?,?,?,'pending' FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL").bind(vpnMeta.region,vpnMeta.term_code,Math.round(Number(product.price)),user.telegram_id,idem),
     env.DB.prepare("UPDATE vpn_trial_claims SET order_id=(SELECT order_id FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=?) WHERE telegram_id=? AND idempotency_key=? AND EXISTS(SELECT 1 FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL)").bind(user.telegram_id,idem,user.telegram_id,idem,user.telegram_id,idem),
     env.DB.prepare("UPDATE users SET seller_balance=seller_balance+?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND telegram_id<>? AND EXISTS(SELECT 1 FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL)").bind(sellerAmount,product.seller_id,user.telegram_id,user.telegram_id,idem),
     env.DB.prepare("INSERT INTO shop_wallet(id,balance,updated_at) SELECT 1,?,CURRENT_TIMESTAMP WHERE EXISTS(SELECT 1 FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL) ON CONFLICT(id) DO UPDATE SET balance=shop_wallet.balance+excluded.balance,updated_at=CURRENT_TIMESTAMP").bind(fee,user.telegram_id,idem),
     env.DB.prepare("INSERT INTO shop_ledger(amount,kind,reference,description) SELECT ?,'commission','order_'||order_id||'_fee','Комиссия 3% по VPN-заказу' FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL").bind(fee,user.telegram_id,idem),
     env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT ?,?,'purchase','order_'||order_id,'Покупка VPN-подписки' FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL UNION ALL SELECT ?,?,'sale','order_'||order_id||'_seller','Продажа VPN-подписки' FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL AND ?<>?").bind(user.telegram_id,-amount,user.telegram_id,idem,product.seller_id,sellerAmount,user.telegram_id,idem,product.seller_id,user.telegram_id)
    ]);
   }catch(e){
    console.error("vpn_purchase_batch_failed",JSON.stringify({product_id:productId,buyer_id:String(user.telegram_id),error:String(e?.message||e)}));
    return reply({error:"Не удалось создать VPN-заказ. Баланс не списан. Техническая ошибка записана для исправления."},503);
   }
   const savedVpn=await env.DB.prepare("SELECT order_id FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=?").bind(user.telegram_id,idem).first();
   const vpnOrderId=Number(savedVpn?.order_id||0);
   if(!vpnOrderId){
    if(vpnMeta.term_code==="1d"&&await env.DB.prepare("SELECT 1 AS used FROM vpn_trial_claims WHERE telegram_id=?").bind(user.telegram_id).first())return reply({error:"Пробная VPN-подписка на 1 день доступна только один раз на аккаунт."},409);
    const fresh=await env.DB.prepare("SELECT balance FROM users WHERE telegram_id=?").bind(user.telegram_id).first();
    return reply({error:Number(fresh?.balance||0)<amount?"Недостаточно средств на балансе.":"Не удалось создать заказ: товар изменился или уже недоступен."},400);
   }
   await recordReferralReward(env,vpnOrderId,user.telegram_id).catch(e=>console.error("referral_reward_record_failed",vpnOrderId,String(e?.message||e)));
   let delivery=null;
   try{delivery=await ensureVpnSubscriptionDelivery(env,vpnOrderId);}catch(e){console.error("vpn_subscription_delivery_pending",vpnOrderId,String(e?.message||e));}
   const buyerText=delivery
    ?"✅ VPN-ПОДПИСКА АКТИВИРОВАНА\nЗаказ #"+vpnOrderId+"\nРегион: "+(delivery.region==="es"?"Испания":"Германия")+"\nДоступ до: "+new Date(delivery.expires_at*1000).toLocaleString("ru-RU")+"\n\nСсылка: "+delivery.subscription_url
    :"✅ ЗАКАЗ СОЗДАН\nЗаказ #"+vpnOrderId+"\nVPN-подписка: "+product.title+"\nСумма: "+amount.toFixed(2)+" ₽\n\n⏳ Сервер выдаёт доступ. Ссылка появится в разделе «Мои заказы» автоматически.";
   await send(env,user.telegram_id,buyerText,delivery?{inline_keyboard:[[{text:"🔗 Открыть VPN-подписку",url:delivery.subscription_url}]]}:undefined).catch(e=>console.error("vpn_buyer_message_failed",vpnOrderId,String(e?.message||e)));
   if(Number(product.seller_id)!==Number(user.telegram_id))await send(env,product.seller_id,"🛒 Продажа VPN-подписки #"+vpnOrderId+"\n"+product.title+" · "+amount.toFixed(2)+" ₽\nК начислению: "+sellerAmount.toFixed(2)+" ₽").catch(()=>{});
   if(String(user.telegram_id)!==OWNER_ID)await send(env,OWNER_ID,"🔔 Новый VPN-заказ #"+vpnOrderId+" · "+product.title+" · "+amount.toFixed(2)+" ₽").catch(()=>{});
   return reply({success:true,message:"VPN-заказ успешно создан.",order_id:vpnOrderId,total:amount,quantity,vpn_delivery_pending:!delivery,...(delivery?{delivery}:{})});
  }
  let result;
  try{
   result=await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO vpn_trial_claims(telegram_id,idempotency_key) SELECT ?,? WHERE ?='vpn_subscription' AND ?='1d' AND EXISTS(SELECT 1 FROM users WHERE telegram_id=? AND balance>=?) AND EXISTS(SELECT 1 FROM products WHERE id=? AND status='active' AND (seller_id<>? OR (?='vpn_subscription' AND ?=?))) AND NOT EXISTS(SELECT 1 FROM vpn_trial_claims WHERE telegram_id=?)").bind(user.telegram_id,idem,type,vpnMeta?.term_code||"",user.telegram_id,amount,productId,user.telegram_id,type,user.telegram_id,OWNER_ID,user.telegram_id),
    env.DB.prepare("UPDATE users SET balance=balance-?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND balance>=? AND EXISTS(SELECT 1 FROM products WHERE id=? AND status='active' AND (seller_id<>? OR (?='vpn_subscription' AND ?=?))) AND (?<>'digital_key' OR EXISTS(SELECT 1 FROM digital_code_inventory WHERE product_id=? AND status='available')) AND (?='' OR EXISTS(SELECT 1 FROM promo_codes pc WHERE pc.code=? AND pc.is_active=1 AND pc.promo_type IN ('discount_fixed','discount_percent') AND pc.uses_count<pc.max_uses AND (pc.expires_at IS NULL OR pc.expires_at>CURRENT_TIMESTAMP) AND NOT EXISTS(SELECT 1 FROM promo_redemptions pr WHERE pr.promo_id=pc.id AND pr.user_id=?) AND NOT EXISTS(SELECT 1 FROM promo_redemptions pr24 WHERE pr24.user_id=? AND pr24.created_at>=datetime('now','-24 hours'))) AND (?<>'vpn_subscription' OR ?<>'1d' OR EXISTS(SELECT 1 FROM vpn_trial_claims WHERE telegram_id=? AND idempotency_key=?))").bind(amount,user.telegram_id,amount,productId,user.telegram_id,type,user.telegram_id,OWNER_ID,type,productId,promoCode,promoCode,user.telegram_id,user.telegram_id,type,vpnMeta?.term_code||"",user.telegram_id,idem),
    env.DB.prepare("INSERT INTO orders(buyer_id,seller_id,product_id,amount,commission,status,buyer_details) SELECT ?,p.seller_id,p.id,?,?,'paid',? FROM products p WHERE p.id=? AND p.status='active' AND changes()=1 RETURNING id").bind(user.telegram_id,amount,fee,buyerDetails,productId),
    env.DB.prepare("INSERT INTO web_purchase_keys(telegram_id,idempotency_key,order_id) SELECT ?,?,last_insert_rowid() WHERE changes()=1").bind(user.telegram_id,idem),
    env.DB.prepare("INSERT INTO vpn_subscription_deliveries(order_id,region,term_code,amount_rub,status) SELECT order_id,?,?,?,'pending' FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL AND ?='vpn_subscription'").bind(vpnMeta?.region||"es",vpnMeta?.term_code||"1m",Math.round(Number(product.price)),user.telegram_id,idem,type),
    env.DB.prepare("UPDATE vpn_trial_claims SET order_id=(SELECT order_id FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=?) WHERE telegram_id=? AND idempotency_key=? AND EXISTS(SELECT 1 FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL)").bind(user.telegram_id,idem,user.telegram_id,idem,user.telegram_id,idem),
    env.DB.prepare("INSERT OR IGNORE INTO promo_redemptions(promo_id,user_id,reward_amount) SELECT ?,?,? WHERE ?<>'' AND EXISTS(SELECT 1 FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL)").bind(promoRecord?.id||0,user.telegram_id,promoDiscount,promoCode,user.telegram_id,idem),
    env.DB.prepare("UPDATE promo_codes SET uses_count=uses_count+1 WHERE id=? AND changes()=1").bind(promoRecord?.id||0),
    env.DB.prepare("UPDATE digital_code_inventory SET status='sold',order_id=(SELECT order_id FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=?),sold_at=CURRENT_TIMESTAMP WHERE id=(SELECT id FROM digital_code_inventory WHERE product_id=? AND status='available' ORDER BY id LIMIT 1) AND ?='digital_key' AND EXISTS(SELECT 1 FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL)").bind(user.telegram_id,idem,productId,type,user.telegram_id,idem),
    env.DB.prepare("UPDATE products SET status='sold' WHERE id=? AND product_type='digital_key' AND status='active' AND NOT EXISTS(SELECT 1 FROM digital_code_inventory WHERE product_id=? AND status='available') AND EXISTS(SELECT 1 FROM digital_code_inventory WHERE product_id=? AND order_id=(SELECT order_id FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=?))").bind(productId,productId,productId,user.telegram_id,idem),
    env.DB.prepare("UPDATE users SET seller_balance=seller_balance+?,updated_at=CURRENT_TIMESTAMP WHERE telegram_id=? AND EXISTS(SELECT 1 FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL) AND ?<>'service_task'").bind(sellerAmount,product.seller_id,user.telegram_id,idem,type),
    env.DB.prepare("INSERT INTO shop_wallet(id,balance,updated_at) SELECT 1,?,CURRENT_TIMESTAMP WHERE EXISTS(SELECT 1 FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL) AND ?<>'service_task' ON CONFLICT(id) DO UPDATE SET balance=shop_wallet.balance+excluded.balance,updated_at=CURRENT_TIMESTAMP").bind(fee,user.telegram_id,idem,type),
    env.DB.prepare("INSERT INTO shop_ledger(amount,kind,reference,description) SELECT ?,'commission','order_'||order_id||'_fee',? FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL AND ?<>'service_task'").bind(fee,"Комиссия 3% по заказу",user.telegram_id,idem,type),
    env.DB.prepare("INSERT INTO service_order_escrow(order_id,amount,commission,seller_amount,state) SELECT order_id,?,?,?,'awaiting_seller' FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL AND ?='service_task'").bind(amount,fee,sellerAmount,user.telegram_id,idem,type),
    env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT ?,?,'purchase','order_'||order_id,? FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL UNION ALL SELECT ?,?,'sale','order_'||order_id||'_seller',? FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL AND ?<>'service_task'").bind(user.telegram_id,-amount,"Покупка товара #",user.telegram_id,idem,product.seller_id,sellerAmount,"Продажа товара",user.telegram_id,idem,type),
    ...(single?[env.DB.prepare("UPDATE products SET status='sold' WHERE id=? AND status='active' AND EXISTS(SELECT 1 FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=? AND order_id IS NOT NULL)").bind(productId,user.telegram_id,idem)]:[])
   ]);
  }catch(e){console.error("purchase_batch_failed",String(e?.message||e));return reply({error:"Не удалось безопасно оформить заказ. Средства не списаны."},503);}
  const saved=await env.DB.prepare("SELECT order_id FROM web_purchase_keys WHERE telegram_id=? AND idempotency_key=?").bind(user.telegram_id,idem).first();
  const orderId=Number(saved?.order_id||0);
  if(!orderId){
   if(type==="vpn_subscription"&&vpnMeta?.term_code==="1d"){const trialUsed=await env.DB.prepare("SELECT 1 AS used FROM vpn_trial_claims WHERE telegram_id=?").bind(user.telegram_id).first();if(trialUsed)return reply({error:"Пробную VPN-подписку на 1 день можно купить только один раз на аккаунт. Выберите платный тариф."},409);}
   if(promoCode&&await latestPromoRedemption(env,user.telegram_id))return reply({error:promoCooldownMessage()},429);
   const fresh=await env.DB.prepare("SELECT balance FROM users WHERE telegram_id=?").bind(user.telegram_id).first();
   return reply({error:Number(fresh?.balance||0)<amount?"Недостаточно средств на балансе.":"Товар уже недоступен или промокод уже применён. Обновите каталог."},400);
  }
  await recordReferralReward(env,orderId,user.telegram_id).catch(e=>console.error("referral_reward_record_failed",orderId,String(e?.message||e)));
  let vpnDelivery=null;
  if(type==="vpn_subscription"){try{vpnDelivery=await ensureVpnSubscriptionDelivery(env,orderId);}catch(error){console.error("vpn_subscription_delivery_pending",orderId,String(error?.message||error));}}
  if(serviceTask)await env.DB.prepare("INSERT INTO service_order_intake_drafts(telegram_id,order_id) VALUES(?,?) ON CONFLICT(telegram_id) DO UPDATE SET order_id=excluded.order_id,created_at=CURRENT_TIMESTAMP").bind(user.telegram_id,orderId).run();
  const info=Object.entries(clean).map(([k,v])=>k+": "+String(v)).join("; ")||"Не требуются";
  let giftDelivery="";if(autoGiftCard)giftDelivery="\n\n🎁 ПОДАРОЧНАЯ КАРТА\nНоминал: "+autoGiftCard.denomination+"\nРегион: "+autoGiftCard.region+"\nКод: "+autoGiftCard.code;
const manualAccount=type==="google_account"||type==="playstation_account";
  const accountNote=manualAccount?"\n\n🔐 ПЕРЕДАЧА АККАУНТА\nПродавец свяжется с вами в Telegram и передаст данные аккаунта напрямую. Пароль не хранится в WORLD TG SHOP. Если продавец не связался, откройте поддержку и укажите номер заказа.":"";
  const vpnBuyerInfo=type==="vpn_subscription"?(vpnDelivery?"\n\n🔐 VPN-ПОДПИСКА АКТИВИРОВАНА\nРегион: "+(vpnDelivery.region==="es"?"Испания":"Германия")+"\nДоступ до: "+new Date(vpnDelivery.expires_at*1000).toLocaleString("ru-RU")+"\nСсылка: "+vpnDelivery.subscription_url:"\n\n⏳ Оплата подтверждена. VPN-сервер создаёт ваш доступ. Ссылка появится в заказе автоматически."):"";
  const buyerMsg="✅ ПОКУПКА ОФОРМЛЕНА УСПЕШНО\nЗаказ #"+orderId+"\nТовар: "+product.title+"\nКоличество: "+quantity+"\nСумма: "+amount.toFixed(2)+" ₽\nСтатус: "+(vpnDelivery?"доступ выдан":"оплачен")+(serviceTask?"\n\n📝 Введите данные для выполнения услуги: публичный @username или ID аккаунта и краткое описание задачи. Не отправляйте пароль, коды входа, 2FA или документы.\n\nПосле отправки данные поступят продавцу. Оплата удерживается до подтверждения результата.":"\nДанные заказа: "+info+giftDelivery+accountNote)+vpnBuyerInfo+"\n\n"+(serviceTask?"Продавец получит данные после вашего сообщения.":type==="vpn_subscription"?"Подписка доступна в разделе заказов.":"Продавец получил уведомление.");
  const sellerMsg="🛒 НОВЫЙ ЗАКАЗ #"+orderId+"\nТовар: "+product.title+"\nПокупатель: "+(user.username?"@"+user.username:user.telegram_id)+"\nКоличество: "+quantity+"\nСумма: "+amount.toFixed(2)+" ₽\nКомиссия магазина 3%: "+fee.toFixed(2)+" ₽\nК начислению продавцу: "+sellerAmount.toFixed(2)+" ₽\nДанные: "+info+(serviceTask?"\n\n🔒 Средства удерживаются до подтверждения покупателем или решения владельца. После выполнения отправьте /service_done "+orderId+" и приложите скриншот результата. Не запрашивайте пароли, коды входа или документы.":manualAccount?"\n\n🔐 Передача учётных данных отключена. Не запрашивайте пароли или коды.":"")
  const sellerProfile=serviceTask?await env.DB.prepare("SELECT username FROM users WHERE telegram_id=?").bind(product.seller_id).first():null;
  await Promise.all([
   send(env,user.telegram_id,buyerMsg,type==="vpn_subscription"&&vpnDelivery?{inline_keyboard:[[{text:"🔗 Открыть VPN-подписку",url:vpnDelivery.subscription_url}]]}:serviceTask?{inline_keyboard:[[{text:"💬 Открыть чат с продавцом",url:sellerProfile?.username?"https://t.me/"+String(sellerProfile.username).replace(/^@/,""):"tg://user?id="+product.seller_id}]]}:undefined).catch(e=>console.error("buyer_order_message_failed",String(e?.message||e))),
   ...(!serviceTask?[send(env,product.seller_id,sellerMsg).catch(e=>console.error("seller_order_message_failed",String(e?.message||e)))] : []),
   ...(Number(product.seller_id)!==8127900151?[send(env,8127900151,"🔔 Новый заказ #"+orderId+": "+product.title+" на "+amount.toFixed(2)+" ₽; комиссия "+fee.toFixed(2)+" ₽").catch(e=>console.error("owner_order_message_failed",String(e?.message||e)))]:[])
  ]);
  return reply({success:true,message:"Покупка успешно оформлена.",order_id:orderId,total:amount,quantity,...(type==="vpn_subscription"?{vpn_delivery_pending:!vpnDelivery}: {})});
 }

 
if(path.startsWith("/api/orders/")&&path.endsWith("/delivery")&&request.method==="GET"){
  if(!user)return reply({error:"Необходимо войти."},401);
  const id=Number(path.split("/")[3]);
  if(!Number.isSafeInteger(id)||id<1)return reply({error:"Неверный номер заказа."},400);
  const order=await env.DB.prepare("SELECT o.id,o.status,o.buyer_id,o.product_id,p.product_type,p.private_data FROM orders o JOIN products p ON p.id=o.product_id WHERE o.id=? AND o.buyer_id=?").bind(id,user.telegram_id).first();
  if(!order)return reply({error:"Заказ не найден."},404);
  if(!["paid","delivered","completed"].includes(order.status))return reply({error:"Данные заказа пока недоступны."},409);
  if(order.product_type==="vpn_subscription"){try{const delivery=await ensureVpnSubscriptionDelivery(env,id);return reply({success:true,delivery});}catch(error){return reply({error:"Оплата прошла, но VPN-сервер пока не выдал ссылку. Заказ сохранён, система повторит попытку автоматически. "+String(error?.message||"")},503);}}
  if(order.product_type==="digital_key"){
   try{const item=await env.DB.prepare("SELECT code_ciphertext,code_iv FROM digital_code_inventory WHERE order_id=? AND product_id=? AND status='sold'").bind(id,order.product_id).first();if(!item)return reply({error:"Ключ для заказа не найден. Обратитесь в поддержку."},409);const code=await decryptDigitalDeliveryCode(env,item.code_ciphertext,item.code_iv);return reply({success:true,delivery:{type:"code",code}});}
   catch(e){console.error("digital_delivery_failed",String(e?.message||e));return reply({error:"Не удалось расшифровать ключ. Обратитесь в поддержку."},503);}
  }
  if(order.product_type==="gift_card"){try{const data=await openDigitalData(env,order.private_data);if(data.code&&data.region&&data.denomination)return reply({success:true,delivery:{type:"gift_card",code:data.code,region:data.region,denomination:data.denomination}});throw new Error("gift_card_fields_missing");}catch{return reply({error:"Не удалось безопасно получить код карты. Обратитесь в поддержку."},503);}}
  if(["google_account","playstation_account","roblox_account","telegram_account"].includes(order.product_type))return reply({error:"Выдача учётных данных отключена. Обратитесь в поддержку для проверки заказа."},403);
  return reply({success:true,delivery:null,message:"Заказ принят продавцом. Автоматическая выдача для этого товара не настроена."});
}
if(path==="/api/payment/methods"&&request.method==="GET"){
  const rolly=Boolean(env.ROLLYPAY_API_KEY&&env.ROLLYPAY_SIGNING_SECRET),cryptoPay=Boolean(env.CRYPTOPAY_API_TOKEN);
  const crystalPay=Boolean(env.CRYSTALPAY_LOGIN&&env.CRYSTALPAY_SECRET&&env.CRYSTALPAY_SALT);
  return reply({cryptobot:cryptoPay,sbp:rolly,crypto:rolly,crystalpay:crystalPay,direct_transfer:false,owner_transfer:false,telegram_stars:Boolean(env.BOT_TOKEN)});
 }
 return reply({error:"Раздел ещё переносится на Cloudflare."},503);
}

// Verify payment-provider signatures over the original request body.
const paymentEncoder=new TextEncoder();
const paymentHex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
async function paymentSha1(value){return paymentHex(await crypto.subtle.digest("SHA-1",paymentEncoder.encode(String(value))));}
function paymentHexEqual(a,b){a=String(a||"").toLowerCase();b=String(b||"").toLowerCase();if(!/^[a-f0-9]+$/.test(a)||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
async function paymentHmac(secret,message,keyIsDigest=false){
 const keyBytes=keyIsDigest?secret:paymentEncoder.encode(String(secret));
 const key=await crypto.subtle.importKey("raw",keyBytes,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return paymentHex(await crypto.subtle.sign("HMAC",key,paymentEncoder.encode(message)));
}
async function applyProviderPayment(env,provider,providerPaymentId,amount,currency,status,payload,internalId){
 let payment=null;
 const id=String(providerPaymentId||"");
 if(id){
  if(provider==="rollypay")payment=await env.DB.prepare("SELECT id,telegram_id,amount,currency,status,provider FROM payments WHERE provider IN ('sbp','crypto') AND provider_payment_id=?").bind(id).first();
  else payment=await env.DB.prepare("SELECT id,telegram_id,amount,currency,status,provider FROM payments WHERE provider=? AND provider_payment_id=?").bind(provider,id).first();
 }
 if(!payment&&Number.isSafeInteger(Number(internalId))&&Number(internalId)>0){
  if(provider==="rollypay")payment=await env.DB.prepare("SELECT id,telegram_id,amount,currency,status,provider FROM payments WHERE id=? AND provider IN ('sbp','crypto')").bind(Number(internalId)).first();
  else payment=await env.DB.prepare("SELECT id,telegram_id,amount,currency,status,provider FROM payments WHERE id=? AND provider=?").bind(Number(internalId),provider).first();
 }
 if(!payment)return {found:false,credited:false};
 const state=String(status||"").toLowerCase();
 if(state==="paid"){
  const n=Number(amount),c=String(currency||"").toUpperCase();
  if(!Number.isFinite(n)||Math.abs(n-Number(payment.amount))>=0.005||c!==String(payment.currency||"RUB").toUpperCase())return {found:true,mismatch:true,credited:false};
  const reference="payment_"+payment.id;
  const results=await env.DB.batch([
   env.DB.prepare("UPDATE payments SET status='paid',paid_at=CURRENT_TIMESTAMP,provider_payload=? WHERE id=? AND status<>'paid' AND ABS(CAST(amount AS REAL)-CAST(? AS REAL))<0.005 AND UPPER(currency)=? RETURNING id").bind(JSON.stringify(payload||{}).slice(0,12000),payment.id,n,c),
   env.DB.prepare("INSERT INTO transactions(telegram_id,amount,type,reference,description) SELECT telegram_id,amount,'topup',?,'Пополнение через '||provider FROM payments WHERE id=? AND status='paid' AND changes()=1 ON CONFLICT(reference) DO NOTHING").bind(reference,payment.id),
   env.DB.prepare("UPDATE users SET balance=balance+(SELECT amount FROM transactions WHERE reference=?),updated_at=CURRENT_TIMESTAMP WHERE telegram_id=(SELECT telegram_id FROM payments WHERE id=?) AND changes()=1").bind(reference,payment.id)
  ]);
  const changed=Number(results?.[0]?.results?.length||results?.[0]?.meta?.changes||0)>0;
  return {found:true,credited:changed,duplicate:!changed};
 }
 if(["expired","canceled","cancelled","failed"].includes(state)){
  await env.DB.prepare("UPDATE payments SET status=?,provider_payload=? WHERE id=? AND status<>'paid'").bind(state==="canceled"?"cancelled":state,JSON.stringify(payload||{}).slice(0,12000),payment.id).run();
  return {found:true,credited:false};
 }
 if(["refunded","chargeback"].includes(state)){
  await env.DB.prepare("UPDATE payments SET status=?,provider_payload=? WHERE id=?").bind(state,JSON.stringify(payload||{}).slice(0,12000),payment.id).run();
  await send(env,OWNER_ID,"⚠️ Платёж #"+payment.id+" получил статус "+state+". Проверь возврат/чарджбэк и баланс вручную; автоматическое списание не выполнялось.").catch(()=>{});
  return {found:true,credited:false,review:true};
 }
 return {found:true,credited:false,ignored:true};
}
async function paymentProviderWebhook(request,env,provider){
 const raw=await request.text();
 if(raw.length>65536)return json({ok:false,error:"payload_too_large"},413);
 let expected="",signature="",event=null;
 try{
  if(provider==="rollypay"){
   if(!env.ROLLYPAY_SIGNING_SECRET)return json({ok:false,error:"rollypay_signing_secret_not_configured"},503);
   const timestamp=String(request.headers.get("x-timestamp")||"");
   const seconds=Number(timestamp)>1e12?Number(timestamp)/1000:Number(timestamp);
   if(!Number.isFinite(seconds)||Math.abs(Date.now()/1000-seconds)>300)return json({ok:false,error:"stale_timestamp"},401);
   signature=String(request.headers.get("x-signature")||"");
   expected=await paymentHmac(env.ROLLYPAY_SIGNING_SECRET,timestamp+"."+raw);
  }else if(provider==="cryptobot"){
   if(!env.CRYPTOPAY_API_TOKEN)return json({ok:false,error:"cryptopay_token_not_configured"},503);
   signature=String(request.headers.get("crypto-pay-api-signature")||"");
   const tokenDigest=await crypto.subtle.digest("SHA-256",paymentEncoder.encode(env.CRYPTOPAY_API_TOKEN));
   expected=await paymentHmac(tokenDigest,raw,true);
  }else if(provider==="crystalpay"){
   if(!env.CRYSTALPAY_SALT)return json({ok:false,error:"crystalpay_salt_not_configured"},503);
   event=JSON.parse(raw);signature=String(event.signature||"");expected=await paymentSha1(String(event.id||"")+":"+env.CRYSTALPAY_SALT);
  }else if(provider==="xrocket"){
   if(!env.XROCKET_WEBHOOK_SECRET)return json({ok:false,error:"xrocket_webhook_secret_not_configured"},503);
   const timestamp=String(request.headers.get("signature-timestamp")||"");
   if(String(request.headers.get("signature-version")||"")!=="v1"||!Number.isFinite(Number(timestamp))||Math.abs(Date.now()-Number(timestamp))>300000)return json({ok:false,error:"invalid_signature_version_or_timestamp"},401);
   signature=String(request.headers.get("signature")||"");
   expected=await paymentHmac(env.XROCKET_WEBHOOK_SECRET,timestamp+"."+raw);
  }else return json({ok:false,error:"unknown_provider"},404);
  if(!paymentHexEqual(expected,signature))return json({ok:false,error:"invalid_signature"},401);
  event=JSON.parse(raw);
 }catch(error){
  console.error("payment_webhook_verify_failed",provider,String(error?.message||error));
  return json({ok:false,error:"invalid_webhook"},400);
 }
 try{
  if(provider==="rollypay"){
   if(event.test===true||String(request.headers.get("x-test-mode")||"").toLowerCase()==="true")return json({ok:true,test:true});
   const result=await applyProviderPayment(env,"rollypay",event.payment_id,event.amount,event.currency,event.status,event, String(event.order_id||"").replace(/^wts_/,""));
   if(!result.found)return json({ok:false,error:"payment_not_found"},404);
   if(result.mismatch)return json({ok:false,error:"amount_or_currency_mismatch"},409);
   return json({ok:true,credited:Boolean(result.credited),duplicate:Boolean(result.duplicate)});
  }
  if(provider==="cryptobot"){
   if(event.update_type!=="invoice_paid"||event.payload?.status!=="paid")return json({ok:true,ignored:true});
   const invoice=event.payload||{};
   const internalId=String(invoice.payload||"").replace(/^wts_/,"");
   const currency=invoice.fiat||invoice.asset||"";
   const amount=invoice.amount||invoice.paid_amount;
   const result=await applyProviderPayment(env,"cryptobot",String(invoice.invoice_id||""),amount,currency,"paid",event,internalId);
   if(!result.found)return json({ok:false,error:"payment_not_found"},404);
   if(result.mismatch)return json({ok:false,error:"amount_or_currency_mismatch"},409);
   return json({ok:true,credited:Boolean(result.credited),duplicate:Boolean(result.duplicate)});
  }
  if(provider==="crystalpay"){
   const state=String(event.state||"").toLowerCase();
   const mapped=state==="payed"?"paid":(["failed","unavailable","wrongamount"].includes(state)?"failed":"");
   if(!mapped)return json({ok:true,ignored:true});
   const internalId=String(event.extra||"");
   const amount=Number(event.initial_amount??event.amount);
   const currency=String(event.amount_currency||event.currency||"RUB").toUpperCase();
   const safeEvent={...event};delete safeEvent.signature;
   const result=await applyProviderPayment(env,"crystalpay",String(event.id||""),amount,currency,mapped,safeEvent,internalId);
   if(!result.found)return json({ok:false,error:"payment_not_found"},404);
   if(result.mismatch)return json({ok:false,error:"amount_or_currency_mismatch"},409);
   return json({ok:true,credited:Boolean(result.credited),duplicate:Boolean(result.duplicate)});
  }
  if(provider==="xrocket"){
   if(event.type!=="invoice"||event.data?.event!=="payment_status_changed"||event.data?.payment?.status!=="paid"||!event.data?.payment?.finalizedAt)return json({ok:true,ignored:true});
   const invoice=event.data.invoice||{};
   const internalId=String(invoice.clientInvoiceId||"").replace(/^wts_/,"");
   const paid=event.data.payment; const result=await applyProviderPayment(env,"xrocket",String(invoice.id||""),paid.payAmount,paid.payCurrency,"paid",event,internalId);
   if(!result.found)return json({ok:false,error:"payment_not_found"},404);
   if(result.mismatch)return json({ok:false,error:"amount_or_currency_mismatch"},409);
   return json({ok:true,credited:Boolean(result.credited),duplicate:Boolean(result.duplicate)});
  }
 }catch(error){
  console.error("payment_webhook_processing_failed",provider,String(error?.message||error));
  return json({ok:false,error:"payment_processing_failed"},500);
 }
 return json({ok:true,ignored:true});
}

export default {
  async scheduled(controller, env, ctx) {
    // Expire only pending payments whose own payment window has elapsed.
    // Paid/failed/refunded records and user balances are never changed here.
    try {
      const expired = await env.DB.prepare("UPDATE payments SET status='expired' WHERE status='pending' AND expires_at IS NOT NULL AND expires_at<=CURRENT_TIMESTAMP").run();
      const count = Number(expired?.meta?.changes || 0);
      if (count > 0) console.log("expired_payments_marked", count);
    } catch (error) {
      console.error("payment_expiry_cleanup_failed", String(error?.message || error));
    }
    try {
      const pendingVpn=await env.DB.prepare("SELECT order_id,buyer_id FROM vpn_subscription_deliveries JOIN orders ON orders.id=vpn_subscription_deliveries.order_id WHERE vpn_subscription_deliveries.status IN ('pending','failed') AND vpn_subscription_deliveries.attempts<100 AND vpn_subscription_deliveries.updated_at<=datetime('now','-5 minutes') ORDER BY vpn_subscription_deliveries.created_at ASC LIMIT 5").all();
      for(const row of pendingVpn.results||[]){try{const delivery=await ensureVpnSubscriptionDelivery(env,row.order_id);await send(env,row.buyer_id,"✅ ВАША WORLD VPN-ПОДПИСКА ГОТОВА\n\nСсылка для подключения:\n"+delivery.subscription_url+"\n\nДействует до: "+new Date(delivery.expires_at*1000).toLocaleString("ru-RU"),{inline_keyboard:[[{text:"🔗 Открыть VPN-подписку",url:delivery.subscription_url}]]}).catch(e=>console.error("vpn_buyer_notification_failed",row.order_id,String(e?.message||e)));}catch(e){console.error("vpn_delivery_retry_failed",row.order_id,String(e?.message||e));}}
    } catch(error) { console.error("vpn_delivery_outbox_failed",String(error?.message||error)); }
    try { await releaseMatureReferralRewards(env); } catch(error) { console.error("referral_reward_release_failed",String(error?.message||error)); }
    if(!env.BOT_TOKEN)return;
    try {
      const pendingSellers=await env.DB.prepare("SELECT id,shop_name,telegram_username,categories,min_price,max_price,currency FROM seller_applications WHERE status='pending' AND owner_notified_at IS NULL ORDER BY created_at ASC LIMIT 10").all();
      for(const a of pendingSellers.results||[]){
        try{
          await send(env,OWNER_ID,"📩 НОВАЯ ЗАЯВКА ПРОДАВЦА\n\n№"+a.id+" · "+String(a.shop_name||"").slice(0,80)+"\n"+String(a.telegram_username||"").slice(0,50)+"\nКатегории: "+String(a.categories||"").slice(0,180)+"\nЦены: "+Number(a.min_price||0)+"–"+Number(a.max_price||0)+" "+String(a.currency||"RUB")+"\n\n/sellerapps\nПринять: /sellerapprove "+a.id+"\nОтклонить: /sellerreject "+a.id);
          await env.DB.prepare("UPDATE seller_applications SET owner_notified_at=CURRENT_TIMESTAMP WHERE id=? AND owner_notified_at IS NULL").bind(a.id).run();
        }catch(e){console.error("seller_notification_retry_failed",a.id,String(e?.message||e));}
      }
      const pendingStaff=await env.DB.prepare("SELECT r.id,r.role,a.email,a.telegram_username FROM staff_registration_requests r JOIN staff_accounts a ON a.id=r.staff_account_id WHERE r.status='pending' AND r.owner_notified_at IS NULL ORDER BY r.created_at ASC LIMIT 10").all();
      for(const r of pendingStaff.results||[]){
       try{
        await send(env,OWNER_ID,"📩 НОВАЯ ЗАЯВКА СОТРУДНИКА WORLD TG SHOP\n\nЗаявка: #"+r.id+"\nTelegram: @"+String(r.telegram_username||"").replace(/^@/,"")+"\nПочта: "+r.email+"\nРоль: "+r.role+"\nКлюч: действителен, зарезервирован\nСтатус: ожидает решения владельца\n\nПароль не отображается и хранится в виде хеша.",{inline_keyboard:[[{text:"✅ Одобрить",callback_data:"staffreg:approve:"+r.id},{text:"❌ Отклонить",callback_data:"staffreg:reject:"+r.id}]]});
        await env.DB.prepare("UPDATE staff_registration_requests SET owner_notified_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending' AND owner_notified_at IS NULL").bind(r.id).run();
       }catch(e){console.error("staff_registration_notification_retry_failed",r.id,String(e?.message||e));}
      }
      const pendingTickets=await env.DB.prepare("SELECT t.id,t.user_id,u.username,(SELECT body FROM support_messages m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) AS last_message FROM support_tickets t LEFT JOIN users u ON u.telegram_id=t.user_id WHERE t.owner_notified_at IS NULL AND t.status<>'closed' ORDER BY t.updated_at ASC LIMIT 10").all();
      for(const t of pendingTickets.results||[]){
        try{
          await send(env,OWNER_ID,"📩 ОБРАЩЕНИЕ В ПОДДЕРЖКУ #"+t.id+"\nПользователь: "+(t.username?"@"+t.username:t.user_id)+" (ID "+t.user_id+")\n\n"+String(t.last_message||"Новое обращение").slice(0,3000)+"\n\nОтвет: /reply "+t.id+" текст ответа");
          await env.DB.prepare("UPDATE support_tickets SET owner_notified_at=CURRENT_TIMESTAMP WHERE id=? AND owner_notified_at IS NULL").bind(t.id).run();
        }catch(e){console.error("support_notification_retry_failed",t.id,String(e?.message||e));}
      }
    }catch(error){console.error("notification_outbox_retry_failed",String(error?.message||error));}
    if(!env.TELEGRAM_WEBHOOK_SECRET)return;
    try {
      const expectedUrl="https://world-tg-bot.worldtgshop.workers.dev/webhooks/telegram";
      const current=await tg(env,"getWebhookInfo");
      if(current.url!==expectedUrl) await tg(env,"setWebhook",{url:expectedUrl,secret_token:env.TELEGRAM_WEBHOOK_SECRET,allowed_updates:["message","callback_query","pre_checkout_query"],drop_pending_updates:false});
      await tg(env,"setMyCommands",{commands:[{command:"start",description:"Главное меню WORLD TG SHOP"},{command:"shop",description:"Открыть магазин"},{command:"profile",description:"Профиль и оба баланса"},{command:"balance",description:"Проверить баланс"},{command:"topup",description:"Пополнить баланс через Telegram Stars"},{command:"orders",description:"Мои заказы"},{command:"help",description:"Помощь"},{command:"support",description:"Поддержка"},{command:"promo",description:"Активировать промокод"}]});
    } catch(error) { console.error("webhook_scheduled_setup_failed",String(error?.message||error)); }
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    let normalizedPath = url.pathname;
    while (normalizedPath.length > 1 && normalizedPath.endsWith("/")) normalizedPath = normalizedPath.slice(0, -1);
    const webhookAliases = {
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
    const path = webhookAliases[normalizedPath] || normalizedPath;
    if ((request.method === "GET" || request.method === "HEAD") && path === "/health.json") {
      let db = false, counts = {};
      try {
        counts = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM users) AS users,(SELECT COUNT(*) FROM products) AS products,(SELECT COUNT(*) FROM orders) AS orders").first() || {};
        db = true;
      } catch (error) {
        console.error("health_database_check_failed", String(error?.message || error));
      }
      let telegramApi = false, webhookConfigured = false, telegramError = null;
      if (env.BOT_TOKEN) {
        try {
          const me = await tg(env, "getMe");
          telegramApi = Boolean(me?.id);
          const info = await tg(env, "getWebhookInfo");
          webhookConfigured = info.url === "https://world-tg-bot.worldtgshop.workers.dev/webhooks/telegram";
        } catch (error) {
          telegramError = "Telegram API check failed";
          console.error("health_telegram_check_failed", String(error?.message || error));
        }
      }
      const out = json({
        ok: Boolean(db && telegramApi && webhookConfigured && env.TELEGRAM_WEBHOOK_SECRET),
        service: "world-tg-bot",
        database: db,
        telegram_api: telegramApi,
        webhook_configured: webhookConfigured,
        bot_token_configured: Boolean(env.BOT_TOKEN),
        webhook_secret_configured: Boolean(env.TELEGRAM_WEBHOOK_SECRET),
        counts,
        ...(telegramError ? { telegram_error: telegramError } : {})
      });
      return request.method === "HEAD" ? new Response(null, { status: out.status, headers: out.headers }) : out;
    }
    if (path === "/internal/staff-registration-notification" && request.method === "POST") {
      if (url.hostname !== "world-tg-bot.internal") return json({error:"Not found"},404);
      let body={};try{body=await request.json()}catch{return json({error:"Invalid request"},400);}
      const requestId=Number(body.request_id);
      if(!Number.isSafeInteger(requestId)||requestId<1)return json({error:"Invalid request id"},400);
      const r=await env.DB.prepare("SELECT r.id,r.role,r.status,r.owner_notified_at,a.email,a.telegram_username FROM staff_registration_requests r JOIN staff_accounts a ON a.id=r.staff_account_id WHERE r.id=?").bind(requestId).first();
      if(!r)return json({error:"Request not found"},404);
      if(r.status!=="pending")return json({error:"Request is no longer pending"},409);
      if(r.owner_notified_at)return json({ok:true,already_notified:true});
      const message="📩 НОВАЯ ЗАЯВКА СОТРУДНИКА WORLD TG SHOP\n\n"+
       "Заявка: #"+r.id+"\nTelegram: @"+String(r.telegram_username||"").replace(/^@/,"")+"\nПочта: "+r.email+"\nРоль: "+r.role+"\nКлюч: действителен, зарезервирован\nСтатус: ожидает решения владельца\n\nПароль не отображается и хранится в виде хеша.";
      await send(env,OWNER_ID,message,{inline_keyboard:[[
       {text:"✅ Одобрить",callback_data:"staffreg:approve:"+r.id},
       {text:"❌ Отклонить",callback_data:"staffreg:reject:"+r.id}
      ]]});
      await env.DB.prepare("UPDATE staff_registration_requests SET owner_notified_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending' AND owner_notified_at IS NULL").bind(requestId).run();
      return json({ok:true});
    }
    if (path === "/internal/seller-application-notification" && request.method === "POST") {
      if (url.hostname !== "world-tg-bot.internal") return json({error:"Not found"},404);
      let body;
      try { body = await request.json(); } catch { return json({error:"Invalid request"},400); }
      const applicationId = Number(body.application_id);
      if (!Number.isSafeInteger(applicationId) || applicationId < 1) return json({error:"Invalid application id"},400);
      const application = await env.DB.prepare("SELECT id,shop_name,telegram_username,categories,min_price,max_price,currency,status FROM seller_applications WHERE id=?").bind(applicationId).first();
      if (!application) return json({error:"Application not found"},404);
      if (application.status !== "pending") return json({error:"Application is no longer pending"},409);
      const message = "📩 НОВАЯ ЗАЯВКА ПРОДАВЦА\n\n" +
        "№" + application.id + " · " + String(application.shop_name || "").slice(0,80) + "\n" +
        String(application.telegram_username || "").slice(0,50) + "\n" +
        "Категории: " + String(application.categories || "").slice(0,180) + "\n" +
        "Цены: " + Number(application.min_price || 0) + "–" + Number(application.max_price || 0) + " " + String(application.currency || "RUB") +
        "\n\n/sellerapps\nПринять: /sellerapprove " + application.id + "\nОтклонить: /sellerreject " + application.id;
      try {
        await send(env, OWNER_ID, message);
        await env.DB.prepare("UPDATE seller_applications SET owner_notified_at=CURRENT_TIMESTAMP WHERE id=?").bind(applicationId).run();
        return json({ok:true});
      } catch (notificationError) {
        console.error("seller_notification_telegram_failed",String(notificationError?.message||notificationError));
        return json({error:"Telegram notification failed"},502);
      }
    }
    if (path.startsWith("/api/") || path === "/health/payments") { try { return await siteApi(request, env); } catch (e) { console.error("site_api_error", String(e?.message || e)); return json({error:"Ошибка базы данных. Попробуйте позже."}, 500); } }
    if ((request.method === "GET" || request.method === "HEAD") && (path === "/health" || path === "/health.json")) {
      let db = false, counts = {};
      try {
        const r = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM users) AS users,(SELECT COUNT(*) FROM products) AS products,(SELECT COUNT(*) FROM orders) AS orders").first();
        counts = r || {}; db = true;
      } catch (error) {
        console.error("health_database_check_failed", String(error?.message || error));
      }
      let webhookConfigured = false, webhookInfo = null, telegramBot = null, telegramError = null;
      if (env.BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET) {
        try {
          const expectedUrl = "https://world-tg-bot.worldtgshop.workers.dev/webhooks/telegram";
          telegramBot = await tg(env, "getMe");
          let current = await tg(env, "getWebhookInfo");
          if (current.url !== expectedUrl && url.hostname === "world-tg-bot.worldtgshop.workers.dev") {
            await tg(env, "setWebhook", {
              url: expectedUrl, secret_token: env.TELEGRAM_WEBHOOK_SECRET,
              allowed_updates: ["message", "callback_query", "pre_checkout_query"],
              drop_pending_updates: false
            });
            current = await tg(env, "getWebhookInfo");
          }
          await tg(env, "setMyCommands", { commands: [
            { command: "start", description: "Главное меню WORLD TG SHOP" },
            { command: "shop", description: "Открыть магазин" },
            { command: "profile", description: "Профиль и оба баланса" },
            { command: "balance", description: "Проверить баланс" },
    { command: "topup", description: "Пополнить баланс через Telegram Stars" },
            { command: "orders", description: "Мои заказы" },
            { command: "help", description: "Помощь" },
            { command: "support", description: "Поддержка" },
            { command: "apply", description: "Заявка продавца" }, { command: "promo", description: "Активировать промокод" },
    { command: "service_done", description: "Отправить результат услуги и скриншот" }
          ] });
          webhookInfo = {
            url: current.url || "",
            pending_update_count: current.pending_update_count || 0,
            last_error_date: current.last_error_date || null,
            last_error_message: current.last_error_message || null
          };
          webhookConfigured = current.url === expectedUrl;
        } catch (error) {
          telegramError = String(error?.message || error);
          console.error("webhook_health_check_failed", telegramError);
        }
      }
      const health = {
        ok: Boolean(db && env.BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET && webhookConfigured),
        service: "WORLD TG SHOP Telegram Worker",
        database: db, counts,
        bot_token_configured: Boolean(env.BOT_TOKEN),
        webhook_secret_configured: Boolean(env.TELEGRAM_WEBHOOK_SECRET),
        webhook_configured: webhookConfigured,
        telegram_bot: telegramBot?.username || null,
        webhook_info: webhookInfo,
        telegram_error: telegramError
      };
      if (path === "/health.json" || url.searchParams.get("format") === "json") { const out = json(health); return request.method === "HEAD" ? new Response(null, { status: out.status, headers: out.headers }) : out; }
      const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
        "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
      }[ch]));
      const state = value => value ? "Работает" : "Требует проверки";
      const cls = value => value ? "ok" : "bad";
      const webhookUrl = webhookInfo?.url || "Webhook пока не настроен";
      const lastError = webhookInfo?.last_error_message || telegramError || "";
      const lastErrorAt = webhookInfo?.last_error_date ? new Date(webhookInfo.last_error_date * 1000).toLocaleString("ru-RU") : "";
      const html = '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#081321"><title>WORLD TG SHOP · Проверка системы</title>' +
      '<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;padding:28px 16px;background:radial-gradient(ellipse at 12% 0%,#173b62 0,transparent 42%),radial-gradient(ellipse at 100% 80%,#123b45 0,transparent 38%),#07111d;color:#eef8ff;font:15px/1.6 system-ui,-apple-system,Segoe UI,sans-serif}main{width:min(760px,100%);margin:4vh auto}.brand{display:flex;align-items:center;gap:13px;margin-bottom:24px}.logo{width:48px;height:48px;display:grid;place-items:center;border-radius:16px;background:linear-gradient(140deg,#4c9bff,#1d9a9a);font-weight:900;font-size:22px;box-shadow:0 10px 30px #227d9b55}.brand small{display:block;color:#86a8c3;font-size:11px;letter-spacing:.18em;font-weight:800}.brand b{font-size:18px;letter-spacing:.04em}.panel{padding:clamp(20px,4vw,34px);border:1px solid #8fc9db30;border-radius:25px;background:linear-gradient(145deg,#142b42ed,#0a1929f5);box-shadow:0 28px 90px #0007}.eyebrow{color:#67e1d8;font-size:10px;font-weight:900;letter-spacing:.18em}.headline{display:flex;justify-content:space-between;align-items:center;gap:15px;flex-wrap:wrap}.headline h1{font-size:clamp(26px,5vw,38px);letter-spacing:-.05em;margin:7px 0 8px}.pill{padding:7px 11px;border-radius:999px;font-size:11px;font-weight:800}.pill.ok{background:#1b715c55;color:#8ff0c6;border:1px solid #54d6a355}.pill.bad{background:#7a344455;color:#ffb1b8;border:1px solid #ff8e9b55}.desc{color:#9eb5c9;margin:0 0 24px;font-size:13px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}.item{padding:16px;border:1px solid #9cc9df20;border-radius:16px;background:#ffffff06}.item span{display:block;color:#91abc2;font-size:11px}.item strong{display:block;margin-top:5px;font-size:14px;overflow-wrap:anywhere}.item strong.ok{color:#8ff0c6}.item strong.bad{color:#ffb1b8}.counts{display:flex;flex-wrap:wrap;gap:9px;margin-top:14px}.count{padding:9px 12px;border-radius:12px;background:#071727;border:1px solid #8fc9db22;color:#b9d1e4;font-size:12px}.error{margin-top:16px;padding:13px 15px;border-radius:13px;background:#6c293a40;border:1px solid #ff8e9b55;color:#ffc1c7;font-size:12px;overflow-wrap:anywhere}.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:22px}.actions a{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border-radius:13px;text-decoration:none;font-size:12px;font-weight:800;color:#efffff;background:linear-gradient(110deg,#217fbe,#168e8a)}.actions a.secondary{background:#ffffff08;border:1px solid #9cc9df33}.foot{margin-top:18px;color:#718da5;font-size:10px;text-align:center}@media(max-width:520px){.grid{grid-template-columns:1fr}.panel{border-radius:20px}}</style></head><body><main>' +
      '<div class="brand"><div class="logo">W</div><div><b>WORLD TG SHOP</b><small>SYSTEM STATUS</small></div></div>' +
      '<section class="panel"><div class="eyebrow">ПРОВЕРКА CLOUDFLARE WORKER</div><div class="headline"><h1>Состояние системы</h1><span class="pill '+cls(health.ok)+'">'+(health.ok ? "Система отвечает" : "Нужна проверка")+'</span></div>' +
      '<p class="desc">Диагностика бота, подключения базы данных и Telegram webhook. Секретные ключи здесь не отображаются.</p><div class="grid">' +
      '<div class="item"><span>База данных D1</span><strong class="'+cls(db)+'">'+state(db)+'</strong></div>' +
      '<div class="item"><span>Токен Telegram-бота</span><strong class="'+cls(Boolean(env.BOT_TOKEN))+'">'+state(Boolean(env.BOT_TOKEN))+'</strong></div>' +
      '<div class="item"><span>Секрет webhook</span><strong class="'+cls(Boolean(env.TELEGRAM_WEBHOOK_SECRET))+'">'+state(Boolean(env.TELEGRAM_WEBHOOK_SECRET))+'</strong></div>' +
      '<div class="item"><span>Webhook Telegram</span><strong class="'+cls(webhookConfigured)+'">'+state(webhookConfigured)+'</strong></div>' +
      '<div class="item"><span>Telegram-бот</span><strong>'+esc(telegramBot?.username ? "@"+telegramBot.username : "Не удалось получить имя")+'</strong></div>' +
      '<div class="item"><span>Ожидающие обновления</span><strong>'+Number(webhookInfo?.pending_update_count || 0)+'</strong></div></div>' +
      '<div class="counts"><span class="count">Пользователи: '+Number(counts.users || 0)+'</span><span class="count">Товары: '+Number(counts.products || 0)+'</span><span class="count">Заказы: '+Number(counts.orders || 0)+'</span></div>' +
      '<div class="item" style="margin-top:12px"><span>Адрес webhook</span><strong>'+esc(webhookUrl)+'</strong></div>' +
      (lastError ? '<div class="error"><b>Сообщение Telegram:</b><br>'+esc(lastError)+(lastErrorAt ? '<br><small>Последняя ошибка: '+esc(lastErrorAt)+'</small>' : '')+'</div>' : '') +
      '<div class="actions"><a href="/health?repair=1">Проверить и обновить webhook</a><a class="secondary" href="/health.json">Открыть JSON</a><a class="secondary" href="https://t.me/World_tg_shop_bot">Открыть бота</a></div></section>' +
      '<div class="foot">WORLD TG SHOP · Cloudflare Workers · '+new Date().toLocaleString("ru-RU")+'</div></main></body></html>';
      return new Response(request.method === "HEAD" ? null : html, { headers: {
        "content-type":"text/html; charset=utf-8",
        "cache-control":"no-store, max-age=0",
        "x-content-type-options":"nosniff",
        "referrer-policy":"no-referrer"
      }});
    }
    const webhookPaths = ["/webhooks/telegram","/webhooks/rollypay","/webhooks/cryptobot","/webhooks/crystalpay","/webhooks/xrocket","/webhooks/duckgo"];
    if (path === "/webhooks/duckgo" && (request.method === "GET" || request.method === "HEAD")) {
      const out = json({ ok:true, provider:"duckgo", endpoint:path, method:"GET", status:"reachable", payment_notifications:"not_configured" });
      return request.method === "HEAD" ? new Response(null, { status: out.status, headers: out.headers }) : out;
    }
    if (path === "/webhooks/duckgo" && request.method === "POST") {
      return json({ ok:false, provider:"duckgo", error:"payment_webhook_protocol_not_configured" }, 503);
    }
    if ((request.method === "GET" || request.method === "HEAD") && webhookPaths.includes(path)) {
      const out = json({ ok:true, endpoint:path, accepts:"POST", method_required:"POST", message:"Webhook URL responds. Event delivery must use a signed POST request." });
      return request.method === "HEAD" ? new Response(null, { status: out.status, headers: out.headers }) : out;
    }
    if (request.method === "POST" && path === "/webhooks/rollypay") return paymentProviderWebhook(request,env,"rollypay");
    if (request.method === "POST" && path === "/webhooks/cryptobot") return paymentProviderWebhook(request,env,"cryptobot");
    if (request.method === "POST" && path === "/webhooks/crystalpay") return paymentProviderWebhook(request,env,"crystalpay");
    if (request.method === "POST" && path === "/webhooks/xrocket") return paymentProviderWebhook(request,env,"xrocket");
    if (webhookPaths.includes(path) && !["GET","HEAD","POST"].includes(request.method)) {
      return json({ ok:false, error:"method_not_allowed", allowed:["GET","HEAD","POST"] },405);
    }
    if (request.method === "POST" && path === "/setup-webhook") {
      try { return await setupWebhook(request, env, url); } catch { return json({ error: "Webhook setup failed. Check bot token and Telegram bot permissions." }, 502); }
    }
    if (request.method !== "POST") return json({ error: "Not found" }, 404);
    if (!env.BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "Bot secrets are not configured" }, 503);
    const telegramSecret = request.headers.get("x-telegram-bot-api-secret-token") || "";
    const webhookPathValid = path === "/webhooks/telegram";
    if (!webhookPathValid && telegramSecret !== env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "Not found" }, 404);
    if (telegramSecret !== env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "Unauthorized" }, 401);
    if (!webhookPathValid) console.warn("telegram_webhook_received_on_alternate_path", path);
    try {
      const update = await request.json();
      if (update.pre_checkout_query) {
        const q = update.pre_checkout_query;
        const paymentId = Number(q.invoice_payload);
        const payment = Number.isSafeInteger(paymentId) && paymentId > 0
          ? await env.DB.prepare("SELECT id,telegram_id,amount,currency,status,expires_at FROM payments WHERE id=? AND provider='telegram_stars'").bind(paymentId).first()
          : null;
        const valid = Boolean(payment && Number(payment.telegram_id) === Number(q.from?.id) &&
          payment.status === "pending" && String(payment.currency).toUpperCase() === "XTR" &&
          Number(payment.amount) === Number(q.total_amount) && q.currency === "XTR" &&
          (!payment.expires_at || Date.parse(payment.expires_at) > Date.now()));
        await tg(env, "answerPreCheckoutQuery", {
          pre_checkout_query_id: q.id,
          ok: valid,
          ...(!valid ? { error_message: "Счёт устарел или не совпадает с суммой. Создайте новый платёж." } : {})
        });
      }
      else if (update.message) await handleMessage(env, update.message);
      else if (update.callback_query) await handleCallback(env, update.callback_query);
      return json({ ok: true });
    } catch (error) {
      console.error("telegram_update_failed", String(error?.message || error));
      return json({ ok: false, error: "Update processing failed" }, 500);
    }
  }
};