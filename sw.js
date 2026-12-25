const CACHE_NAME = 'groveread-cache-v1';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './assets/icons/icon.svg',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/icon-512.png',
  './src/css/style.css',
  './src/css/reader.css',
  './src/js/models.js',
  './src/js/storage.js',
  './src/js/crypto.js',
  './src/js/zip.js',
  './src/js/parser-epub.js',
  './src/js/parser-txt.js',
  './src/js/book-engine.js',
  './src/js/timer.js',
  './src/js/stats.js',
  './src/js/sync-gist.js',
  './src/js/sync-repo.js',
  './src/js/sync-groveday.js',
  './src/js/reader-view.js',
  './src/js/app.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  let reqUrl;
  try {
    reqUrl = new URL(event.request.url);
  } catch (_) {
    return;
  }

  // Never intercept or cache cross-origin requests (e.g. https://api.github.com)
  if (reqUrl.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() =>
        caches.match(event.request).then((cached) => {
          if (cached) return cached;
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return cached;
        })
      )
  );
});
