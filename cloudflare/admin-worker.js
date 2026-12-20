const COOKIE = "wts_admin_session";
const TTL = 8 * 60 * 60;
const enc = new TextEncoder();
function reply(data, status, headers) {
  return new Response(JSON.stringify(data), {status:status||200,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...(headers||{})}});
}
function b64(bytes) {
  let s=""; for (const b of bytes) s+=String.fromCharCode(b);
  return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
}
function unb64(s) {
  s=String(s).replace(/-/g,"+").replace(/_/g,"/");
  const raw=atob(s+"=".repeat((4-s.length%4)%4));
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
function equal(a,b) {
  a=String(a);b=String(b);let d=a.length^b.length;
  for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
  return d===0;
}
async function sign(secret,value) {
  const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return b64(new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode(value))));
}
function getNamedCookie(request,name) {
  const x=(request.headers.get("cookie")||"").split(";").map(v=>v.trim()).find(v=>v.startsWith(name+"="));
  return x?x.slice(name.length+1):"";
}
function getCookie(request) { return getNamedCookie(request, COOKIE); }
async function shaHex(value) {
  const bytes=await crypto.subtle.digest("SHA-256",enc.encode(String(value)));
  return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
function b64url(bytes) {
  let s=""; for(const b of bytes)s+=String.fromCharCode(b);
  return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
}
async function passwordHash(password,salt) {
  const key=await crypto.subtle.importKey("raw",enc.encode(password),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:100000,hash:"SHA-256"},key,256);
  return b64url(new Uint8Array(bits));
}
async function session(request,env) {
  const staffToken=getNamedCookie(request,"wts_staff_session");
  if(staffToken && env.DB) {
    try {
      const hash=await shaHex(staffToken);
      const row=await env.DB.prepare("SELECT a.id,a.email,a.telegram_username,a.role FROM staff_sessions s JOIN staff_accounts a ON a.id=s.staff_account_id WHERE s.session_hash=? AND s.expires_at>CURRENT_TIMESTAMP AND a.status='active'").bind(hash).first();
      if(row)return {email:row.email,role:row.role,staffId:row.id,telegram_username:row.telegram_username,isStaff:true};
    } catch {}
  }
  if(!env.ADMIN_SESSION_SECRET||String(env.ADMIN_SESSION_SECRET).length<32)return null;
  const p=getCookie(request).split(".");
  if(p.length!==2)return null;
  try {
    if(!equal(await sign(env.ADMIN_SESSION_SECRET,p[0]),p[1]))return null;
    const d=JSON.parse(new TextDecoder().decode(unb64(p[0])));
    if(d.exp<Date.now()/1000||d.email!==String(env.ADMIN_EMAIL||"").trim().toLowerCase())return null;
    return {email:d.email,role:"owner",isStaff:false};
  } catch{return null;}
}
async function loginRateLimit(env,request) {
 const ip=String(request.headers.get("CF-Connecting-IP")||"unknown").slice(0,80),key="admin_login:"+ip;
 const old=await env.DB.prepare("SELECT hits,window_started_at FROM web_rate_limits WHERE bucket_key=?").bind(key).first();
 let hits=1;
 if(old&&Date.parse(old.window_started_at)>Date.now()-15*60*1000)hits=Number(old.hits||0)+1;
 await env.DB.prepare("INSERT INTO web_rate_limits(bucket_key,window_started_at,hits) VALUES(?,CURRENT_TIMESTAMP,?) ON CONFLICT(bucket_key) DO UPDATE SET window_started_at=excluded.window_started_at,hits=excluded.hits").bind(key,hits).run();
 return hits<=8;
}
function registrationHtml() {
 return '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#071321"><title>WORLD TG SHOP · Регистрация сотрудника</title><style>:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:18px;background:radial-gradient(ellipse at 10% 0%,#15507855,transparent 36%),#06111e;color:#effaff;font:14px/1.5 system-ui,sans-serif}.card{width:min(480px,100%);padding:26px;border:1px solid #244258;border-radius:22px;background:linear-gradient(145deg,#102b42,#091a2b);box-shadow:0 24px 80px #0008}h1{font-size:23px;margin:0 0 6px}.muted{color:#91a9bc;margin:0 0 20px}.field{display:grid;gap:7px;margin:13px 0}.field label{font-size:12px;color:#c3d6e4}input{width:100%;padding:12px;background:#071827;border:1px solid #29465b;border-radius:12px;color:#effaff;font:inherit}button{width:100%;padding:12px;border:1px solid #34708b;border-radius:12px;background:linear-gradient(120deg,#126d9c,#137f7d);color:white;font-weight:700;margin-top:8px}a{color:#68e8df}.hint{min-height:24px;color:#91a9bc;font-size:12px}.msg{margin-top:12px;color:#8ce4bb}.back{display:block;text-align:center;margin-top:18px}.role{color:#8ce4bb}</style></head><body><main class="card"><h1>Регистрация сотрудника</h1><p class="muted">Заполните данные. Доступ появится только после одобрения владельцем.</p><form id="reg"><div class="field"><label>Одноразовый ключ доступа</label><input id="key" autocomplete="off" required placeholder="WTS-..."><div class="hint" id="keyhint">Ключ проверяется автоматически.</div></div><div class="field"><label>Telegram Username</label><input id="tg" required placeholder="@username" autocomplete="off"></div><div class="field"><label>Электронная почта</label><input id="email" type="email" required autocomplete="email"></div><div class="field"><label>Пароль (не менее 10 символов)</label><input id="pass" type="password" minlength="10" required autocomplete="new-password"></div><div class="field"><label>Повторите пароль</label><input id="confirm" type="password" minlength="10" required autocomplete="new-password"></div><button id="submit" type="submit">Отправить заявку</button><div class="msg" id="msg"></div></form><a class="back" href="/">Вернуться ко входу</a></main><script>const $=s=>document.querySelector(s);async function readApi(r){const t=await r.text();try{return JSON.parse(t)}catch{throw Error("Сервер вернул HTML вместо JSON (HTTP "+r.status+"). Откройте страницу регистрации панели и повторите попытку.")}}let valid=false,role="";async function check(){valid=false;role="";$("#keyhint").textContent="Проверяем ключ…";const key=$("#key").value.trim();if(!key){$("#keyhint").textContent="Введите ключ.";return}try{const r=await fetch("/api/register/check-key",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({key})});const d=await readApi(r);valid=!!d.valid;role=d.role||"";$("#keyhint").textContent=valid?"Ключ действителен. Роль: "+({seller:"Продавец",support:"Поддержка",admin:"Администратор"}[role]||role):d.error||"Ключ недействителен.";$("#keyhint").className="hint "+(valid?"role":"")}catch{$("#keyhint").textContent="Не удалось проверить ключ. Попробуйте позже."}}$("#key").addEventListener("change",check);$("#key").addEventListener("blur",check);$("#reg").addEventListener("submit",async e=>{e.preventDefault();$("#msg").textContent="";await check();if(!valid){$("#msg").textContent="Исправьте ключ доступа.";return}if($("#pass").value!==$("#confirm").value){$("#msg").textContent="Пароли не совпадают.";return}$("#submit").disabled=true;try{const r=await fetch("/api/register",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({key:$("#key").value,tg:$("#tg").value,email:$("#email").value,password:$("#pass").value})});const d=await readApi(r);if(!r.ok)throw Error(d.error||"Не удалось отправить заявку.");if(!d.notified)throw Error(d.message||"Заявка сохранена, но уведомление владельцу не доставлено. Система повторит отправку автоматически.");$("#msg").textContent="Заявка отправлена владельцу. Дождитесь решения. Писем и автоматических сообщений вам не отправляем.";$("#reg").reset();valid=false;$("#keyhint").textContent="";}catch(x){$("#msg").textContent=x.message}finally{$("#submit").disabled=false}});</script></body></html>';
}
function pageHtml() {
 return '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#071321"><title>WORLD TG SHOP · Control Center</title><style>:root{color-scheme:dark;--bg:#06111e;--p:#0d2032;--line:#244258;--t:#effaff;--m:#91a9bc;--c:#68e8df}*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 10% -10%,#15507855,transparent 36%),radial-gradient(ellipse at 90% 10%,#0e8e8050,transparent 30%),var(--bg);color:var(--t);font:14px/1.5 Inter,system-ui,sans-serif}button,input,select{font:inherit}button{cursor:pointer;border:1px solid #34708b;background:linear-gradient(120deg,#126d9c,#137f7d);color:white;padding:10px 14px;border-radius:12px;font-weight:700}input,select{width:100%;padding:12px;background:#071827;border:1px solid #29465b;border-radius:12px;color:var(--t)}.loginwrap{min-height:100vh;display:grid;place-items:center;padding:20px}.login{width:min(420px,100%);padding:30px;border:1px solid var(--line);border-radius:24px;background:linear-gradient(145deg,#102b42,#091a2b);box-shadow:0 24px 80px #0008}.brand{font-size:17px;font-weight:900;letter-spacing:.04em;margin-bottom:24px}.brand span{display:block;color:var(--m);font-size:10px;letter-spacing:.2em}.login h1{font-size:23px;margin:0}.muted{color:var(--m)}.field{display:grid;gap:7px;margin:15px 0}.field label{font-size:12px;color:#c3d6e4}.login button{width:100%}.err{color:#ffaaaa;min-height:22px;margin-top:12px}.app{display:none}.side{position:fixed;inset:0 auto 0 0;width:230px;padding:22px 14px;background:#081827ed;border-right:1px solid var(--line);display:flex;flex-direction:column}.nav{display:grid;gap:6px;margin-top:20px}.nav button{background:transparent;border-color:transparent;text-align:left;color:#b9ccda}.nav button.active{background:#15334a;border-color:#2c536d;color:white}.main{margin-left:230px;padding:25px;max-width:1700px}.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:22px;gap:15px}.top h1{font-size:25px;margin:0}.top p{margin:3px 0;color:var(--m)}.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:13px}.metric,.panel{padding:17px;border-radius:18px;border:1px solid var(--line);background:linear-gradient(145deg,#112b41,#0a1c2d)}.metric{min-height:105px}.metric small{color:var(--m)}.metric strong{display:block;font-size:25px;margin-top:7px}.panel{margin-top:16px;overflow:hidden}.panel h2{font-size:16px;margin:0 0 13px}.tablewrap{overflow:auto}table{width:100%;border-collapse:collapse;min-width:650px}th,td{text-align:left;padding:10px;border-bottom:1px solid #1d384b;white-space:nowrap}th{font-size:10px;color:#86a8bd;text-transform:uppercase}td{font-size:12px}.status{display:inline-block;padding:4px 8px;border-radius:99px;background:#17384b;color:#bde8ed;font-size:10px}.status.good{background:#143c32;color:#8ce4bb}.status.warn{background:#493b20;color:#f5d38a}.notice{padding:12px;background:#3b321e;border:1px solid #6d5931;border-radius:12px;color:#f2d89a;margin-bottom:12px}.logout{background:#102a40;border-color:#29485f}.empty{padding:25px;text-align:center;color:var(--m)}@media(max-width:1000px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:700px){.side{position:sticky;inset:0;width:auto;height:auto;padding:10px;border:0;border-bottom:1px solid var(--line)}.nav{display:flex;overflow:auto;margin-top:10px}.nav button{white-space:nowrap;padding:8px 10px;font-size:11px}.main{margin:0;padding:14px 10px}.top h1{font-size:20px}.grid{gap:8px}.metric{padding:12px}.metric strong{font-size:20px}.panel{padding:12px}}</style><style id="wts-panel-refresh">\n:root{--bg:#06111f;--line:rgba(112,190,224,.19);--m:#8faabd;--c:#6ce6df}\nbody{background:radial-gradient(ellipse at 12% -8%,rgba(35,128,190,.25),transparent 36%),radial-gradient(ellipse at 95% 12%,rgba(27,163,151,.15),transparent 34%),linear-gradient(155deg,#050e1a,#091b2b 62%,#061321)!important}\n.side{background:rgba(5,18,31,.91)!important;backdrop-filter:blur(18px);border-right:1px solid var(--line)!important}\n.brand{letter-spacing:.06em}.brand span{color:#72c9d8!important}\n.nav button{border-radius:13px!important;transition:background .18s,border-color .18s,transform .18s}\n.nav button:hover{background:#102e43;border-color:#28546b;transform:translateX(2px)}\n.nav button.active{background:linear-gradient(115deg,rgba(26,113,158,.38),rgba(22,126,119,.24))!important;border-color:rgba(95,210,207,.35)!important;color:#eaffff!important;box-shadow:inset 3px 0 #69e8df}\n.main{max-width:1800px!important;padding-top:28px!important}\n.top{padding:0 0 17px;border-bottom:1px solid var(--line);margin-bottom:20px!important}\n.top h1{letter-spacing:-.03em}.top p{font-size:12px}\n.top-actions{display:flex;align-items:center;gap:9px}.top-actions button{white-space:nowrap}\n.logout{background:rgba(17,48,68,.8)!important;border-color:rgba(95,170,205,.25)!important}\n.metric,.panel{background:linear-gradient(145deg,rgba(16,43,65,.96),rgba(7,24,40,.98))!important;border-color:var(--line)!important;box-shadow:0 16px 42px rgba(0,0,0,.2),inset 0 1px rgba(255,255,255,.025)}\n.metric{position:relative;overflow:hidden}.metric:after{content:"";position:absolute;width:90px;height:90px;right:-34px;top:-36px;border-radius:50%;background:rgba(74,188,198,.08)}\n.metric strong{color:#eaffff;font-variant-numeric:tabular-nums}\n.panel h2{color:#dffaff}\nth{color:#76c5d5!important;letter-spacing:.09em}\ntbody tr:hover{background:rgba(71,158,183,.07)}\nbutton{transition:filter .15s,transform .15s,box-shadow .15s}\nbutton:hover{filter:brightness(1.12)}button:active{transform:translateY(1px)}\n.status{border:1px solid rgba(115,188,209,.13)}\n@media(max-width:700px){.top{align-items:flex-start}.top-actions{flex-shrink:0}.top-actions button{padding:8px 10px;font-size:11px}.nav button{border:1px solid transparent!important}.nav button.active{box-shadow:inset 0 -2px #69e8df!important}.main{padding-top:16px!important}}\n.tabletools{display:flex;justify-content:flex-end;margin-bottom:10px}.table-search{width:100%;max-width:340px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:#071827;color:var(--t)}.table-search:focus{outline:2px solid var(--c);outline-offset:2px}.tablewrap{max-height:68vh;overflow:auto}.tablewrap thead th{position:sticky;top:0;background:#0b2235;z-index:1}@media(max-width:700px){.table-search{max-width:none}.tablewrap{max-height:62vh}}\n</style></head><body><div class="loginwrap" id="loginwrap"><form class="login" id="login"><div class="brand">WORLD TG SHOP<span>CONTROL CENTER</span></div><h1>Панель управления</h1><p class="muted">Вход по служебной почте и паролю.</p><div class="field"><label>Электронная почта</label><input id="email" type="email" autocomplete="username" required></div><div class="field"><label>Пароль</label><input id="password" type="password" autocomplete="current-password" required></div><button>Войти</button><div class="err" id="err"></div><p style="text-align:center;margin-top:18px"><a href="/register">Зарегистрироваться</a></p></form></div><div class="app" id="app"><aside class="side"><div class="brand">WORLD TG SHOP<span>CONTROL CENTER</span></div><nav class="nav" id="nav"><button class="active" data-tab="overview">◈ Обзор</button><button data-tab="orders">▣ Все заказы</button><button data-tab="users">◎ Пользователи</button><button data-tab="staff">♙ Сотрудники</button><button data-tab="products">▤ Каталог</button><button data-tab="finance">₽ Финансы</button><button data-tab="support">✉ Поддержка</button><button data-tab="sellers">⌂ Продавцы</button><button data-tab="activity">◷ Журнал</button><button data-tab="servers">⌁ Сервисы</button></nav></aside><main class="main"><header class="top"><div><h1 id="heading">Обзор магазина</h1><p id="sub">Сводка работы платформы и финансов</p></div><div class="top-actions"><button class="logout" id="refresh">↻ Обновить</button><button class="logout" id="logout">Выйти</button></div></header><div id="content"><div class="empty">Загрузка…</div></div></main></div><script>\nconst $=s=>document.querySelector(s),names={overview:["Обзор магазина","Сводка работы платформы и финансов"],activity:["Журнал событий","Последние операции магазина"],orders:["Все заказы","Контроль этапов выполнения"],users:["Пользователи","Профили и балансы"],staff:["Сотрудники","Роли и заработок продавцов"],products:["Каталог","Товары и типы выдачи"],finance:["Финансы","Оборот, комиссии и выплаты"],support:["Поддержка","Очередь обращений"],sellers:["Продавцы","Заявки и показатели продавцов"],servers:["Сервисы","Доступность компонентов и задержка ответа"]};let tab="overview";\nconst esc=s=>String(s??"").replace(/[&<>"\']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",\'"\':"&quot;","\'":"&#39;"}[c])),rub=n=>Number(n||0).toLocaleString("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2})+" ₽";\nasync function api(path,opts){const r=await fetch(path,Object.assign({credentials:"same-origin"},opts||{}));const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||"Ошибка запроса");return d}\nfunction loginView(){ $("#loginwrap").style.display="grid";$("#app").style.display="none" }function appView(){ $("#loginwrap").style.display="none";$("#app").style.display="block" }\nasync function boot(){try{const me=await api("/api/session");appView();const allowed=me.role==="support"?["support"]:me.role==="seller"?["orders","products"]:["overview","activity","orders","users","staff","products","finance","support","sellers","servers"];document.querySelectorAll(".nav button").forEach(b=>{b.style.display=allowed.includes(b.dataset.tab)?"":"none"});if(!allowed.includes(tab))tab=allowed[0];load()}catch{loginView()}}\n$("#login").addEventListener("submit",async e=>{e.preventDefault();$("#err").textContent="";try{await api("/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:$("#email").value,password:$("#password").value})});$("#password").value="";appView();load()}catch(x){$("#err").textContent=x.message}});\n$("#logout").onclick=async()=>{try{await api("/api/logout",{method:"POST"})}catch{}loginView()};\n$("#nav").onclick=e=>{const b=e.target.closest("[data-tab]");if(!b)return;tab=b.dataset.tab;document.querySelectorAll(".nav button").forEach(x=>x.classList.toggle("active",x===b));load()};\nfunction table(h,rows){if(!rows.length)return "<div class=tabletools><input class=table-search type=search placeholder=Поиск aria-label=Поиск></div><div class=tablewrap><table><thead><tr>"+h.map(x=>"<th>"+x+"</th>").join("")+"</tr></thead><tbody>"+rows.map(r=>"<tr>"+r.map(x=>"<td>"+x+"</td>").join("")+"</tr>").join("")+"</tbody></table></div>"}\nfunction metric(l,v){return "<div class=metric><small>"+l+"</small><strong>"+v+"</strong></div>"}\nfunction st(s){let c=["completed","delivered","paid"].includes(s)?"good":["processing","pending","human"].includes(s)?"warn":"";const labels={order:"Заказ",payment:"Платёж",seller:"Заявка продавца",support:"Обращение",paid:"Ожидает продавца",processing:"В работе",delivered:"Выдан покупателю",completed:"Выполнен",refunded:"Возврат",disputed:"Спор",owner:"Владелец",admin:"Администратор",support:"Поддержка",seller:"Продавец",user:"Покупатель",online:"В сети",offline:"Недоступен",degraded:"Проблемы"};return "<span class=\'status "+c+"\'>"+esc(labels[s]||s)+"</span>"}\nasync function load(){const t=names[tab];$("#heading").textContent=t[0];$("#sub").textContent=t[1];$("#content").innerHTML="<div class=empty>Обновляем…</div>";try{const d=await api("/api/"+tab);render(d)}catch(e){$("#content").innerHTML="<div class=notice>"+esc(e.message)+"</div>"}}\nfunction render(d){let html="";\nif(tab===\"orders\"){html=\"<section class=panel><div class=notice>Изменение статуса не списывает и не возвращает деньги. Финансовые операции выполняются отдельно.</div>\"+table([\"Заказ\",\"Товар\",\"Покупатель\",\"Продавец\",\"Сумма\",\"Комиссия\",\"Создан\",\"Статус\",\"Действия\"],d.map(o=>{const a=[];if(o.status===\"paid\")a.push(\"<button data-order=\'\"+o.id+\"\' data-status=\'processing\'>В работу</button>\");if([\"paid\",\"processing\"].includes(o.status))a.push(\"<button data-order=\'\"+o.id+\"\' data-status=\'delivered\'>Выдан</button>\");if([\"processing\",\"delivered\"].includes(o.status))a.push(\"<button data-order=\'\"+o.id+\"\' data-status=\'completed\'>Выполнен</button>\");if(o.status===\"disputed\")a.push(\"<button data-order=\'\"+o.id+\"\' data-status=\'processing\'>Вернуть в работу</button>\");return [\"#\"+o.id,esc(o.title),esc(o.buyer),esc(o.seller),rub(o.amount),rub(o.commission),esc(o.created_at),st(o.status),a.join(\" \")||\"—\"];}))+\"</section>\"}if(tab==="orders"){html="<section class=panel><div class=notice>Изменение статуса не списывает и не возвращает деньги. Финансовые операции выполняются отдельно.</div>"+table(["Заказ","Товар","Покупатель","Продавец","Сумма","Комиссия","Создан","Статус","Новый этап"],d.map(o=>["#"+o.id,esc(o.title),esc(o.buyer),esc(o.seller),rub(o.amount),rub(o.commission),esc(o.created_at),st(o.status),"<select data-order=\'"+o.id+"\'><option value=\'\'>Выбрать…</option><option value=\'paid\'>Ожидает продавца</option><option value=\'processing\'>В работе</option><option value=\'delivered\'>Выдан покупателю</option><option value=\'completed\'>Выполнен</option><option value=\'disputed\'>Спор</option></select>"]))+"</section>"}\nif(tab==="users"){html="<section class=panel>"+table(["Telegram ID","Имя","Роль","Канал входа","Баланс","Баланс продавца","Регистрация"],d.map(u=>[u.telegram_id,esc(u.username||"—"),st(u.role),esc(u.entry_source||"Не записан"),rub(u.balance),rub(u.seller_balance),esc(u.created_at)]))+"</section>"}\nif(tab==="staff"){html="<section class=panel><div class=notice>Продажи и заработок продавца рассчитаны по данным заказов. Зарплата поддержки и администраторов пока не рассчитывается: ставки и правила начисления в базе не заданы.</div>"+table(["Сотрудник","Роль","Продаж","Оборот","Комиссия","Заработок продавца","Баланс"],d.map(u=>[esc(u.username||u.telegram_id),st(u.role),u.sales_count,rub(u.sales_total),rub(u.commission),rub(u.earned),rub(u.seller_balance)]))+"</section>"}\nif(tab==="products"){html="<section class=panel>"+table(["ID","Товар","Тип","Продавец","Цена","Статус"],d.map(p=>[p.id,esc(p.title),esc(p.product_type),esc(p.seller),rub(p.price),st(p.status)]))+"</section>"}\nif(tab==="finance"){html="<div class=grid>"+metric("Оборот",rub(d.turnover))+metric("Комиссия магазина",rub(d.commission))+metric("Кошелёк магазина",rub(d.shopWallet))+metric("Баланс продавцов",rub(d.sellerBalances))+"</div><section class=panel><h2>Платежи</h2>"+table(["Провайдер","Статус","Платежей","Сумма"],d.payments.map(p=>[esc(p.provider),st(p.status),p.count,rub(p.amount)]))+"</section><section class=panel><h2>Выплаты продавцам</h2>"+table(["Заявка","Продавец","Сумма","Метод","Статус","Дата"],d.withdrawals.map(w=>["#"+w.id,esc(w.username),rub(w.amount),esc(w.method),st(w.status),esc(w.created_at)]))+"</section>"}\nif(tab==="support"){html="<section class=panel>"+table(["Обращение","Пользователь","Тема","Статус","Создано","Обновлено"],d.map(t=>["#"+t.id,esc(t.username||t.user_id),esc(t.subject),st(t.status),esc(t.created_at),esc(t.updated_at)]))+"</section>"}\nif(tab==="servers"){html="<section class=panel><div class=notice>Workers — бессерверная инфраструктура. Здесь показывается доступность и время ответа, а не процент загрузки CPU. Точные запросы и CPU time требуют отдельного доступа к Cloudflare Analytics.</div>"+table(["Компонент","Состояние","Ответ","Проверка"],d.map(x=>[esc(x.name),st(x.status),esc(x.latency_ms+" ms"),esc(x.detail||"—")]))+"</section>"}\nif(tab==="sellers"){html="<section class=panel><h2>Заявки продавцов</h2>"+table(["Заявка","Магазин","Telegram","Категории","Время выполнения","Статус"],d.applications.map(a=>["#"+a.id,esc(a.shop_name),esc(a.telegram_username),esc(a.categories),esc(a.fulfillment_time||"—"),st(a.status)]))+"</section><section class=panel><h2>Продавцы</h2>"+table(["Продавец","Продаж","Оборот","Комиссия","Заработок","Баланс"],d.sellers.map(u=>[esc(u.username),u.sales_count,rub(u.sales_total),rub(u.commission),rub(u.earned),rub(u.seller_balance)]))+"</section>"}\nif(tab==="activity"){html="<section class=panel><h2>Последние события</h2>"+table(["Тип","Событие","Детали","Статус","Дата","Сумма"],d.map(x=>[st(x.kind),esc(x.title),esc(x.details||"—"),st(x.status),esc(x.created_at),x.amount===null?"—":rub(x.amount)]))+"</section>"}\n$("#content").innerHTML=html}\n$("#content").addEventListener("input",e=>{const input=e.target.closest(".table-search");if(!input)return;const wrap=input.closest(".tabletools")?.nextElementSibling;if(!wrap)return;const q=input.value.trim().toLocaleLowerCase("ru");wrap.querySelectorAll("tbody tr").forEach(row=>{row.style.display=row.textContent.toLocaleLowerCase("ru").includes(q)?"":"none"});});\n$("#content").onclick=async e=>{const x=e.target.closest("button[data-order][data-status]");if(!x)return;x.disabled=true;try{await api("/api/orders/"+x.dataset.order+"/status",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({status:x.dataset.status})});load()}catch(err){x.disabled=false;alert(err.message)}};\n$("#content").onchange=async e=>{const x=e.target.closest("select[data-order]");if(!x||!x.value)return;const value=x.value;x.disabled=true;try{await api("/api/orders/"+x.dataset.order+"/status",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({status:value})});load()}catch(err){x.disabled=false;x.value="";alert(err.message)}};\n$("#refresh").onclick=()=>load();\nboot();\n</script></body></html>';
}
export default {
 async fetch(request,env) {
  const url=new URL(request.url);
  try {
  if(!env.DB)return reply({error:"D1 binding DB is not configured"},503);
  if(url.pathname==="/health")return reply({ok:true,service:"world-tg-admin"});
  if(url.pathname==="/register"&&request.method==="GET")return new Response(registrationHtml(),{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","content-security-policy":"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"}});
  if(url.pathname==="/api/register/check-key"&&request.method==="POST"){
   if(!(await loginRateLimit(env,request)))return reply({valid:false,error:"Слишком много попыток. Подождите 15 минут."},429);
   let body={};try{body=await request.json()}catch{}
   const key=String(body.key||"").trim().toUpperCase();
   if(key.length<8||key.length>100)return reply({valid:false,error:"Проверьте ключ."},400);
   const hash=await shaHex(key);
   const row=await env.DB.prepare("SELECT role FROM activation_keys WHERE key_hash=? AND used_by IS NULL AND used_at IS NULL AND role IN ('seller','support','admin') AND NOT EXISTS(SELECT 1 FROM staff_registration_requests r WHERE r.activation_key_hash=? AND r.status='pending')").bind(hash,hash).first();
   return row?reply({valid:true,role:row.role}):reply({valid:false,error:"Ключ неверный, уже использован или зарезервирован."},400);
  }
  if(url.pathname==="/api/register"&&request.method==="POST"){
   if(request.headers.get("origin")&&request.headers.get("origin")!==url.origin)return reply({error:"Недопустимый источник запроса."},403);
   if(!(await loginRateLimit(env,request)))return reply({error:"Слишком много попыток. Подождите 15 минут."},429);
   let body={};try{body=await request.json()}catch{}
   const key=String(body.key||"").trim().toUpperCase(),tg=String(body.tg||"").trim().replace(/^@/,""),email=String(body.email||"").trim().toLowerCase(),password=String(body.password||"");
   if(!/^[A-Z0-9-]{8,100}$/.test(key))return reply({error:"Проверьте ключ доступа."},400);
   if(!/^[A-Za-z0-9_]{5,32}$/.test(tg))return reply({error:"Укажите корректный Telegram Username."},400);
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return reply({error:"Укажите корректную электронную почту."},400);
   if(password.length<10||password.length>128)return reply({error:"Пароль должен содержать от 10 до 128 символов."},400);
   const keyHash=await shaHex(key);
   const activation=await env.DB.prepare("SELECT role FROM activation_keys WHERE key_hash=? AND used_by IS NULL AND used_at IS NULL AND role IN ('seller','support','admin') AND NOT EXISTS(SELECT 1 FROM staff_registration_requests r WHERE r.activation_key_hash=? AND r.status='pending')").bind(keyHash,keyHash).first();
   if(!activation)return reply({error:"Ключ недействителен, уже использован или зарезервирован."},400);
   const salt=crypto.getRandomValues(new Uint8Array(16)),saltText=b64url(salt),passHash=await passwordHash(password,salt);
   let accountId=0;
   try{
    const inserted=await env.DB.prepare("INSERT INTO staff_accounts(email,telegram_username,password_hash,password_salt,role,status,activation_key_hash) VALUES(?,?,?,?,?,'pending',?)").bind(email,tg,passHash,saltText,activation.role,keyHash).run();
    accountId=Number(inserted?.meta?.last_row_id||0);
    if(!accountId)throw new Error("Не удалось создать заявку.");
    await env.DB.prepare("INSERT INTO staff_registration_requests(staff_account_id,activation_key_hash,role) VALUES(?,?,?)").bind(accountId,keyHash,activation.role).run();
   }catch(error){
    if(accountId)await env.DB.prepare("DELETE FROM staff_accounts WHERE id=? AND status='pending'").bind(accountId).run();
    const message=String(error?.message||"");
    return reply({error:message.includes("UNIQUE")?"Такая почта уже зарегистрирована или ключ уже зарезервирован.":"Не удалось создать заявку. Проверьте данные и попробуйте ещё раз."},409);
   }
   let notified=false,notificationError="";
   try{
    const requestRow=await env.DB.prepare("SELECT id FROM staff_registration_requests WHERE staff_account_id=?").bind(accountId).first();
    const requestId=Number(requestRow?.id||0);
    if(!requestId)throw new Error("Заявка сохранена, но номер заявки не найден.");
    if(!env.BOT)throw new Error("Не настроено подключение к Telegram Worker.");
    const n=await env.BOT.fetch(new Request("https://world-tg-bot.internal/internal/staff-registration-notification",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({request_id:requestId})}));
    const responseText=await n.text();
    let responseData={};try{responseData=JSON.parse(responseText)}catch{}
    notified=n.ok&&responseData.ok===true;
    if(!notified)notificationError=String(responseData.error||("Telegram Worker вернул HTTP "+n.status)).slice(0,220);
   }catch(error){notificationError=String(error?.message||error).slice(0,220);}
   return reply({success:true,notified,message:notified?"Заявка отправлена владельцу. Дождитесь решения.":"Заявка сохранена, но уведомление владельцу пока не доставлено. Система повторит отправку автоматически.",notificationError},201);
  }
  if(url.pathname==="/api/login"&&request.method==="POST"){
   if(request.headers.get("origin")&&request.headers.get("origin")!==url.origin)return reply({error:"Недопустимый источник запроса."},403);
   if(!(await loginRateLimit(env,request)))return reply({error:"Слишком много попыток входа. Подождите 15 минут."},429);
   let body={};try{body=await request.json()}catch{}
   const email=String(body.email||"").trim().toLowerCase(),password=String(body.password||"");
   const staff=await env.DB.prepare("SELECT id,email,password_hash,password_salt,role FROM staff_accounts WHERE email=? AND status='active'").bind(email).first();
   if(staff){
    try{
     const salt=Uint8Array.from(atob(staff.password_salt.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-staff.password_salt.length%4)%4)),c=>c.charCodeAt(0));
     const actual=await passwordHash(password,salt);
     if(equal(actual,staff.password_hash)){
      const token=b64url(crypto.getRandomValues(new Uint8Array(32))),hash=await shaHex(token);
      await env.DB.prepare("INSERT INTO staff_sessions(session_hash,staff_account_id,expires_at) VALUES(?,?,datetime('now','+8 hours'))").bind(hash,staff.id).run();
      return reply({success:true,role:staff.role},200,{"set-cookie":"wts_staff_session="+token+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age="+TTL});
     }
    }catch{}
   }
   if(env.ADMIN_EMAIL&&env.ADMIN_PASSWORD&&env.ADMIN_SESSION_SECRET&&String(env.ADMIN_SESSION_SECRET).length>=32&&equal(email,String(env.ADMIN_EMAIL).trim().toLowerCase())&&equal(password,String(env.ADMIN_PASSWORD))){
    const payload=b64(enc.encode(JSON.stringify({email:email,exp:Math.floor(Date.now()/1000)+TTL,nonce:b64(crypto.getRandomValues(new Uint8Array(16)))})));
    const token=payload+"."+await sign(env.ADMIN_SESSION_SECRET,payload);
    return reply({success:true,role:"owner"},200,{"set-cookie":setCookie(token,TTL)});
   }
   return reply({error:"Неверная почта или пароль. Заявка должна быть одобрена владельцем."},401);
  }
  if(url.pathname==="/api/logout"&&request.method==="POST"){const staffCookie=!!getNamedCookie(request,"wts_staff_session");return reply({success:true},200,{"set-cookie":staffCookie?"wts_staff_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0":setCookie("",0)});}
  if(url.pathname==="/"||url.pathname==="/index.html")return new Response(pageHtml(),{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","content-security-policy":"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"}});
  if(!url.pathname.startsWith("/api/"))return reply({error:"Not found"},404);
  const admin=await session(request,env);if(!admin)return reply({error:"Требуется вход в панель управления."},401);
  if(admin.isStaff && admin.role==="support" && !["/api/session","/api/support"].includes(url.pathname))return reply({error:"Эта функция недоступна для роли поддержки."},403);
  if(admin.isStaff && admin.role==="seller" && !["/api/session","/api/orders","/api/products"].includes(url.pathname))return reply({error:"Эта функция недоступна для роли продавца."},403);
  if(url.pathname==="/api/session"&&request.method==="GET")return reply({success:true,email:admin.email,role:admin.role||"owner",isStaff:!!admin.isStaff});
  if(url.pathname==="/api/activity"&&request.method==="GET"){
   const q=await env.DB.prepare("SELECT kind,title,details,status,created_at,amount FROM (SELECT 'order' AS kind,'Заказ #'||o.id AS title,p.title AS details,o.status AS status,o.created_at AS created_at,o.amount AS amount FROM orders o LEFT JOIN products p ON p.id=o.product_id UNION ALL SELECT 'payment' AS kind,'Платёж #'||id AS title,provider AS details,status,created_at,amount FROM payments UNION ALL SELECT 'seller' AS kind,'Заявка продавца #'||id AS title,shop_name AS details,status,created_at,NULL AS amount FROM seller_applications UNION ALL SELECT 'support' AS kind,'Обращение #'||id AS title,subject AS details,status,created_at,NULL AS amount FROM support_tickets) ORDER BY created_at DESC LIMIT 100").all();
   return reply(q.results||[]);
  }
  if(url.pathname==="/api/overview"&&request.method==="GET"){
   const [u,p,o,t,staff,orders]=await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS users,COALESCE(SUM(seller_balance),0) AS sellerBalances FROM users").first(),
    env.DB.prepare("SELECT COUNT(*) AS activeProducts FROM products WHERE status='active'").first(),
    env.DB.prepare("SELECT COALESCE(SUM(CASE WHEN status NOT IN ('refunded','cancelled') THEN amount ELSE 0 END),0) AS turnover,COALESCE(SUM(CASE WHEN status NOT IN ('refunded','cancelled') THEN commission ELSE 0 END),0) AS commission,SUM(CASE WHEN status IN ('paid','processing') THEN 1 ELSE 0 END) AS openOrders FROM orders").first(),
    env.DB.prepare("SELECT COUNT(*) AS openTickets FROM support_tickets WHERE status NOT IN ('closed','resolved')").first(),
    env.DB.prepare("SELECT COUNT(*) AS staff FROM users WHERE role IN ('owner','admin','support')").first(),
    env.DB.prepare("SELECT o.id,o.amount,o.status,p.title,COALESCE(b.username,'Покупатель') AS buyer,COALESCE(s.username,'Продавец') AS seller FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN users b ON b.telegram_id=o.buyer_id LEFT JOIN users s ON s.telegram_id=o.seller_id ORDER BY o.created_at DESC LIMIT 8").all()
   ]);
   return reply({stats:{users:u.users,activeProducts:p.activeProducts,turnover:o.turnover,commission:o.commission,sellerBalances:u.sellerBalances,openOrders:o.openOrders||0,staff:staff.staff,openTickets:t.openTickets},orders:orders.results||[]});
  }
  if(url.pathname==="/api/orders"&&request.method==="GET"){
   const q=admin.isStaff&&admin.role==="seller"
    ? await env.DB.prepare("SELECT o.id,o.amount,o.commission,o.status,o.created_at,p.title,COALESCE(b.username,'—') AS buyer,COALESCE(s.username,'—') AS seller,e.state AS service_state,e.dispute_reason FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN users b ON b.telegram_id=o.buyer_id LEFT JOIN users s ON s.telegram_id=o.seller_id LEFT JOIN service_order_escrow e ON e.order_id=o.id WHERE lower(s.username)=lower(?) ORDER BY o.created_at DESC LIMIT 300").bind(admin.telegram_username).all()
    : await env.DB.prepare("SELECT o.id,o.amount,o.commission,o.status,o.created_at,p.title,COALESCE(b.username,'—') AS buyer,COALESCE(s.username,'—') AS seller,e.state AS service_state,e.dispute_reason FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN users b ON b.telegram_id=o.buyer_id LEFT JOIN users s ON s.telegram_id=o.seller_id LEFT JOIN service_order_escrow e ON e.order_id=o.id ORDER BY o.created_at DESC LIMIT 300").all();
   return reply(q.results||[]);
  }
  const match=url.pathname.match(/^\/api\/orders\/(\d+)\/status$/);
  if(match&&request.method==="POST"){
   if(request.headers.get("origin")&&request.headers.get("origin")!==url.origin)return reply({error:"Недопустимый источник запроса."},403);
   let body={};try{body=await request.json()}catch{}
   const status=String(body.status||"");if(!["paid","processing","delivered","completed","disputed"].includes(status))return reply({error:"Недопустимый статус."},400);const target=await env.DB.prepare("SELECT p.product_type,e.state FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN service_order_escrow e ON e.order_id=o.id WHERE o.id=?").bind(Number(match[1])).first();if(!target)return reply({error:"Заказ не найден."},404);if(target.product_type==="service_task")return reply({error:"Заказы-услуги завершаются только через подтверждение покупателя или решение владельца в Telegram-боте. Финансовый статус вручную менять нельзя."},409);
   const row=await env.DB.prepare("UPDATE orders SET status=? WHERE id=? RETURNING id,status").bind(status,Number(match[1])).first();if(!row)return reply({error:"Заказ не найден."},404);return reply({success:true,order:row});
  }
  if(url.pathname==="/api/users"&&request.method==="GET"){const q=await env.DB.prepare("SELECT u.telegram_id,u.username,u.role,u.balance,u.seller_balance,u.created_at,u.is_banned,CASE WHEN ga.email IS NOT NULL AND u.bot_started_at IS NOT NULL THEN 'Telegram + Google' WHEN ga.email IS NOT NULL THEN 'Google привязан' WHEN u.bot_started_at IS NOT NULL THEN 'Telegram-бот' ELSE 'Не записан' END AS entry_source FROM users u LEFT JOIN google_accounts ga ON ga.telegram_id=u.telegram_id ORDER BY u.created_at DESC LIMIT 500").all();return reply(q.results||[]);}
  if(url.pathname==="/api/staff"&&request.method==="GET"){const q=await env.DB.prepare("SELECT u.telegram_id,u.username,u.role,u.seller_balance,COUNT(o.id) AS sales_count,COALESCE(SUM(o.amount),0) AS sales_total,COALESCE(SUM(o.commission),0) AS commission,COALESCE(SUM(o.amount-o.commission),0) AS earned FROM users u LEFT JOIN orders o ON o.seller_id=u.telegram_id AND o.status NOT IN ('refunded','cancelled') WHERE u.role IN ('owner','admin','support','seller') GROUP BY u.telegram_id ORDER BY u.role,u.username").all();return reply(q.results||[]);}
  if(url.pathname==="/api/products"&&request.method==="GET"){const q=admin.isStaff&&admin.role==="seller"?await env.DB.prepare("SELECT p.id,p.title,p.product_type,p.price,p.status,COALESCE(u.username,'—') AS seller FROM products p LEFT JOIN users u ON u.telegram_id=p.seller_id WHERE lower(u.username)=lower(?) ORDER BY p.created_at DESC LIMIT 500").bind(admin.telegram_username).all():await env.DB.prepare("SELECT p.id,p.title,p.product_type,p.price,p.status,COALESCE(u.username,'—') AS seller FROM products p LEFT JOIN users u ON u.telegram_id=p.seller_id ORDER BY p.created_at DESC LIMIT 500").all();return reply(q.results||[]);}
  if(url.pathname==="/api/finance"&&request.method==="GET"){
   const [o,w,pay,withdrawals,s]=await Promise.all([
    env.DB.prepare("SELECT COALESCE(SUM(CASE WHEN status NOT IN ('refunded','cancelled') THEN amount ELSE 0 END),0) AS turnover,COALESCE(SUM(CASE WHEN status NOT IN ('refunded','cancelled') THEN commission ELSE 0 END),0) AS commission FROM orders").first(),
    env.DB.prepare("SELECT balance FROM shop_wallet WHERE id=1").first(),
    env.DB.prepare("SELECT provider,status,COUNT(*) AS count,COALESCE(SUM(amount),0) AS amount FROM payments GROUP BY provider,status ORDER BY provider,status").all(),
    env.DB.prepare("SELECT w.id,w.amount,w.method,w.status,w.created_at,u.username FROM withdrawal_requests w LEFT JOIN users u ON u.telegram_id=w.seller_id ORDER BY w.created_at DESC LIMIT 200").all(),
    env.DB.prepare("SELECT COALESCE(SUM(seller_balance),0) AS sellerBalances FROM users").first()
   ]);
   return reply({...o,shopWallet:w?.balance||0,sellerBalances:s.sellerBalances||0,payments:pay.results||[],withdrawals:withdrawals.results||[]});
  }
  if(url.pathname==="/api/support"&&request.method==="GET"){const q=await env.DB.prepare("SELECT t.id,t.user_id,t.subject,t.status,t.created_at,t.updated_at,u.username FROM support_tickets t LEFT JOIN users u ON u.telegram_id=t.user_id ORDER BY t.updated_at DESC LIMIT 300").all();return reply(q.results||[]);}
  if(url.pathname==="/api/sellers"&&request.method==="GET"){
   const [a,s]=await Promise.all([
    env.DB.prepare("SELECT id,shop_name,telegram_username,categories,fulfillment_time,status,created_at FROM seller_applications ORDER BY created_at DESC LIMIT 200").all(),
    env.DB.prepare("SELECT u.telegram_id,u.username,u.seller_balance,COUNT(o.id) AS sales_count,COALESCE(SUM(o.amount),0) AS sales_total,COALESCE(SUM(o.commission),0) AS commission,COALESCE(SUM(o.amount-o.commission),0) AS earned FROM users u LEFT JOIN orders o ON o.seller_id=u.telegram_id AND o.status NOT IN ('refunded','cancelled') WHERE u.role='seller' GROUP BY u.telegram_id ORDER BY sales_total DESC").all()
   ]);return reply({applications:a.results||[],sellers:s.results||[]});
  }
  if(url.pathname==="/api/servers"&&request.method==="GET"){
   const targets=[["Telegram Bot","https://world-tg-bot.worldtgshop.workers.dev/health.json"],["Mini App","https://world-tg-miniapp.worldtgshop.workers.dev/health.json"]];
   const rows=await Promise.all(targets.map(async x=>{const start=Date.now();try{const r=await fetch(x[1],{headers:{"accept":"application/json"}});const data=await r.json().catch(()=>({}));return {name:x[0],status:r.ok&&data.ok?"online":"degraded",latency_ms:Date.now()-start,detail:!r.ok?"HTTP "+r.status:data.ok?"Проверка пройдена":"Проверка компонентов не пройдена"};}catch{return {name:x[0],status:"offline",latency_ms:Date.now()-start,detail:"Нет ответа"};}}));
   return reply(rows);
  }
  return reply({error:"Раздел не найден."},404);
  } catch (error) {
   const requestId=crypto.randomUUID();
   console.error("world-tg-admin request failed", {requestId,path:url.pathname,message:String(error?.message||error).slice(0,500)});
   return reply({error:"Внутренняя ошибка сервера. Код обращения: "+requestId},500);
  }
 }
};