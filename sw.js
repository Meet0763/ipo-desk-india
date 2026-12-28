const CACHE_NAME = 'ipo-desk-v10';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './scripts/ipo-metrics.mjs',
  './data/ipos.json',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      Promise.allSettled(SHELL_ASSETS.map(url => cache.add(url)))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Never intercept Cloudflare Access auth endpoints or cross-origin requests
  if (url.origin !== self.location.origin || url.pathname.startsWith('/cdn-cgi/')) {
    return;
  }

  // Network-first for the same-origin Pages Function backed by the Worker KV snapshot.
  if (url.pathname.endsWith('/api/ipos')) {
    const cacheKey = new Request(new URL('./api/ipos', self.location.href));
    event.respondWith(
      fetch(event.request)
        .then(async res => {
          const ct = res.headers.get('content-type') || '';
          if (res.ok && !res.redirected && ct.includes('application/json')) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(cacheKey, res.clone());
            return res;
          }
          // Never mask expired Cloudflare Access auth with stale cached JSON.
          if (res.type === 'opaqueredirect' || res.redirected || res.status === 401 || res.status === 403) {
            return res;
          }
          return (await caches.match(cacheKey)) || res;
        })
        .catch(async () => (await caches.match(cacheKey)) || Response.error())
    );
    return;
  }

  // Network-first for live JSON; normalize cache key & ignore login redirects
  if (url.pathname.endsWith('/ipos.json')) {
    const cacheKey = new Request('./data/ipos.json');
    event.respondWith(
      fetch(event.request)
        .then(res => {
          const ct = res.headers.get('content-type') || '';
          if (res.ok && !res.redirected && ct.includes('application/json')) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(cacheKey, clone));
          }
          return res;
        })
        .catch(() => caches.match(cacheKey))
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then(res => {
        if (res.ok && !res.redirected) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
