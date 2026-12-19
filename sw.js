// SokeriMap service worker: cache-first app shell, versioned cache, old-cache cleanup.
// Bump CACHE_NAME whenever any cached file changes.

const CACHE_PREFIX = 'sokerimap-';
// Cache prefix used before the rename, cleaned up on activation.
const LEGACY_CACHE_PREFIX = 'sitemap-';
const CACHE_NAME = 'sokerimap-v1.1.3';

const APP_SHELL = [
  './',
  './index.html',
  './app.html',
  './landing.html',
  './landing.css',
  './styles.css',
  './manifest.json',
  './js/app.js',
  './js/app-locales/de.js',
  './js/app-locales/fr.js',
  './js/app-locales/es.js',
  './js/app-locales/it.js',
  './js/landing.js',
  './js/landing-i18n.js',
  './js/landing-locales/tr.js',
  './js/landing-locales/en.js',
  './js/landing-locales/de.js',
  './js/landing-locales/fr.js',
  './js/landing-locales/es.js',
  './js/landing-locales/it.js',
  './js/analytics.js',
  './js/charts.js',
  './js/constants.js',
  './js/demo.js',
  './js/i18n.js',
  './js/icons.js',
  './js/map.js',
  './js/rotation.js',
  './js/schema.js',
  './js/storage.js',
  './js/util.js',
  './js/zones.js',
  './icons/icon.svg',
  './icons/maskable.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
  './landing/app-map.png',
  './landing/app-worn.png',
  './landing/app-analytics.png',
  './tests.html',
  './tests.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => (key.startsWith(CACHE_PREFIX) || key.startsWith(LEGACY_CACHE_PREFIX)) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;

    if (request.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }

    try {
      const response = await fetch(request);
      if (response && response.ok && response.type === 'basic') {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    } catch {
      if (request.mode === 'navigate') {
        const shell = await cache.match('./index.html');
        if (shell) return shell;
      }
      return new Response('', { status: 504, statusText: 'Offline' });
    }
  })());
});

// The page asks the worker to show notifications so the notification comes from the service worker.
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type === 'SHOW_NOTIFICATION' && data.payload) {
    const payload = data.payload;
    event.waitUntil(
      self.registration.showNotification(payload.title || 'SokeriMap', {
        body: payload.body || '',
        tag: payload.tag || undefined,
        icon: payload.icon || './icons/icon-192.png',
        badge: payload.badge || './icons/icon-192.png',
        lang: payload.lang || undefined,
        data: { url: (payload.data && payload.data.url) || './app.html#/worn' },
      }).catch(() => {}),
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const relative = (event.notification.data && event.notification.data.url) || './app.html#/worn';
  let targetUrl;
  try {
    targetUrl = new URL(relative, self.registration.scope).href;
  } catch {
    targetUrl = self.registration.scope;
  }

  event.waitUntil((async () => {
    const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of allClients) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) {
          try {
            await client.navigate(targetUrl);
          } catch {
            // If navigation is not allowed, the focused tab is still useful.
          }
        }
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(targetUrl);
  })());
});
