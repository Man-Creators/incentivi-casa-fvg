// Service worker: l'app funziona anche offline, i dati vengono sempre presi freschi quando c'è rete.
const CACHE = "incentivi-casa-v3";
const SHELL = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // rete prima, cache come riserva: così l'app e i dati sono sempre aggiornati
  e.respondWith(
    fetch(e.request).then((r) => {
      const copia = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request.url.split("?")[0], copia));
      return r;
    }).catch(() => caches.match(e.request.url.split("?")[0]).then((r) => r || caches.match("index.html")))
  );
});
