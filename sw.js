// My Map service worker: lets the app open offline and install as an app.
// The page itself is fetched fresh when online, so updates you upload show up right away.
const APP = 'mymap-app-v2', LIB = 'mymap-lib-v1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).catch(() => {}));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== APP && k !== LIB).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // The app's own files: network first, fall back to the saved copy when offline.
  if (url.origin === self.location.origin) {
    e.respondWith(
      // 'no-cache' asks GitHub every time instead of reusing the browser's copy for up to 10 minutes
      fetch(req, { cache: 'no-cache' })
        .then(res => { const copy = res.clone(); caches.open(APP).then(c => c.put(req, copy)); return res; })
        .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
    );
    return;
  }

  // Map libraries (pinned versions, never change): cache first.
  if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        const copy = res.clone(); caches.open(LIB).then(c => c.put(req, copy)); return res;
      }))
    );
  }
  // Everything else (map tiles, search, GitHub) goes straight to the network.
});
