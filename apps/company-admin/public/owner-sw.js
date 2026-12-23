// Only top-level owner navigation gets a static offline fallback. No response caching.
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.mode!=='navigate'||event.request.method!=='GET'||url.origin!==self.location.origin||
    url.pathname!=='/'||url.search)return;
 event.respondWith(fetch(event.request).catch(()=>new Response(
  '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>DineDesk Owner</title><main style="font:18px system-ui;padding:2rem"><h1>DineDesk Owner</h1><p>Offline. Reconnect to load your dashboard.</p><a href="/">Try again</a></main>',
  {headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}}
 )));
});
