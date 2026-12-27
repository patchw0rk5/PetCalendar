// Keeps the app working offline. The page itself is fetched fresh when there's signal,
// so updates show up straight away; the saved copy is only used when offline.
const CACHE = "petcalendar-v1";
const SHELL = ["./", "index.html", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// An error page must not replace the saved copy (fonts answer "opaque", which hides whether it worked)
function keep(req, res) {
  if (!res.ok && res.type !== "opaque") return;
  const copy = res.clone();
  caches.open(CACHE).then(c => c.put(req, copy));
}
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Database traffic is handled by Firebase's own offline copy
  if (url.hostname.endsWith("googleapis.com") && !url.hostname.startsWith("fonts")) return;
  const isCode = url.hostname === "www.gstatic.com" || url.hostname.startsWith("fonts.");
  e.respondWith(
    isCode
      // Firebase code and fonts never change at a given address: use the saved copy first
      ? caches.match(req).then(hit => hit || fetch(req).then(res => {
          keep(req, res); return res;
        }))
      // Our own files: try the network, fall back to the saved copy
      : fetch(req).then(res => {
          keep(req, res); return res;
        }).catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
