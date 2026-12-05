export default {
  async fetch(request, env) {
    const url=new URL(request.url),path=url.pathname;
    if(path==="/__probe"&&request.method==="GET"){
      const response=await env.BACKEND.fetch(new Request("https://world-tg-bot.worldtgshop.workers.dev/webhooks/telegram",{method:"POST",headers:{"content-type":"application/json"},body:"{}"}));
      const body=await response.text();
      return Response.json({status:response.status,body},{headers:{"cache-control":"no-store"}});
    }
    if(path==="/health"&&(request.method==="GET"||request.method==="HEAD")){
      const body=JSON.stringify({ok:true,service:"WORLD TG SHOP payment gateway",mode:"disabled",providers:{sbp:false,cryptobot:false,rollypay:false,xrocket:false,ton:false,telegram_stars:false}});
      return new Response(request.method==="HEAD"?null:body,{status:200,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
    }
    if(path==="/webhooks/telegram"&&request.method==="POST"){
      const headers=new Headers(request.headers);headers.delete("host");
      if (!env.BACKEND?.fetch) return Response.json({ok:false,error:"backend_service_binding_missing"},{status:503,headers:{"cache-control":"no-store"}});
      return await env.BACKEND.fetch(new Request("https://world-tg-bot.worldtgshop.workers.dev/webhooks/telegram",{method:"POST",headers,body:request.body,redirect:"manual"}));
    }
    if(["/webhooks/rollypay","/api/payments/rollypay/webhook","/webhooks/cryptobot","/api/payments/cryptobot/webhook"].includes(path)){
      return Response.json({ok:false,error:"payment_providers_disabled",message:"Платёжные провайдеры пока отключены. Средства не принимаются."},{status:503,headers:{"cache-control":"no-store"}});
    }
    return new Response("Not Found",{status:404,headers:{"cache-control":"no-store"}});
  }
};
