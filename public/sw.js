/*
 * Tertúlia Zanza service worker.
 *
 * The production build replaces __TZ_PRECACHE__ with the list of emitted app
 * shell files. Push notifications are intentionally not handled in this phase.
 */
const PRECACHE = "__TZ_PRECACHE__";
const PRECACHE_CACHE = `tz-precache-${PRECACHE.version}`;
const RUNTIME_CACHE = 'tz-runtime-v1';
const RUNTIME_LIMIT = 80;
const INDEX_URL = new URL('index.html', self.location.href).href;
const PRECACHE_PATHS = new Set(
  PRECACHE.urls.map((url) => new URL(url, self.location.origin).pathname),
);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(PRECACHE_CACHE);
    await Promise.allSettled(
      PRECACHE.urls.map((url) => cache.add(new Request(url, { cache: 'reload' }))),
    );
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('tz-') && key !== PRECACHE_CACHE && key !== RUNTIME_CACHE)
        .map((key) => caches.delete(key)),
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (PRECACHE_PATHS.has(url.pathname) || url.pathname.includes('/assets/')) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (url.pathname.includes('/images/') || url.pathname.includes('/icons/')) {
    handleRuntimeAsset(event);
  }
});

async function handleNavigation(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      try {
        const cache = await caches.open(PRECACHE_CACHE);
        await cache.put(INDEX_URL, response.clone());
      } catch {
        // A failed shell update must not break the navigation.
      }
    }
    return response;
  } catch {
    const cache = await caches.open(PRECACHE_CACHE);
    return (await cache.match(INDEX_URL)) || Response.error();
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(RUNTIME_CACHE);
      await cache.put(request, response.clone());
      await trimCache(cache, RUNTIME_LIMIT);
    }
    return response;
  } catch {
    return Response.error();
  }
}

function handleRuntimeAsset(event) {
  const { request } = event;
  const network = fetch(request)
    .then(async (response) => {
      if (response && response.ok) {
        const cache = await caches.open(RUNTIME_CACHE);
        await cache.put(request, response.clone());
        await trimCache(cache, RUNTIME_LIMIT);
      }
      return response;
    })
    .catch(() => undefined);

  event.waitUntil(network);
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    return (await network) || Response.error();
  })());
}

async function trimCache(cache, limit) {
  const keys = await cache.keys();
  if (keys.length <= limit) return;
  await Promise.all(keys.slice(0, keys.length - limit).map((key) => cache.delete(key)));
}