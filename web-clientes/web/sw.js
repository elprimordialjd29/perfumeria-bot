// Primero la red; si no hay conexión, la última copia guardada de la app.
// Los datos de clientes (/api) nunca se guardan en caché.
const CACHE = 'salma-v19';
const ARCHIVOS = ['./', 'index.html', 'css/app.css', 'css/reportes.css', 'css/estado.css', 'css/asistente.css', 'css/conteo.css', 'css/cuadre.css', 'js/app.js', 'js/api.js', 'js/config.js', 'js/cumples.js', 'js/reportes.js', 'js/graficas.js', 'js/chu.js', 'js/chu-api.js', 'js/periodo.js', 'js/excel.js', 'js/exportar.js', 'js/estado.js', 'js/grafica-tiempo.js', 'js/voz.js', 'js/alertas.js', 'js/conteo.js', 'js/decisiones.js', 'js/ventas-categoria.js', 'js/recomendaciones.js', 'js/cuadre.js', 'js/cuentas.js', 'icon-32.png', 'icon-192.png', 'manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copia = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copia));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))),
  );
});
