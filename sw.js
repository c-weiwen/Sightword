// Keeps the app working offline. Bump VERSION whenever a cached file changes.
const VERSION = 'v10';
const CACHE = `sightword-${VERSION}`;
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/app.js',
  'js/db.js',
  'js/speech.js',
  'js/check.js',
  'js/practice.js',
  'js/schedule.js',
  'js/mic.js',
  'data/words.json',
  'data/sounds.json',
  'fonts/andika-latin-400-normal.woff2',
  'fonts/andika-latin-700-normal.woff2',
  'fonts/opendyslexic-latin-400-normal.woff2',
  'fonts/opendyslexic-latin-700-normal.woff2',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'review/',
];

// Word clips are optional: keep whatever exists for offline use, and never fail the install over them.
async function cacheWordClips(cache) {
  try {
    const res = await fetch('audio/words/index.json', { cache: 'no-store' });
    if (!res.ok) return;
    await cache.put('audio/words/index.json', res.clone());
    const files = Object.values(await res.json());
    await Promise.all(files.map(async (f) => {
      const url = `audio/words/${f}`;
      if (!(await cache.match(url))) await cache.add(url).catch(() => {});
    }));
  } catch (e) { /* no clips yet */ }
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then(async (c) => { await c.addAll(FILES); await cacheWordClips(c); }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sightword-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Cache first, so the app opens instantly and without internet.
// Files not in the list are fetched and kept for next time.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // The clip list changes when new audio is added, so check online first and fall back to the saved copy.
  if (new URL(req.url).pathname.endsWith('/audio/words/index.json')) {
    event.respondWith(caches.open(CACHE).then((c) => fetch(req).then((res) => {
      if (res.ok) c.put(req, res.clone()).then(() => cacheWordClips(c));
      return res;
    }).catch(() => c.match(req).then((hit) => hit || new Response('{}', { headers: { 'Content-Type': 'application/json' } })))));
    return;
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }).catch(() => (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))),
  );
});
