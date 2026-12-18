// Offline cache for Coaches Tracker.
// Bump CACHE when you change any file so phones drop the old copy.
const CACHE = "coaches-tracker-v9";
const ASSETS = [
  "./",
  "./index.html",
  "./engine.js",
  "./config.js",
  "./eversports.json",
  "./pull-eversports.js",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-512.png",
  "./apple-touch-icon.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first for everything of ours, cache only when offline. The page,
// engine.js and eversports.json must always come as one fresh set: a cached
// engine next to a new page, or a stale timetable, is exactly the bug to avoid.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  // Never touch anything that is not ours (Supabase, the CDN).
  if (new URL(req.url).origin !== self.location.origin) return;
  const key = req.mode === "navigate" ? "./index.html" : req;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
        return res;
      })
      .catch(() => caches.match(key, { ignoreSearch: true }).then((r) => r || caches.match("./")))
  );
});
