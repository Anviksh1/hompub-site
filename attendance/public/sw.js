// Lets the app open without internet. Pages come from the network when it answers
// within 3 seconds, otherwise from the last copy. /api/ is never cached here: the
// page keeps its own data (store.js).

const CACHE = 'attendance-shell-1';
const SHELL = ['/', '/app.css', '/app.js', '/store.js', '/logic.js', '/reports.js', '/xlsx.js', '/xlsx-read.js', '/manifest.webmanifest', '/icon-192.png', '/favicon-32.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(url.pathname);
    const network = fetch(event.request).then(async response => {
      if (response.ok && SHELL.includes(url.pathname)) await cache.put(url.pathname, response.clone());
      return response;
    });
    if (!cached) return network;
    network.catch(() => {});
    const slow = new Promise(resolve => setTimeout(resolve, 3000, cached));
    return Promise.race([network.catch(() => cached), slow]);
  })());
});
