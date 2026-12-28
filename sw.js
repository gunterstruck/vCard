/**
 * Service Worker – KontaktFuchs (Offline-fähig, CSP-freundlich)
 */
const CORE_CACHE_NAME = 'kontaktfuchs-core-v42';

const V = '?v=42';
const CORE_ASSETS = [
    './',
    './index.html',
    './offline.html',
    './manifest.webmanifest',
    './assets/style.css' + V,
    './assets/fuchs-himmel.css' + V,
    './assets/fuchs-himmel.js' + V,
    './assets/offline.css' + V,
    './assets/datenschutz.css',
    './assets/datenschutz.html',
    './assets/theme-bootstrap.js' + V,
    './assets/qrcode.js' + V,
    './assets/karte.js' + V,
    './assets/app.js' + V,
    './assets/icon.svg',
    './assets/icon-192.png',
    './assets/icon-512.png',
    './assets/apple-touch-icon.png',
    './lang/de.json' + V,
    './lang/en.json' + V,
    './lang/es.json' + V,
    './lang/fr.json' + V,
];

// Auf gunterstruck.github.io wohnen weitere Füchse: nur eigene Zwischenspeicher aufräumen.
const istEigener = (name) => name.startsWith('kontaktfuchs-') || name.startsWith('vcard-core-');

/** Kopie sofort ziehen, bevor die Seite die Antwort verbraucht. */
function merken(schluessel, antwort) {
    if (!antwort.ok) return antwort;
    const kopie = antwort.clone();
    caches.open(CORE_CACHE_NAME).then((c) => c.put(schluessel, kopie)).catch(() => {});
    return antwort;
}

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CORE_CACHE_NAME)
            .then((cache) => Promise.all(CORE_ASSETS.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => null))))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CORE_CACHE_NAME && istEigener(k)).map((k) => caches.delete(k))))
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
                fetch(request).then((res) => merken(request, res)).catch(() => caches.match(request).then((r) => r || caches.match('./offline.html')))
            );
            return;
        }
        event.respondWith(
            fetch('./index.html')
                .then((res) => merken('./index.html', res))
                .catch(() => caches.match('./index.html').then((r) => r || caches.match('./offline.html')))
        );
        return;
    }

    if (new URL(request.url).searchParams.has('frisch')) return;

    event.respondWith(
        caches.match(request).then((cached) => {
            const network = fetch(request).then((res) => merken(request, res)).catch(() => cached);
            return cached || network;
        })
    );
});

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});
