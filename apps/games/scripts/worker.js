// A waiting build only takes over after the last tab closes. Never swap
// JavaScript or models out from under a running game.
const prefix = "haffi-games-";
const current = prefix + version;
self.addEventListener("install", event => {
  event.waitUntil(caches.open(current).then(cache =>
    cache.addAll(files.map(path => new Request(path === "/index.html" ? "/" : path, { cache: "reload" })))));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(prefix) && key !== current).map(key => caches.delete(key))
  )));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const page = request.mode === "navigate" && /^\/((?:surf|kayak|snow)\/?)?$/.test(url.pathname);
  const path = page ? "/" : url.pathname;
  if (!page && !files.includes(path)) return;
  event.respondWith(caches.open(current).then(async cache => {
    const cached = await cache.match(path);
    return cached ?? fetch(request);
  }));
});
