// Keeps the app working offline. The page itself is fetched fresh when there's signal,
// so updates show up straight away; the saved copy is only used when offline or the signal is too slow.
const CACHE = "petcalendar-v1";
const SDK = "https://www.gstatic.com/firebasejs/10.12.2/firebase-";   // same version as the imports in index.html
const SHELL = ["./", "index.html", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png",
  SDK + "app.js", SDK + "auth.js", SDK + "firestore.js"];   // saved on the first visit, as the page can't start without them
const WAIT = 4000;   // how long to wait for a poor signal before using the saved copy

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
const after = ms => new Promise(r => setTimeout(r, ms));
self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  // Firebase waits up to a minute to recheck who is signed in. Cut short, it carries on with the saved sign-in, as it does offline
  if (url.hostname === "securetoken.googleapis.com" || url.pathname.endsWith("/accounts:lookup"))
    return e.respondWith(Promise.race([fetch(req), after(2 * WAIT).then(() => Response.error())]));
  if (req.method !== "GET") return;
  // Database traffic is handled by Firebase's own offline copy
  if (url.hostname.endsWith("googleapis.com") && !url.hostname.startsWith("fonts")) return;
  const isCode = url.hostname === "www.gstatic.com" || url.hostname.startsWith("fonts.");
  const fresh = () => fetch(req).then(res => { keep(req, res); return res; });
  // Firebase code and fonts never change at a given address: use the saved copy first
  if (isCode) return e.respondWith(caches.match(req).then(hit => hit || fresh()));
  // Our own files: try the network, fall back to the saved copy
  const net = fresh(), saved = () => caches.match(req, { ignoreSearch: true });
  const slow = after(WAIT).then(saved).then(hit => hit || net);
  e.respondWith(Promise.race([net, slow]).catch(saved));
});
