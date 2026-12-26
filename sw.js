// Minimal service worker: enables installability + iOS web-app notifications,
// keeps the app working offline. Network-first for our own files so updates show fast.
const CACHE = 'pomo-shell-v13';
const SHELL = ['./index.html', './styles.css', './app.js', './auth.js', './fx.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
// Ambient loops are cached individually (a failure on one must not abort the others)
// so the whole sound set is available offline after the very first visit.
const SOUNDS = ['rain', 'rain2', 'ocean', 'thunder', 'wind', 'stream', 'forest', 'fire', 'fan', 'white', 'pink', 'brown'].map(k => './sounds/' + k + '.m4a');

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL).catch(() => {}))
      .then(() => caches.open(CACHE))
      .then((c) => Promise.all(SOUNDS.map((u) => c.add(u).catch(() => {}))))
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch supabase / CDN
  // Ambient sounds are large + immutable -> cache-first so they download once and never again.
  if (url.pathname.includes('/sounds/')) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      }))
    );
    return;
  }
  e.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
  );
});

// Tapping a notification focuses an open window or opens the app.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
      for (const c of cs) { if ('focus' in c) return c.focus(); }
      return self.clients.openWindow('./index.html');
    })
  );
});
