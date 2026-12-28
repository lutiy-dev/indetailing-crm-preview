// Online-only role workspace. No cache of API responses, access tokens, tasks or images.
const offline='<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Кабинет исполнителя — нет сети</title><body><h1>Нет подключения</h1><p>Для безопасной работы требуется интернет. Подключитесь к сети и откройте кабинет снова.</p></body></html>';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url),scope=new URL(self.registration.scope);
 if(e.request.method!=='GET'||e.request.mode!=='navigate'||u.origin!==scope.origin||!u.pathname.startsWith(scope.pathname))return;
 e.respondWith(fetch(e.request,{cache:'no-store'}).catch(()=>new Response(offline,{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})));
});
