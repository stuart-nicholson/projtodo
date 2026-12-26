const CACHE_NAME = 'projtodo-v9';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './assets/icon.svg',
  './js/app.js',
  './js/db.js',
  './js/googleSync.js',
  './js/hubs.js',
  './js/lexorank.js',
  './js/qrcode.js',
  './js/scoring.js',
  './js/undo.js',
  './js/router.js',
  './js/schedule.js',
  './js/seed.js',
  './js/ui.js',
  './js/views/today.js',
  './js/views/treemap.js',
  './js/views/projects.js',
  './js/views/workbench.js',
  './js/views/journal.js',
  './js/views/sync.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const reqUrl = new URL(event.request.url);
  // Never intercept cross-origin API calls (e.g. script.google.com Apps Script Web App)
  if (reqUrl.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
