'use strict';
const CACHE='ddu-student-shell-v1';
const SHELL=['./index.html','./style.css','./script.js','./pwa.js','./manifest.json','./offline.html','./offline.js','./icons/icon-192.png','./icons/icon-512.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL))));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('ddu-student-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('message',event=>{if(event.data==='SKIP_WAITING')self.skipWaiting();});
self.addEventListener('fetch',event=>{
 const r=event.request,u=new URL(r.url);
 if(r.method!=='GET'||u.origin!==self.location.origin||!u.pathname.startsWith(new URL(self.registration.scope).pathname))return;
 const relative='./'+u.pathname.slice(new URL(self.registration.scope).pathname.length);
 if(r.mode==='navigate'){
  if(relative!=='./'&&relative!=='./index.html'&&relative!=='./offline.html')return;
  event.respondWith(fetch(r).then(res=>{if(res.ok)return res;throw new Error('Navigation failed');}).catch(()=>caches.match('./offline.html')));
 }else if(SHELL.includes(relative)){
  event.respondWith(caches.match(relative).then(cached=>cached||fetch(r)));
 }
});
