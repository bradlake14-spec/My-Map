// My Map service worker: lets the app open offline, install as an app, and keeps the map's own files
// (style, fonts, icons and the tiles you've looked at) on this device so repeat visits draw almost instantly.
// The page itself is fetched fresh when online, so updates you upload show up right away.
const APP = 'mymap-app-v3', LIB = 'mymap-lib-v1', MAP = 'mymap-map-v1', STY = 'mymap-style-v1';
const KEEP = [APP, LIB, MAP, STY];
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
const MAX_TILES = 6000;            // roughly 150–300 MB at most; oldest tiles are dropped first
const TILE_DAYS = 30;              // a saved tile is used for up to 30 days, then fetched again

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).catch(() => {}));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => !KEEP.includes(k)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Map hosts whose files are safe to keep: base map (OpenFreeMap), Esri/USGS/historical tiles, NASA imagery
const TILE_HOSTS = /(^|\.)(openfreemap\.org|arcgisonline\.com|maptiles\.arcgis\.com|nationalmap\.gov|openhistoricalmap\.org|opentopomap\.org|earthdata\.nasa\.gov)$/;
const isMeta = u => /^\/(styles\/|planet\/?$)/.test(u.pathname) || /\.json$|[?&]f=p?json/.test(u.pathname + u.search); // style / tile index: small, can change
const isFixed = u => /\/(fonts|sprites)\//.test(u.pathname);                                       // fonts & icon sheets

let puts = 0;
async function trim() { // keep the tile store from growing without limit
  const c = await caches.open(MAP), keys = await c.keys();
  if (keys.length > MAX_TILES) await Promise.all(keys.slice(0, keys.length - MAX_TILES + 500).map(k => c.delete(k)));
}
function stamp(res) { // remember when a tile was saved (for the 30-day refresh)
  const h = new Headers(res.headers); h.set('x-mymap-saved', String(Date.now()));
  return res.blob().then(b => new Response(b, { status: res.status, statusText: res.statusText, headers: h }));
}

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
        if (res.ok) { const copy = res.clone(); caches.open(LIB).then(c => c.put(req, copy)); }
        return res;
      }))
    );
    return;
  }

  if (!TILE_HOSTS.test(url.hostname)) return; // search, weather and everything else: straight to the network

  // Style and tile index: fresh when online (they say which tile version to use), saved copy when offline
  if (isMeta(url)) {
    e.respondWith(fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(STY).then(c => c.put(req, copy)); } return res; })
      .catch(() => caches.open(STY).then(c => c.match(req)).then(r => r || Response.error())));
    return;
  }
  // Fonts and icon sheets never change once published: saved copy first
  if (isFixed(url)) {
    e.respondWith(caches.open(STY).then(async c => {
      const hit = await c.match(req); if (hit) return hit;
      const res = await fetch(req); if (res.ok) e.waitUntil(c.put(req, res.clone())); return res;
    }));
    return;
  }

  // Tiles: saved copy first (fresh for 30 days), otherwise download and save
  e.respondWith(caches.open(MAP).then(async c => {
    const hit = await c.match(req), saved = hit && +hit.headers.get('x-mymap-saved');
    if (hit && saved && Date.now() - saved < TILE_DAYS * 864e5) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && res.type !== 'opaque') {
        e.waitUntil(stamp(res.clone()).then(r => c.put(req, r)).then(() => { if (++puts % 300 === 0) return trim(); }));
      }
      return res;
    } catch (err) { if (hit) return hit; throw err; }
  }));
});
