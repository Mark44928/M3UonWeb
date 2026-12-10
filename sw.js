// Bump when the shell files below change, so clients pick up the new version
// instead of serving a stale cache forever.
const CACHE_NAME = "m3uonweb-v24";
const SHELL = [
  "./",
  "./?source=pwa",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/icon.svg",
  "./assets/favicon.svg",
  "./offline.html"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL))
  );
  self.skipWaiting();
});

// The page asks a waiting worker to activate (see js/app.js SW block);
// this keeps activation prompt-driven instead of stranding users on a
// stale shell because an old tab never closed.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith("m3uonweb-") && k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
    ])
  );
});

function refreshCache(event, request, res) {
  const copy = res.clone();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
  );
}

function cacheable(request) {
  try {
    return new URL(request.url).origin === self.location.origin;
  } catch (e) {
    return false;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  if (request.mode === "navigate") {
    event.respondWith(
      caches.match(request, { ignoreSearch: true }).then((cached) => {
        const network = fetch(request)
          .then((res) => {
            if (cacheable(request) && res.ok) refreshCache(event, request, res);
            return res;
          })
          .catch(() => cached || caches.match("./offline.html"));
        event.waitUntil(network.catch(() => null));
        return cached || network;
      })
    );
    return;
  }
  event.respondWith(
    fetch(request).then((res) => {
      if (cacheable(request) && res.ok) refreshCache(event, request, res);
      return res;
    }).catch(() => caches.match(request, { ignoreSearch: true }))
  );
});
