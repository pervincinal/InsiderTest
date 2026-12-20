import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { tapRect } from './helpers/tap';
import { expectToast, recordToasts, toastMark } from './helpers/toasts';
import { expectScreen } from './helpers/screenPoll';

/*
 * Lazy chunks under a failing network (PERF-1 lazy screens, PERF-2 per-level JSON, M3-2 silhouette
 * skins). A chunk that fails to download must never leave the player stuck or throw: the tap
 * returns to the screen it came from with a toast, the level plays with the default look, and no
 * uncaught error reaches `window.onerror`. Once the network is back the chunk must load again
 * (BUG-8): the browser's module map pins the failed URL, so src/lazyChunk.ts re-fetches it under a
 * `?r=<time>` query. The requests are aborted with `page.route` (query included, so the re-fetch
 * is aborted as long as the route is on); the service worker is blocked so the cache-first
 * strategy cannot serve them from a previous run.
 *
 * Boot (QA-6): `page.goto` in the test runner has no navigation timeout of its own, so a stalled
 * navigation only surfaces as the 90 s test timeout (seen twice on "menu chunk" in full-suite runs,
 * never alone; not reproduced in 3 full-suite runs + 37 sequenced boots under a load average of 5–7).
 * `boot` therefore navigates with `waitUntil: 'commit'` (the document is in; Chromium's `load`
 * lifecycle is not waited on), polls the game's debug surface under its own bound, and retries the
 * navigation once — a stalled boot fails in ≤ 40 s with a message that names the phase instead of
 * eating the whole test budget. The route stays registered before the navigation: with any route
 * on, Playwright pauses every request (the document included) and continues the non-matching ones
 * server-side; measured cost on this machine ≈ 0 (Chromium `load` at 70–150 ms with the route on).
 */

test.use({ serviceWorkers: 'block' });

const SAVE_KEY = 'towerclash.save.v3';
// src/render/layout.ts — TITLE.play
const TITLE_PLAY = { x: 180, y: 640, w: 360, h: 96 };
const LEVEL3_CHUNK = /\/assets\/003-[^/?]*\.js(\?.*)?$/;
const MENU_CHUNK = /\/assets\/lazyScreens-[^/?]*\.js(\?.*)?$/;
const SKIN_CHUNK = /\/assets\/skinShapes-[^/?]*\.js(\?.*)?$/;
const THEMES_CHUNK = /\/assets\/themes-[^/?]*\.js(\?.*)?$/;
const LEVEL15_CHUNK = /\/assets\/015-[^/?]*\.js(\?.*)?$/;
// PERF-6: pause menu + result card drawing (src/render/hudOverlays.ts), warmed by the play screen
const OVERLAYS_CHUNK = /\/assets\/hudOverlays-[^/?]*\.js(\?.*)?$/;
// PERF-8: the English strings only the lazy screens / cards draw (src/ui/locales/enMenus.ts), loaded beside them
const EN_MENUS_CHUNK = /\/assets\/enMenus-[^/?]*\.js(\?.*)?$/;
// PERF-10: the level 2–4 tutorial steps + their English hints (src/ui/tutorialSteps.ts), loaded with a first play of those levels
const TUTORIAL_CHUNK = /\/assets\/tutorialSteps-[^/?]*\.js(\?.*)?$/;
// PERF-9: the enemy AI chunk, warmed by the idle preload after the first frame
const AI_CHUNK = /\/assets\/ai-[^/?]*\.js(\?.*)?$/;
// src/render/layout.ts — RESULT.retry
const RESULT_RETRY = { x: 275, y: 780, w: 170, h: 72 };
// src/render/palette.ts — DEFAULT_THEME.waterTop (#3fb6de): what the ground layer's top corner shows without the
// neon theme (BUG-34: the sea covers the margins, the gradient's top colour above the map)
const DEFAULT_SEA_TOP = [63, 182, 222];

const screen = (page: Page) => page.evaluate(() => window.__towerclash.getScreen());
const simTime = (page: Page) => page.evaluate(() => window.__towerclash.getState()?.time ?? -1);
const text = (page: Page, key: string) => page.evaluate((k) => window.__towerclash.getText(k), key);

/** QA-6 boot budgets, per attempt: the document must commit within the first, the debug surface must appear within the second. */
const BOOT_NAV_TIMEOUT_MS = 10_000;
const BOOT_SURFACE_TIMEOUT_MS = 10_000;
const BOOT_ATTEMPTS = 2;

async function boot(page: Page, seeded: Record<string, unknown> = { version: 3 }, query = ''): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.addInitScript(([key, data]) => localStorage.setItem(key, JSON.stringify(data)), [SAVE_KEY, seeded] as const);
  await recordToasts(page); // QA-20: toasts are asserted from the page-side recorder (e2e/helpers/toasts.ts)
  const failures: string[] = [];
  for (let attempt = 1; attempt <= BOOT_ATTEMPTS; attempt++) {
    let phase = `navigation (${BOOT_NAV_TIMEOUT_MS} ms)`;
    try {
      await page.goto(`/${query ? `?${query}` : ''}`, { waitUntil: 'commit', timeout: BOOT_NAV_TIMEOUT_MS });
      phase = `debug surface (${BOOT_SURFACE_TIMEOUT_MS} ms)`;
      await page.waitForFunction(() => typeof window.__towerclash?.loadLevel === 'function', undefined, { timeout: BOOT_SURFACE_TIMEOUT_MS });
      phase = 'title screen';
      await expectScreen(page, 'title');
      return pageErrors;
    } catch (err) {
      failures.push(`attempt ${attempt} stalled in ${phase}: ${String(err).split('\n')[0]}`);
      console.warn(`boot: ${failures[failures.length - 1]}`);
    }
  }
  throw new Error(`boot: the game did not come up in ${BOOT_ATTEMPTS} attempts\n${failures.join('\n')}`);
}


test.describe('lazy chunks under a failing network', () => {
  test('level chunk: a failed download returns to the screen the player was on with a toast; the level opens once the network is back', async ({ page }) => {
    const aborted: string[] = [];
    const probes: string[] = []; // REV-87: aborted requests that carried the reachability probe header
    await page.route(LEVEL3_CHUNK, (route) => {
      aborted.push(route.request().url());
      if (route.request().headers()['x-chunk-probe'] === '1') probes.push(route.request().url());
      void route.abort('failed');
    });
    const errors = await boot(page);
    expect(await page.evaluate(() => window.__towerclash.loadLevel(3, 1))).toBe(false);
    expect(probes, 'no probe after a single failure').toEqual([]);
    expect(aborted.length).toBeGreaterThanOrEqual(1);
    await expectScreen(page, 'title');
    expect(await page.evaluate(() => window.__towerclash.getState())).toBeNull();
    await expectToast(page, await text(page, 'common.loadFailed'), { screen: 'title' });
    // a second tap while still offline re-fetches under a fresh URL (module map) and fails again with the toast
    const before = aborted.length;
    expect(await page.evaluate(() => window.__towerclash.loadLevel(3, 1))).toBe(false);
    expect(aborted.length).toBeGreaterThan(before);
    expect(aborted.slice(before).some((u) => /003-[^/?]*\.js\?r=\d+$/.test(u)), 'a ?r= re-fetch happened').toBe(true);
    // the second failure on the idle title, online: src/lazyChunk.ts recoverChunk fires the QA-49-1 reachability probe
    // (async, after loadLevel resolved) — it carries the x-chunk-probe header and is aborted like the rest
    await expect.poll(() => probes.length, { message: 'the reachability probe (x-chunk-probe) reached the network layer' }).toBeGreaterThanOrEqual(1);
    expect(probes[0]).toMatch(/003-[^/?]*\.js\?r=\d+$/);
    await expectScreen(page, 'title');
    // the same text while the first pill may still be up: the recorder cannot tell a re-show from the first one,
    // so this holds as much as the one-shot read it replaces did (the `?r=` re-fetch above is the real evidence)
    await expectToast(page, await text(page, 'common.loadFailed'), { screen: 'title' });
    // the rest of the game is untouched: another level still opens
    expect(await page.evaluate(() => window.__towerclash.loadLevel(1, 1))).toBe(true);
    await expectScreen(page, 'play');
    await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
    await expect.poll(() => simTime(page)).toBeGreaterThan(200);
    expect(errors).toEqual([]);

    // Network back: the re-fetch under `?r=` gets through the pinned module-map entry and level 3 opens (BUG-8).
    await page.unroute(LEVEL3_CHUNK);
    const fetched = page.waitForResponse((r) => LEVEL3_CHUNK.test(r.url()) && r.url().includes('?r='));
    expect(await page.evaluate(() => window.__towerclash.loadLevel(3, 1))).toBe(true);
    expect((await fetched).ok()).toBe(true);
    await expectScreen(page, 'play');
    expect(await page.evaluate(() => window.__towerclash.getState()?.levelId)).toBe(3);
    await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
    await expect.poll(() => simTime(page)).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test('menu chunk (lazyScreens): PLAY returns to the title with a toast when the download fails, no throw; opens once the network is back', async ({ page }) => {
    const aborted: string[] = [];
    const probes: string[] = []; // QA-60: aborted requests that carried the reachability probe header (REV-87)
    await page.route(MENU_CHUNK, (route) => {
      aborted.push(route.request().url());
      if (route.request().headers()['x-chunk-probe'] === '1') probes.push(route.request().url());
      void route.abort('failed');
    });
    const errors = await boot(page);
    await tapRect(page, TITLE_PLAY);
    // the spinner screen may show briefly; the navigation is abandoned and the title is current again
    await expectScreen(page, 'title', { timeout: 5_000 });
    await page.waitForTimeout(300);
    expect(await screen(page)).toBe('title');
    await expectToast(page, await text(page, 'common.loadFailed'), { screen: 'title' });
    // the debug openShop goes through the same path and resolves (does not hang) on failure;
    // wait out the chunk back-off first so this attempt really issues a `?r=` re-fetch
    await page.waitForTimeout(3_300); // ok: src/lazyChunk.ts RETRY_AFTER_MS = 3000 is a Date.now() back-off, nothing to poll
    const probesBefore = probes.length;
    await page.evaluate(() => window.__towerclash.openShop());
    expect(await screen(page)).toBe('title');
    // the idle preload failed first, so every user attempt since is a `?r=` re-fetch, aborted here
    // (the preload and the openShop attempt race the assertions, so poll instead of counting once)
    // the PLAY attempt and the openShop attempt are the two guaranteed requests; the idle preload
    // may or may not have fired before the taps, so only the user-driven `?r=` re-fetch is asserted
    await expect.poll(() => aborted.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(2);
    await expect.poll(() => aborted.filter((u) => u.includes('?r=')).length, { timeout: 5_000 }).toBeGreaterThanOrEqual(1);
    // QA-60: the openShop failure (not the page's first, online, on the idle title) fires src/lazyChunk.ts recoverChunk's
    // reachability probe after openShop resolved; a probe that reaches the network after the unroute below reads
    // "reachable" and reloads the page under the next tap (c91: `page.evaluate: Execution context was destroyed` in
    // tapRect). Let it be aborted first, as the level chunk test does.
    await expect
      .poll(() => probes.length, { timeout: 5_000, message: 'the openShop failure\'s reachability probe (x-chunk-probe) reached the network layer' })
      .toBeGreaterThan(probesBefore);
    expect(errors).toEqual([]);

    await page.unroute(MENU_CHUNK);
    await tapRect(page, TITLE_PLAY);
    await expectScreen(page, 'levelSelect', { timeout: 5_000 });
    expect(errors).toEqual([]);
  });

  test('English menu strings chunk (enMenus, PERF-8): PLAY returns to the title with a toast when it fails, no throw; once the network is back the map opens in English', async ({ page }) => {
    const aborted: string[] = [];
    const probes: string[] = []; // REV-0x: aborted requests that carried the reachability probe header (REV-87)
    await page.route(EN_MENUS_CHUNK, (route) => {
      aborted.push(route.request().url());
      if (route.request().headers()['x-chunk-probe'] === '1') probes.push(route.request().url());
      void route.abort('failed');
    });
    const errors = await boot(page);
    // REV-0x: the title idle preload (lazy screens + their strings) fails first, so PLAY is the chunk's second failure on
    // the idle title and fires src/lazyChunk.ts recoverChunk's reachability probe — waited for below, as QA-60 does for
    // the menu chunk. Without this wait PLAY could come first (no probe), and nothing ordered the probe before the unroute.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as QaWin).__towerclash.stallDump().chunkFailures['enMenus'] ?? 0), { timeout: 10_000, message: 'the idle preload of enMenus failed' })
      .toBeGreaterThanOrEqual(1);
    await tapRect(page, TITLE_PLAY);
    // the screens chunk itself may land; without their strings the map is not opened
    await expectScreen(page, 'title', { timeout: 5_000 });
    await page.waitForTimeout(300);
    expect(await screen(page)).toBe('title');
    await expectToast(page, await text(page, 'common.loadFailed'), { screen: 'title' });
    await expect.poll(() => aborted.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(1);
    // REV-0x: a probe that reaches the network after the unroute below reads "reachable" and reloads the page under the
    // next tap (QA-60's c91 failure on the menu chunk test); measured 2026-12-20 it reached the route 1–220 ms before
    // the test saw the title again, so only the 300 ms sleep above kept it ahead of the unroute. Let it be aborted first.
    await expect.poll(() => probes.length, { timeout: 5_000, message: 'the PLAY failure\'s reachability probe (x-chunk-probe) reached the network layer' }).toBeGreaterThanOrEqual(1);
    expect(probes[0]).toMatch(/enMenus-[^/?]*\.js\?r=\d+$/);
    expect(errors).toEqual([]);

    // Network back: the strings are re-fetched under `?r=` (src/lazyChunk.ts) and the map opens with them.
    await page.unroute(EN_MENUS_CHUNK);
    const fetched = page.waitForResponse((r) => EN_MENUS_CHUNK.test(r.url()) && r.url().includes('?r='), { timeout: 15_000 });
    await tapRect(page, TITLE_PLAY);
    expect((await fetched).ok()).toBe(true);
    await expectScreen(page, 'levelSelect', { timeout: 5_000 });
    expect(await text(page, 'levels.title')).toBe('LEVELS');
    expect(errors).toEqual([]);
  });

  test('skinShapes chunk: an equipped silhouette skin whose chunk fails still plays with the default look; the chunk is re-fetched once the network is back', async ({ page }) => {
    const aborted: string[] = [];
    await page.route(SKIN_CHUNK, (route) => {
      aborted.push(route.request().url());
      void route.abort('failed');
    });
    const errors = await boot(page, { version: 3, skins: { owned: ['tower_keep', 'unit_robots'], equipped: { roof: 'tower_keep', helmet: 'unit_robots', theme: null } } });
    expect(await page.evaluate(() => window.__towerclash.loadLevel(1, 1))).toBe(true);
    await expectScreen(page, 'play');
    await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
    await expect.poll(() => simTime(page)).toBeGreaterThan(1000);
    expect(aborted.length, 'the play screen asked for the skin chunk').toBeGreaterThanOrEqual(1);
    // the reference player wins the level with the default look on screen
    await page.evaluate(() => {
      window.__towerclash.setSpeed(10);
      window.__towerclash.autoplay();
    });
    await expectScreen(page, 'result', { timeout: 75_000, intervals: [250] });
    expect((await page.evaluate(() => window.__towerclash.getResult()))?.outcome).toBe('won');
    // draw-time retries are throttled (src/lazyChunk.ts RETRY_AFTER_MS): a match at ×10 asks a handful of times, not once per frame
    expect(aborted.length).toBeLessThan(30);
    expect(errors).toEqual([]);

    // Network back: the next level's first skinned frame re-fetches the chunk under `?r=` and it lands.
    // listen first: a draw on the result screen may re-fetch the chunk the moment the route is gone (aborted
    // requests never produce a response, so nothing is caught early)
    const fetched = page.waitForResponse((r) => SKIN_CHUNK.test(r.url()) && r.url().includes('?r='), { timeout: 15_000 });
    await page.unroute(SKIN_CHUNK);
    expect(await page.evaluate(() => window.__towerclash.loadLevel(2, 1))).toBe(true);
    expect((await fetched).ok()).toBe(true);
    await expectScreen(page, 'play');
    expect(errors).toEqual([]);
  });

  test('PERF-5 preload: an equipped lazy roof + neon theme fetch their chunks at level start, before the first play frame, no throw', async ({ page }) => {
    const requests: { url: string; at: number }[] = [];
    page.on('request', (r) => {
      const url = r.url();
      if (SKIN_CHUNK.test(url) || THEMES_CHUNK.test(url) || LEVEL15_CHUNK.test(url)) requests.push({ url, at: Date.now() });
    });
    const errors = await boot(page, { version: 3, skins: { owned: ['roof_slate', 'theme_neon'], equipped: { roof: 'roof_slate', helmet: null, theme: 'theme_neon' } } });
    // the idle preload may have warmed the chunks on the title already (the themed title asks for `themes`);
    // whatever is left is requested by startLevel before the play screen exists
    const started = Date.now();
    const start = page.evaluate(() => window.__towerclash.loadLevel(15, 1));
    await page.waitForFunction(() => window.__towerclash.getScreen() === 'play');
    const playAt = Date.now();
    expect(await start).toBe(true);
    const ground = await page.evaluate(() => {
      const g = document.getElementById('ground') as HTMLCanvasElement;
      return Array.from(g.getContext('2d')!.getImageData(2, 2, 1, 1).data.slice(0, 3));
    });
    const skin = requests.find((r) => SKIN_CHUNK.test(r.url));
    const themes = requests.find((r) => THEMES_CHUNK.test(r.url));
    expect(skin, 'the roof material chunk was requested').toBeDefined();
    expect(themes, 'the themes chunk was requested').toBeDefined();
    expect(skin!.at, 'skin chunk requested before the first play frame').toBeLessThanOrEqual(playAt);
    expect(themes!.at, 'themes chunk requested before the first play frame').toBeLessThanOrEqual(playAt);
    expect(ground, 'the ground layer is already lit by the neon theme').not.toEqual(DEFAULT_SEA_TOP);
    expect(playAt - started, 'the wait for the chunks is short').toBeLessThan(5_000);
    expect(await page.evaluate(() => window.__towerclash.getState()?.levelId)).toBe(15);
    await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
    await expect.poll(() => simTime(page)).toBeGreaterThan(200);
    expect(errors).toEqual([]);
  });

  test('hudOverlays chunk (PERF-6): with the download failing the result still shows a plain card, no throw; the chunk is re-fetched under `?r=` once the network is back and RETRY works', async ({ page }) => {
    const aborted: string[] = [];
    await page.route(OVERLAYS_CHUNK, (route) => {
      aborted.push(route.request().url());
      void route.abort('failed');
    });
    const errors = await boot(page);
    expect(await page.evaluate(() => window.__towerclash.loadLevel(1, 1))).toBe(true);
    await expectScreen(page, 'play');
    // the play screen warms the chunk right after its first frame (main.ts enterLevel → warmHudOverlays)
    await expect.poll(() => aborted.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(1);
    await page.evaluate(() => {
      window.__towerclash.setSpeed(10);
      window.__towerclash.autoplay();
    });
    await expectScreen(page, 'result', { timeout: 75_000, intervals: [250] });
    expect((await page.evaluate(() => window.__towerclash.getResult()))?.outcome).toBe('won');
    // the plain card is drawn frame after frame; draw-time retries are throttled (src/lazyChunk.ts RETRY_AFTER_MS),
    // so the result screen asks again once per back-off window — under a fresh URL (module map, BUG-8)
    await expect.poll(() => aborted.filter((u) => u.includes('?r=')).length, { timeout: 8_000 }).toBeGreaterThanOrEqual(1);
    expect(await screen(page)).toBe('result');
    expect(aborted.length).toBeLessThan(30);
    expect(errors).toEqual([]);

    // Network back: the result screen's next draw-time retry lands the real card (BUG-8 recovery), and its RETRY button restarts the level.
    await page.unroute(OVERLAYS_CHUNK);
    const fetched = page.waitForResponse((r) => OVERLAYS_CHUNK.test(r.url()) && r.url().includes('?r='), { timeout: 15_000 });
    expect((await fetched).ok()).toBe(true);
    await page.waitForTimeout(200);
    expect(await screen(page)).toBe('result');
    await tapRect(page, RESULT_RETRY);
    await expectScreen(page, 'play', { timeout: 5_000 });
    expect(errors).toEqual([]);
  });

  test('PERF-6 preload: the overlay chunk is fetched once at level start, long before the result; the result never waits and nothing is re-fetched', async ({ page }) => {
    const fetched: { url: string; at: number }[] = [];
    page.on('response', (r) => {
      if (OVERLAYS_CHUNK.test(r.url()) && r.ok()) fetched.push({ url: r.url(), at: Date.now() });
    });
    const errors = await boot(page);
    expect(await page.evaluate(() => window.__towerclash.loadLevel(1, 1))).toBe(true);
    await expectScreen(page, 'play');
    await expect.poll(() => fetched.length, { timeout: 5_000, message: 'overlay chunk warmed after the first play frame' }).toBe(1);
    const warmedAt = fetched[0]!.at;
    await page.evaluate(() => {
      window.__towerclash.setSpeed(10);
      window.__towerclash.autoplay();
    });
    await expectScreen(page, 'result', { timeout: 75_000, intervals: [250] });
    const resultAt = Date.now();
    expect(fetched, 'exactly one fetch, no `?r=` re-fetch').toHaveLength(1);
    expect(fetched[0]!.url).not.toContain('?r=');
    expect(warmedAt, 'the chunk landed before the result screen opened').toBeLessThan(resultAt);
    expect(errors).toEqual([]);
  });

  test('tutorialSteps chunk (PERF-10): not fetched at boot or for level 5; a first play of level 2 fetches it before its first frame and shows its hint', async ({ page }) => {
    const requests: string[] = [];
    let aiAt = 0;
    page.on('request', (r) => {
      if (TUTORIAL_CHUNK.test(r.url())) requests.push(r.url());
      if (AI_CHUNK.test(r.url()) && !aiAt) aiAt = Date.now();
    });
    const errors = await boot(page);
    // the idle preload after the first frame (current level 1: its level chunk, the AI) has run
    await expect.poll(() => aiAt, { message: 'idle preload ran (AI chunk requested)', timeout: 10_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(300); // ok: the same whenIdle callback issues every preload; a short grace for the last one
    expect(requests, 'no tutorialSteps request on the title').toEqual([]);
    // a level without a tutorial (and its next-level preload, 6) does not need the chunk either
    expect(await page.evaluate(() => window.__towerclash.loadLevel(5, 1))).toBe(true);
    await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
    await expect.poll(() => simTime(page)).toBeGreaterThan(200);
    expect(requests, 'no tutorialSteps request for level 5').toEqual([]);
    // first play of level 2: the chunk is requested by the start, before the play screen exists
    const start = page.evaluate(() => window.__towerclash.loadLevel(2, 1));
    await page.waitForFunction(() => window.__towerclash.getState()?.levelId === 2);
    expect(requests.length, 'tutorialSteps requested by the level 2 start').toBe(1);
    expect(await start).toBe(true);
    await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the bubble shows once the card is gone
    await expect.poll(() => page.evaluate(() => window.__towerclash.getTutorialHint())).toBe(await text(page, 'tutorial.tapThenGrey'));
    expect(await text(page, 'tutorial.tapThenGrey')).not.toBe('tutorial.tapThenGrey');
    expect(requests, 'fetched once').toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test('tutorialSteps chunk (PERF-10): a failed download starts level 3 without its tutorial, no throw; the tutorial comes up once the chunk lands', async ({ page }) => {
    const aborted: string[] = [];
    await page.route(TUTORIAL_CHUNK, (route) => {
      aborted.push(route.request().url());
      void route.abort('failed');
    });
    const errors = await boot(page);
    expect(await page.evaluate(() => window.__towerclash.loadLevel(3, 1)), 'the level starts anyway (the tutorial is not load-bearing)').toBe(true);
    await expectScreen(page, 'play');
    expect(aborted.length).toBeGreaterThanOrEqual(1);
    await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
    await expect.poll(() => simTime(page)).toBeGreaterThan(200);
    expect(await page.evaluate(() => window.__towerclash.getTutorialHint()), 'no tutorial while the chunk is missing').toBeNull();
    // network back: the play screen retries after the src/lazyChunk.ts back-off (3 s), under `?r=` (module map, BUG-8)
    await page.evaluate(() => window.__towerclash.setSpeed(0.2)); // keep step 1 (tap your tower, then a grey one) relevant
    const fetched = page.waitForResponse((r) => TUTORIAL_CHUNK.test(r.url()) && r.url().includes('?r='), { timeout: 15_000 });
    await page.unroute(TUTORIAL_CHUNK);
    expect((await fetched).ok()).toBe(true);
    await expect
      .poll(() => page.evaluate(() => window.__towerclash.getTutorialHint()), { message: 'the tutorial shows once the chunk is in', timeout: 5_000 })
      .toBe(await text(page, 'tutorial.tapThenGrey'));
    expect(await screen(page)).toBe('play');
    expect(errors).toEqual([]);
  });
});

/*
 * QA-49 (docs/reviews/2026-11-28-playtest-dry-run-3.md, "Blocked-chunk cases"): two defects in the retry path.
 *
 * QA-49-2 — the `?r=` re-fetch resolved the RAW chunk namespace. Rollup wraps the dynamic import of a module that is not
 * its chunk's facade (`import("./result-*.js").then(e => e.r)`, likewise challengeRecord-*.js and store-*.js), the retry
 * skipped that `.then`, and after one failed download the campaign result threw `ResultScreen is not a constructor`
 * (stuck on the beat frame, no diagnostics row) and a daily / weekly win was never booked. Every `loadChunk` caller now
 * names an export of its module and the re-fetch resolves the module in either shape (src/lazyChunk.ts `unwrapChunk`).
 *
 * The real chunk graph can never fail the play screen's own import of a chunk another loaded chunk imports statically
 * (the module map already has it): the debug surface imports ./result, the level map imports ./challengeRecord. The two
 * tests therefore give one copy a URL of its own — `aliasImports` rewrites, inside one served chunk, every import of
 * `./<name>-<hash>.js` to `./<name>-<hash>.js?harness=<tag>` (the dry run's `?harness=debug` / `?harness=app`) — so the
 * copy under test can be aborted while the other loads. The retry re-fetches the plain URL under `?r=` (the error names
 * the URL without its query), exactly as it does in production after a real failed download.
 *
 * QA-49-1 — one failed fetch of a static dependency of the level-map chunk (challengeRecord-*.js, requested on its own by
 * the title idle preload) pinned that dependency in the module map; every PLAY then re-fetched `lazyScreens-*.js?r=…`,
 * failed on the pinned dependency without a request for it, and toasted — the map was unreachable until a reload the
 * player had to think of. Now the standalone idle warm of challengeRecord is gone (the map's own graph fetches it; a failed
 * modulepreload link is not pinned, so a single aborted request at idle no longer reaches the map at all), and a second
 * failure of an idle-screen chunk whose own bytes are reachable (src/lazyChunk.ts `chunkReachable`) reloads the page
 * once per session (the existing `reloadOnce`), so the player is never more than one tap from the map. The test fails the
 * dependency for as long as it takes the map's own graph fetch to fail once — the case that still pins it.
 */
/** The play screen's import and its `?r=` re-fetches (never the debug surface's aliased `?harness=debug` copy). */
const RESULT_CHUNK = /\/assets\/result-[^/?]*\.js(\?r=\d+)?$/;
const CHALLENGE_RECORD_PLAIN = /\/assets\/challengeRecord-[^/?]*\.js$/;
/** The play screen's aliased copy and its `?r=` re-fetches (never the level map's plain static import). */
const CHALLENGE_RECORD_APP = /\/assets\/challengeRecord-[^/?]*\.js\?(harness=app|r=\d+)$/;
const INDEX_CHUNK = /\/assets\/index-[^/?]*\.js$/;
const DEBUG_CHUNK = /\/assets\/debug-[^/?]*\.js$/;
// src/render/menuLayout.ts LEVEL_MAP.daily (as e2e/daily.spec.ts)
const LEVEL_MAP_DAILY = { x: 30, y: 112, w: 660, h: 104 };
/** A daily the reference player wins at its fixed seed (e2e/daily.spec.ts DAY_A); the card opens once level 16 has a star. */
const DAY_A = '2026-09-27';
const UNLOCK_AFTER_LEVEL = 16;
const RELOAD_FLAG = 'towerclash.chunkReload'; // src/lazyChunk.ts `reloadOnce`

/** Serve the chunk matching `inChunk` with every import of `./<name>-<hash>.js` pointed at `?harness=<tag>` (see above). */
async function aliasImports(page: Page, inChunk: RegExp, name: string, tag: string): Promise<void> {
  await page.route(inChunk, async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(new RegExp(`(\\./${name}-[A-Za-z0-9_-]+\\.js)"`, 'g'), `$1?harness=${tag}"`);
    await route.fulfill({ response: res, body, headers: { ...res.headers(), 'content-type': 'text/javascript' } });
  });
}

/** The QA debug hooks these tests read (`QaDebugExtras` in src/debug.ts is their source of truth; the spec imports nothing from src/). */
interface QaWin {
  __towerclash: Window['__towerclash'] & {
    stallDump(): { chunkFailures: Record<string, number>; match: { over: boolean } | null };
    diag: { rows(): { lvl: number; mode: string; outcome: string }[] };
  };
}

/** The running match is over (the outcome is decided), whatever screen is up — the beat frame may be holding. */
const matchOver = (page: Page) => page.evaluate(() => (window as unknown as QaWin).__towerclash.stallDump().match?.over ?? false);
const diagRows = (page: Page) => page.evaluate(() => (window as unknown as QaWin).__towerclash.diag.rows().map((r) => ({ lvl: r.lvl, mode: r.mode, outcome: r.outcome })));

test.describe('QA-49: lazy chunk retries', () => {
  test('QA-49-2 result chunk: a download that fails at a campaign outcome recovers — the `?r=` re-fetch opens the result screen and books exactly one diagnostics row', async ({ page }) => {
    await aliasImports(page, DEBUG_CHUNK, 'result', 'debug'); // the debug surface keeps its own copy; the play screen's import is the one blocked
    let blocking = true;
    const requests: string[] = [];
    await page.route(RESULT_CHUNK, (route) => {
      requests.push(route.request().url());
      return blocking ? route.abort('failed') : route.continue();
    });
    const errors = await boot(page, { version: 3, settings: { language: 'en', diagnostics: true } });
    expect(await page.evaluate(() => window.__towerclash.loadLevel(1, 1))).toBe(true);
    await expectScreen(page, 'play');
    await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
    const mark = await toastMark(page);
    await page.evaluate(() => {
      window.__towerclash.setSpeed(10);
      window.__towerclash.autoplay();
    });
    // the outcome: the match is over, the beat frame holds (the chunk is missing), one load-failed toast per failed download
    await expect.poll(() => matchOver(page), { timeout: 75_000, intervals: [250] }).toBe(true);
    await expectToast(page, await text(page, 'common.loadFailed'), { since: mark, screen: 'play' });
    expect(await screen(page)).toBe('play');
    expect(await diagRows(page), 'no row while the chunk is missing').toEqual([]);
    expect(requests.length).toBeGreaterThanOrEqual(1);

    // Network back: the next retry (src/lazyChunk.ts back-off, 3 s) re-fetches under `?r=`, the result opens, the row is booked once.
    blocking = false;
    await expectScreen(page, 'result', { timeout: 15_000 });
    expect(requests.filter((u) => u.includes('?r=')).length, 'the recovery was a `?r=` re-fetch').toBeGreaterThanOrEqual(1);
    expect(await diagRows(page)).toEqual([{ lvl: 1, mode: 'campaign', outcome: 'won' }]);
    await page.waitForTimeout(500); // ok: a second booking would come from the same frame loop within a frame or two
    expect(await diagRows(page), 'booked once').toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test('QA-49-2 challenge chunk: a daily whose rules chunk fails at the outcome books once after the `?r=` re-fetch — result screen, DONE, one diagnostics row', async ({ page }) => {
    await aliasImports(page, INDEX_CHUNK, 'challengeRecord', 'app'); // the play screen's own import; the level map's static import keeps the plain URL
    let blocking = true;
    const requests: string[] = [];
    await page.route(CHALLENGE_RECORD_APP, (route) => {
      requests.push(route.request().url());
      return blocking ? route.abort('failed') : route.continue();
    });
    const stars: Record<string, number> = {};
    for (let id = 1; id <= UNLOCK_AFTER_LEVEL; id++) stars[String(id)] = 1;
    const errors = await boot(page, { version: 3, stars, settings: { language: 'en', diagnostics: true } });
    await page.evaluate((key) => window.__towerclash.setDayKey(key), DAY_A);
    await tapRect(page, TITLE_PLAY);
    await expectScreen(page, 'levelSelect');
    expect(await page.evaluate(() => window.__towerclash.daily.get().done)).toBe(false);
    await tapRect(page, LEVEL_MAP_DAILY);
    await expectScreen(page, 'play');
    const mark = await toastMark(page);
    await page.evaluate(() => {
      window.__towerclash.setSpeed(10);
      window.__towerclash.autoplay();
    });
    // the outcome: the beat frame holds while the rules chunk is missing; nothing is booked; one toast per failed download
    await expect.poll(() => matchOver(page), { timeout: 75_000, intervals: [250] }).toBe(true);
    await expectToast(page, await text(page, 'common.loadFailed'), { since: mark, screen: 'play' });
    expect(await screen(page)).toBe('play');
    expect(await page.evaluate(() => window.__towerclash.daily.get().done), 'nothing booked while the chunk is missing').toBe(false);
    expect(await diagRows(page)).toEqual([]);
    expect(requests.length).toBeGreaterThanOrEqual(1);

    // Network back: the retry's `?r=` re-fetch lands, the win is booked once and presented.
    blocking = false;
    await expectScreen(page, 'result', { timeout: 15_000 });
    expect(requests.filter((u) => /\?r=\d+$/.test(u)).length).toBeGreaterThanOrEqual(1);
    expect((await page.evaluate(() => window.__towerclash.getResult()))?.outcome).toBe('won');
    expect(await page.evaluate(() => window.__towerclash.daily.get().done)).toBe(true);
    expect((await diagRows(page)).map((r) => [r.mode, r.outcome])).toEqual([['daily', 'won']]);
    await page.waitForTimeout(500); // ok: as above
    expect(await diagRows(page), 'booked once').toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test('QA-49-1 a static dependency of the level map that failed once (challengeRecord, during the title idle preload) does not strand the player: the next PLAY reloads the page once and the map opens', async ({ page }) => {
    await aliasImports(page, DEBUG_CHUNK, 'challengeRecord', 'debug'); // the debug surface imports it statically too: its copy stays loadable
    let blocking = true;
    const aborted: string[] = [];
    const served: string[] = [];
    await page.route(CHALLENGE_RECORD_PLAIN, (route) => {
      (blocking ? aborted : served).push(route.request().url());
      return blocking ? route.abort('failed') : route.continue();
    });
    const errors = await boot(page);
    // the title idle preload of the map chunk fails on the dependency (the map chunk itself was never refused), which pins it
    await expect.poll(() => page.evaluate(() => (window as unknown as QaWin).__towerclash.stallDump().chunkFailures['lazyScreens'] ?? 0), { timeout: 10_000 }).toBe(1);
    blocking = false;
    expect(aborted.length).toBeGreaterThanOrEqual(1);
    expect(await page.evaluate((k) => sessionStorage.getItem(k), RELOAD_FLAG)).toBeNull();
    // PLAY: the `?r=` re-fetch of the map chunk fails again on the pinned dependency without a request for it (the network is
    // back); the chunk itself is reachable → the load-failed toast, then one reload.
    // QA-59: Chrome 158 (headless shell 1243 image of 2026-12-15) no longer pins a failed static dependency in the module map:
    // the `?r=` re-fetch requests the dependency again, gets it, and the map opens with no reload. Chromium 129 (CI) still pins
    // it. The test follows whichever the browser does and fails when neither happens (map never opens = the QA-49-1 strand).
    const reloaded = page.waitForEvent('load', { timeout: 15_000 }).then(() => 'reload' as const, () => 'none' as const);
    await tapRect(page, TITLE_PLAY);
    const opened = page
      .waitForFunction(() => window.__towerclash?.getScreen?.() === 'levelSelect', undefined, { timeout: 15_000 }) // `?.`: after a reload the poll runs in the new document before the game exists (run 1388140: a TypeError in `errors`)
      .then(() => 'map' as const, () => 'none' as const); // a reload destroys this wait: the other branch won
    const first = await Promise.race([reloaded, opened]);
    expect(first, 'PLAY neither reloaded the page nor opened the level map').not.toBe('none');
    if (first === 'reload') {
      expect(await page.evaluate(() => performance.getEntriesByType('navigation').map((e) => (e as PerformanceNavigationTiming).type))).toEqual(['reload']);
      await page.waitForFunction(() => typeof window.__towerclash?.loadLevel === 'function', undefined, { timeout: 10_000 });
      await expectScreen(page, 'title');
      expect(await page.evaluate((k) => sessionStorage.getItem(k), RELOAD_FLAG), 'the one reload of this session is spent').toBe('1');
    } else {
      test.info().annotations.push({ type: 'browser-does-not-pin', description: 'a failed static dependency is re-fetched by the `?r=` retry: the map opened without a reload' });
      expect(await page.evaluate(() => performance.getEntriesByType('navigation').map((e) => (e as PerformanceNavigationTiming).type))).toEqual(['navigate']);
      expect(served.length, 'the dependency was fetched again once the network was back').toBeGreaterThanOrEqual(1);
      expect(errors).toEqual([]);
      return;
    }
    // the fresh document fetches the dependency again, and PLAY opens the map
    await tapRect(page, TITLE_PLAY);
    await expectScreen(page, 'levelSelect', { timeout: 10_000 });
    expect(served.length).toBeGreaterThanOrEqual(1);
    expect(errors).toEqual([]);
  });
});

/*
 * AUD-U22 (docs/reviews/2026-10-29-audit-ux.md, P3): the `?tilt=0.72` perspective camera stays an A/B
 * switch and never becomes the default on a 360-wide phone. Pinned on the two phone shapes as behaviour,
 * not as scale values (AUD-U21 may change what the flat camera draws): without the flag the play camera
 * is the flat map and its chunk (PERF-9, src/render/perspective.ts) is never even requested — not by the
 * title's idle preload, not by a level start, not by the first play frames; with `?tilt=0.72` the same
 * boot requests it before the play screen exists. tests/render/tiltDefault.test.ts pins the selection
 * logic itself (URL / `setTilt` only, `TILT_DEFAULT` flat).
 */
const PERSPECTIVE_CHUNK = /\/assets\/perspective-[^/?]*\.js(\?.*)?$/;
for (const shape of [
  { name: '360x640', viewport: { width: 360, height: 640 }, dpr: 2.75 },
  { name: '430x932', viewport: { width: 430, height: 932 }, dpr: 3 },
]) {
  test.describe(`AUD-U22 flat default on ${shape.name}`, () => {
    test.use({ viewport: shape.viewport, deviceScaleFactor: shape.dpr, isMobile: true, hasTouch: true });

    test('the perspective chunk is not fetched without ?tilt=; the play camera is flat; ?tilt=0.72 fetches it at the level start', async ({ page }) => {
      const requests: string[] = [];
      let aiAt = 0;
      page.on('request', (r) => {
        if (PERSPECTIVE_CHUNK.test(r.url())) requests.push(r.url());
        if (AI_CHUNK.test(r.url()) && !aiAt) aiAt = Date.now();
      });
      const errors = await boot(page);
      await expect.poll(() => aiAt, { message: 'idle preload ran (AI chunk requested)', timeout: 10_000 }).toBeGreaterThan(0);
      await page.waitForTimeout(300); // the same whenIdle callback issues every preload (preloadCamera among them)
      expect(requests, 'no perspective request from the title idle preload').toEqual([]);
      expect(await page.evaluate(() => window.__towerclash.loadLevel(1, 1))).toBe(true);
      await page.evaluate(() => window.__towerclash.startMatch()); // AUD-B11: the lesson card holds the match until a first input
      await expect.poll(() => simTime(page)).toBeGreaterThan(500);
      expect(requests, 'no perspective request for a level start and its first frames').toEqual([]);
      // the flat camera: the map's far-shore centre and the near edge map through the plain letterbox (ART-24),
      // i.e. the x of a centre-column point never moves and y is affine in map y — the identity, not a homography
      const probe = await page.evaluate(() => {
        const d = window.__towerclash;
        const a = d.toClient(360, 300);
        const b = d.toClient(360, 700);
        const c = d.toClient(360, 1100);
        return { ax: a.x, bx: b.x, cx: c.x, dy1: b.y - a.y, dy2: c.y - b.y };
      });
      expect(probe.ax, 'centre column stays a column').toBeCloseTo(probe.bx, 6);
      expect(probe.bx).toBeCloseTo(probe.cx, 6);
      expect(probe.dy1, 'equal map steps are equal screen steps on the flat map').toBeCloseTo(probe.dy2, 6);
      expect(errors).toEqual([]);

      // control: the A/B flag requests the chunk (idle preload or the level start), before the play screen exists
      const flagged: string[] = [];
      page.on('request', (r) => {
        if (PERSPECTIVE_CHUNK.test(r.url())) flagged.push(r.url());
      });
      const errors2 = await boot(page, { version: 3 }, 'tilt=0.72');
      expect(await page.evaluate(() => window.__towerclash.loadLevel(1, 1))).toBe(true);
      await expectScreen(page, 'play');
      expect(flagged.length, '?tilt=0.72 fetches the perspective chunk').toBeGreaterThanOrEqual(1);
      await page.evaluate(() => window.__towerclash.startMatch());
      await expect.poll(() => simTime(page)).toBeGreaterThan(500);
      const tilted = await page.evaluate(() => {
        const d = window.__towerclash;
        const a = d.toClient(360, 300);
        const b = d.toClient(360, 700);
        const c = d.toClient(360, 1100);
        return { dy1: b.y - a.y, dy2: c.y - b.y };
      });
      expect(Math.abs(tilted.dy2 - tilted.dy1), 'the perspective camera foreshortens the far half').toBeGreaterThan(1);
      expect(errors2).toEqual([]);
    });
  });
}
