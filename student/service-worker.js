'use strict';
// Cache only known static assets. Each deployed student app has its own scope/cache.
const SCOPE = new URL(self.registration.scope);
const PREFIX = 'ddu-student-shell-' + SCOPE.pathname + ':';
const CACHE = PREFIX + 'v3';
const files = ['index.html','style.css','script.js','pwa.js','install.js','offline-vault.js','manifest.json','offline.html','icons/icon-192.png','icons/icon-512.png','offline.js'];
const urls = new Set(files.map(file => new URL(file, SCOPE).href));
const offlineURL = new URL('offline.html', SCOPE).href;
const indexURL = new URL('index.html', SCOPE).href;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll([...urls].map(url => new Request(url,{cache:'reload'})))));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if ((key.startsWith(PREFIX) || key === 'ddu-student-shell-v1') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  if (request.mode === 'navigate') {
    if (![SCOPE.href,indexURL,offlineURL].includes(url.href)) return;
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      // Serve only the built-in shell immediately, even when offline. The online API
      // is never cached and remains subject to the server's normal authentication.
      const target = url.href === offlineURL ? offlineURL : indexURL;
      const cached = await cache.match(target);
      if (cached) return cached;
      try {
        const response = await fetch(request, {cache:'no-store'});
        if (response.ok) return response;
      } catch (_) {}
      return await cache.match(offlineURL) || Response.error();
    })());
    return;
  }
  if (!urls.has(url.href)) return;
  event.respondWith(caches.open(CACHE).then(cache => cache.match(request)).then(cached => cached || fetch(request)));
});
