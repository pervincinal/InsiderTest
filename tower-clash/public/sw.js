/*
 * Tower Clash service worker.
 * - Precaches the app shell (index, manifest, icons, Fredoka font subsets) on install, then reads
 *   the cached index.html and precaches the hashed entry chunk it references (`<script type="module"
 *   src="./assets/index-*.js">`) and any `<link rel="modulepreload">` (BUG-18: on the first visit
 *   the entry chunk is fetched before the worker claims the page, so the runtime cache below never
 *   sees it; without this a player who opened the game once and went offline got the cached shell
 *   with no script). The list is derived at install, so it follows every build's content hashes.
 * - Cache-first for same-origin static files (./assets/* are content-hashed by Vite, so a cached
 *   copy is always correct); the response is stored on first use. This also covers the lazy
 *   chunks (shop / achievements / settings screens, az / ru / tr dictionaries) once opened.
 * - Cache-first, stored on first use, for the ./fonts/*.woff2 files PRECACHE does not list (FE-8):
 *   today the Latin 'Nunito' face, which the page registers only while the UI is Russian
 *   (src/render/fonts.ts, ART-13). EN / AZ / TR installs never request it, so they never download
 *   it; a Russian session caches it on its first request (src/swWarm.ts re-requests it once the
 *   worker claims the first launch, which loaded the face before the worker existed). Font files
 *   are never edited in place: new bytes ship under a new file name, like the hashed ./assets/*.
 * - The game's own navigation (the scope root or its index.html) goes network-first with the cached
 *   shell as fallback, so a new deploy is picked up on the next launch while the game still opens
 *   with no connection — also when the server is reachable but answers 4xx / 5xx (REV-38: a deploy in
 *   progress or a Pages outage used to reach a fully cached player as an error page). A fresh shell
 *   re-derives the entry chunk list above (a deploy that leaves sw.js byte-identical never
 *   re-installs). Only that navigation may overwrite the cached './index.html' (REV-34: every
 *   same-origin navigation did, so a visit to ./support.html — which links to ./privacy.html, both
 *   shipped in public/ inside the scope — became the "shell" the next offline launch opened); the
 *   other in-scope pages are left to the network and are not available offline.
 * Bump CACHE_VERSION when the shell files change shape; old caches are deleted on activate, after
 *   their ./assets/* entries (content-hashed, so still valid) and runtime fonts (see above) are
 *   carried into the new cache (BUG-19: without this an upgraded install kept only the shell and
 *   level 1 could not start offline; FE-8: likewise a Russian install lost its Latin digits face).
 *   A new runtime rule alone is not a shape change: the byte-different sw.js already installs.
 */
const CACHE_VERSION = 'v5'; // v5 (ART-18): new app icons — the precached ./icons/* are served cache-first
const CACHE_NAME = `towerclash-${CACHE_VERSION}`;
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './fonts/fredoka-500-latin.woff2',
  './fonts/fredoka-500-latin-ext.woff2',
  './fonts/fredoka-700-latin.woff2',
  './fonts/fredoka-700-latin-ext.woff2',
  './fonts/nunito-cyrillic.woff2',
];

const scopeUrl = new URL(self.registration.scope);

function isSameOrigin(url) {
  return url.origin === self.location.origin;
}

/**
 * Same-origin URLs of the module scripts the shell loads before any of the game's own code runs:
 * every `<script type="module" src>` and `<link rel="modulepreload" href>` in index.html, resolved
 * against the worker's scope (Vite emits them relative to `base: './'`). Attribute order is not
 * assumed (Vite writes `type="module" crossorigin src=...`).
 */
function shellModuleUrls(html) {
  const urls = [];
  const tags = html.match(/<(?:script|link)\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const isModuleScript = /^<script/i.test(tag) && /\btype=["']module["']/i.test(tag);
    const isModulePreload = /^<link/i.test(tag) && /\brel=["']modulepreload["']/i.test(tag);
    if (!isModuleScript && !isModulePreload) continue;
    const attr = (isModuleScript ? /\bsrc=["']([^"']+)["']/i : /\bhref=["']([^"']+)["']/i).exec(tag);
    if (!attr) continue;
    const url = new URL(attr[1], scopeUrl);
    if (isSameOrigin(url) && !urls.includes(url.href)) urls.push(url.href);
  }
  return urls;
}

/**
 * Precache the entry chunk (and modulepreloads) the shell `html` names, skipping what the cache already
 * holds. Runs at install on the index.html just stored by PRECACHE, and again whenever a navigation
 * stores a fresh shell (`storeShell`): a deploy that leaves sw.js byte-identical never re-installs, so
 * that is the only moment the worker itself sees the new entry chunk's name (content-hashed, so a copy
 * already present is always the right bytes).
 */
async function precacheShellModules(cache, html) {
  const missing = [];
  for (const url of shellModuleUrls(html)) if (!(await cache.match(url))) missing.push(url);
  // REV-96: one module at a time, each failure swallowed: `addAll` rejected the whole install when one chunk
  // 404'd during a deploy in flight, so the new worker never installed; a chunk missed here is fetched (and
  // stored) by `cacheFirst` on its first use.
  await Promise.all(missing.map((url) => cache.add(url).catch(() => undefined)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache
          .addAll(PRECACHE)
          .then(() => cache.match('./index.html'))
          .then((shell) => (shell ? shell.text().then((html) => precacheShellModules(cache, html)) : undefined)),
      )
      .then(() => self.skipWaiting()),
  );
});

function isRuntimeAsset(url) {
  return isSameOrigin(url) && url.pathname.startsWith(new URL('./assets/', scopeUrl).pathname);
}

function isPrecached(url) {
  return PRECACHE.some((p) => new URL(p, scopeUrl).pathname === url.pathname);
}

/** A ./fonts/*.woff2 file outside PRECACHE (FE-8: the Latin 'Nunito' face, requested in Russian only). */
function isRuntimeFont(url) {
  return (
    isSameOrigin(url) &&
    url.pathname.startsWith(new URL('./fonts/', scopeUrl).pathname) &&
    url.pathname.endsWith('.woff2') &&
    !isPrecached(url)
  );
}

/** What the runtime cache stores on first use, and what an upgrade carries into the new cache. */
function isRuntimeCached(url) {
  return isRuntimeAsset(url) || isRuntimeFont(url);
}

/**
 * Copy the runtime-cached entries of an old cache into the new one: ./assets/* (BUG-19) and the
 * runtime fonts (FE-8). Only those qualify: Vite content-hashes the assets and font files keep their
 * bytes under their name, so a cached copy is always the right bytes, while the shell files (index,
 * manifest, icons, precached fonts) come from the new worker's PRECACHE and must never be carried over. Entries the new cache already holds (the entry chunk precached at
 * install) are left alone. Failure-tolerant: a copy that throws is skipped, never blocks activation.
 */
async function carryOverAssets(oldName, cache) {
  try {
    const old = await caches.open(oldName);
    const requests = (await old.keys()).filter((r) => isRuntimeCached(new URL(r.url)));
    await Promise.all(
      requests.map(async (request) => {
        try {
          if (await cache.match(request)) return;
          const response = await old.match(request);
          if (response) await cache.put(request, response);
        } catch {
          /* skip this entry; it is fetched again on first use */
        }
      }),
    );
  } catch {
    /* the old cache could not be read; nothing to carry over */
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([caches.keys(), caches.open(CACHE_NAME)])
      .then(([keys, cache]) => {
        const old = keys.filter((k) => k.startsWith('towerclash-') && k !== CACHE_NAME);
        return Promise.all(old.map((k) => carryOverAssets(k, cache).then(() => caches.delete(k))));
      })
      .then(() => self.clients.claim()),
  );
});

/**
 * The cache key of a runtime request: its URL without the query. The lazy-chunk retry re-fetches a failed
 * ./assets/* file under `?r=<time>` (src/lazyChunk.ts) and `match` ignores the query, so the content-hashed file
 * is one entry however it was requested — REV-87: stored under the full URL, every retry that reached the network
 * added an entry of its own.
 */
function cacheKey(request) {
  const url = new URL(request.url);
  url.search = '';
  return url.href;
}

/**
 * REV-95: the store is `waitUntil`ed on the fetch `event` (as `networkFirstShell` does), so the worker is not
 * terminated before the copy lands; the response is returned at once and a failed store is swallowed.
 */
async function cacheFirst(event) {
  const { request } = event;
  const cache = await caches.open(CACHE_NAME);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response && response.ok && response.type === 'basic') {
    event.waitUntil(cache.put(cacheKey(request), response.clone()).catch(() => undefined));
  }
  return response;
}

/**
 * REV-87: the app shell's reachability probe (src/lazyChunk.ts `chunkReachable`: `GET <chunk>?r=<time>` with the
 * `x-chunk-probe: 1` header) asks whether the chunk's bytes arrive from the network now; answered from the cache it
 * would read "reachable" while offline and trigger a useless reload. Left to the network, like a request the
 * worker does not handle.
 */
function isProbe(request) {
  return request.headers?.get('x-chunk-probe') === '1';
}

const SHELL_PATHS = [scopeUrl.pathname, new URL('./index.html', scopeUrl).pathname];

/**
 * The game's own document: the scope root or its index.html, query ignored (`./?source=pwa`). Not the
 * other pages shipped in public/ inside the scope (./support.html, ./privacy.html) — REV-34: those must
 * never be stored as the shell.
 */
function isShellNavigation(url) {
  return SHELL_PATHS.includes(url.pathname);
}

/**
 * Store a freshly fetched shell under the fixed key the offline fallback reads, then precache any entry
 * chunk it names that the cache lacks. Never rejects: a chunk that 404s (deploy mid-flight) is simply
 * fetched again on the page's first use, and the shell itself is kept — it is what the server serves.
 */
async function storeShell(cache, response) {
  try {
    const html = await response.clone().text();
    await cache.put('./index.html', response);
    await precacheShellModules(cache, html);
  } catch {
    /* nothing cached this time; the next online launch tries again */
  }
}

/**
 * Network-first for the game's own navigation, the cached shell as the fallback. A reachable server
 * answering 4xx / 5xx counts as a failure too (REV-38): the cached shell is served when there is one,
 * else the error page, and a non-ok response is never stored. `status >= 400` rather than `!ok` so a
 * redirect — navigation requests carry redirect: 'manual', so fetch() yields an `opaqueredirect` with
 * status 0 — is still handed back for the browser to follow. The storing is `waitUntil`ed, so the
 * page gets its response at once and the worker lives until the shell and its chunk are stored.
 */
async function networkFirstShell(event) {
  const cache = await caches.open(CACHE_NAME);
  const cachedShell = async () => (await cache.match('./index.html')) || (await cache.match('./'));
  let response;
  try {
    response = await fetch(event.request);
  } catch {
    const cached = await cachedShell();
    if (cached) return cached;
    throw new Error('offline and no cached shell');
  }
  if (response.status >= 400) return (await cachedShell()) || response;
  if (response.ok) event.waitUntil(storeShell(cache, response.clone()));
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!isSameOrigin(url)) return;
  if (request.mode === 'navigate') {
    // ./support.html, ./privacy.html and anything else in scope: plain network, never the shell (REV-34)
    if (isShellNavigation(url)) event.respondWith(networkFirstShell(event));
    return;
  }
  if (isProbe(request)) return; // REV-87: the reachability probe goes to the network
  if (isPrecached(url) || isRuntimeCached(url)) event.respondWith(cacheFirst(event));
});
