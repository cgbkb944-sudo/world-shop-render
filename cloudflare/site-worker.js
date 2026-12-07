const BOT_URL = "https://t.me/World_tg_shop_bot";
const HUB_URL = "https://world-tg-about.worldtgshop.workers.dev/";
const SELLER_URL = "https://world-shop-sellers.worldtgshop.workers.dev/";

function page(paymentReturn = false) {
  const title = paymentReturn ? "Вернитесь в Telegram" : "Веб-магазин отключён";
  const text = paymentReturn
    ? "Эта страница больше не используется для управления балансом. Откройте Telegram Mini App через нашего бота, чтобы увидеть актуальный статус платежа и баланс."
    : "Покупки, каталог, профиль и пополнение теперь доступны только в Telegram Mini App. Веб-витрина отключена.";
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#07111f">
<title>${title} | WORLD TG SHOP</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:22px;background:radial-gradient(ellipse at 50% 0,#173d5c,transparent 58%),#07111f;color:#eef8ff;font:16px/1.6 system-ui,Arial}
main{width:min(100%,560px);padding:30px 24px;text-align:center;border:1px solid #294961;border-radius:24px;background:linear-gradient(145deg,#10263a,#0a1726);box-shadow:0 24px 70px #0007}
.logo{margin:0 auto 16px;width:62px;height:62px;border-radius:18px;display:grid;place-items:center;background:linear-gradient(135deg,#62e8dc,#4897ff);color:#07111f;font-size:30px;font-weight:900}
h1{font-size:clamp(25px,6vw,34px);line-height:1.15;margin:12px 0}p{color:#b4c6d6;margin:0 0 22px}
a{display:inline-block;margin:5px;padding:12px 17px;border-radius:12px;text-decoration:none;font-weight:800;color:#061421;background:linear-gradient(110deg,#5fe5dc,#77aaff)}
a.secondary{color:#eaf7ff;background:#172b40;border:1px solid #31516b}
small{display:block;color:#8da6ba;margin-top:18px}
</style></head><body><main><div class="logo">✦</div><h1>${title}</h1><p>${text}</p>
<a href="${BOT_URL}">Открыть Telegram-бота</a>
<a class="secondary" href="${HUB_URL}">Все сервисы</a>
<a class="secondary" href="${SELLER_URL}">Подать заявку продавца</a>
<small>WORLD TG SHOP · ТВОЙ МАГАЗИН ПРЯМО В TELEGRAM</small></main></body></html>`;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return new Response(JSON.stringify({
        error: "website_storefront_disabled",
        message: "Веб-магазин отключён. Используйте Telegram-бота и Mini App."
      }), { status: 410, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    }
    const paymentReturn = url.pathname.startsWith("/profile") && Boolean(url.searchParams.get("payment"));
    const body = request.method === "HEAD" ? null : page(paymentReturn);
    return new Response(body, {
      status: paymentReturn ? 200 : 410,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" }
    });
  }
};
