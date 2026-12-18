/* EvoTranslator service worker: offline app shell only. /api/* is never cached here. */
const V = 'evotr-v2', SHELL = ['./', 'app.css', 'app.js', 'manifest.webmanifest', 'icon-192.png'];
/* Safari refuses a service-worker answer that was redirected, so hand back a clean copy. */
async function clean(r) { return r.redirected ? new Response(await r.blob(), { status: r.status, statusText: r.statusText, headers: r.headers }) : r; }
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    const c = await caches.open(V);
    try {
      const net = await clean(await fetch(r));
      if (net.ok) c.put(r.mode === 'navigate' ? './' : r, net.clone());
      return net;
    } catch (err) {
      return (await c.match(r, { ignoreSearch: true })) || (r.mode === 'navigate' && await c.match('./')) || Response.error();
    }
  })());
});
