/**
 * Service Worker – KontaktFuchs (Offline-fähig, CSP-freundlich)
 */
const CORE_CACHE_NAME = 'kontaktfuchs-core-v41';

const CORE_ASSETS = [
    './',
    './index.html',
    './offline.html',
    './manifest.webmanifest',
    './assets/style.css',
    './assets/offline.css',
    './assets/datenschutz.css',
    './assets/datenschutz.html',
    './assets/theme-bootstrap.js',
    './assets/qrcode.js',
    './assets/app.js',
    './assets/icon.svg',
    './assets/icon-192.png',
    './assets/icon-512.png',
    './assets/apple-touch-icon.png',
    './lang/de.json',
    './lang/en.json',
    './lang/es.json',
    './lang/fr.json',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CORE_CACHE_NAME)
            .then((cache) => Promise.all(CORE_ASSETS.map((url) => cache.add(url).catch(() => null))))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CORE_CACHE_NAME).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;

    if (request.mode === 'navigate') {
        const url = new URL(request.url);
        if (url.pathname.endsWith('/datenschutz.html')) {
            event.respondWith(
                fetch(request).then((res) => {
                    if (res.ok) caches.open(CORE_CACHE_NAME).then((c) => c.put(request, res.clone()));
                    return res;
                }).catch(() => caches.match(request).then((r) => r || caches.match('./offline.html')))
            );
            return;
        }
        event.respondWith(
            fetch('./index.html')
                .then((res) => {
                    if (res.ok) caches.open(CORE_CACHE_NAME).then((c) => c.put('./index.html', res.clone()));
                    return res;
                })
                .catch(() => caches.match('./index.html').then((r) => r || caches.match('./offline.html')))
        );
        return;
    }

    event.respondWith(
        caches.match(request).then((cached) => {
            const network = fetch(request).then((res) => {
                if (res.ok) caches.open(CORE_CACHE_NAME).then((c) => c.put(request, res.clone()));
                return res;
            }).catch(() => cached);
            return cached || network;
        })
    );
});

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});
