/*
 * MoveMirror offline shell. The app opens without signal (for recording over-the-board games); API calls always
 * go to the network, so data is never served stale. The notebook keeps moves and queued games in localStorage.
 */
const CACHE = "movemirror-shell-v1";
const NAVIGATION_TIMEOUT_MS = 3000;
const SHELL = ["/", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  // Also cache the hashed bundles the current index.html references, so the very first visit works offline.
  const html = await (await cache.match("/")).text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
  await cache.addAll(assets);
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/admin") || url.pathname.startsWith("/join/") || url.pathname === "/health") return;

  if (request.mode === "navigate") {
    // Network first, so a deploy shows up at once; the cached shell when there is no signal, or when a weak signal
    // has not answered within NAVIGATION_TIMEOUT_MS (otherwise the page stays blank for minutes).
    const network = fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        void caches.open(CACHE).then((cache) => cache.put("/", copy));
      }
      return response;
    });
    event.waitUntil(network.catch(() => undefined));
    event.respondWith(
      (async () => {
        const timeout = new Promise((resolve) => setTimeout(resolve, NAVIGATION_TIMEOUT_MS, null));
        const fast = await Promise.race([network.catch(() => null), timeout]);
        if (fast) return fast;
        const cached = await caches.match("/");
        if (cached) return cached;
        return network.catch(() => Response.error());
      })(),
    );
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    // Hashed file names never change: cache first.
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              void caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
    return;
  }

  if (SHELL.includes(url.pathname)) {
    // Cached copy first for the small shell files (manifest, icons); the network refreshes it in the background.
    const network = fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        void caches.open(CACHE).then((cache) => cache.put(url.pathname, copy));
      }
      return response;
    });
    event.waitUntil(network.catch(() => undefined));
    event.respondWith(caches.match(url.pathname).then((hit) => hit ?? network.catch(() => Response.error())));
  }
});
