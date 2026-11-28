const $=s=>document.querySelector(s);let currentFilter='all',products=[];let currentUser=null;
function toast(message){const el=$('#toast');el.textContent=message;el.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('show'),3000)}
async function api(path,options={}){const res=await fetch(path,{credentials:'same-origin',...options,headers:{'Content-Type':'application/json',...(options.headers||{})}});let data={};try{data=await res.json()}catch{}if(!res.ok)throw new Error(data.error||'Не удалось выполнить запрос');return data}
function escapeHtml(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
const comingSoonProducts=[
 {id:'soon-vpn',title:'VPN — подписка',category:'VPN',subcategory:'VPN-доступ',price:0,description:'Подписки на VPN-сервисы.',seller_name:'WORLD TG SHOP',coming_soon:true},
 {id:'soon-esim',title:'eSIM — виртуальная SIM-карта',category:'eSIM',subcategory:'eSIM QR-код',price:0,description:'Виртуальные SIM-карты для путешествий и интернета.',seller_name:'WORLD TG SHOP',coming_soon:true},
 {id:'soon-stars',title:'Telegram Stars',category:'Telegram',subcategory:'Stars',price:0,description:'Пополнение Telegram Stars.',seller_name:'WORLD TG SHOP',coming_soon:true},
 {id:'soon-premium',title:'Telegram Premium',category:'Telegram',subcategory:'Telegram Premium',price:0,description:'Подписка Telegram Premium на разные сроки.',seller_name:'WORLD TG SHOP',coming_soon:true},
 {id:'soon-robux',title:'Robux',category:'Roblox',subcategory:'Robux',price:0,description:'Пополнение игровой валюты Roblox.',seller_name:'WORLD TG SHOP',coming_soon:true},
 {id:'soon-roblox-accounts',title:'Аккаунты Roblox',category:'Roblox',subcategory:'Аккаунты',price:0,description:'Игровые аккаунты Roblox.',seller_name:'WORLD TG SHOP',coming_soon:true},
 {id:'soon-game-keys',title:'Ключи для игр и программ',category:'Программное обеспечение',subcategory:'Цифровые ключи',price:0,description:'Цифровые ключи и лицензии.',seller_name:'WORLD TG SHOP',coming_soon:true},
 {id:'soon-game-topup',title:'Игровые пополнения и донат',category:'Пополнение',subcategory:'Игровой донат',price:0,description:'Пополнение баланса и игровые товары.',seller_name:'WORLD TG SHOP',coming_soon:true},
 {id:'soon-accounts',title:'Цифровые аккаунты',category:'Аккаунты',subcategory:'Аккаунты и профили',price:0,description:'Аккаунты и цифровые профили.',seller_name:'WORLD TG SHOP',coming_soon:true},
 {id:'soon-subscriptions',title:'Подписки на сервисы',category:'Подписки',subcategory:'Подписки и премиум',price:0,description:'Подписки на популярные цифровые сервисы.',seller_name:'WORLD TG SHOP',coming_soon:true},
 {id:'soon-social',title:'Услуги для соцсетей',category:'Услуги',subcategory:'Продвижение',price:0,description:'Услуги и оформление социальных сетей.',seller_name:'WORLD TG SHOP',coming_soon:true}
];
function renderProducts(){const q=($('#searchProducts').value||'').toLowerCase();const displayProducts=[...products,...comingSoonProducts];const filtered=displayProducts.filter(p=>{const text=[p.title,p.description,p.category,p.subcategory].join(' ').toLowerCase();const type=p.product_type||'standard';const digital=['telegram_stars','telegram_premium','subscription','robux','roblox_account','telegram_account','digital_key'].includes(type)||(p.coming_soon&&p.category!=='Услуги');const category=String(p.category||'').trim().toLowerCase();const cat=currentFilter==='all'||(currentFilter==='digital'&&(digital||p.coming_soon&&['telegram_stars','telegram_premium','soon-game-keys','soon-accounts','soon-subscriptions'].includes(p.id)))||(currentFilter==='services'&&!digital)||(currentFilter===category);return cat&&text.includes(q)});const grid=$('#productGrid');if(!filtered.length){grid.innerHTML='<div class="empty-card">Пока нет товаров по этому запросу.<br>Попробуй изменить поиск или загляни позже.</div>';return}grid.innerHTML=filtered.map(p=>{const art=p.has_image?'<img class="product-art product-photo" src="/api/products/'+encodeURIComponent(p.id)+'/image" alt="Фото товара" loading="lazy">':'<div class="product-art product-art-default art-'+(p.coming_soon?'soon':({Telegram:'telegram',Roblox:'roblox',VPN:'vpn','eSIM':'esim',Steam:'steam',PlayStation:'playstation',Xbox:'xbox',Подписки:'premium',Пополнение:'games'}[p.category]||'digital'))+'"><span>'+(p.coming_soon?'✧':({Telegram:'✈',Roblox:'◈',VPN:'⌁','eSIM':'▤',Steam:'◉',PlayStation:'△',Xbox:'✕',Подписки:'✦',Пополнение:'◉'}[p.category]||'✦'))+'</span><small>'+escapeHtml(p.category||'DIGITAL GOODS')+'</small></div>';if(p.coming_soon)return '<article class="product-card coming-soon-card">'+art+'<div class="product-category">'+escapeHtml(p.category)+'</div><h3>'+escapeHtml(p.title)+'</h3><p>'+escapeHtml(p.description)+'</p><small class="coming-soon-label">Скоро будет в наличии</small><div class="product-foot"><span class="product-price">0 ₽</span><span class="product-seller">WORLD TG SHOP</span></div><button class="btn btn-primary" type="button" disabled style="width:100%;margin-top:14px;opacity:.45;cursor:not-allowed">Скоро</button></article>';return '<article class="product-card">'+art+'<div class="product-category">'+escapeHtml(p.category||'WORLD TG SHOP')+'</div><h3>'+escapeHtml(p.title)+'</h3><p>'+escapeHtml((p.description||'').slice(0,100))+'</p><div class="product-foot"><span class="product-price">'+Number(p.price).toLocaleString('ru-RU')+' ₽'+(p.product_type==='telegram_premium'?' / месяц':p.product_type==='telegram_stars'?' / ⭐':'')+'</span><span class="product-seller">'+escapeHtml(p.seller_name||'Продавец')+'</span></div><button class="btn btn-primary" type="button" data-buy-id="'+Number(p.id)+'" style="width:100%;margin-top:14px">Купить</button></article>'}).join('')}
async function loadProducts(){const grid=$('#productGrid');grid.innerHTML='<div class="loading-card">Загружаем каталог<span class="loader"></span></div>';try{products=await api('/api/products');renderProducts()}catch(e){grid.innerHTML='<div class="empty-card">Не удалось загрузить каталог. Попробуй обновить страницу.</div>';$('#catalogNote').textContent=e.message}}
function showUser(user){currentUser=user;$('#loginPanel').classList.add('hidden');$('#profilePanel').classList.remove('hidden');$('#profileName').textContent=user.display_name||user.first_name||user.username||'Пользователь';$('#profileHandle').textContent=user.username?'@'+user.username:'Аккаунт Telegram';$('#profileBalance').textContent=Number(user.balance||0).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';$('#profileSellerBalance').textContent=Number(user.seller_balance||0).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';$('#profileRole').textContent=({owner:'Владелец',admin:'Администратор',support:'Поддержка',seller:'Продавец',user:'Пользователь'})[user.role]||user.role;$('#profileId').textContent=user.telegram_id;$('#avatar').textContent=(user.first_name||user.username||'W').slice(0,1).toUpperCase();if(user.photo_url)$('#avatar').style.backgroundImage='url('+JSON.stringify(user.photo_url)+')';if(user.role==='owner')$('#ownerTools').classList.remove('hidden');else $('#ownerTools').classList.add('hidden');$('#sellerProductTools').classList.toggle('hidden',!['seller','admin','owner'].includes(user.role))}
async function loadMe(){try{const user=await api('/api/me');if(user&&user.telegram_id)showUser(user)}catch{}}
window.onTelegramAuth=async function(user){
 const token=window.turnstile?.getResponse?.();
 if(!token){toast('Сначала пройди проверку «Я не робот».');return}
 try{
  const result=await api('/api/auth/telegram',{method:'POST',headers:{'X-Turnstile-Token':token},body:JSON.stringify(user)});
  if(!result?.user?.telegram_id)throw new Error('Telegram подтвердил вход, но профиль не вернулся. Обнови страницу и попробуй снова.');
  // The server sets the session cookie with this response. Reload the protected route
  // so the profile is rendered from /api/me using the newly stored cookie.
  window.location.replace('/profile');
 }catch(e){toast(e.message)}
 finally{window.turnstile?.reset?.()}
};
$('#loginTop').addEventListener('click',()=>$('#account').scrollIntoView({behavior:'smooth'}));
$('#searchProducts').addEventListener('input',renderProducts);
document.querySelectorAll('.filter').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.filter').forEach(x=>x.classList.remove('active'));b.classList.add('active');currentFilter=b.dataset.filter;renderProducts()}));
$('#refreshCatalog').addEventListener('click',loadProducts);
document.querySelector('#productGrid').addEventListener('click',async e=>{
 const button=e.target.closest('[data-buy-id]');if(!button)return;
 if(!currentUser){toast('Сначала войдите через Telegram');$('#account').scrollIntoView({behavior:'smooth'});return;}
 const id=Number(button.dataset.buyId);if(!Number.isSafeInteger(id)||id<1)return;
 const product=products.find(x=>Number(x.id)===id);if(!product)return toast('Товар не найден. Обновите каталог.');
 const type=product.product_type||'standard',details={};let quantity=1;
 const ask=(label)=>{const v=window.prompt(label);return v===null?null:v.trim()};
 if(type==='telegram_premium'){const q=ask('На сколько месяцев оформить Telegram Premium? (1–12)');if(q===null)return;quantity=Number(q);const recipient=ask('Telegram username получателя Premium (например, @username)');if(recipient===null)return;details.recipient_username=recipient;}
 else if(type==='telegram_stars'){const q=ask('Сколько Telegram Stars купить? (50–1000)');if(q===null)return;quantity=Number(q);const recipient=ask('Telegram username получателя (например, @username)');if(recipient===null)return;details.recipient_username=recipient;}
 else if(type==='robux'){const q=ask('Сколько Robux купить? (10–100000)');if(q===null)return;quantity=Number(q);const roblox=ask('Username аккаунта Roblox');if(roblox===null)return;const telegram=ask('Твой Telegram username для связи');if(telegram===null)return;details.roblox_username=roblox;details.telegram_username=telegram;}
 else if(type==='roblox_account'){const telegram=ask('Твой Telegram username для связи');if(telegram===null)return;details.telegram_username=telegram;}
 else if(type==='channel_customization'){const owner=ask('Telegram username владельца канала');if(owner===null)return;const url=ask('Ссылка на канал (https://t.me/...)');if(url===null)return;details.owner_username=owner;details.channel_url=url;}
 else if(type==='subscription'||type==='loyalty_points'){const account=ask('Аккаунт, номер телефона или идентификатор для зачисления');if(account===null)return;details.account=account;}
 if(type==='telegram_stars'&&(!Number.isInteger(quantity)||quantity<50||quantity>1000))return toast('Количество Stars должно быть от 50 до 1000.');
 if(type==='telegram_premium'&&(!Number.isInteger(quantity)||quantity<1||quantity>12))return toast('Срок Premium должен быть от 1 до 12 месяцев.');
 if(type==='robux'&&(!Number.isInteger(quantity)||quantity<10||quantity>100000))return toast('Количество Robux должно быть от 10 до 100000.');
 const total=Number(product.price)*quantity;if(!Number.isFinite(total)||total<=0)return toast('У товара указана некорректная цена.');
 if(!confirm('Подтвердить покупку «'+product.title+'» на '+total.toLocaleString('ru-RU')+' ₽? Деньги будут списаны с баланса.'))return;
 button.disabled=true;button.textContent='Оформляем…';
 try{const result=await api('/api/buy',{method:'POST',headers:{'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({product_id:id,quantity,details})});toast('Покупка оформлена. Заказ №'+result.order_id);await loadMe();if(location.pathname==='/profile')await loadAccountData();if(type==='digital_key'){const delivered=await api('/api/orders/'+result.order_id+'/delivery');const d=delivered.delivery||{};if(d.type==='code'){window.alert('Ваш цифровой ключ для заказа #'+result.order_id+':\\n\\n'+d.code);await navigator.clipboard?.writeText(d.code).catch(()=>{});}else if(d.type==='file'){const bytes=Uint8Array.from(atob(d.file_data),c=>c.charCodeAt(0));const blob=new Blob([bytes],{type:d.mime||'application/octet-stream'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=d.file_name||'digital-delivery.bin';a.click();URL.revokeObjectURL(url);toast('Файл заказа #'+result.order_id+' загружен.');}else throw new Error('Данные выдачи пока недоступны. Обратитесь в поддержку.');}else if(['roblox_account','telegram_account'].includes(type)){const delivered=await api('/api/orders/'+result.order_id+'/delivery');const d=delivered.delivery||{};if(d.type==='phone')window.alert('Данные заказа №'+result.order_id+'\\nТелефон: '+(d.phone||'—')+'\\nPremium: '+(d.premium?'Да':'Нет')+'\\n'+(d.notice||''));else if(d.type==='file'){const bytes=Uint8Array.from(atob(d.file_data),c=>c.charCodeAt(0));const blob=new Blob([bytes],{type:d.mime||'application/octet-stream'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=d.file_name||'delivery.txt';a.click();URL.revokeObjectURL(url);}else window.alert('Данные заказа №'+result.order_id+'\\nЛогин: '+(d.roblox_username||'—')+'\\nПочта: '+(d.account_email||'—')+'\\nПароль: '+(d.account_password||'—')+'\\nПароль почты: '+(d.email_password||'—'));}await loadProducts();}
 catch(err){toast(err.message)}
 finally{button.disabled=false;button.textContent='Купить'}
});
$('#logoutBtn').addEventListener('click',async()=>{try{await api('/api/logout',{method:'POST',body:'{}'})}catch{}$('#profilePanel').classList.add('hidden');$('#loginPanel').classList.remove('hidden');currentUser=null;toast('Вы вышли из аккаунта')});
async function activateWebsiteKey(inputId,statusId,buttonId){const input=$('#'+inputId),status=$('#'+statusId),button=$('#'+buttonId);const key=input.value.trim();if(!key)return toast('Введи ключ');button.disabled=true;status.textContent='Проверяем ключ…';try{const result=await api('/api/key/activate',{method:'POST',body:JSON.stringify({key})});status.textContent=result.type==='topup'?'Баланс пополнен на '+result.amount+' ₽':'Роль аккаунта обновлена: '+result.role;input.value='';await loadMe()}catch(e){status.textContent=e.message}finally{button.disabled=false}}
$('#activateKey').addEventListener('click',()=>activateWebsiteKey('activationKey','keyStatus','activateKey'));
$('#activateKeyExtra').addEventListener('click',()=>activateWebsiteKey('activationKeyExtra','keyStatusExtra','activateKeyExtra'));
$('#generateKey').addEventListener('click',async()=>{const role=$('#newKeyRole').value;try{const r=await api('/api/key/generate',{method:'POST',body:JSON.stringify({role})});$('#generatedKey').textContent=r.key;$('#generatedKey').classList.remove('hidden');await navigator.clipboard?.writeText(r.key);toast('Ключ создан'+(navigator.clipboard?' и скопирован':''))}catch(e){toast(e.message)}});

const productImageInput=$('#webProductImage');
productImageInput?.addEventListener('change',()=>{
  const file=productImageInput.files?.[0],preview=$('#webProductPreview');
  if(!file){preview.classList.add('hidden');preview.removeAttribute('src');return;}
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>2*1024*1024){
    toast('Выберите JPG, PNG или WebP размером до 2 МБ.');productImageInput.value='';preview.classList.add('hidden');preview.removeAttribute('src');return;
  }
  preview.src=URL.createObjectURL(file);preview.classList.remove('hidden');
});
$('#websiteProductForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const status=$('#webProductStatus'),submit=$('#webProductSubmit'),file=productImageInput?.files?.[0];
  status.textContent='Отправляем товар…';submit.disabled=true;
  try{
    let image_data=null,image_mime=null;
    if(file){
      if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>2*1024*1024)throw new Error('Фото должно быть JPG, PNG или WebP размером до 2 МБ.');
      image_mime=file.type;
      image_data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');reader.onerror=()=>reject(new Error('Не удалось прочитать изображение.'));reader.readAsDataURL(file)});
    }
    const payload={title:$('#webProductTitle').value.trim(),category:$('#webProductCategory').value.trim(),price:$('#webProductPrice').value,description:$('#webProductDescription').value.trim(),image_data,image_mime};
    const result=await api('/api/products/add',{method:'POST',body:JSON.stringify(payload)});
    status.textContent='Заявка отправлена на модерацию. Товар появится в каталоге после одобрения.';
    $('#websiteProductForm').reset();$('#webProductPreview').classList.add('hidden');$('#webProductPreview').removeAttribute('src');
    toast('Товар отправлен на проверку');
  }catch(e){status.textContent=e.message||'Не удалось отправить товар.'}
  finally{submit.disabled=false}
});

function setupTelegramWidget(){const mount=$('#telegramLogin');const script=document.createElement('script');script.async=true;script.src='https://telegram.org/js/telegram-widget.js?22';script.setAttribute('data-telegram-login','World_tg_shop_bot');script.setAttribute('data-size','large');script.setAttribute('data-radius','10');script.setAttribute('data-onauth','onTelegramAuth(user)');script.setAttribute('data-request-access','write');mount.innerHTML='';mount.appendChild(script)}
loadProducts();loadMe();setupTelegramWidget();

function setAvatar(el,url,fallback){if(!el)return;if(url){el.innerHTML='<img src="'+escapeHtml(url)+'" alt="Аватар Telegram">';}else{el.textContent=(fallback||'W').slice(0,1).toUpperCase();}}
function showUser(user){
 currentUser=user;
 if(location.pathname==='/login')history.replaceState({},'','/profile');
 const isProfileRoute=location.pathname==='/profile';
 $('#profileShortcut').classList.remove('hidden');$('#loginTop').classList.add('hidden');
 $('#account').classList.toggle('hidden',!isProfileRoute);
 if(!isProfileRoute)return;
 $('#loginPanel').classList.add('hidden');$('#profilePanel').classList.remove('hidden');$('#profileActions').classList.remove('hidden');
 $('#profileName').textContent=user.display_name||user.first_name||user.username||'Пользователь';
 $('#profileHandle').textContent=user.username?'@'+user.username:'Аккаунт Telegram';
 $('#profileBalance').textContent=Number(user.balance||0).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
 $('#profileRole').textContent=({owner:'Владелец',admin:'Администратор',support:'Поддержка',seller:'Продавец',user:'Пользователь'})[user.role]||user.role;
 $('#profileId').textContent=user.telegram_id;setAvatar($('#avatar'),user.photo_url||user.avatar_url,user.first_name||user.username);
 const head=$('#headerAvatar');if(user.photo_url||user.avatar_url){head.src=user.photo_url||user.avatar_url;head.style.display='block'}else head.style.display='none';
 $('#headerName').textContent=user.display_name||user.first_name||user.username||'Профиль';
 $('#ownerTools').classList.toggle('hidden',user.role!=='owner');
 $('#sellerProductTools').classList.toggle('hidden',!['seller','admin','owner'].includes(user.role));
 if(location.pathname==='/login')history.replaceState({},'','/profile');
 if(location.pathname==='/profile')loadAccountData();
}
async function loadAccountData(){loadHistoryAndOrders();loadPaymentMethods()}
async function loadHistoryAndOrders(){
 try{
  const pair=await Promise.all([api('/api/history'),api('/api/my/activity')]),h=pair[0],a=pair[1];
  $('#accountHistory').innerHTML=h.length?h.map(x=>'<div class="data-row"><div><b>'+escapeHtml(x.description||x.type)+'</b><small>'+new Date(x.created_at).toLocaleString('ru-RU')+'</small></div><strong>'+(Number(x.amount)>0?'+':'')+Number(x.amount).toLocaleString('ru-RU')+' ₽</strong></div>').join(''):'<p>Операций пока нет.</p>';
  const rows=[...(a.purchases||[]),...(a.sales||[])].sort((x,y)=>new Date(y.created_at)-new Date(x.created_at));
  $('#accountOrders').innerHTML=rows.length?rows.map(x=>'<div class="data-row"><div><b>#'+x.id+' · '+escapeHtml(x.title)+'</b><small>'+escapeHtml(x.status)+' · '+new Date(x.created_at).toLocaleString('ru-RU')+'</small></div><strong>'+Number(x.amount).toLocaleString('ru-RU')+' ₽</strong></div>').join(''):'<p>Заказов пока нет.</p>';
 }catch(e){$('#accountHistory').textContent=e.message;$('#accountOrders').textContent=e.message}
}
async function loadPaymentMethods(){try{const m=await api('/api/payment/methods');for(const opt of $('#topupMethod').options){if(opt.dataset.comingSoon==='true')continue;opt.disabled=!m[opt.value];if(!m[opt.value]&&!opt.textContent.includes('недоступно'))opt.textContent+=' (недоступно)'}const f=[...$('#topupMethod').options].find(x=>!x.disabled);if(f)$('#topupMethod').value=f.value}catch{}}
document.querySelectorAll('[data-panel]').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.profile-subpanel').forEach(x=>x.classList.add('hidden'));$('#'+b.dataset.panel).classList.remove('hidden');if(['historyPanel','ordersPanel'].includes(b.dataset.panel))loadHistoryAndOrders()}));
$('#topupMethod').addEventListener('change',()=>$('#topupAssetWrap').classList.toggle('hidden',$('#topupMethod').value!=='direct_transfer'));
$('#topupCreate').addEventListener('click',async()=>{const s=$('#topupStatus');s.textContent='Создаём платёж…';s.querySelectorAll('button,img,a').forEach(x=>x.remove());try{const method=$('#topupMethod').value,payload={amount:$('#topupAmount').value,method};if(method==='direct_transfer')payload.asset=$('#topupAsset').value;const r=await api('/api/payment/create',{method:'POST',body:JSON.stringify(payload)});if(r.directTransfer){s.textContent='Переведите ровно '+r.cryptoAmount+' '+r.asset+' на указанный адрес. Обязательно укажите комментарий.';const img=document.createElement('img');img.src=r.qrCodeDataUrl;img.alt='QR-код оплаты';img.style.cssText='display:block;width:220px;max-width:100%;margin:12px auto';s.appendChild(img);const address=document.createElement('p');address.textContent='Кошелёк: '+r.walletAddress;s.appendChild(address);const comment=document.createElement('p');comment.textContent='Комментарий: '+r.comment;s.appendChild(comment);const link=document.createElement('a');link.href=r.walletLinks.tonkeeper;link.target='_blank';link.rel='noopener';link.textContent='Открыть TON Keeper';s.appendChild(link)}else if(r.paymentUrl){window.open(r.paymentUrl,'_blank','noopener');s.textContent='Счёт создан. После оплаты нажмите «Проверить оплату».'}const b=document.createElement('button');b.className='text-button';b.textContent='Проверить оплату';let checking=false;const check=async()=>{if(checking)return;checking=true;try{const p=await api('/api/payment/status/'+r.paymentId);if(p.status==='paid'){s.textContent='Оплата подтверждена, баланс пополнен.';loadMe()}else if(['failed','expired','cancelled'].includes(p.status)){s.appendChild(document.createTextNode(' Статус платежа: '+p.status))}else{if(!s.querySelector('[data-pay-wait]')){const wait=document.createElement('p');wait.dataset.payWait='1';wait.textContent='Ожидаем подтверждения оплаты…';s.appendChild(wait)}setTimeout(check,5000)}}catch(e){setTimeout(check,8000)}finally{checking=false}};b.onclick=check;s.appendChild(b);setTimeout(check,5000)}catch(e){s.textContent=e.message}});
$('#transferCreate').addEventListener('click',async()=>{const s=$('#transferStatus');try{const r=await api('/api/transfers/create',{method:'POST',body:JSON.stringify({amount:$('#transferAmount').value})});$('#transferCode').textContent=r.code+' · '+r.amount+' ₽ · 24 часа';$('#transferCode').classList.remove('hidden');if(navigator.clipboard?.writeText)navigator.clipboard.writeText(r.code).catch(()=>{});s.textContent='Код создан. Передайте его получателю.';loadMe()}catch(e){s.textContent=e.message}});
$('#transferRedeem').addEventListener('click',async()=>{const s=$('#transferStatus');try{const r=await api('/api/transfers/redeem',{method:'POST',body:JSON.stringify({code:$('#transferRedeemCode').value})});s.textContent='Получено '+r.amount+' ₽.';$('#transferRedeemCode').value='';loadMe()}catch(e){s.textContent=e.message}});
$('#promoRedeem').addEventListener('click',async()=>{const s=$('#promoStatus');try{const r=await api('/api/promos/redeem',{method:'POST',body:JSON.stringify({code:$('#promoCodeInput').value})});s.textContent=r.message;$('#promoCodeInput').value='';loadMe()}catch(e){s.textContent=e.message}});
$('#loginTop').addEventListener('click',()=>location.href='/login');
$('#profileShortcut').addEventListener('click',()=>location.href='/profile');
$('#logoutBtn').addEventListener('click',async()=>{try{await api('/api/logout',{method:'POST',body:'{}'})}catch{}location.href='/'});
async function initAccountRoute(){
 const p=location.pathname;
 if(p==='/login'||p==='/profile'){
  document.querySelector('.hero')?.classList.add('hidden');document.querySelector('.stats-strip')?.classList.add('hidden');
  $('#catalog').classList.add('hidden');$('#how').classList.add('hidden');document.querySelector('.account-side')?.classList.add('hidden');
  if(p==='/login'){$('#profilePanel').classList.add('hidden');$('#profileActions').classList.add('hidden');$('#loginPanel').classList.remove('hidden')}
 }
 try{const u=await api('/api/me');if(u&&u.telegram_id){showUser(u);if(p==='/login')history.replaceState({},'','/profile')}else if(p==='/profile')location.replace('/login')}catch{if(p==='/profile')location.replace('/login')}
}
initAccountRoute();
