/* French Hill Zmanim Board service worker — generated at build time by vite.config.ts. */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = 'frenchhill-board-' + VERSION;
const BASE = new URL('./', self.location.href).href;
const INDEX = BASE + 'index.html';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((path) => new Request(BASE + path, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith('frenchhill-board-') && k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only our own scope; weather (api.open-meteo.com) goes straight to the network.
  if (url.origin !== self.location.origin || !url.href.startsWith(BASE)) return;

  // ignoreVary: the page requests its module script/stylesheet with `crossorigin` (an Origin
  // header) while the precache did not; a host that sends `Vary: Origin` would otherwise miss.
  if (req.mode === 'navigate') {
    // Offline-first: the app shell always comes from the cache.
    event.respondWith(
      caches.match(INDEX, { cacheName: CACHE, ignoreVary: true }).then((hit) => hit || fetch(req)),
    );
    return;
  }

  event.respondWith(
    caches.match(req, { cacheName: CACHE, ignoreSearch: true, ignoreVary: true }).then(
      (hit) =>
        hit ||
        fetch(req).catch(() => new Response('', { status: 504, statusText: 'Offline' })),
    ),
  );
});
