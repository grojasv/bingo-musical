// Bingo Musical service worker: makes the app installable and usable offline.
// Network-first for everything, so a new release is never hidden behind the cache; the cache is only the offline
// fallback. GitHub Pages sends max-age=600, so fetches use cache: 'no-cache' (revalidate with the ETag; a 304 is cheap).
// CACHE is named after the version (scripts/validate.mjs checks it). Each release changes this file, so the browser
// installs the new worker, which takes over at once and deletes every older cache; app.js then reloads the page once.
// SHELL lists every file the app needs offline (scripts/validate.mjs checks that each one exists).
// The recorded voice clips are not in it: kit/speech.js keeps them in its own cache, `<repo>-speech`, across releases
// (their file names never change meaning), so this worker leaves that cache and those requests alone.
const CACHE = 'bingo-musical-1.1.1';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'fx.js', 'game.js', 'bingo.js', 'player.js', 'roster.js', 'host.js', 'vendor/qrcode.js', 'fonts/gochi-hand.woff2', 'fonts/rubik.woff2', 'mascot.js', 'kit/speech.js', 'sound.js', 'manifest.webmanifest', 'CHANGELOG.md', 'app.json',
  'kit/core.js', 'kit/turn.js', 'kit/i18n.js', 'kit/intro.js', 'kit/update.js', 'kit/install.js', 'kit/news.js', 'kit/footer.js', 'kit/backup.js', 'kit/season.js', 'kit/secrets.js', 'kit/sound.js', 'kit/share.js', 'kit/kit.css',
  'icons/icon.svg', 'icons/favicon-32.png', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
  'data/lines.json', 'data/news.json', 'data/editions.json', 'speech/manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))
    .then(() => c.match('data/editions.json')).then((res) => res.json())
    .then((ids) => c.addAll(ids.map((id) => new Request('data/editions/' + id + '.json', { cache: 'reload' }))))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && !k.endsWith('-speech')).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (/\/speech\/\w+\/[^/]+$/.test(url.pathname)) return; // a voice clip: kit/speech.js caches it itself
  e.respondWith(fetch(request, { cache: 'no-cache' })
    .then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(request, copy)); }
      return res;
    })
    .catch(() => caches.match(request, { ignoreSearch: true })
      .then((hit) => hit || (request.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
