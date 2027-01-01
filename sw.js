const CACHE_NAME="work-card-compatible-3f9b2d1811fd0f8b";
const ASSETS=["","login.html","requests.html","assign.html","schedule.html","history.html","dashboard.html","index.html","tablet.html","auth.js","manifest.json","theme.css","ui.js","datepicker.js","Repairs.png","icons/icon-192.png","icons/icon-512.png","compat/releases/3f9b2d1811fd0f8b/legacy/login.html","compat/releases/3f9b2d1811fd0f8b/office/login.html","compat/releases/3f9b2d1811fd0f8b/legacy/requests.html","compat/releases/3f9b2d1811fd0f8b/office/requests.html","compat/releases/3f9b2d1811fd0f8b/legacy/assign.html","compat/releases/3f9b2d1811fd0f8b/office/assign.html","compat/releases/3f9b2d1811fd0f8b/legacy/schedule.html","compat/releases/3f9b2d1811fd0f8b/office/schedule.html","compat/releases/3f9b2d1811fd0f8b/legacy/history.html","compat/releases/3f9b2d1811fd0f8b/office/history.html","compat/releases/3f9b2d1811fd0f8b/legacy/dashboard.html","compat/releases/3f9b2d1811fd0f8b/office/dashboard.html","compat/releases/3f9b2d1811fd0f8b/legacy/index.html","compat/releases/3f9b2d1811fd0f8b/office/index.html","compat/releases/3f9b2d1811fd0f8b/legacy/tablet.html","compat/releases/3f9b2d1811fd0f8b/office/tablet.html","compat/releases/3f9b2d1811fd0f8b/office/app-config.js","compat/releases/3f9b2d1811fd0f8b/office/auth.js","compat/releases/3f9b2d1811fd0f8b/office/login.js","compat/releases/3f9b2d1811fd0f8b/office/theme.css","compat/releases/3f9b2d1811fd0f8b/office/ui.js","compat/releases/3f9b2d1811fd0f8b/office/datepicker.js","compat/releases/3f9b2d1811fd0f8b/office/Repairs.png","compat/releases/3f9b2d1811fd0f8b/office/icons/icon-192.png","compat/releases/3f9b2d1811fd0f8b/office/icons/icon-512.png","compat/releases/3f9b2d1811fd0f8b/shared/draft-store.js","compat/releases/3f9b2d1811fd0f8b/shared/drafts.js","compat/releases/3f9b2d1811fd0f8b/shared/manual-card.js","compat/releases/3f9b2d1811fd0f8b/shared/safe-render.js","compat/releases/3f9b2d1811fd0f8b/shared/device.js","compat/releases/3f9b2d1811fd0f8b/shared/legacy-submit.js","compat/releases/3f9b2d1811fd0f8b/shared/pending-cards.js","compat/releases/3f9b2d1811fd0f8b/shared/legacy-resume.js","compat/releases/3f9b2d1811fd0f8b/vendor/chartjs-4.4.1/chart.umd.js","compat/releases/3f9b2d1811fd0f8b/vendor/msal-browser-2.38.0/msal-browser.min.js","compat/releases/3f9b2d1811fd0f8b/vendor/manifest.json","compat/releases/3f9b2d1811fd0f8b/router.js","compat/releases/3f9b2d1811fd0f8b/office-bridge.js"];
const base=new URL('./',self.location.href);
const allowed=new Set(ASSETS.map(file=>new URL(file,base).href));
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE_NAME);
    await cache.addAll([...allowed].map(url=>new Request(url,{cache:'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const names=await caches.keys();
    await Promise.all(names.filter(name=>name!==CACHE_NAME&&(name.startsWith('work-card-compatible-')||/^work-card-v\d+$/.test(name))).map(name=>caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||request.headers.has('Authorization')||request.headers.has('x-device-token'))return;
  const url=new URL(request.url);
  const key=new URL(url.pathname,base).href;
  if(url.origin!==base.origin||!allowed.has(key))return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE_NAME);
    try{
      const response=await fetch(request);
      if(response.status>=500)throw Error('Server temporarily unavailable');
      // Never store an OAuth callback URL, token-bearing query, or failed response.
      if(response.ok&&!url.search&&response.type!=='opaque')await cache.put(key,response.clone()).catch(()=>{});
      return response;
    }catch(error){
      return (await cache.match(key))||new Response('Няма интернет връзка. Отвори приложението онлайн, за да подготвиш офлайн файловете.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
    }
  })());
});
