import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import { acquireRunLock, releaseRunLock } from './e2e/tools/runLock';
import { DEFAULT_PW_OUTPUT } from './e2e/tools/shots';
import { IPHONE_UA } from './e2e/tools/webkit';

/**
 * Locally the sandbox ships one Chromium headless shell under /opt/pw-browsers (build 1194 until
 * 2026-11-13, 1243 since — the container image moves) while @playwright/test 1.47.2 expects build 1134,
 * so we find whatever build is there and point straight at its binary (the layout changed too:
 * `chrome-linux/headless_shell` up to 1194, `chrome-headless-shell-linux64/chrome-headless-shell` from 1243).
 * In CI the directory does not exist: the chromium shards and the soak run in the
 * `mcr.microsoft.com/playwright:v1.47.2-jammy` container with the matching browser preinstalled (QA-53),
 * and so do the `verify` job (QA-53-1) and the `e2e-webkit` job (QA-61-1, WebKit from the image); no CI job
 * installs a browser.
 */
function localHeadlessShell(): string | undefined {
  const root = '/opt/pw-browsers';
  if (!existsSync(root)) return undefined;
  const dirs = readdirSync(root).filter((d) => d.startsWith('chromium_headless_shell-')).sort();
  for (const d of dirs.reverse()) {
    for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']) {
      const bin = `${root}/${d}/${rel}`;
      if (existsSync(bin)) return bin;
    }
  }
  return undefined;
}
const LOCAL_HEADLESS_SHELL = localHeadlessShell();
const launchOptions = LOCAL_HEADLESS_SHELL ? { executablePath: LOCAL_HEADLESS_SHELL } : {};

/**
 * Android WebView user agent: the stock Pixel 7 Chrome UA with the `; wv` marker Android adds
 * inside the platform parentheses and the `Version/4.0` token every WebView carries. This is
 * what the Capacitor shell reports, so `; wv)` sniffing in the game (if any) sees the real thing.
 */
const WEBVIEW_UA = devices['Pixel 7'].userAgent
  .replace(') AppleWebKit', ' Build/UP1A.231105.001; wv) AppleWebKit')
  .replace(' Chrome/', ' Version/4.0 Chrome/');

/**
 * QA-4: parallel agents share one checkout, so each run can pick its own preview port and output
 * directory without a scratch config: `PW_PORT` (default 4173) sets both `baseURL` and the preview
 * server's `--port`; `PW_OUTPUT` (default `test-results`) sets `outputDir` (traces, screenshots on
 * failure). Example: `PW_PORT=4192 PW_OUTPUT=<scratchpad>/pw-qa npx playwright test --project=chromium e2e/smoke.spec.ts`.
 * AUD-Q15: a non-default `PW_OUTPUT` also takes the milestone screenshots (`<PW_OUTPUT>/__screenshots__/`,
 * e2e/tools/shots.ts); only the default run rewrites the tracked e2e folder.
 */
const DEFAULT_PORT = 4173;
const PORT = process.env.PW_PORT ? Number(process.env.PW_PORT) : DEFAULT_PORT;
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65_535) throw new Error(`PW_PORT must be a TCP port, got ${String(process.env.PW_PORT)}`);
const OUTPUT_DIR = process.env.PW_OUTPUT || DEFAULT_PW_OUTPUT;

/**
 * QA-28: one run per output directory. Day 32's chromium, pwa and WebView runs were started in
 * parallel without `PW_OUTPUT`, all wrote to test-results/, and each run's "clear output" step deleted
 * the others' artefacts mid-run (three tests died with `ENOENT … .playwright-artifacts-N/….zip`). The
 * runner process (not the test workers, which load this file too and carry TEST_WORKER_INDEX) takes a
 * lock on the resolved output directory right here — before "clear output", which a globalSetup would
 * run after — and fails fast, naming PW_OUTPUT, while another live Playwright run holds it. The lock
 * lives under the OS temp dir (e2e/tools/runLock.ts: exclusive create, released on exit, a stale one
 * from a killed run is taken over once its pid is dead), so CI's one-run-per-checkout jobs only ever
 * meet their own lock.
 */
if (process.env.TEST_WORKER_INDEX === undefined) {
  const outputDir = path.resolve(fileURLToPath(new URL('.', import.meta.url)), OUTPUT_DIR);
  acquireRunLock(outputDir);
  process.once('exit', () => releaseRunLock(outputDir));
}

/**
 * QA-6: the preview serves a snapshot of dist/, never dist/ itself. Agents share one checkout and a
 * parallel `npm run build` / `npm run e2e` rewrites dist/ with fresh content hashes mid-run: a page
 * that booted on the old index.html then 404s on every lazy chunk (2026-09-25 trace under load:
 * `lazyScreens-BffMi0Eb.js?r=…` → 404 right after dist/ became `lazyScreens-Dtx9ipZ5.js`; the lazy
 * "menu chunk" and the smoke "language" tests failed), and a boot that lands inside the rewrite
 * window finds no `index-*.js` and never comes up — the silent 90 s timeouts seen on lazy.spec.
 * The copy is taken by the web-server command, i.e. once per server start, before any test. It is
 * keyed by port under the OS temp dir (≈ 5 MB): a second run that attaches to a running server
 * (`reuseExistingServer`, local only) sees the same files that server has served all along, and no
 * run's 'clear output' can delete another's snapshot. Whatever happens to dist/ meanwhile, a running
 * suite keeps serving the build it started with.
 */
const DIST_SNAPSHOT = path.join(os.tmpdir(), 'tower-clash-e2e', String(PORT), 'dist');

/**
 * QA-8: the `pwa` project below is the one place the service worker runs, and `e2e/pwa.spec.ts` takes
 * the game offline with `context.setOffline(true)`. Playwright only applies offline emulation (and
 * `context.route`) to a service-worker target when this flag is set at browser launch; without it
 * the page goes offline while every request the worker's fetch handler forwards to the network still
 * reaches the preview server (measured 2026-09-26: a never-cached chunk fetched through the worker
 * came back 200 "offline"). Set here so every worker process that launches a browser sees it; the
 * other projects block the worker, so it changes nothing for them. `??=` keeps an explicit override.
 */
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS ??= '1';
/**
 * QA-20: the copy is taken by e2e/tools/snapshotDist.mjs, which checks that it is a complete build
 * (index.html and every hashed chunk it reaches) and copies again every 2 s, up to 20 times, while it
 * is not — another agent's `npm run build` empties dist/ and rewrites it over a few seconds, and a
 * snapshot taken inside that window served 404 for `/` to the whole run (2026-10-11: 36/36 failed in
 * boot). The 40 s of attempts fit the webServer's 60 s start budget.
 *
 * QA-28: `PW_DIST` (default `dist`) names the build the snapshot is taken from, so an agent can build
 * into its own folder (`npx tsc --noEmit && npx vite build --outDir <scratch>/dist --emptyOutDir`) and
 * test it without rewriting the shared dist/ another run may be snapshotting. The snapshot itself
 * stays keyed by port, as above.
 */
const DIST_DIR = process.env.PW_DIST || 'dist';
const PREVIEW_COMMAND = [
  `test -d "${DIST_DIR}" || { echo 'e2e: no ${DIST_DIR}/ — run npm run build first (or point PW_DIST at a build)' >&2; exit 1; }`,
  `node e2e/tools/snapshotDist.mjs "${DIST_DIR}" "${DIST_SNAPSHOT}" --attempts 20 --delay-ms 2000`,
  `npm run preview -- --outDir "${DIST_SNAPSHOT}" --port ${PORT} --strictPort`,
].join(' && ');

export default defineConfig({
  testDir: 'e2e',
  outputDir: OUTPUT_DIR,
  timeout: 90_000,
  /**
   * BUG-16: bounded per-step budgets, so a stalled step fails in seconds naming itself (e.g.
   * "keyboard.press: Timeout 20000ms exceeded") instead of silently eating the 90 s test budget.
   * Every legitimately long wait in e2e/ carries its own explicit timeout (`expect.poll` up to
   * 75 s for the ×10 autoplay wins, `waitForFunction` 20 s, `waitForResponse` 15 s); what these
   * defaults bound are boot `waitForFunction`s, `page.goto`, clicks / key presses and screenshots,
   * all sub-second under load. `page.evaluate` has no timeout of its own and stays on the test budget.
   */
  expect: { timeout: 15_000 },
  retries: 0,
  /**
   * QA-17: two workers, file-level parallelism only. The chromium run had grown to 595 s in CI
   * (468 → 520 → 551 → 595 s over 2026-10-05..08) against the step's 15-minute timeout. Each
   * worker takes the next whole spec file, so a file's tests still run in order in one browser
   * (`fullyParallel: false`), and every test has its own context (localStorage, save, clock).
   * Both workers share the one preview server. Measured 2026-10-09 on 4 cores: 693 s with 1 worker
   * (load ≈ 3) vs 376 / 373 / 377 s with 2 (load ≈ 5), 113/113 passed in all three runs, perf
   * medians unchanged (≤ 33 ms vs the 50 ms budget). Only cross-file collisions would be hazards: no two specs write the same
   * e2e/__screenshots__ name (smoke-*, content-*, look3-<feature>-*), and per-test artefacts go to
   * PW_OUTPUT. Kept at 2 for the 4-vCPU GitHub runner and the frame-time budget in perf.spec.ts.
   * QA-26 (2026-10-15): at 151 tests the run took 8.5–9.7 min, so CI now runs this project as a
   * two-shard matrix (`--shard=N/2`, .github/workflows/tower-clash-ci.yml job `e2e`), two workers
   * per shard on its own runner, PW_PORT / PW_OUTPUT per shard. `--shard` splits whole files by
   * test count in path order; the 53-test level content suite lives in e2e/integrity/ so the split
   * lands near 50 / 50 of the run time (camera … gestures430 + integrity/content | layers … weeklyMilestones).
   */
  workers: 2,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: `http://localhost:${PORT}`,
    launchOptions,
    trace: 'retain-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 20_000,
    /**
     * BUG-16: no test exercises public/sw.js (smoke only fetches it with `page.request`), yet with
     * the default 'allow' it installs on every boot, claims the page ~150 ms in, and from then on
     * serves every lazy chunk (`import()`) from its cache-first handler while Playwright's
     * DevTools auto-attach (`waitForDebuggerOnStart`) is wired to it. Both recorded renderer
     * hangs (weekly `keyboard.press('r')` 2026-09-25, and the same signature on a level-map load in
     * the 2026-09-26 boot rig, on another build) sat on a level chunk `import()` routed through the
     * worker that was never answered while the page's main thread stopped acknowledging input,
     * `evaluate` and its own network events. The lazy specs already blocked the worker for the
     * same determinism; this makes the whole suite fetch straight from the preview server.
     */
    serviceWorkers: 'block',
  },
  projects: [
    {
      // Default project: `npm run e2e` (smoke, content, economy, perf). Mobile-sized Chromium.
      name: 'chromium',
      use: { ...devices['Pixel 5'] },
      testIgnore: /(webview|pwa|webkit|soak)\.spec\.ts$/,
    },
    {
      /**
       * PWA offline path: `npm run e2e:pwa` (QA-8). The only project with the service worker allowed
       * (public/sw.js precache + runtime cache under a real registration, then `setOffline`), so only
       * e2e/pwa.spec.ts runs here. `retries: 1` on this project alone: BUG-16 is a headless-Chromium
       * main-thread stall on a worker-routed lazy chunk `import()` (~1 per 500 boots, not game or spec
       * logic); the rest of the suite avoids it by blocking the worker, which is the thing under test
       * here, so a stalled boot is retried once instead of failing the run. Every step stays bounded
       * (the shared action / navigation / expect budgets, polls ≤ 20 s, the test 60 s) so a stall
       * fails fast and names its step. Artefacts go to their own subfolder of `PW_OUTPUT`.
       */
      name: 'pwa',
      use: { ...devices['Pixel 5'], serviceWorkers: 'allow' },
      testMatch: /pwa\.spec\.ts$/,
      retries: 1,
      outputDir: path.join(OUTPUT_DIR, 'pwa'),
    },
    {
      // Android WebView emulation: `npm run e2e:webview` (QA-1). Pixel 7 metrics, WebView UA,
      // touch input. Only e2e/webview.spec.ts runs here so the default run stays as fast as before.
      name: 'android-webview',
      use: { ...devices['Pixel 7'], userAgent: WEBVIEW_UA, isMobile: true, hasTouch: true },
      testMatch: /webview\.spec\.ts$/,
    },
    {
      /**
       * AUD-Q5: the shipping engine. Playwright's WebKit on an iPhone-class screen — the stakeholder's
       * phone as e2e/gestures430.spec.ts models it (430 × 932 CSS px, DPR 3, touch, mobile viewport, its
       * iOS Safari UA; the spec simulates the safe-area insets) — runs the WebKit subset in
       * e2e/webkit.spec.ts only: boot + PWA manifest, level 1 by touch to a win, the lesson-card hold,
       * Settings → Text size, the share card. `launchOptions: {}`: WebKit must never get the local
       * Chromium headless-shell `executablePath` above. CI-only: job `e2e (webkit)` runs in the Playwright
       * image, which ships WebKit (QA-61-1), and sets `PW_WEBKIT=1`; elsewhere the tests are listed and
       * skipped unless WebKit is installed (e2e/tools/webkit.ts). `npm run e2e:webkit` where WebKit exists.
       */
      name: 'webkit-iphone',
      use: {
        ...devices['iPhone 14 Pro Max'],
        browserName: 'webkit',
        viewport: { width: 430, height: 932 }, // the device's `screen` (430 × 932) is spread in above
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        userAgent: IPHONE_UA,
        launchOptions: {},
      },
      testMatch: /webkit\.spec\.ts$/,
    },
    {
      /**
       * AUD-Q12: the long-session memory soak, `npm run e2e:soak` (one worker): every level back to back at
       * ×10 on one page, post-GC heap / Nodes / Documents / canvases sampled every 10 levels, plus MM-4's
       * canvas backing stores under the three DPR caps. Chromium on the stakeholder's phone metrics (430 × 932
       * CSS px, DPR 3, touch, the gestures430 iPhone UA), so the canvases are the size MM-4 is about.
       * `--enable-precise-memory-info` makes `performance.memory` exact (it is bucketed without it). Only
       * e2e/soak.spec.ts runs here; `chromium` ignores it, so the shards never run it. CI job `e2e (soak)`.
       */
      name: 'soak',
      use: {
        viewport: { width: 430, height: 932 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        userAgent: IPHONE_UA,
        launchOptions: { ...launchOptions, args: ['--enable-precise-memory-info'] },
      },
      testMatch: /soak\.spec\.ts$/,
    },
  ],
  webServer: {
    command: PREVIEW_COMMAND,
    port: PORT,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
});
