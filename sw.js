// Service worker: deja la app disponible sin conexión (las funciones de IA igual necesitan internet).
const CACHE = 'pame-beauty-v11';
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/db.js', 'js/ai.js', 'js/ui.js', 'js/routine-types.js',
  'js/taxonomy.js', 'js/profile.js', 'js/icons.js', 'js/reactions.js',
  'js/vendor/anthropic-sdk-1.14.0.mjs',
  'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Nunca cachear llamadas a la API.
  if (url.hostname === 'api.anthropic.com') return;

  // Archivos propios: red primero (para recibir actualizaciones), caché si no hay conexión.
  if (url.origin === location.origin) {
    // 'no-cache' revalida con el servidor y evita que el navegador sirva una versión vieja.
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
  }
});
