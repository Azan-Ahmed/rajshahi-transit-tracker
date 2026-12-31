/* Service worker: cache-first app shell, stale-while-revalidate for API GETs
   (so the last departures board is visible offline, clearly from cache). */
const SHELL_CACHE = 'rtt-shell-v1';
const API_CACHE = 'rtt-api-v1';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => ![SHELL_CACHE, API_CACHE].includes(k)).map((k) => caches.delete(k)),
  )).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/stream') return; // never cache SSE
    event.respondWith(caches.open(API_CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      const network = fetch(event.request).then((res) => {
        if (res.ok) cache.put(event.request, res.clone());
        return res;
      }).catch(() => cached);
      return cached || network; // stale-while-revalidate
    }));
    return;
  }
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
});

self.addEventListener('push', (event) => {
  let data = { title: 'Rajshahi Transit Tracker (demo)', body: 'Sample/simulation update.' };
  try { if (event.data) data = { ...data, ...event.data.json() }; } catch { /* non-JSON payload */ }
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body, icon: 'icon.svg', badge: 'icon.svg', data: { url: data.url || '/' },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow((event.notification.data && event.notification.data.url) || '/'));
});
