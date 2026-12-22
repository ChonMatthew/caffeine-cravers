// TEMPORARY — belongs to /offline-test (docs/offline-plan.md, Phase 0). Its scope
// is that one page, so it can never affect the till. Network first; the saved
// copy is used only when the network fails.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const wanted =
    e.request.mode === "navigate" || url.pathname.startsWith("/_next/static/");
  if (e.request.method !== "GET" || url.origin !== self.origin || !wanted) return;
  e.respondWith(
    fetch(e.request).catch(async () => {
      const cache = await caches.open("offline-test");
      const hit = await cache.match(e.request, { ignoreVary: true });
      return hit ?? Response.error();
    }),
  );
});
