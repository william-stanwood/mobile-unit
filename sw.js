// Service worker: lets Mobile Unit start with no signal (a headset on a walk)
// and makes "Add to Home Screen" launch it full-screen.
//
// It only ever stores the app's own code, the detector model and the
// detector libraries. Camera frames, flags and anything else the app makes
// never pass through here: they stay in memory or in IndexedDB on the device,
// and nothing is uploaded.
//
// - The app's own files: network first (so updates show up at once), the
//   cached copy if the network fails or takes longer than 4 s.
// - Models and versioned CDN libraries: cache first. They are big and their
//   URLs carry a version; bump CACHE when a model file is replaced.
// - Everything else (weather, maps): not touched.
//
// ?nosw on the page unregisters this worker and clears its cache.

const CACHE = 'mu-v1';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/hud.css',
  'js/analyze.js',
  'js/camera.js',
  'js/config.js',
  'js/detector.js',
  'js/flags.js',
  'js/governor.js',
  'js/host.js',
  'js/hud.js',
  'js/imu.js',
  'js/kws.js',
  'js/main.js',
  'js/panels.js',
  'js/plates.js',
  'js/selftest.js',
  'js/sensors.js',
  'js/sun.js',
  'js/tracker.js',
  'js/voice.js',
  'js/yolo.js',
  'models/oiv7-classes.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

const LONG_LIVED = [
  /\/models\/[^/]+\.onnx$/,
  /^https:\/\/cdn\.jsdelivr\.net\/npm\/[^/]+@\d[^/]*\//, // versioned package URLs only
  /^https:\/\/storage\.googleapis\.com\/tfjs-models\//,
];

self.addEventListener('install', (e) => {
  // Precache what we can; a missing file must not stop the worker installing.
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {}))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mu-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin === location.origin && url.pathname.endsWith('/detect')) return; // the native detector (?native): always live, never cached
  if (LONG_LIVED.some((re) => re.test(req.url))) return e.respondWith(cacheFirst(req));
  if (url.origin === location.origin) return e.respondWith(networkFirst(req));
});

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && (res.type === 'basic' || res.type === 'cors')) cache.put(req, res.clone()).catch(() => {});
  return res;
}

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  // The page is cached under its path alone: ?hud&flip=y... all start the same app.
  const key = req.mode === 'navigate' ? new URL('./', self.registration.scope).href : req;
  const net = fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(key, res.clone()).catch(() => {});
    return res;
  });
  net.catch(() => {}); // handled below; don't report it twice
  const slow = new Promise((resolve) => setTimeout(resolve, 4000, 'slow'));
  try {
    const res = await Promise.race([net, slow]);
    if (res !== 'slow') return res;
  } catch {
    // offline: fall through to the cache
  }
  const hit = await cache.match(key, { ignoreSearch: true });
  return hit || net; // nothing cached: keep waiting for the network (or its error)
}
