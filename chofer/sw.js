/* Rutavia Chofer: guarda la app en el celular para que abra aunque no haya señal.
   Siempre intenta traer la versión nueva; si no hay red, usa la guardada. No toca los pedidos al servidor (Supabase). */
const CACHE = 'rutavia-chofer-v2';
const BASE = ['./', 'index.html', 'leaflet.css', 'manifest.webmanifest', 'icono-192.png', '../config.js', '../vendor/leaflet-1.9.4.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(r).then(res => { if (res.ok) { const c = res.clone(); caches.open(CACHE).then(k => k.put(r, c)); } return res; })
    .catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || (r.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
