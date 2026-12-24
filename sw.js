const PREFIX='timepilot-'+self.registration.scope+'-';
const LEGACY_PREFIX='heure-travaillee-'+self.registration.scope+'-';
const C=PREFIX+'chronova-20261224-parrainage-admin-v1';
const ASSETS=['./','./index.html','./version.json','./manifest.json','./icon-192.png','./icon-512.png','./app-icon.svg','./i18n.js','./work.js','./account.js','./ads.js','./ads-frame.html','./ads-frame.js','./guest.js','./sync.js','./support.js','./work-data.js','./supabase-public.js','./vendor/supabase.js'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(ASSETS.map(u=>new Request(new URL(u,self.registration.scope),{cache:'reload'}))))));
self.addEventListener('message',e=>{if(e.data?.type==='SKIP_WAITING')self.skipWaiting();});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>(k.startsWith(PREFIX)||k.startsWith(LEGACY_PREFIX))&&k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||!u.href.startsWith(self.registration.scope)||(u.pathname.endsWith('/version.json')&&e.request.cache==='no-store'))return;e.respondWith(caches.open(C).then(async c=>{const r=await c.match(e.request);if(r)return r;try{return await fetch(e.request);}catch(err){if(e.request.mode==='navigate')return (await c.match(new URL('./index.html',self.registration.scope)))||Response.error();throw err;}}));});

