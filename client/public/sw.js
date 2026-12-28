// Minimal install-enabling Service Worker for SIRI ENTERPRISES Mobile/Desktop PWA.
// Strictly passes all API and network requests straight through so financial data is never stale-cached.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(fetch(event.request));
});
