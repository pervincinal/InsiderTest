import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { BrowserContext, Page, Request, Response } from '@playwright/test';
import { tapRect } from './helpers/tap';
import { expectToast, recordToasts, toastMark, toastsSeen } from './helpers/toasts';
import { expectScreen } from './helpers/screenPoll';

/*
 * QA-8: the PWA offline path — public/sw.js (precache of the app shell + cache-first runtime cache
 * for ./assets/*) under a real service-worker registration. Runs only in the `pwa` Playwright
 * project (`npm run e2e:pwa`): `serviceWorkers: 'allow'`, its own output folder, and `retries: 1` —
 * the one project in the suite with a retry, because BUG-16 is a headless-Chromium main-thread
 * stall on a worker-routed lazy chunk `import()` (~1 per 500 boots, not game or spec logic) that
 * the rest of the suite avoids by blocking the worker; here the worker is the thing under test, so
 * a stalled boot is retried once instead of failing the run. Every step still carries its own bound
 * (actionTimeout / navigationTimeout 20 s from the config, polls ≤ 20 s, the whole test 60 s), so a
 * stall fails fast and names its step; the retry is never a cover for a red assertion.
 *
 * Offline (`goOffline`): the worker's network attempts are cut with `context.route('**\/*', abort)`
 * and `context.setOffline(true)` sets `navigator.onLine` and cuts the page's own direct requests.
 * Both reach the worker target only when Playwright has attached a network manager to it, i.e.
 * with `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1` at browser launch (playwright.config.ts
 * sets it); without it every request the worker's fetch handler forwards to the network still
 * reaches the preview server (measured 2026-09-26: a never-cached chunk fetched through the worker
 * came back 200 "offline") and this spec would prove nothing, so it refuses to run without the flag.
 * `setOffline` alone is not enough either: Chromium drops the worker's emulated network conditions
 * on every navigation of the controlled page (measured: a direct worker `fetch` fails right after
 * `setOffline(true)`, succeeds again after the next `page.goto`, fails again once re-applied, and so
 * on), whereas the route's Fetch-domain interception survives navigations — and the page's own
 * navigation and cached subresources still resolve from the worker's cache with the route on, since
 * a request the worker answers from Cache Storage never reaches the network layer.
 *
 * One test, four steps that build on the same registration:
 *  1. first launch: the worker registers, `navigator.serviceWorker.ready` resolves, the page is
 *     claimed, and the single `towerclash-*` cache holds every PRECACHE entry of public/sw.js
 *     (index.html, manifest, icons, fonts — the list is read from the file, not copied here) plus
 *     the hashed entry chunk `assets/index-*.js` and any `<link rel="modulepreload">` the served
 *     index.html names (BUG-18: the entry chunk is fetched before the worker claims the page, so
 *     the runtime cache never sees it; the worker now derives it from the cached index.html at
 *     `install`, i.e. "opened once, then offline" must boot). The idle preloads that follow the
 *     claim (level-1 chunk, lazy screens — src/main.ts `preloadLazy`) land in the runtime cache
 *     through the cache-first handler; step 1 waits for them so step 2 can start level 1 offline.
 *     BUG-52: step 1 forces the race on one of them, the AI chunk: requested page-direct before the
 *     claim, completed after it (two routes hold it), so only src/swWarm.ts's PerformanceObserver can
 *     warm it; asserted from its Resource Timing entry, and the worker fetches it exactly once.
 *  2. offline: reload → the title renders from the cache, `navigator.onLine` is false, level 1
 *     starts from the cached chunk and the sim advances; a reload while still offline boots again;
 *     a level whose chunk was never fetched (level 3 — level 2 is preloaded when level 1 starts, so
 *     3 is the first cold one) fails gracefully: `loadLevel` resolves false, the title is current,
 *     the game's own toast (`common.loadFailed`, src/main.ts `chunkFailed`) is on screen, and no
 *     uncaught error reached `window.onerror`.
 *  3. back online: the same level loads on the next tap through the `?r=` re-fetch (BUG-8 path,
 *     src/lazyChunk.ts) and its chunk is now in the runtime cache.
 *  4. offline again (QA-21): a fresh launch opens the level map from the title's PLAY. The map needs
 *     two lazy chunks (src/main.ts `loadLazy`): the screens (`lazyScreens-*`) and the English menu
 *     strings (`enMenus-*`, PERF-8; `levels.title` lives only there). Neither is precached: both
 *     reached the runtime cache through the idle preload of step 1, and offline both must be served by
 *     the worker from Cache Storage — the page gets them `fromServiceWorker()`, the worker itself sends
 *     no network request for them, no load-failed toast — and the map reads in English. (Checked once
 *     by the Frontend Engineer with a temporary spec; this makes it part of the suite.)
 *
 * QA-9 adds two more tests, each in its own context (fresh registration, fresh Cache Storage):
 *  - upgrade: the previous worker version is installed first — `context.route` serves public/sw.js
 *    with `CACHE_VERSION` rewritten to the previous number (`v${n-1}`), so the "old" worker is the
 *    real file, byte-different from the current one, and fills `towerclash-v${n-1}` with the real
 *    precache + runtime entries. The route is then removed and `registration.update()` fetches the
 *    real public/sw.js, exactly what the browser does on the next navigation of an installed PWA:
 *    the new worker installs (precaches under the new name), `skipWaiting`s, activates — the
 *    `activate` handler's cleanup deletes the old cache — and claims the open page. This is the
 *    true upgrade path (old registration → byte-different script → install / activate / claim)
 *    rather than a hand-seeded cache; the seeded-cache variant (unregister, reload) only shows
 *    that `caches.delete` works. Note `controllerchange` fires at the start of activation (before
 *    the handler runs), so the test waits on the new worker's `statechange` to `activated` instead
 *    (QA-28: polling Cache Storage during the activation re-created the deleted old cache, empty;
 *    see `cachedPaths`). The v4 player is a returning one — two launches, so the second launch's
 *    idle preloads all reach the v4 runtime cache through the worker (BUG-52). Then,
 *    offline right away: the shell and the entry chunk come from the new cache with no second
 *    launch, and level 1 plays — the runtime entries of the old cache (level 1, lazy screens, debug
 *    surface) were carried into the new cache by `activate` before the old one was deleted (BUG-19:
 *    without the carry-over an upgraded install kept only the shell, and since the already-claimed
 *    page never re-warms (`preloadLazy` is a one-shot) level 1 could not start offline until one
 *    more online launch). The test asserts the carried-over chunks by cache key right after the
 *    upgrade, then plays offline without any online launch in between.
 *  - new deploy: with the worker controlling the page, a deploy is faked by re-hashing every chunk:
 *    the routes serve index.html and `./assets/*.js` with each `-<hash>.js` renamed to
 *    `-<hash>QA9.js` (index.html's entry, every `import(...)` inside the chunks, and the static
 *    `from "./index-<hash>.js"` of the lazy chunks — renaming only the entry would make the lazy
 *    chunks pull the OLD entry too, i.e. two copies of the app). The next launch must boot on the
 *    new names (navigation is network-first, the worker stores the new index.html and caches the
 *    new chunks on first use), and an offline launch after that must boot the NEW shell — no
 *    request for an old-hash chunk.
 *
 * FE-8 adds a fourth, again in its own context: the Russian-only Latin 'Nunito' face
 * (public/fonts/nunito-latin.woff2, registered from src/render/fonts.ts while the UI is Russian and
 * deliberately not precached) is runtime-cached by the worker on a Russian first launch — the face
 * loads before the worker exists, so src/swWarm.ts re-requests it on the claim, together with the
 * other pre-claim files (the ru dictionary chunk, the SFX recipes chunk) — and an offline Russian
 * relaunch loads it from Cache Storage: no network attempt for the file, the face is 'loaded',
 * digits render in Nunito, the strings are still Russian, and the console stays clean.
 *
 * REV-34 / REV-38 (2026-11-23, the Producer's boot-path review) add two more, each in its own context,
 * on the worker's shell navigation (`networkFirstShell`), which these are the only tests of:
 *  - REV-34: ./support.html and ./privacy.html ship in public/ inside the worker's scope. A visit to
 *    them used to be stored under the shell's cache key, so the next offline launch opened the support
 *    page as the app. Now only the scope root / index.html may overwrite the cached shell; the test
 *    visits both pages (the worker fetches neither), reads the cached shell by key — still the game —
 *    then launches offline: the game boots, and the support page itself is simply unreachable offline.
 *  - REV-38: a reachable server answering 503 / 404 on the shell navigation (`context.route` on the
 *    worker's fetch) is treated like a network failure: the cached shell is served, the game boots,
 *    the error page is never cached, and the real shell is served again once the server is back.
 */

test.use({ serviceWorkers: 'allow' });

const SAVE_KEY = 'towerclash.save.v3';
const ENTRY_CHUNK = /^\/assets\/index-[^/]+\.js$/;
const LEVEL1_CHUNK = /^\/assets\/001-[^/]+\.js$/;
const MENU_CHUNK = /^\/assets\/lazyScreens-[^/]+\.js$/;
/** English menu strings (PERF-8): a lazy chunk the level map cannot open without. */
const EN_MENUS_CHUNK = /^\/assets\/enMenus-[^/]+\.js$/;
/** src/render/layout.ts TITLE.play */
const TITLE_PLAY = { x: 180, y: 640, w: 360, h: 96 };
/** The Playwright surface itself is a lazy chunk (PERF-6): `window.__towerclash` exists offline only when it is cached. */
const DEBUG_CHUNK = /^\/assets\/debug-[^/]+\.js$/;
/** The enemy AI (PERF-9, src/ui/ai.ts): a lazy chunk every level start awaits, warmed by the same idle preload. */
const AI_CHUNK = /^\/assets\/ai-[^/]+\.js$/;
/** The first level no boot / level-1 start preloads (see the header). */
const COLD_LEVEL = 3;
const COLD_CHUNK = /\/assets\/003-[^/?]*\.js(\?.*)?$/;

/** public/sw.js PRECACHE, as cache-key pathnames ('./' → '/', './index.html' → '/index.html'). */
const SW_SOURCE = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const PRECACHE = [...(/const PRECACHE = \[([\s\S]*?)\];/.exec(SW_SOURCE)?.[1] ?? '').matchAll(/'\.\/([^']*)'/g)].map((m) => `/${m[1]}`);
/** `CACHE_VERSION` of public/sw.js ('v4' → cache `towerclash-v4`) and the version an installed player would still have. */
const CACHE_VERSION = /const CACHE_VERSION = '(v\d+)'/.exec(SW_SOURCE)?.[1] ?? '';
const CACHE_NAME = `towerclash-${CACHE_VERSION}`;
const OLD_VERSION = `v${Number(CACHE_VERSION.slice(1)) - 1}`;
const OLD_CACHE_NAME = `towerclash-${OLD_VERSION}`;
/** The Russian-only Latin Nunito face file (FE-8): runtime-cached, never precached. */
const NUNITO_LATIN = '/fonts/nunito-latin.woff2';
/** Fake-deploy marker appended to every chunk hash (`index-D0r4aCZl.js` → `index-D0r4aCZlQA9.js`). */
const DEPLOY_MARK = 'QA9';
const isWorkerScript = (url: URL) => url.pathname === '/sw.js';

const simTime = (page: Page) => page.evaluate(() => window.__towerclash.getState()?.time ?? -1);
const levelId = (page: Page) => page.evaluate(() => window.__towerclash.getState()?.levelId ?? -1);
const text = (page: Page, key: string) => page.evaluate((k) => window.__towerclash.getText(k), key);
const onLine = (page: Page) => page.evaluate(() => navigator.onLine);
const controlled = (page: Page) => page.evaluate(() => navigator.serviceWorker.controller !== null);
/**
 * Every Cache Storage cache and the pathnames it holds. Never call it while a worker may be deleting a
 * cache (an `activate` in progress): `caches.open` creates the cache it does not find, so a key listed
 * by `caches.keys()` and deleted by the worker before the `open` comes back as a new, empty cache that
 * nothing ever deletes again (QA-28: the upgrade test polled this during activation and, under load,
 * re-created `towerclash-v4` — empty, listed after v5 — then timed out on `[v4, v5]` for 20 s). Wait
 * for the worker to be `activated` first (`updateToActivated`), or read the names with `cacheNames`.
 */
const cachedPaths = (page: Page) =>
  page.evaluate(async () => {
    const out: Record<string, string[]> = {};
    for (const key of await caches.keys()) out[key] = (await (await caches.open(key)).keys()).map((r) => new URL(r.url).pathname);
    return out;
  });
/** Cache Storage names only — read-only, safe at any time (no `caches.open`). */
const cacheNames = (page: Page) => page.evaluate(async () => (await caches.keys()).sort());
/**
 * Pathnames the current document loaded (Resource Timing, `resource` entries): exactly this page's own
 * requests, whether the worker answered them or the network did. A `page.on('request')` listener set up
 * before a navigation also records the previous document's stragglers — its idle preloads still in
 * flight under load (QA-28: old-hash chunks of the step-1 page counted against the new deploy).
 */
const loadedPaths = (page: Page) => page.evaluate(() => performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname));
/**
 * QA-28: `registration.update()`, then wait on the new worker's own `statechange` events until it is
 * `activated` — the state a worker enters only once its `activate` handler's `waitUntil` (carry-over,
 * old-cache delete, `clients.claim`) has settled, so nothing deletes a cache after this resolves.
 * Rejects when the update installs no new worker (byte-identical sw.js), when the new worker turns
 * `redundant` (install or activate failed), or after `timeoutMs`. Resolves with the ms it took.
 */
const updateToActivated = (page: Page, timeoutMs: number) =>
  page.evaluate(async (ms) => {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) throw new Error('no registration');
    const before = reg.active;
    const t0 = performance.now();
    await reg.update();
    const next = reg.installing ?? reg.waiting ?? (reg.active !== before ? reg.active : null);
    if (!next) throw new Error('registration.update() installed no new worker (sw.js byte-identical?)');
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`the new worker is still '${next.state}' ${ms} ms after update()`)), ms);
      const check = () => {
        if (next.state === 'activated') resolve();
        else if (next.state === 'redundant') reject(new Error('the new worker turned redundant (install or activate failed)'));
        else return;
        clearTimeout(timer);
        next.removeEventListener('statechange', check);
      };
      next.addEventListener('statechange', check);
      check();
    });
    return Math.round(performance.now() - t0);
  }, timeoutMs);
/**
 * Tags every `<script>` / `<link>` that page code inserts (`data-qa-runtime`), so `shellModules` can tell
 * them from the parser's. PERF-11 (2026-10-30): the debug surface and the lazy screens now share chunks
 * (src/economy/purchases.ts, the challenge generator), so Vite's `__vitePreload` appends
 * `<link rel="modulepreload">` for them when those `import()`s run at idle — lazy chunks the worker
 * runtime-caches, not part of the shell index.html names.
 */
const markRuntimeInserted = (): void => {
  const tag = (n: Node): void => {
    if (n instanceof HTMLLinkElement || n instanceof HTMLScriptElement) n.dataset.qaRuntime = '1';
  };
  const append = Node.prototype.appendChild;
  const insert = Node.prototype.insertBefore;
  Node.prototype.appendChild = function <T extends Node>(this: Node, n: T): T {
    tag(n);
    return append.call(this, n) as T;
  };
  Node.prototype.insertBefore = function <T extends Node>(this: Node, n: T, ref: Node | null): T {
    tag(n);
    return insert.call(this, n, ref) as T;
  };
  for (const name of ['append', 'prepend'] as const) {
    const orig = Element.prototype[name];
    Element.prototype[name] = function (this: Element, ...nodes: (Node | string)[]): void {
      nodes.forEach((n) => typeof n !== 'string' && tag(n));
      orig.apply(this, nodes);
    };
  }
};

/** What the served index.html loads before any game code runs: `<script type="module" src>` + `<link rel="modulepreload">` pathnames (not the ones page code inserts later, `markRuntimeInserted`). */
const shellModules = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('script[type="module"][src]:not([data-qa-runtime]), link[rel="modulepreload"][href]:not([data-qa-runtime])')].map(
      (el) => new URL(el.getAttribute('src') ?? el.getAttribute('href') ?? '', location.href).pathname,
    ),
  );
/** The registration's worker states, for asserting an update has fully settled. */
const registrationState = (page: Page) =>
  page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return { installing: reg?.installing?.state ?? null, waiting: reg?.waiting?.state ?? null, active: reg?.active?.state ?? null };
  });
/** The runtime-cached idle preloads of a claimed launch (level 1, lazy screens, debug surface, AI) — the cache is ready for an offline level-1 start. */
const waitForWarm = (page: Page, cacheName: string) =>
  expect
    .poll(async () => (await cachedPaths(page))[cacheName] ?? [], { timeout: 20_000 })
    .toEqual(expect.arrayContaining([expect.stringMatching(LEVEL1_CHUNK), expect.stringMatching(MENU_CHUNK), expect.stringMatching(DEBUG_CHUNK), expect.stringMatching(AI_CHUNK)]));
/**
 * Share of a coarse sample of the screen that is painted (opaque and not black): the ground layer under
 * the game canvas, composited the way the page stacks them (AUD-Q11: the idle title paints its sea and
 * island on #ground once the lazy chunk is in, its whole frame on #game before). The title fills the
 * whole screen, so a booted shell reads well above 0.9; an unbooted one (entry chunk missing) leaves
 * both canvases at 0. Used where `window.__towerclash` cannot exist (its lazy chunk is not cached), so
 * the boot is judged by the pixels, not the debug surface.
 */
const paintedShare = (page: Page) =>
  page.evaluate(() => {
    const game = document.getElementById('game');
    if (!(game instanceof HTMLCanvasElement) || game.width === 0 || game.height === 0) return 0;
    const canvas = document.createElement('canvas');
    canvas.width = game.width;
    canvas.height = game.height;
    for (const id of ['ground', 'game']) {
      const layer = document.getElementById(id);
      if (layer instanceof HTMLCanvasElement && layer.width > 0) canvas.getContext('2d')?.drawImage(layer, 0, 0);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return 0;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let painted = 0;
    const n = 16;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = 4 * (Math.floor(((y + 0.5) / n) * canvas.height) * canvas.width + Math.floor(((x + 0.5) / n) * canvas.width));
        if (data[i + 3] === 255 && data[i]! + data[i + 1]! + data[i + 2]! > 0) painted++;
      }
    return painted / (n * n);
  });
/** `navigator.serviceWorker.ready` under an explicit bound (`page.evaluate` has none of its own). */
const swReady = (page: Page, timeoutMs: number) =>
  page.evaluate(
    (ms) =>
      Promise.race([
        navigator.serviceWorker.ready.then((r) => r.scope),
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error(`serviceWorker.ready did not resolve in ${ms} ms`)), ms)),
      ]),
    timeoutMs,
  );

/** Cut the network for the worker (route abort, survives navigations) and the page (`setOffline`, also `navigator.onLine`). */
async function goOffline(context: BrowserContext): Promise<void> {
  await context.route('**/*', (route) => route.abort('internetdisconnected'));
  await context.setOffline(true);
}

async function goOnline(context: BrowserContext): Promise<void> {
  await context.setOffline(false);
  await context.unroute('**/*');
}

/** Every registered 'Nunito' face (the index.html Cyrillic one and, in Russian, the Latin one from render/fonts.ts) with its load status. */
const nunitoFaces = (page: Page) =>
  page.evaluate(() =>
    [...(document.fonts as unknown as Iterable<FontFace>)]
      .filter((f) => f.family.replace(/["']/g, '') === 'Nunito')
      .map((f) => ({ status: f.status, latin: /^U\+0+-0*FF\b/i.test(f.unicodeRange.trim()) })),
  );

/** Navigate to the title. `page.goto` is bounded by the config's navigationTimeout; the surface poll by its own 10 s. */
async function navigate(page: Page): Promise<void> {
  await page.goto('/', { waitUntil: 'commit' });
  await page.waitForFunction(() => typeof window.__towerclash?.loadLevel === 'function', undefined, { timeout: 10_000 });
  await expectScreen(page, 'title');
}

test.describe('PWA offline (QA-8)', () => {
  test.beforeEach(({ context }) => context.addInitScript(markRuntimeInserted));
  test.setTimeout(60_000); // ok: 5.9–12.1 s idle per test, 7.0–25.6 s at host load 20–25 (2026-10-18, QA-28); every step bounded, see the project comment in playwright.config.ts

  test('first launch precaches the shell; the game boots and plays level 1 offline; a cold level chunk fails with the offline toast and loads once back online; offline again the level map opens from the runtime cache', async ({ page, context }, testInfo) => {
    expect(process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS, 'worker network emulation flag (playwright.config.ts)').toBeTruthy();
    expect(testInfo.project.use.serviceWorkers, 'run this spec in the pwa project').toBe('allow');
    expect(PRECACHE.length, 'PRECACHE parsed from public/sw.js').toBeGreaterThanOrEqual(5);
    expect(PRECACHE).toContain('/index.html');

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    await page.addInitScript(([key, data]) => localStorage.setItem(key, JSON.stringify(data)), [SAVE_KEY, { version: 3 }] as const);
    await recordToasts(page);

    let cacheName = '';
    /*
     * BUG-52, made deterministic: the AI chunk's idle preload starts before the claim (the worker's
     * install is held on one PRECACHE fetch until the page has asked for the chunk) and completes after
     * it (the page's direct request is held until the page is controlled), so the claim's warm-up
     * cannot list it; only src/swWarm.ts's PerformanceObserver gets it into the cache (`waitForWarm`).
     */
    const isAiChunk = (url: URL) => AI_CHUNK.test(url.pathname);
    const isHeldPrecache = (url: URL) => url.pathname === '/icons/icon-512.png';
    let aiAsked = () => {};
    const aiRequested = new Promise<void>((resolve) => (aiAsked = resolve));
    const aiFetches = { page: 0, worker: 0 };
    await page.addInitScript(() => navigator.serviceWorker?.addEventListener('controllerchange', () => ((window as unknown as { __bug52ClaimAt?: number }).__bug52ClaimAt ??= performance.now())));
    await context.route(isAiChunk, async (route) => {
      if (route.request().serviceWorker()) {
        aiFetches.worker++;
        return route.fallback();
      }
      aiFetches.page++;
      aiAsked();
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 20_000 }).catch(() => undefined);
      await route.fallback();
    });
    await context.route(isHeldPrecache, async (route) => {
      if (route.request().serviceWorker()) await Promise.race([aiRequested, new Promise((resolve) => setTimeout(resolve, 15_000))]);
      await route.fallback();
    });
    await test.step('1. first launch: the worker registers and precaches the shell and the entry chunk', async () => {
      await navigate(page);
      expect(await swReady(page, 20_000)).toBe(new URL('/', page.url()).href);
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 20_000 });
      // what the served index.html loads before any game code runs — the worker must have stored it at install
      const modules = await shellModules(page);
      expect(modules).toEqual(expect.arrayContaining([expect.stringMatching(ENTRY_CHUNK)]));
      const caches = await cachedPaths(page);
      expect(Object.keys(caches)).toHaveLength(1);
      cacheName = Object.keys(caches)[0]!;
      expect(cacheName).toBe(CACHE_NAME);
      for (const p of PRECACHE) expect(caches[cacheName], `precached ${p}`).toContain(p);
      for (const p of modules) expect(caches[cacheName], `entry chunk / modulepreload ${p} precached at install (BUG-18)`).toContain(p);
      // the idle preloads go through the claimed page's worker into the runtime cache
      await waitForWarm(page, cacheName);
      // BUG-52: the AI chunk was a pre-claim page-direct load that completed after the claim, and it was
      // warmed through the worker exactly once
      const ai = await page.evaluate((source) => {
        const entry = performance.getEntriesByType('resource').find((e) => new RegExp(source).test(new URL(e.name).pathname)) as PerformanceResourceTiming | undefined;
        return { workerStart: entry?.workerStart ?? -1, responseEnd: entry?.responseEnd ?? -1, claimAt: (window as unknown as { __bug52ClaimAt?: number }).__bug52ClaimAt ?? -1 };
      }, AI_CHUNK.source);
      expect(ai.workerStart, 'the AI preload was not worker-served').toBe(0);
      expect(ai.claimAt, 'controllerchange seen').toBeGreaterThan(0);
      expect(ai.responseEnd, 'the AI preload completed after the claim (BUG-52 case)').toBeGreaterThan(ai.claimAt);
      expect(aiFetches.page, 'page-direct AI chunk requests').toBeGreaterThanOrEqual(1);
      expect(aiFetches.worker, 'worker network requests for the AI chunk (the warm-up, once)').toBe(1);
      await context.unroute(isAiChunk);
      await context.unroute(isHeldPrecache);
      // FE-8: an English install never downloads the Russian-only Latin Nunito face (nor does the claim warm-up)
      expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
      expect((await cachedPaths(page))[cacheName]).not.toContain(NUNITO_LATIN);
      expect(pageErrors).toEqual([]);
    });

    await test.step('2. offline: the title and level 1 come from the cache; a cold level chunk fails with the toast', async () => {
      await goOffline(context);
      await navigate(page);
      expect(await onLine(page)).toBe(false);
      expect(await controlled(page)).toBe(true);
      expect(await page.evaluate(() => window.__towerclash.loadLevel(1, 1))).toBe(true);
      await expectScreen(page, 'play');
      expect(await levelId(page)).toBe(1);
      await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
      await expect.poll(() => simTime(page)).toBeGreaterThan(200);
      expect(pageErrors).toEqual([]);

      // still offline: the shell boots again, and the cold chunk's network attempt fails in the worker
      const failed: string[] = [];
      context.on('requestfailed', (r) => {
        if (COLD_CHUNK.test(r.url()) && r.serviceWorker()) failed.push(r.failure()?.errorText ?? 'unknown');
      });
      await navigate(page);
      expect(await page.evaluate((id) => window.__towerclash.loadLevel(id, 1), COLD_LEVEL)).toBe(false);
      await expectScreen(page, 'title');
      expect(await page.evaluate(() => window.__towerclash.getState())).toBeNull();
      await expectToast(page, await text(page, 'common.loadFailed'), { screen: 'title' });
      expect(failed.length, 'the worker tried the network for the cold chunk').toBeGreaterThanOrEqual(1);
      expect(failed.every((e) => e === 'net::ERR_INTERNET_DISCONNECTED'), `refused offline: ${failed.join(', ')}`).toBe(true);
      expect(pageErrors).toEqual([]);
    });

    await test.step('3. back online: the cold level loads on the next tap and its chunk is cached', async () => {
      await goOnline(context);
      expect(await onLine(page)).toBe(true);
      const refetch = page.waitForResponse((r) => COLD_CHUNK.test(r.url()) && r.url().includes('?r='), { timeout: 15_000 });
      expect(await page.evaluate((id) => window.__towerclash.loadLevel(id, 1), COLD_LEVEL)).toBe(true);
      expect((await refetch).ok()).toBe(true);
      await expectScreen(page, 'play');
      expect(await levelId(page)).toBe(COLD_LEVEL);
      await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
      await expect.poll(() => simTime(page)).toBeGreaterThan(0);
      await expect
        .poll(async () => (await cachedPaths(page))[cacheName] ?? [], { timeout: 15_000 })
        .toEqual(expect.arrayContaining([expect.stringMatching(/^\/assets\/003-[^/]+\.js$/)]));
      expect(pageErrors).toEqual([]);
    });

    await test.step('4. offline again: PLAY opens the level map — the lazy screens and the English menu strings come from the runtime cache (QA-21)', async () => {
      const cached = (await cachedPaths(page))[cacheName] ?? [];
      expect(cached, 'the English menu strings were runtime-cached by the step-1 preload').toEqual(expect.arrayContaining([expect.stringMatching(EN_MENUS_CHUNK), expect.stringMatching(MENU_CHUNK)]));
      expect(PRECACHE.some((p) => EN_MENUS_CHUNK.test(p)), 'enMenus is not precached: this is the runtime cache at work').toBe(false);
      await goOffline(context);
      const isMapChunk = (path: string) => EN_MENUS_CHUNK.test(path) || MENU_CHUNK.test(path);
      const fromWorker: string[] = [];
      const workerNetwork: string[] = [];
      const failed: string[] = [];
      const onResponse = (r: Response) => {
        if (r.fromServiceWorker() && r.ok()) fromWorker.push(new URL(r.url()).pathname);
      };
      const onRequest = (r: Request) => {
        if (r.serviceWorker() && isMapChunk(new URL(r.url()).pathname)) workerNetwork.push(r.url());
      };
      const onFailed = (r: Request) => {
        if (isMapChunk(new URL(r.url()).pathname)) failed.push(`${r.url()} ${r.failure()?.errorText ?? ''}`);
      };
      page.on('response', onResponse);
      context.on('request', onRequest);
      context.on('requestfailed', onFailed);
      try {
        await navigate(page);
        expect(await onLine(page)).toBe(false);
        expect(await controlled(page)).toBe(true);
        const mark = await toastMark(page);
        await tapRect(page, TITLE_PLAY);
        await expectScreen(page, 'levelSelect', { message: 'PLAY opens the level map offline' });
        expect(fromWorker, 'the page got the English menu strings from the worker').toEqual(expect.arrayContaining([expect.stringMatching(EN_MENUS_CHUNK)]));
        expect(fromWorker, 'and the lazy screens').toEqual(expect.arrayContaining([expect.stringMatching(MENU_CHUNK)]));
        expect(workerNetwork, 'the worker answered from Cache Storage, no network attempt').toEqual([]);
        expect(failed).toEqual([]);
        expect(await text(page, 'levels.title'), 'the map reads in English').toBe('LEVELS');
        expect(await toastsSeen(page, { since: mark }), 'no load-failed toast').toEqual([]);
        expect(pageErrors).toEqual([]);
      } finally {
        page.off('response', onResponse);
        context.off('request', onRequest);
        context.off('requestfailed', onFailed);
      }
    });
  });

  test('upgrade: an installed previous-version worker updates to the current one — old cache deleted on activate, its runtime chunks carried into the new cache, the shell boots and level 1 plays offline right after', async ({ page, context }) => {
    expect(process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS, 'worker network emulation flag (playwright.config.ts)').toBeTruthy();
    expect(CACHE_VERSION, 'CACHE_VERSION parsed from public/sw.js').toMatch(/^v[2-9]\d*$/);
    expect(SW_SOURCE).toContain(`const CACHE_VERSION = '${CACHE_VERSION}'`);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    await page.addInitScript(([key, data]) => localStorage.setItem(key, JSON.stringify(data)), [SAVE_KEY, { version: 3 }] as const);

    // the previous worker: the real public/sw.js with CACHE_VERSION set one back, served for the first registration only
    let oldWorkerServed = 0;
    await context.route(isWorkerScript, async (route) => {
      oldWorkerServed++;
      const real = await route.fetch();
      const body = (await real.text()).replace(`const CACHE_VERSION = '${CACHE_VERSION}'`, `const CACHE_VERSION = '${OLD_VERSION}'`);
      expect(body, 'CACHE_VERSION rewritten in the served worker').toContain(`const CACHE_VERSION = '${OLD_VERSION}'`);
      await route.fulfill({ response: real, body, headers: { ...real.headers(), 'content-type': 'text/javascript' } });
    });

    let modules: string[] = [];
    /** Every `./assets/*` entry of the old cache (entry chunk + runtime preloads) — what the upgrade must carry over. */
    let warm: string[] = [];
    await test.step(`1. a player on ${OLD_VERSION}: the previous worker is installed and its cache is warm`, async () => {
      await navigate(page);
      expect(await swReady(page, 20_000)).toBe(new URL('/', page.url()).href);
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 20_000 });
      expect(oldWorkerServed, 'the registration fetched sw.js through the route').toBe(1);
      modules = await shellModules(page);
      expect(modules).toEqual(expect.arrayContaining([expect.stringMatching(ENTRY_CHUNK)]));
      expect(Object.keys(await cachedPaths(page))).toEqual([OLD_CACHE_NAME]);
      // QA-28: a returning v4 player — the second launch is controlled from its first request, so every idle
      // preload goes through the worker. (A first launch can miss preloads that are in flight at the claim:
      // BUG-52, caught by the first test of this file; here it is only the precondition.)
      await navigate(page);
      expect(await controlled(page)).toBe(true);
      await waitForWarm(page, OLD_CACHE_NAME);
      warm = ((await cachedPaths(page))[OLD_CACHE_NAME] ?? []).filter((p) => p.startsWith('/assets/'));
      expect(warm).toEqual(expect.arrayContaining([expect.stringMatching(LEVEL1_CHUNK), expect.stringMatching(MENU_CHUNK), expect.stringMatching(DEBUG_CHUNK)]));
      expect(pageErrors).toEqual([]);
    });

    await test.step(`2. update: the real ${CACHE_VERSION} worker installs, activates (deleting ${OLD_CACHE_NAME}) and claims the page`, async () => {
      await context.unroute(isWorkerScript);
      const servedBeforeUpdate = oldWorkerServed;
      // what the browser does on the next navigation of an installed PWA: re-fetch sw.js, install it when byte-different.
      // QA-28: `controllerchange` fires before the activate handler runs, and polling Cache Storage meanwhile re-creates
      // the old cache (see cachedPaths), so the wait is on the new worker's own state: `activated` = the handler settled
      const ms = await updateToActivated(page, 20_000);
      test.info().annotations.push({ type: 'update → activated', description: `${ms} ms` });
      expect(await cacheNames(page), `${OLD_CACHE_NAME} deleted by activate`).toEqual([CACHE_NAME]);
      expect(await registrationState(page)).toEqual({ installing: null, waiting: null, active: 'activated' });
      expect(await controlled(page)).toBe(true);
      expect(oldWorkerServed, 'the update fetched the real sw.js, not the routed one').toBe(servedBeforeUpdate);
      const fresh = (await cachedPaths(page))[CACHE_NAME] ?? [];
      for (const p of PRECACHE) expect(fresh, `precached ${p}`).toContain(p);
      for (const p of modules) expect(fresh, `entry chunk / modulepreload ${p} precached at install`).toContain(p);
      // BUG-19: the runtime entries of the old cache were carried over by `activate` before the delete
      for (const p of warm) expect(fresh, `runtime chunk ${p} carried over from ${OLD_CACHE_NAME}`).toContain(p);
      expect(fresh).toEqual(expect.arrayContaining([expect.stringMatching(LEVEL1_CHUNK), expect.stringMatching(MENU_CHUNK), expect.stringMatching(DEBUG_CHUNK)]));
      expect(pageErrors).toEqual([]);
    });

    await test.step('3. offline right after the upgrade, no second launch: the shell and the entry chunk come from the new cache and level 1 plays', async () => {
      await goOffline(context);
      const fromWorker: string[] = [];
      const failed: string[] = [];
      page.on('response', (r) => {
        if (r.fromServiceWorker() && r.ok()) fromWorker.push(new URL(r.url()).pathname);
      });
      page.on('requestfailed', (r) => failed.push(new URL(r.url()).pathname));
      await page.goto('/', { waitUntil: 'load' });
      expect(await onLine(page)).toBe(false);
      expect(await controlled(page)).toBe(true);
      expect(fromWorker).toContain('/');
      for (const p of modules) expect(fromWorker, `${p} served by the worker offline`).toContain(p);
      expect(failed.filter((p) => modules.includes(p))).toEqual([]);
      expect(await shellModules(page)).toEqual(modules);
      await expect.poll(() => paintedShare(page), { timeout: 15_000 }).toBeGreaterThan(0.9);
      // the carried-over runtime chunks: the debug surface installs (its chunk is a lazy import) and level 1 starts, all from the cache
      await page.waitForFunction(() => typeof window.__towerclash?.loadLevel === 'function', undefined, { timeout: 10_000 });
      await expectScreen(page, 'title');
      expect(await page.evaluate(() => window.__towerclash.loadLevel(1, 1))).toBe(true);
      await expectScreen(page, 'play');
      expect(await levelId(page)).toBe(1);
      await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
      await expect.poll(() => simTime(page)).toBeGreaterThan(200);
      // (level 1's start also preloads level 2, which was never cached — that one may fail; the carried-over set must not)
      expect(failed.filter((p) => warm.includes(p)), 'no carried-over chunk was requested from the network').toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  });

  test('new deploy: with the worker controlling the page, a changed index.html (new entry hash) is picked up on the next launch and the offline launch after that boots the NEW shell', async ({ page, context }) => {
    expect(process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS, 'worker network emulation flag (playwright.config.ts)').toBeTruthy();

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    await page.addInitScript(([key, data]) => localStorage.setItem(key, JSON.stringify(data)), [SAVE_KEY, { version: 3 }] as const);

    const rehash = (text: string) => text.replace(/-([A-Za-z0-9_-]{8})\.js\b/g, `-$1${DEPLOY_MARK}.js`);
    const isNewChunk = (url: URL) => url.pathname.startsWith('/assets/') && url.pathname.endsWith(`${DEPLOY_MARK}.js`);
    const isShellDocument = (url: URL) => url.pathname === '/' || url.pathname === '/index.html';
    const assetRequests = (paths: string[]) => paths.filter((p) => p.startsWith('/assets/'));

    let oldEntry = '';
    await test.step('1. first and second launch on the current build', async () => {
      await navigate(page);
      expect(await swReady(page, 20_000)).toBe(new URL('/', page.url()).href);
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 20_000 });
      const modules = await shellModules(page);
      oldEntry = modules.find((p) => ENTRY_CHUNK.test(p)) ?? '';
      expect(oldEntry).toMatch(ENTRY_CHUNK);
      expect((await cachedPaths(page))[CACHE_NAME]).toContain(oldEntry);
      // QA-28: a returning player — the second launch is controlled from its first request, so its idle preloads
      // all reach the runtime cache (a first launch's preloads in flight at the claim are BUG-52, the first test's)
      await navigate(page);
      expect(await controlled(page)).toBe(true);
      await waitForWarm(page, CACHE_NAME);
      expect(pageErrors).toEqual([]);
    });

    const newEntry = rehash(oldEntry);
    const served = { index: 0, chunks: [] as string[] };
    await test.step('2. deploy: every chunk re-hashed, index.html names the new entry; the next launch boots on it (network-first)', async () => {
      await context.route(isShellDocument, async (route) => {
        served.index++;
        const real = await route.fetch();
        await route.fulfill({ response: real, body: rehash(await real.text()) });
      });
      await context.route(isNewChunk, async (route) => {
        const url = new URL(route.request().url());
        served.chunks.push(url.pathname);
        const real = await route.fetch({ url: new URL(url.pathname.replace(`${DEPLOY_MARK}.js`, '.js'), url).href });
        await route.fulfill({ response: real, body: rehash(await real.text()), headers: { ...real.headers(), 'content-type': 'text/javascript' } });
      });
      await navigate(page);
      expect(await controlled(page)).toBe(true);
      expect(served.index, 'the worker fetched the new index.html from the network (network-first navigation)').toBeGreaterThanOrEqual(1);
      expect(await shellModules(page)).toEqual([newEntry]);
      // QA-28: this document's own loads (Resource Timing), not a listener that also sees the step-1 page's stragglers
      const requested = await loadedPaths(page);
      expect(requested).toContain(newEntry);
      expect(requested).not.toContain(oldEntry);
      expect(assetRequests(requested).filter((p) => !p.endsWith(`${DEPLOY_MARK}.js`)), 'no old-hash chunk requested on the new build').toEqual([]);
      expect(served.chunks).toContain(newEntry);
      // the worker stored the new shell (its `cache.put` is not awaited before the page gets the response, so poll)
      // and cached the new chunks (entry + idle preloads) on first use
      const cachedShell = () => page.evaluate(async (name) => (await (await caches.open(name)).match('./index.html'))?.text() ?? '', CACHE_NAME);
      await expect.poll(cachedShell, { message: 'the new index.html is the cached shell', timeout: 15_000 }).toContain(newEntry.slice(1));
      expect(await cachedShell()).not.toContain(oldEntry.slice(1));
      await expect
        .poll(async () => (await cachedPaths(page))[CACHE_NAME] ?? [], { timeout: 20_000 })
        .toEqual(
          expect.arrayContaining([
            newEntry,
            expect.stringMatching(new RegExp(`^/assets/001-[^/]+${DEPLOY_MARK}\\.js$`)),
            expect.stringMatching(new RegExp(`^/assets/lazyScreens-[^/]+${DEPLOY_MARK}\\.js$`)),
            expect.stringMatching(new RegExp(`^/assets/debug-[^/]+${DEPLOY_MARK}\\.js$`)),
          ]),
        );
      expect(Object.keys(await cachedPaths(page))).toEqual([CACHE_NAME]);
      expect(pageErrors).toEqual([]);
    });

    await test.step('3. offline: the launch boots the NEW shell from the cache and level 1 plays', async () => {
      await goOffline(context);
      // a listener is sound here: the previous document (step 2) loaded new-hash files only, so a straggler of it
      // cannot add an old-hash path, and unlike Resource Timing it also records an attempt that failed offline
      const requested: string[] = [];
      const fromWorker: string[] = [];
      page.on('request', (r) => requested.push(new URL(r.url()).pathname));
      page.on('response', (r) => {
        if (r.fromServiceWorker() && r.ok()) fromWorker.push(new URL(r.url()).pathname);
      });
      await navigate(page);
      expect(await onLine(page)).toBe(false);
      expect(await controlled(page)).toBe(true);
      expect(fromWorker).toContain('/');
      expect(fromWorker).toContain(newEntry);
      expect(await shellModules(page)).toEqual([newEntry]);
      expect(requested).toContain(newEntry);
      expect(requested).not.toContain(oldEntry);
      expect(assetRequests(requested).filter((p) => !p.endsWith(`${DEPLOY_MARK}.js`)), 'offline boot touched no old-hash chunk').toEqual([]);
      expect(await page.evaluate(() => window.__towerclash.loadLevel(1, 1))).toBe(true);
      await expectScreen(page, 'play');
      expect(await levelId(page)).toBe(1);
      await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
      await expect.poll(() => simTime(page)).toBeGreaterThan(200);
      expect(pageErrors).toEqual([]);
    });
  });
  test('FE-8: a Russian launch runtime-caches the Latin Nunito face; an offline Russian relaunch loads it from the cache — no network request, digits in Nunito, clean console', async ({ page, context }) => {
    expect(process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS, 'worker network emulation flag (playwright.config.ts)').toBeTruthy();
    expect(PRECACHE, 'the Latin face is not precached (an EN / AZ / TR install never downloads it)').not.toContain(NUNITO_LATIN);

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (m) => {
      if (m.type() === 'error' || (m.type() === 'warning' && m.text().startsWith('[fonts]'))) consoleErrors.push(`${m.type()}: ${m.text()} (${m.location().url})`);
    });
    await page.addInitScript(([key, data]) => localStorage.setItem(key, JSON.stringify(data)), [SAVE_KEY, { version: 3, settings: { language: 'ru' } }] as const);
    /** Requests for the Latin face: `worker` true when the service worker itself went to the network for it. */
    const fontRequests: { worker: boolean }[] = [];
    const fontFailures: string[] = [];
    context.on('request', (r) => {
      if (new URL(r.url()).pathname === NUNITO_LATIN) fontRequests.push({ worker: r.serviceWorker() !== null });
    });
    context.on('requestfailed', (r) => {
      if (new URL(r.url()).pathname === NUNITO_LATIN) fontFailures.push(r.failure()?.errorText ?? 'unknown');
    });

    await test.step('1. first launch in Russian: the face loads, and the worker caches the file once it claims the page', async () => {
      await navigate(page);
      expect(await page.evaluate(() => document.documentElement.lang)).toBe('ru');
      expect(await swReady(page, 20_000)).toBe(new URL('/', page.url()).href);
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 20_000 });
      expect(fontRequests.length, 'the Latin face was requested').toBeGreaterThanOrEqual(1);
      await expect.poll(async () => (await cachedPaths(page))[CACHE_NAME] ?? [], { timeout: 15_000 }).toContain(NUNITO_LATIN);
      expect(Object.keys(await cachedPaths(page)), 'one cache: the runtime font rule writes into the versioned cache').toEqual([CACHE_NAME]);
      await waitForWarm(page, CACHE_NAME);
      await expect.poll(() => nunitoFaces(page)).toContainEqual({ status: 'loaded', latin: true });
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    });

    await test.step('2. offline relaunch in Russian: the face comes from Cache Storage, no network attempt, digits in Nunito', async () => {
      await goOffline(context);
      fontRequests.length = 0;
      const fromWorker: string[] = [];
      page.on('response', (r) => {
        if (r.fromServiceWorker() && r.ok()) fromWorker.push(new URL(r.url()).pathname);
      });
      await navigate(page);
      expect(await onLine(page)).toBe(false);
      expect(await controlled(page)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.lang)).toBe('ru');
      expect(await text(page, 'common.back'), 'the ru dictionary chunk came from the cache').toBe('НАЗАД');
      await expect.poll(() => nunitoFaces(page)).toContainEqual({ status: 'loaded', latin: true });
      expect(await page.evaluate(() => document.fonts.check('700 32px Nunito', '0123456789'))).toBe(true);
      expect(await page.evaluate(() => document.fonts.check('500 32px Nunito', '0123456789:·'))).toBe(true);
      expect(fromWorker, 'the page got the file from the worker').toContain(NUNITO_LATIN);
      expect(fontRequests.filter((r) => r.worker), 'the worker did not go to the network for the file').toEqual([]);
      expect(fontFailures).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    });
  });

  /** The game's document on the preview server: the scope root or its index.html (what `networkFirstShell` handles). */
  const isShellDocument = (url: URL) => url.pathname === '/' || url.pathname === '/index.html';
  /** The cached shell's text, read by the fixed key the worker's offline fallback uses. */
  const cachedShell = (page: Page) => page.evaluate(async (name) => (await (await caches.open(name)).match('./index.html'))?.text() ?? '', CACHE_NAME);
  /**
   * Two launches: the worker registers on the first and controls the page from the second's first
   * request, so the idle preloads (level 1, lazy screens, debug surface, AI) all reach the runtime cache
   * (QA-28; a first launch alone can miss one in flight at the claim, BUG-52). Returns the entry chunk path.
   */
  async function installAndWarm(page: Page): Promise<string> {
    await navigate(page);
    expect(await swReady(page, 20_000)).toBe(new URL('/', page.url()).href);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 20_000 });
    const entry = (await shellModules(page)).find((p) => ENTRY_CHUNK.test(p)) ?? '';
    expect(entry).toMatch(ENTRY_CHUNK);
    await navigate(page);
    expect(await controlled(page)).toBe(true);
    await waitForWarm(page, CACHE_NAME);
    expect(await cachedShell(page), 'the cached shell names the entry chunk').toContain(entry.slice(1));
    return entry;
  }

  test('REV-34: a visit to ./support.html and ./privacy.html (in scope, not the game) leaves the cached shell alone — the next offline launch opens the game, not the support page', async ({ page, context }) => {
    expect(process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS, 'worker network emulation flag (playwright.config.ts)').toBeTruthy();

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    await page.addInitScript(([key, data]) => localStorage.setItem(key, JSON.stringify(data)), [SAVE_KEY, { version: 3 }] as const);
    const isOtherPage = (path: string) => path === '/support.html' || path === '/privacy.html';

    let entry = '';
    await test.step('1. installed and warm', async () => {
      entry = await installAndWarm(page);
      expect(pageErrors).toEqual([]);
    });

    await test.step("2. the support page, then the privacy page it links to — both inside the worker's scope, neither stored as the shell", async () => {
      const workerFetched: string[] = [];
      const onRequest = (r: Request) => {
        const path = new URL(r.url()).pathname;
        if (r.serviceWorker() && isOtherPage(path)) workerFetched.push(path);
      };
      context.on('request', onRequest);
      try {
        await page.goto('/support.html', { waitUntil: 'load' });
        await expect(page).toHaveTitle(/Support/);
        expect(await controlled(page), 'the support page is inside the registration scope').toBe(true);
        await page.locator('a[href="./privacy.html"]').first().click();
        await expect(page).toHaveTitle(/Privacy/);
        expect(await controlled(page), 'so is the privacy page').toBe(true);
      } finally {
        context.off('request', onRequest);
      }
      expect(workerFetched, 'the worker left both navigations to the browser (no respondWith, no fetch of its own)').toEqual([]);
      const shell = await cachedShell(page);
      expect(shell, 'the cached shell is still the game').toContain(entry.slice(1));
      expect(shell).not.toMatch(/<title>Tower Clash — (?:Support|Privacy)/);
      expect(pageErrors).toEqual([]);
    });

    await test.step('3. offline: the launch opens the game from the cached shell; the support page is not impersonated by it', async () => {
      await goOffline(context);
      const fromWorker: string[] = [];
      const onResponse = (r: Response) => {
        if (r.fromServiceWorker() && r.ok()) fromWorker.push(new URL(r.url()).pathname);
      };
      page.on('response', onResponse);
      try {
        await navigate(page);
        expect(await onLine(page)).toBe(false);
        expect(await controlled(page)).toBe(true);
        expect(fromWorker).toContain('/');
        expect(await page.title()).not.toMatch(/Support|Privacy/);
        expect(await shellModules(page)).toEqual([entry]);
        expect(pageErrors).toEqual([]);
        // the pages that are not the game are not served from the cache either: offline they fail as plain network navigations
        await expect(page.goto('/support.html', { waitUntil: 'commit' })).rejects.toThrow(/ERR_INTERNET_DISCONNECTED|ERR_FAILED/);
        expect(fromWorker.filter(isOtherPage)).toEqual([]);
      } finally {
        page.off('response', onResponse);
      }
    });
  });

  test('REV-38: a reachable server answering 503 / 404 on the shell navigation — the cached game shell is served instead of the error page, which is never cached; the real shell returns with the server', async ({ page, context }) => {
    expect(process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS, 'worker network emulation flag (playwright.config.ts)').toBeTruthy();

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    await page.addInitScript(([key, data]) => localStorage.setItem(key, JSON.stringify(data)), [SAVE_KEY, { version: 3 }] as const);

    let entry = '';
    await test.step('1. installed and warm', async () => {
      entry = await installAndWarm(page);
      expect(pageErrors).toEqual([]);
    });

    for (const status of [503, 404]) {
      await test.step(`2. the server answers ${status} on the shell: the game boots from the cached shell`, async () => {
        const errorPage = `<!doctype html><html><head><title>${status}</title></head><body><h1>${status}</h1></body></html>`;
        let errorsServed = 0;
        await context.route(isShellDocument, (route) => {
          errorsServed++;
          return route.fulfill({ status, contentType: 'text/html', body: errorPage });
        });
        const fromWorker: string[] = [];
        const onResponse = (r: Response) => {
          if (r.fromServiceWorker() && r.ok()) fromWorker.push(new URL(r.url()).pathname);
        };
        page.on('response', onResponse);
        try {
          await navigate(page);
          expect(errorsServed, 'the worker tried the network first').toBeGreaterThanOrEqual(1);
          expect(await controlled(page)).toBe(true);
          expect(fromWorker, 'the shell came from the worker, ok').toContain('/');
          expect(await page.title()).not.toBe(String(status));
          expect(await shellModules(page)).toEqual([entry]);
          const shell = await cachedShell(page);
          expect(shell, 'the cached shell is still the game').toContain(entry.slice(1));
          expect(shell, 'the error page was not cached').not.toContain(`<title>${status}</title>`);
          expect(pageErrors).toEqual([]);
        } finally {
          page.off('response', onResponse);
          await context.unroute(isShellDocument);
        }
      });
    }

    await test.step('3. the server is back: the real shell is served (network-first) and the game boots', async () => {
      await navigate(page);
      expect(await controlled(page)).toBe(true);
      expect(await shellModules(page)).toEqual([entry]);
      expect(await cachedShell(page)).toContain(entry.slice(1));
      expect(pageErrors).toEqual([]);
    });
  });

  test('REV-87: the worker passes the reachability probe (x-chunk-probe) to the network, and stores a ?r= retry under the query-less key — one cache entry per hashed file', async ({ page, context }) => {
    expect(process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS, 'worker network emulation flag (playwright.config.ts)').toBeTruthy();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    await page.addInitScript(([key, data]) => localStorage.setItem(key, JSON.stringify(data)), [SAVE_KEY, { version: 3 }] as const);

    // boot with the worker claiming the page and wait for the idle preloads: lazyScreens-*.js is in the runtime cache
    await navigate(page);
    expect(await swReady(page, 20_000)).toBe(new URL('/', page.url()).href);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 20_000 });
    await waitForWarm(page, CACHE_NAME);
    // the chunk's URL as the page loaded it (Resource Timing); the cache key is the fallback should the idle preload have been served before this document (a claimed relaunch)
    const fromTiming = await page.evaluate(
      (source) => performance.getEntriesByType('resource').map((e) => e.name).find((n) => new RegExp(source).test(new URL(n).pathname)),
      MENU_CHUNK.source,
    );
    const chunk = fromTiming ?? new URL((await cachedPaths(page))[CACHE_NAME]!.find((p) => MENU_CHUNK.test(p))!, page.url()).href;
    expect(new URL(chunk).pathname).toMatch(MENU_CHUNK);
    const chunkPath = new URL(chunk).pathname;
    const cachedUrls = () =>
      page.evaluate(
        async ([name, path]) => (await (await caches.open(name!)).keys()).map((r) => r.url).filter((u) => new URL(u).pathname === path),
        [CACHE_NAME, chunkPath] as const,
      );
    const probe = (url: string) =>
      page.evaluate(
        (u) => fetch(u, { cache: 'no-store', headers: { 'x-chunk-probe': '1' } }).then((r) => `served ${r.status}`, () => 'network error'),
        url,
      );
    const plain = (url: string) => page.evaluate((u) => fetch(u).then((r) => (r.ok ? `ok ${r.status}` : `status ${r.status}`), () => 'network error'), url);

    await test.step('offline: the probe fails like the network, the plain ?r= fetch is served from the cache', async () => {
      await goOffline(context);
      try {
        expect(await onLine(page)).toBe(false);
        expect(await probe(`${chunk}?r=${Date.now()}`), 'the probe is not answered from the cache').toBe('network error');
        expect(await plain(`${chunk}?r=${Date.now()}`), 'a plain ?r= fetch is the cache-first path').toBe('ok 200');
      } finally {
        await goOnline(context);
      }
    });

    await test.step('online: three ?r= fetches of an evicted entry leave exactly one query-less entry', async () => {
      expect(await onLine(page)).toBe(true);
      await page.evaluate(async ([name, path]) => {
        const cache = await caches.open(name!);
        for (const r of await cache.keys()) if (new URL(r.url).pathname === path) await cache.delete(r);
      }, [CACHE_NAME, chunkPath] as const);
      expect(await cachedUrls(), 'evicted').toEqual([]);
      for (let i = 0; i < 3; i++) expect(await plain(`${chunk}?r=${Date.now()}${i}`), `?r= fetch ${i + 1} reaches the network`).toBe('ok 200');
      await expect.poll(cachedUrls, { timeout: 10_000, message: 'the worker stored the chunk' }).not.toEqual([]);
      const urls = await cachedUrls();
      expect(urls, 'exactly one entry for the chunk').toHaveLength(1);
      expect(urls[0], 'stored under the query-less key').not.toContain('?');
      expect(urls[0]).toBe(new URL(chunkPath, page.url()).href);
    });
    expect(pageErrors).toEqual([]);
  });
});
