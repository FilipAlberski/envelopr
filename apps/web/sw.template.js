// Service worker template: vite.config.ts fills in the build's file list and version.
const VERSION = "__VERSION__";
const PRECACHE = __PRECACHE__;
const appCache = `envelopr-app-${VERSION}`;
const shell = "/index.html";
const offlinePage = "/offline.html";

self.addEventListener("install", (event) => {
  // Keep every file of this build, so the app opens without a connection to the server.
  event.waitUntil(
    caches
      .open(appCache)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("envelopr-") && key !== appCache)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname === "/healthz"
  ) {
    return;
  }
  if (request.mode === "navigate") {
    // Every page is the same single-page app; start from the saved copy, instantly.
    event.respondWith(
      caches
        .match(shell, { cacheName: appCache })
        .then((cached) => cached ?? fetch(request))
        .catch(async () => (await caches.match(offlinePage)) ?? Response.error()),
    );
    return;
  }
  event.respondWith(
    caches.match(request, { cacheName: appCache }).then((cached) => cached ?? fetch(request)),
  );
});
