// Service worker da Rádio Bastidor Na Hora.
// Cacheia só a interface (estáticos versionados). Nunca cacheia /api/,
// para notícia e vídeo estarem sempre atualizados.
const CACHE = 'rbh-v7';
const ESTATICOS = [
  '/',
  '/index.html',
  '/style.css?v=7',
  '/app.js?v=7',
  '/manifest.webmanifest',
  '/icon-192.png?v=1',
  '/icon-512.png?v=1',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(ESTATICOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/') || url.origin !== self.location.origin) {
    return; // rede direto
  }
  if (url.searchParams.has('v')) {
    // Estático versionado: cache primeiro.
    event.respondWith(
      caches.match(event.request).then(hit => hit || fetch(event.request).then(res => {
        const copia = res.clone();
        caches.open(CACHE).then(c => c.put(event.request, copia));
        return res;
      }))
    );
    return;
  }
  // Página e demais: rede primeiro, cache como reserva offline.
  event.respondWith(
    fetch(event.request)
      .then(res => {
        const copia = res.clone();
        caches.open(CACHE).then(c => c.put(event.request, copia));
        return res;
      })
      .catch(() => caches.match(event.request).then(hit => hit || caches.match('/index.html')))
  );
});
