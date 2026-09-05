const CACHE_VERSION = 'v1';
const SHELL_CACHE = `shell-${CACHE_VERSION}`;
const ALBUM_CACHE = `albums-${CACHE_VERSION}`;

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/favicon.png',
  '/fetch.js',
  '/main.js',
  '/render.js',
  '/moment.min.js'
];

const LASTFM_API_PATTERNS = [
  /^https:\/\/ws\.audioscrobbler\.com/,
  /^https:\/\/api\.last\.fm/
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(cache => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys
        .filter(key => key.startsWith('shell-') || key.startsWith('albums-'))
        .filter(key => key !== SHELL_CACHE && key !== ALBUM_CACHE)
        .map(key => caches.delete(key))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (url.hostname === 'ws.audioscrobbler.com' || url.hostname === 'api.last.fm') {
    event.respondWith(networkFirstWithCache(event.request, ALBUM_CACHE));
    return;
  }

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(cacheFirstWithNetwork(event.request, SHELL_CACHE));
    return;
  }

  if (url.hostname === 'lastfmviz.netlify.com' || url.hostname === location.hostname) {
    event.respondWith(cacheFirstWithNetwork(event.request, SHELL_CACHE));
    return;
  }

  if (url.protocol === 'https:' && url.pathname.match(/\.(png|jpg|jpeg|gif|svg|webp|ico)$/)) {
    event.respondWith(cacheFirstWithNetwork(event.request, ALBUM_CACHE));
    return;
  }
});

async function networkFirstWithCache(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === 'opaque') {
      return new Response('', { status: 408 });
    }
    throw error;
  }
}

async function cacheFirstWithNetwork(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    if (request.mode === 'opaque') {
      return new Response('', { status: 408 });
    }
    throw error;
  }
}
