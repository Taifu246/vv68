// Offline: alle app-bestanden in de cache. Met verbinding wint altijd de nieuwste versie,
// dus na een publicatie hoef je hier niets aan te passen.
const VERSION = 'vv68-coach-v1';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'data/wedstrijden.json',
  'js/app.js', 'js/config.js', 'js/model.js', 'js/clubs.js', 'js/fixtures.js', 'js/engine.js', 'js/stats.js', 'js/planner.js', 'js/sync.js', 'js/cloud.js', 'js/store.js',
  'js/ui/dom.js', 'js/ui/pitch.js', 'js/ui/image.js', 'js/ui/common.js', 'js/ui/lineup.js', 'js/ui/match.js', 'js/ui/stats.js', 'js/ui/settings.js', 'js/ui/widget.js', 'js/ui/matches.js',
  'fonts/montserrat-latin.woff2', 'fonts/montserrat-latin-ext.woff2',
  'icons/logo.png', 'icons/icon-180.png', 'icons/icon-512.png',
  'docs/handleiding.html',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then(async (cache) => {
      await cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
      // Clublogo's uit het programma, zodat de keuzelijst ook offline compleet is.
      const programme = await (await cache.match('data/wedstrijden.json')).json().catch(() => ({}));
      await Promise.allSettled(Object.values(programme.logos ?? {}).map((logo) => cache.add(logo)));
    })
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('vv68-coach-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Alleen eigen bestanden; verzoeken naar de database gaan altijd rechtstreeks.
  if (e.request.method !== 'GET' || url.origin !== location.origin || /\/(rest|auth)\/v1\//.test(url.pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const stored = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request).then((res) => {
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    });
    if (!stored) return fresh;
    // Slecht bereik langs het veld: na 2,5 seconden de bewaarde versie gebruiken.
    const slow = new Promise((ok) => setTimeout(() => ok(stored), 2500));
    return Promise.race([fresh.then((res) => (res.ok ? res : stored)).catch(() => stored), slow]);
  })());
});
