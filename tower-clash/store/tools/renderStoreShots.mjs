#!/usr/bin/env node
/**
 * Renders the store assets from the real game with Playwright (PUB-2, PUB-5).
 *
 *   cd tower-clash && npm run build && node store/tools/renderStoreShots.mjs [--google] [--apple] [--all] [--port=4180]
 *        [--dist=<dir>] [--out=<dir>]
 *   cd tower-clash && node store/tools/renderStoreShots.mjs --feature-only [--feature-variant=duel|hero]
 *   `--port=<n>` (or env PW_PORT, default 4180): the port of the tool's own `vite preview`; it must be free (BUG-49, below).
 *   `--dist=<dir>` (or env PW_DIST): serve that build snapshot. Without either, `dist/` is used only when it
 *        holds a build (dist/index.html); otherwise the tool stops with the hint to build or pass `--dist`.
 *   `--out=<dir>` (or env PW_OUTPUT): write every asset under <dir> instead of store/ (a scratch render to
 *        compare or cherry-pick from; the committed store/screenshots/** stay untouched).
 *   `--no-feature`: leave store/feature-graphic.png alone (a `--google` / `--all` run re-draws it otherwise).
 *   `--compose-only`: re-caption the selected sets from the raw frames already on disk (no build, no
 *        preview server, no capture; the IAP review frame is left as it is).
 *   Re-cut while another job owns dist/ (QA-20: a concurrent build empties it mid-run), as for the ART-19 re-cut:
 *     npx vite build --outDir <scratch>/dist && node store/tools/renderStoreShots.mjs --all --no-feature --dist=<scratch>/dist --port=4191
 *
 * Default (no flag) = `--google`. Output (all PNG, every file kept under 600 KB):
 *
 *   --google
 *   store/screenshots/raw/NN-<name>.png        – uncaptioned 1080×1920 frames (viewport 360×640 @3x), game in English
 *   store/screenshots/raw-<lang>/NN-<name>.png – the same frames with the game's UI in az / ru / tr (PUB-7)
 *   store/screenshots/<lang>/01..08.png        – captioned phone screenshots, en / az / ru / tr: caption *and*
 *                                                in-game text (title, HUD, lesson banner, tutorial hint, shop,
 *                                                result) in that language
 *   store/feature-graphic.png                  – 1024×500 Google Play feature graphic, 24-bit RGB, no alpha
 *                                                (src/render/featureGraphic.ts, ART-19). `--feature-only`
 *                                                writes just this file (no build or preview server
 *                                                needed) and leaves every screenshot set alone;
 *                                                `--feature-variant=<id>` picks a candidate.
 *   Google Play accepts any 9:16 size between 320 and 3840 px, so this set may be scaled down
 *   (1080×1920 → 945×1680 → …) until every file fits the size budget. Before the whole set is
 *   scaled, a file over budget is re-encoded at the same pixel size with fewer colour levels
 *   (`GOOGLE_POSTERISE_BITS`, RGB kept — ART-19 re-cut 2026-10-13: the ART-20/21/23 frames carry more detail, one
 *   frame was 617 KB at 1080×1920), so the set stays 1080×1920.
 *
 *   --apple
 *   store/screenshots/raw-apple-6.7/NN-<name>.png – 1290×2796 frames (viewport 430×932 @3x)
 *   store/screenshots/raw-apple-6.5/NN-<name>.png – 1284×2778 frames (viewport 428×926 @3x)
 *   store/screenshots/apple-6.7/en/01..10.png     – captioned, exactly 1290×2796 (iPhone 6.7"; 09–10 = App Store extras)
 *   store/screenshots/apple-6.5/en/01..10.png     – captioned, exactly 1284×2778 (iPhone 6.5"), English only
 *   store/iap-review/shop-crystals.png            – uncaptioned 1290×2796 shop frame, Crystals tab: the
 *                                                   App Store Connect "review screenshot" for every in-app
 *                                                   purchase (≥ 640×920). Without `--apple` it is written
 *                                                   from the Google set instead (1080×1920).
 *
 *   Frame 10 (ECON-7, App Store only since PUB-6) is the shop on its Upgrades tab (Commander upgrades,
 *   paid with in-game gold) on a seeded mid-game save. The public sets deliberately do not use the Crystals tab: it shows the
 *   catalogue's fallback USD prices and the web build's "Test store" line, and a fixed-currency price
 *   in a public screenshot is a consumer-law problem in the EU (STORE_LISTING.md §1.3). The IAP review
 *   frame is the Crystals tab because Apple needs the purchasable product visible in-app.
 *   App Store Connect only accepts these exact sizes, so the Apple sets are never scaled. Every
 *   file is first re-encoded losslessly (`pngRecompress.mjs`); when it is still over budget the
 *   script steps down `APPLE_QUALITY_LADDER` at the same pixel size: fewer colour levels per
 *   channel (canvas posterise) and, when the transitive `sharp` module of `@capacitor/assets`
 *   can be imported, a dithered 256-colour palette (libimagequant). `sharp` is optional: without
 *   it the posterise steps alone still produce a file under the limit.
 *
 * PUB-6 (2026-09-27): frames 04 / 06 / 08 come from the mid and late campaign — level 24 "The Gauntlet"
 * (band-3 finale: two enemy colours, five mines, boulders), level 45 "Three Fronts" (band 5, twilight
 * highlands: three enemies, a stone wall with a gap, a mine, artillery) and the WEEKLY tab of the
 * challenge card on the level map (a seeded save with levels 1–32 cleared, week key pinned to
 * `WEEK_KEY` so the card's level / twist is reproducible; the countdown pill reads the real clock).
 * The result frame is captured before the seeded reload, so it still shows the fresh-save toast.
 *
 * In-game language (PUB-7): every set lists its languages (`SETS[].langs`); the raw frames are captured
 * once per language in a fresh browser context whose `towerclash.save.v3` is pre-seeded with
 * `settings.language` (an init script, so the language is in before the app's first frame — the app
 * reads `save.settings.language` at boot, `bootLanguage` in src/main.ts). The caption of each frame
 * comes from the `SHOTS[].<lang>` column.
 *
 * The script starts `vite preview` on the given port itself (store/tools/preview.mjs) and kills it on exit —
 * success, error, SIGINT or SIGTERM. BUG-49 (2026-10-15: PUB-24's Google sets were served by QA's e2e
 * preview that held the same port): it never renders from a server it did not start. Before spawning it
 * probes the port and stops with "port P is already in use … pass a free port with --port=<n>" if
 * anything answers; it then waits for the child's own `Local: http://localhost:P/` line (a child that
 * exits first fails with its stderr) and compares the served /index.html byte-for-byte with
 * <dist>/index.html ("served build is not the requested dist" on a mismatch). If the preview dies
 * mid-run the tool stops instead of capturing from whatever answers next. Chromium is the
 * preinstalled headless shell under /opt/pw-browsers (never run `playwright install` here);
 * in other environments the default Playwright browser is used.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { pngSize, recompressPng } from './pngRecompress.mjs';
import { PreviewError, resolveDist, startPreview } from './preview.mjs';

/** Optional palette encoder (see header). `null` when the module is not resolvable. */
const sharp = await import('sharp').then((m) => m.default ?? m).catch(() => null);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'); // tower-clash/
const argValue = (name) => process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
/** `--out=<dir>` / `PW_OUTPUT=<dir>` writes every asset under that directory instead of `store/` (a scratch render to compare or cherry-pick from). */
const outArg = argValue('out') || process.env.PW_OUTPUT;
const STORE = outArg ? resolve(outArg) : join(ROOT, 'store');
/**
 * `--dist=<dir>` / `PW_DIST=<dir>` serves that build snapshot instead of `dist/` (a parallel `npm run build`
 * cannot rewrite it mid-run, BUG-15). Resolved (and checked) only when a preview server is needed.
 */
const DIST_ARG = argValue('dist');
/** The sandbox's Chromium headless shell, whatever build /opt/pw-browsers holds (same rule as scripts/lib/sandboxBrowser.ts); '' elsewhere. */
function sandboxHeadlessShell(root = '/opt/pw-browsers') {
  if (!existsSync(root)) return '';
  const dirs = readdirSync(root).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse();
  for (const d of dirs) {
    for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']) {
      const bin = `${root}/${d}/${rel}`;
      if (existsSync(bin)) return bin;
    }
  }
  return '';
}
const HEADLESS_SHELL = sandboxHeadlessShell();
const MAX_BYTES = 600 * 1024;

/* ---------- CLI ---------- */

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const portArg = argValue('port');
const PORT = portArg ? Number(portArg) : Number(process.env.PW_PORT) || 4180;
const URL = `http://localhost:${PORT}/`;
const DO_APPLE = flag('apple') || flag('all');
const DO_GOOGLE = flag('google') || flag('all') || !flag('apple');
/** `--feature-only`: just the Google Play feature graphic (no build, no preview server, no screenshot sets). */
const FEATURE_ONLY = flag('feature-only');
/** `--no-feature`: the screenshot sets only; store/feature-graphic.png is not re-drawn. */
const NO_FEATURE = flag('no-feature');
/** `--compose-only`: captions from the raw frames on disk; nothing is captured. */
const COMPOSE_ONLY = flag('compose-only');
/** `--feature-variant=<id>`: a candidate from src/render/featureGraphic.ts FEATURE_VARIANTS (default DEFAULT_FEATURE). */
const FEATURE_VARIANT = args.find((a) => a.startsWith('--feature-variant='))?.slice('--feature-variant='.length);
/** The IAP review frame is taken from the Apple 6.7" set (1290×2796) when it is rendered, else from the Google set (1080×1920). */
const IAP_REVIEW_SET = DO_APPLE ? 'apple-6.7' : 'google';

/**
 * Order matters: index N becomes <lang>/NN.png (STORE_LISTING.md §1.3 frame table — v0.4.0 set,
 * re-captured under Rules v3, GDD §2.0b: no roads, straight lanes, walls / rivers / boulders and
 * point mines on the terrain; PUB-6 re-cut 2026-09-27: 04 level 24, 06 level 45, 08 the WEEKLY tab;
 * the former 04 "Fill up to level up" and 05 "L2 needed for 2 streams" frames were retired, the shop
 * moved to the App Store extras). `capture` names the frame routine in `captureRaw`; `appleOnly`
 * frames are skipped in the Google set (8 phone screenshots max there, 10 on the App Store).
 * Capture order = display order: the frames after `result` reload the page on `MID_SAVE`.
 * Level names as of the v3 re-authoring: 1 "First Taps", 5 "Around the Wall" (was "Two Roads"),
 * 9 "Stone Walls", 15 "The Citadel", 24 "The Gauntlet", 45 "Three Fronts".
 */
const SHOTS = [
  { name: 'title', capture: 'title',
    en: 'Capture every tower', az: 'Bütün qüllələri tut', ru: 'Захвати все башни', tr: 'Tüm kuleleri ele geçir' },
  { name: 'level-01-tutorial', capture: 'tutorial',
    en: 'Tap, and the stream flows', az: 'Toxun — axın davam edir', ru: 'Нажми — поток пошёл', tr: 'Dokun, akış başlasın' },
  { name: 'level-05-streams', capture: 'streams',
    en: 'Streams keep flowing', az: 'Axınlar dayanmır', ru: 'Потоки не иссякают', tr: 'Akışlar durmaz' },
  { name: 'level-24-gauntlet', capture: 'gauntlet',
    en: 'Mines, rocks, two rivals', az: 'Minalar, qayalar, iki rəqib', ru: 'Мины, валуны, два соперника', tr: 'Mayınlar, kayalar, iki rakip' },
  { name: 'level-09-fortress', capture: 'fortress',
    en: 'Storm the fortress', az: 'Qalanı ələ keçir', ru: 'Штурмуй крепость', tr: 'Kaleyi fethet' },
  { name: 'level-45-three-fronts', capture: 'threeFronts',
    en: 'Three enemies, one crown', az: 'Üç düşmən, bir tac', ru: 'Три врага, одна корона', tr: 'Üç düşman, tek taç' },
  { name: 'result-win', capture: 'result',
    en: 'Three-star every level', az: 'Hər səviyyədə üç ulduz', ru: 'Везде по три звезды', tr: 'Her bölümde üç yıldız' },
  { name: 'weekly-challenge', capture: 'weekly',
    en: 'A new challenge every week', az: 'Hər həftə yeni çağırış', ru: 'Новый вызов каждую неделю', tr: 'Her hafta yeni bir meydan okuma' },
  { name: 'level-15-citadel', capture: 'citadel', appleOnly: true,
    en: 'Silence the guns', az: 'Topları susdur', ru: 'Заглуши пушки', tr: 'Topları sustur' },
  { name: 'shop-upgrades', capture: 'shop', shop: 'upgrades', appleOnly: true,
    en: 'Boost your commander', az: 'Komandirini gücləndir', ru: 'Прокачай командира', tr: 'Komutanını güçlendir' },
];
/** Frames of one set, in order (the Google set drops the App-Store-only extras). */
const shotsFor = (set) => SHOTS.filter((s) => !s.appleOnly || set.exact);

/** Result frame: level and seeds on which the reference player wins with three stars (see `FRAMES.result`). */
const RESULT_LEVEL = { id: 9, seeds: [4, 5, 14], fastUntilMs: 20_000 };
/** Logical hit rects the weekly frame taps: PLAY on the title (src/render/layout.ts `TITLE.play`) and the WEEKLY tab of the challenge card (src/render/menuLayout.ts `LEVEL_MAP.dailyTabWeekly`). */
const TITLE_PLAY = { x: 180, y: 640, w: 360, h: 96 };
const WEEKLY_TAB = { x: 244, y: 118, w: 118, h: 44 };
/** Week the WEEKLY card shows (a Monday UTC key, `__towerclash.setWeekKey`): pinned so the card's level and twist do not change between renders. */
const WEEK_KEY = '2026-09-28';

/** Uncaptioned IAP review frame (Apple): the shop's Crystals tab, written by the first set rendered. */
const IAP_REVIEW = { file: join(STORE, 'iap-review', 'shop-crystals.png'), tab: 'crystals' };

/**
 * Save-v3 seed for the WEEKLY and shop frames (`towerclash.save.v3`, normalised by `loadSave` on
 * reload): a plausible late-campaign player — levels 1–32 cleared (the weekly unlocks once level 32
 * has a star, `WEEKLY_UNLOCK_AFTER_LEVEL`), some gold and crystals earned in play, two Commander
 * tracks already trained so the Upgrades tab shows filled tier pips and "Now / Next" lines, and the
 * week before `WEEK_KEY` won so the card shows a live week streak but not DONE. Nothing here is a
 * purchase: no entitlements, no skins, `purchases: []`.
 */
const MID_SAVE = {
  version: 3,
  gold: 1450,
  crystals: 140,
  stars: Object.fromEntries(Array.from({ length: 32 }, (_, i) => [String(i + 1), (i + 1) % 3 === 0 ? 2 : 3])),
  upgrades: { production: 2, capacity: 1 },
  weekly: { lastWinWeek: '2026-09-21', streak: 2, best: { '2026-09-21': { stars: 2, timeMs: 41_300, target: false } } },
};

/**
 * One entry per store format. `exact` = the output must keep its pixel size (App Store);
 * otherwise the set may be scaled down to meet the size budget (Google Play). `langs` = the
 * in-game languages captured (one raw directory each; `<lang>/NN.png` carries the matching caption).
 * The Apple sets stay English (Azerbaijani is not an App Store locale; RU/TR App Store sets are not
 * in the listing plan).
 */
const SETS = {
  google: {
    id: 'google',
    viewport: { width: 360, height: 640 },
    scale: 3,
    out: { w: 1080, h: 1920 },
    rawDir: (lang) => join(STORE, 'screenshots', lang === 'en' ? 'raw' : `raw-${lang}`),
    outDir: (lang) => join(STORE, 'screenshots', lang),
    langs: ['en', 'az', 'ru', 'tr'],
    exact: false,
  },
  'apple-6.7': {
    id: 'apple-6.7',
    viewport: { width: 430, height: 932 },
    scale: 3,
    out: { w: 1290, h: 2796 },
    rawDir: () => join(STORE, 'screenshots', 'raw-apple-6.7'),
    outDir: (lang) => join(STORE, 'screenshots', 'apple-6.7', lang),
    langs: ['en'],
    exact: true,
  },
  'apple-6.5': {
    id: 'apple-6.5',
    viewport: { width: 428, height: 926 },
    scale: 3,
    out: { w: 1284, h: 2778 },
    rawDir: () => join(STORE, 'screenshots', 'raw-apple-6.5'),
    outDir: (lang) => join(STORE, 'screenshots', 'apple-6.5', lang),
    langs: ['en'],
    exact: true,
  },
};

/** Save key the app boots from (src/ui/save.ts `SAVE_KEY`); `settings.language` is the in-game language. */
const SAVE_KEY = 'towerclash.save.v3';

/**
 * Re-encode steps for exact-size sets, tried in order until the file is under budget (best
 * quality first). `bits` = colour levels kept per channel (8 = untouched, 6 = 64 levels, not
 * visible on a phone; 5 starts to band on the water gradient); `palette` = dithered 256-colour
 * PNG via `sharp` (skipped when `sharp` is unavailable). Softening or resampling the frame is
 * deliberately not on the ladder: it *grows* the file (flat clay fills compress best when crisp).
 */
const APPLE_QUALITY_LADDER = [
  { bits: 8, palette: false },
  { bits: 6, palette: false },
  { bits: 8, palette: true },
  { bits: 6, palette: true },
  { bits: 5, palette: false },
  { bits: 5, palette: true },
  { bits: 4, palette: false },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rawFile = (set, lang, i) => join(set.rawDir(lang), `${String(i + 1).padStart(2, '0')}-${shotsFor(set)[i].name}.png`);
const outFile = (set, lang, i) => join(set.outDir(lang), `${String(i + 1).padStart(2, '0')}.png`);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

/* ---------- preview server ---------- */

/* `startPreview()` and its BUG-49 guards live in store/tools/preview.mjs (tested hermetically by tests/release/renderStoreShotsServer.test.ts). */

/* ---------- game driving ---------- */

/**
 * Installed in every game context (init script): the state conditions `playWhile` polls for,
 * keyed by name so nothing is eval'd in the page. `st` is the live `GameState`.
 */
const FRAME_CONDITIONS = () => {
  // The sim's `capture` events are consumed by the renderer within the frame, so a capture is seen
  // here as a tower whose owner changed since the previous poll (wall clock: the burst is wall-clock too).
  const seen = { level: null, time: Infinity, owners: {}, at: -Infinity };
  const capturedWithin = (st, ms) => {
    if (seen.level !== st.levelId || st.time < seen.time) Object.assign(seen, { level: st.levelId, owners: {}, at: -Infinity });
    seen.time = st.time;
    for (const [id, t] of Object.entries(st.towers)) {
      if (seen.owners[id] !== undefined && seen.owners[id] !== t.owner) seen.at = performance.now();
      seen.owners[id] = t.owner;
    }
    return performance.now() - seen.at <= ms;
  };
  const marching = (st, side, n) => st.units.filter((u) => (side === 'player' ? u.owner === 'player' : u.owner !== 'player')).length >= n;
  window.__storeShotCondition = (st, key) => {
    switch (key) {
      case 'bothStreams': // a player ribbon and an enemy ribbon on their straight lanes at the same moment
        return st.links.some((l) => l.owner === 'player') && st.links.some((l) => l.owner !== 'player');
      case 'marchCapture': // ART-20 / ART-23: soldiers walking on both streams (≥ 4 a side) within ~0.25 s of a tower changing hands (capture burst)
        return window.__storeShotCondition(st, 'bothStreams') && marching(st, 'player', 4) && marching(st, 'enemy', 4) && capturedWithin(st, 250);
      case 'playerToKeep': // the player streams into the fortress
        return st.links.some((l) => l.owner === 'player' && l.to === 'keep');
      case 'fortressUnderFire': // …while the fortress's counter-stream keeps a player tower under fire (swords badge)
        return (
          st.links.some((l) => l.owner === 'player' && l.to === 'keep') &&
          Object.values(st.towers).some((t) => t.owner === 'player' && st.time < t.underFireUntilMs)
        );
      case 'rivalsAndMines': { // level 24: ≥ 12 s in, the player and both enemy colours stream at once, ≥ 3 of the 5 mines still live
        const streaming = new Set(st.links.map((l) => l.owner));
        return st.time >= 12_000 && streaming.has('player') && streaming.has('enemy1') && streaming.has('enemy2') && st.mines.filter((m) => m.charges > 0).length >= 3;
      }
      case 'threeFrontsMine': // level 45: `threeFronts` while its single mine is still live
        return window.__storeShotCondition(st, 'threeFronts') && st.mines.every((m) => m.charges > 0);
      case 'threeFronts': { // level 45: ≥ 12 s in, all three enemies still hold a tower, the player and ≥ 2 enemy colours stream at once
        const holding = new Set(Object.values(st.towers).map((t) => t.owner));
        const streaming = new Set(st.links.map((l) => l.owner));
        const enemiesStreaming = [...streaming].filter((o) => o.startsWith('enemy')).length;
        return st.time >= 12_000 && ['enemy1', 'enemy2', 'enemy3'].every((o) => holding.has(o)) && streaming.has('player') && enemiesStreaming >= 2;
      }
      default:
        throw new Error(`unknown frame condition ${key}`);
    }
  };
};

/**
 * Installed in every game context (init script, runs before the app on every navigation incl. the
 * shop-seed reload): pins `settings.language` in the v3 save so the app boots in `lang`. The rest
 * of the save is left as it is (absent on the first load → a fresh save, so level 1 still shows its
 * tutorial and the wallet starts at 0; the seeded shop save on the reload).
 */
const SEED_LANGUAGE = ({ key, lang }) => {
  let save = {};
  try {
    save = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {};
  } catch {
    save = {};
  }
  if (typeof save !== 'object' || Array.isArray(save)) save = {};
  save.version = 3;
  save.settings = { ...(save.settings ?? {}), language: lang };
  localStorage.setItem(key, JSON.stringify(save));
};

/** Fonts the app waits for at boot (src/main.ts `waitForFonts`): Fredoka, plus Nunito for the Cyrillic UI. */
const awaitFonts = (page, lang) =>
  page.evaluate(async (lang) => {
    const fonts = document.fonts;
    if (!fonts) return;
    await fonts.ready;
    const loads = [fonts.load('700 32px Fredoka'), fonts.load('500 32px Fredoka')];
    if (lang === 'ru') loads.push(fonts.load('700 32px Nunito', 'Пауза'), fonts.load('500 32px Nunito', 'Пауза'));
    await Promise.all(loads).catch(() => undefined);
  }, lang);

/** Throws when the app did not boot in the language the context was seeded with. */
async function assertLanguage(page, lang) {
  const live = await page.evaluate(() => window.__towerclash.getLanguage());
  if (live !== lang) throw new Error(`in-game language is "${live}", expected "${lang}" (save seed not applied)`);
}

async function openGame(browser, set, lang) {
  // Fresh context = fresh localStorage, so level 1 shows its tutorial and coins start at 0.
  const context = await browser.newContext({
    viewport: set.viewport,
    deviceScaleFactor: set.scale,
    isMobile: true,
    hasTouch: true,
  });
  await context.addInitScript(FRAME_CONDITIONS);
  await context.addInitScript(SEED_LANGUAGE, { key: SAVE_KEY, lang });
  const page = await context.newPage();
  await page.goto(URL);
  await page.waitForFunction(() => typeof window.__towerclash?.getScreen === 'function');
  await awaitFonts(page, lang); // Fredoka (and Nunito for RU) must be in before the first frame
  await assertLanguage(page, lang);
  await page.waitForTimeout(600); // let the title demo animate in
  return page;
}

const screen = (page) => page.evaluate(() => window.__towerclash.getScreen());
const simTime = (page) => page.evaluate(() => window.__towerclash.getState()?.time ?? -1);

/** Start `id`, let the reference player fight at ×10 until sim time ≥ `untilMs`, then freeze at ×1. */
async function playUntil(page, id, untilMs) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.evaluate((lv) => {
      window.__towerclash.setSpeed(1);
      window.__towerclash.loadLevel(lv);
      window.__towerclash.setSpeed(10);
      window.__towerclash.autoplay();
    }, id);
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if ((await screen(page)) !== 'play') break;
      if ((await simTime(page)) >= untilMs) break;
      await sleep(100);
    }
    if ((await screen(page)) === 'play') {
      await page.evaluate(() => window.__towerclash.setSpeed(1)); // no "×10" tag in the HUD
      await page.waitForTimeout(80);
      return;
    }
    untilMs = Math.floor(untilMs / 2); // the bot already won — retry with an earlier frame
  }
  throw new Error(`level ${id}: could not capture a mid-battle frame`);
}

/**
 * Win `id` with the reference player at three stars, trying `seeds` in order (the game loop is a
 * fixed-step accumulator, so a seed reproduces the headless `playtest` result). The result screen
 * freezes the HUD as it was at the moment of victory, so the last seconds run at ×1 (no "×10" tag)
 * after a fast-forward to `fastUntilMs`.
 */
async function playToResult(page, id, seeds, fastUntilMs) {
  let result = null;
  for (const seed of seeds) {
    await page.evaluate(({ lv, sd }) => {
      window.__towerclash.setSpeed(1);
      window.__towerclash.loadLevel(lv, sd);
      window.__towerclash.setSpeed(10);
      window.__towerclash.autoplay();
    }, { lv: id, sd: seed });
    let deadline = Date.now() + 60_000;
    while (Date.now() < deadline && (await screen(page)) === 'play' && (await simTime(page)) < fastUntilMs) await sleep(100);
    await page.evaluate(() => window.__towerclash.setSpeed(1));
    // Generous: the 1290×2796 Apple canvas at ×1 runs well below real time when the machine is busy
    // (e.g. e2e suites in parallel), and the sim advances per rendered frame.
    deadline = Date.now() + 240_000;
    while (Date.now() < deadline && (await screen(page)) !== 'result') await sleep(150);
    result = await page.evaluate(() => window.__towerclash.getResult());
    if (result?.outcome === 'won' && result.stars === 3) break;
    console.log(`level ${id} seed ${seed}: bot got ${JSON.stringify(result)}, trying the next seed`);
  }
  if (result?.outcome !== 'won' || result.stars !== 3) throw new Error(`level ${id}: expected a 3-star win, got ${JSON.stringify(result)}`);
  await page.waitForTimeout(1800); // stars pop in one by one; capture particles fade
  return result;
}

/**
 * Start `id` with a fixed seed (optionally under the reference player) at ×`speed` and poll the
 * in-page condition `cond` (see `FRAME_CONDITIONS`) every 50 ms until it holds or sim time passes
 * `maxMs`; then freeze at ×1 (no "×10" tag in the HUD). Returns whether the condition still holds
 * after the freeze, so the frame really shows what it waited for.
 */
async function playWhile(page, id, cond, { seed = 1, autoplay = true, speed = 10, maxMs = 90_000, polling = 50 } = {}) {
  await page.evaluate(
    ({ lv, sd, sp, ap }) => {
      window.__towerclash.setSpeed(1);
      window.__towerclash.loadLevel(lv, sd);
      window.__towerclash.setSpeed(sp);
      if (ap) window.__towerclash.autoplay();
    },
    { lv: id, sd: seed, sp: speed, ap: autoplay },
  );
  await page.waitForFunction((lv) => window.__towerclash.getScreen() === 'play' && window.__towerclash.getState()?.levelId === lv, id);
  await page
    .waitForFunction(
      ({ key, limit }) => {
        const d = window.__towerclash;
        const st = d.getState();
        if (d.getScreen() !== 'play' || !st) return true; // level ended: stop waiting
        if (st.time >= limit) return true;
        return window.__storeShotCondition(st, key);
      },
      { key: cond, limit: maxMs },
      { polling, timeout: 120_000 },
    )
    .catch(() => undefined);
  if ((await screen(page)) !== 'play') return false;
  await page.evaluate(() => window.__towerclash.setSpeed(1));
  await page.waitForTimeout(60);
  return page.evaluate((key) => window.__storeShotCondition(window.__towerclash.getState(), key), cond);
}

/**
 * Tap a layout (720×1280) point of the current screen (same path as the e2e suite: `layoutToClient` +
 * a mouse click). `layoutToClient`, not `toClient`: since FE-11 / FE-12 the menus' headers and the
 * title's groups follow the safe edges of a tall phone, so on the Apple viewports (430×932, 428×926)
 * the WEEKLY tab is not where the plain letterbox mapping puts it (identity on 9:16). The retired
 * `upgrade` (level 4 → L2) and `limitHint` (level 5 "L2 needed for 2 streams") routines that tapped
 * level 5's towers are in git history (`16d720b`) should a re-cut want them back.
 */
async function tapAt(page, p) {
  const c = await page.evaluate(([x, y]) => window.__towerclash.layoutToClient(x, y), [p.x, p.y]);
  await page.mouse.click(c.x, c.y);
}

/**
 * Run `fn` up to `attempts` times with seeds 1, 2, 3…; the frame routines use it for timing-dependent
 * captures. Returns whether a seed produced the frame; throws instead when `required` (the default).
 */
async function withSeeds(label, attempts, fn, { required = true } = {}) {
  for (let seed = 1; seed <= attempts; seed++) {
    if (await fn(seed)) return true;
    console.log(`${label}: seed ${seed} did not produce the frame, retrying`);
  }
  if (required) throw new Error(`${label}: could not capture the frame in ${attempts} attempts`);
  console.log(`${label}: not captured in ${attempts} attempts, falling back`);
  return false;
}

/** One routine per `SHOTS[].capture`; each leaves the page on the frame to shoot. */
const FRAMES = {
  title: async () => {}, // fresh context: the title demo is already animating

  // level 1 on a fresh save: tutorial ring + "Tap your tower" bubble. Since AUD-B11 (build 25) the lesson
  // card holds the sim at t = 0 until the first input and the bubble only appears once the card has faded
  // (250 ms), so the card is dismissed the way the first tap does (`startMatch`, PUB-37) and the frame is the
  // bubble with the card gone; the sim then runs ~1 s, the home tower is still unselected.
  tutorial: async (page) => {
    await page.evaluate(() => window.__towerclash.loadLevel(1));
    await page.waitForTimeout(700);
    await page.evaluate(() => window.__towerclash.startMatch());
    await page
      .waitForFunction(() => window.__towerclash.getTutorialHint() !== null, null, { timeout: 5000 })
      .catch(() => undefined);
    await page.waitForTimeout(500); // bubble fully in, ring pulse running
    const hint = await page.evaluate(() => window.__towerclash.getTutorialHint());
    if (!hint) throw new Error('level 1: tutorial hint not visible on a fresh save');
  },

  // level 5 "Around the Wall": a blue player ribbon and a coral enemy ribbon on straight lanes at the
  // same moment, either side of the stone wall that splits the map (no roads under them — rules v3).
  // Preferred take (ART-19 re-cut 2026-10-13, after ART-20 / ART-23): ≥ 4 walking soldiers on each side and a capture
  // burst (flash ring + clay chips) on screen, polled every frame at ×2; else the plain two-stream frame.
  streams: async (page) => {
    const hit = await withSeeds('level 5 march + capture', 8, (seed) =>
      playWhile(page, 5, 'marchCapture', { seed, speed: 2, maxMs: 60_000, polling: 'raf' }), { required: false });
    if (!hit) await withSeeds('level 5 streams', 4, (seed) => playWhile(page, 5, 'bothStreams', { seed, speed: 4, maxMs: 60_000 }));
  },

  // level 24 "The Gauntlet" (band-3 finale, sand biome): two enemy colours (red / green barracks at the
  // top), five point mines on the lanes, two boulders beside the artillery post. Taken ≥ 12 s in so the
  // player's and both enemies' ribbons are on the map at once and at least three mines are still live
  // (lamp + charge chip), polled at ×4 like the fortress frame.
  gauntlet: (page) =>
    withSeeds('level 24 rivals and mines', 6, (seed) => playWhile(page, 24, 'rivalsAndMines', { seed, speed: 4, maxMs: 80_000 })),

  // level 45 "Three Fronts" (band 5, twilight highlands): three enemies (red / yellow / green), the two
  // angled wall segments in front of the fortress leave a gap in the middle, one mine between the guns
  // and the yellow keep. Preferred take: that mine still live; otherwise the plain three-fronts moment.
  threeFronts: async (page) => {
    const opts = (seed) => ({ seed, speed: 4, maxMs: 80_000 });
    const hit = await withSeeds('level 45 three fronts + mine', 6, (seed) => playWhile(page, 45, 'threeFrontsMine', opts(seed)), { required: false });
    if (!hit) await withSeeds('level 45 three fronts', 6, (seed) => playWhile(page, 45, 'threeFronts', opts(seed)));
  },

  // level 9 "Stone Walls": mid-battle with the player streaming into the fortress ("keep") past the
  // stone wall on the west (v3 obstacle, the lane runs through the gap at its east end). Preferred
  // take: at the same moment the keep's counter-stream has a player tower (mid) under fire, so the
  // frame also shows the under-fire badge (enemy-coloured pill with the crossed-swords pip; the sim
  // holds it for UNDER_FIRE_MS = 1.5 s after every landing). Polled at ×4 so the 50 ms poll sees the
  // overlap; when no seed lines the two up, the plain "streaming into the keep" frame is taken.
  fortress: async (page) => {
    const opts = (seed) => ({ seed, speed: 4, maxMs: 70_000 });
    const hit = await withSeeds('level 9 fortress under fire', 4, (seed) => playWhile(page, 9, 'fortressUnderFire', opts(seed)), { required: false });
    if (!hit) await withSeeds('level 9 fortress', 4, (seed) => playWhile(page, 9, 'playerToKeep', opts(seed)));
  },

  // level 15 "The Citadel" (App Store extra): artillery mid-battle; the two wall segments at y = 400
  // leave a gap in the middle — the "wall gap" frame the listing asks for (STORE_LISTING.md §1.3)
  citadel: async (page) => {
    await playUntil(page, 15, 30_000);
  },

  // the reference player wins level 9 "Stone Walls" with 3 stars: result card, three gold stars.
  // Rules v3 moved level 1's clock under the bot (it wins "First Taps" at ≈ 32–35 s against a 30 s
  // 3★ clock — star3 is 0.9 × its median by design), so the frame uses the earliest level where the
  // bot 3-stars on a known seed: since the build-6 re-lay of the tutorial band (BUG-13 / LV-15,
  // 2026-09-24) levels 1–8 are 2★ on every seed 1–20 for the bot (level 8 too — the former seeds
  // 14 / 5 / 11 / 18 now win at ~52 s), so it is level 9, seeds 4 / 5 / 14, which win at 24.4–24.9 s
  // (`npm run playtest -- --level 9 --seed S`, 2026-09-25). The fresh save still shows the
  // "First victory" achievement toast and the first coins, as the level 1 frame did.
  result: async (page, ctx) => {
    ctx.result = await playToResult(page, RESULT_LEVEL.id, RESULT_LEVEL.seeds, RESULT_LEVEL.fastUntilMs);
  },

  // the WEEKLY tab of the challenge card on the level map, on the seeded late-campaign save (reload →
  // title → PLAY → level map → tap the WEEKLY tab): the card shows the pinned week's level · twist,
  // "+100 gold · +20 crystals at 3★", the countdown to Monday and the week-streak pill, over the map
  // with 32 starred nodes. Driven through the real hit rects (the tab is module state in levelSelect.ts).
  weekly: async (page, ctx) => {
    await ensureMidSave(page, ctx);
    await page.evaluate((wk) => window.__towerclash.setWeekKey(wk), WEEK_KEY);
    await page.waitForFunction(() => window.__towerclash.getScreen() === 'title');
    await tapAt(page, centre(TITLE_PLAY));
    await page.waitForFunction(() => window.__towerclash.getScreen() === 'levelSelect');
    await page.waitForTimeout(500); // map settled on the current level
    await tapAt(page, centre(WEEKLY_TAB));
    await page.waitForFunction(() => window.__towerclash.weekly.tab() === 'weekly', null, { polling: 'raf', timeout: 5000 });
    const w = await page.evaluate(() => {
      const g = window.__towerclash.weekly.get();
      return { weekKey: g.challenge.weekKey, levelId: g.challenge.levelId, twist: g.challenge.twist.id, unlocked: g.unlocked, done: g.done, streak: g.streak };
    });
    if (w.weekKey !== WEEK_KEY || !w.unlocked || w.done) throw new Error(`weekly card not in the expected state: ${JSON.stringify(w)}`);
    console.log(`weekly card: week ${w.weekKey}, level ${w.levelId}, twist ${w.twist}, streak ${w.streak}`);
    await page.waitForTimeout(500); // pressed state released, card idle
  },

  // shop on the seeded save (the shop is a full screen, so nothing from the level map overlays it)
  // SHOT-27: 1.0.0 has no purchases, so the phone hides the Crystals and Bundles tabs; `?store=off` shows
  // the same shop. The purchase version drops this again.
  shop: async (page, ctx, shot) => {
    await ensureMidSave(page, ctx);
    await reopen(page, `${URL}${URL.includes('?') ? '&' : '?'}store=off`, ctx.lang);
    await openShop(page, shot.shop);
  },
};

/** Seed `MID_SAVE` once per context (the frames after `result`; the reload boots on the title). */
async function ensureMidSave(page, ctx) {
  if (ctx.seeded) return;
  await seedMidSave(page, ctx.lang);
  ctx.seeded = true;
}

/** Centre of a logical rect. */
const centre = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Raw frames of `set` with the game in `lang` (one fresh context per language). */
async function captureRaw(browser, set, lang) {
  mkdirSync(set.rawDir(lang), { recursive: true });
  const page = await openGame(browser, set, lang);
  const out = (i) => rawFile(set, lang, i);
  const shots = shotsFor(set);
  const ctx = { result: null, seeded: false, lang };
  const tag = `${set.id}/${lang}`;

  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i];
    const frame = FRAMES[shot.capture];
    if (!frame) throw new Error(`no capture routine "${shot.capture}" for frame ${shot.name}`);
    await frame(page, ctx, shot);
    await page.screenshot({ path: out(i) });
    console.log(`[${tag}] ${String(i + 1).padStart(2, '0')}-${shot.name}`);
  }
  const result = ctx.result;
  if (set.id === IAP_REVIEW_SET && lang === 'en') {
    await reopen(page, URL, lang); // the store is back on: this frame is the Crystals tab
    await openShop(page, IAP_REVIEW.tab);
    mkdirSync(dirname(IAP_REVIEW.file), { recursive: true });
    await page.screenshot({ path: IAP_REVIEW.file });
    const buf = recompressPng(readFileSync(IAP_REVIEW.file));
    const [w, h] = pngSize(buf);
    if (w < 640 || h < 920) throw new Error(`${IAP_REVIEW.file} is ${w}×${h}, App Store Connect needs ≥ 640×920`);
    if (buf.length > MAX_BYTES) throw new Error(`${IAP_REVIEW.file} is ${kb(buf.length)} (> 600 KB)`);
    writeFileSync(IAP_REVIEW.file, buf);
    console.log(`[${tag}] IAP review frame ${w}×${h} ${kb(buf.length)} → ${IAP_REVIEW.file}`);
  }

  // every raw frame must be exactly viewport × scale; store it losslessly re-encoded
  for (let i = 0; i < shots.length; i++) {
    const buf = recompressPng(readFileSync(out(i)));
    const [w, h] = pngSize(buf);
    if (w !== set.out.w || h !== set.out.h) throw new Error(`${out(i)} is ${w}×${h}, expected ${set.out.w}×${set.out.h}`);
    writeFileSync(out(i), buf);
  }
  console.log(`[${tag}] raw frames written (level ${RESULT_LEVEL.id} result: ${result.stars} stars, ${result.coinsEarned} coins)`);
  await page.context().close();
}

/**
 * Write `MID_SAVE` under the v3 key and reload so the app boots on it (the wallet header and the
 * level map read the live save). The init script re-applies the context's language on the reload.
 */
async function seedMidSave(page, lang) {
  await page.evaluate(({ key, save }) => localStorage.setItem(key, JSON.stringify(save)), { key: SAVE_KEY, save: MID_SAVE });
  await page.reload();
  await page.waitForFunction(() => typeof window.__towerclash?.getScreen === 'function');
  await awaitFonts(page, lang);
  await assertLanguage(page, lang);
  const live = await page.evaluate(() => {
    const s = window.__towerclash.economy.getSave();
    return { gold: s.gold, crystals: s.crystals, production: s.upgrades.production ?? 0 };
  });
  if (live.gold !== MID_SAVE.gold || live.crystals !== MID_SAVE.crystals || live.production !== MID_SAVE.upgrades.production) {
    throw new Error(`save seed not applied: live save is ${JSON.stringify(live)}`);
  }
}

/** Load `url` in the same context (the save stays) and wait for the game to boot. */
async function reopen(page, url, lang) {
  await page.goto(url);
  await page.waitForFunction(() => window.__towerclash?.getScreen() === 'title');
  await awaitFonts(page, lang);
}

/** Open the shop on `tab` from the current screen and let the cards / price strings settle. */
async function openShop(page, tab) {
  await page.evaluate((t) => window.__towerclash.openShop(t), tab);
  await page.waitForFunction(() => window.__towerclash.getScreen() === 'shop');
  await page.waitForTimeout(700); // fake-store getProducts() resolves, particles/toasts idle
}

/* ---------- caption pass (canvas) ---------- */

const CANVAS_PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff"><canvas id="c"></canvas>`;

/**
 * Draws `pngBase64` under a caption band and returns the composed PNG as base64.
 * `scale` shrinks the whole output (Google); `bits` < 8 posterises the final pixels at the same
 * pixel size (Apple).
 */
const composeInPage = async ({ png, caption, w, h, scale, bits = 8 }) => {
  const c = document.getElementById('c');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const ctx = c.getContext('2d');
  ctx.scale(scale, scale);
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const k = w / 1080; // caption geometry was designed at 1080 wide

  // water backdrop (game palette) with soft wave lines
  ctx.fillStyle = '#5ec1e6';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 6 * k;
  for (let y = 40 * k; y < h; y += 120 * k) {
    ctx.beginPath();
    for (let x = -40; x <= w + 40; x += 20) ctx.lineTo(x, y + Math.sin((x + y) / (60 * k)) * 10 * k);
    ctx.stroke();
  }

  // caption band
  const bandH = 300 * k;
  const bandY = 40 * k;
  let px = 84 * k;
  ctx.font = `900 ${px}px ${FONT}`;
  while (ctx.measureText(caption).width > w - 120 * k && px > 40 * k) ctx.font = `900 ${(px -= 2)}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = px * 0.22;
  ctx.strokeStyle = '#1e2a44';
  ctx.strokeText(caption, w / 2, bandY + bandH / 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(caption, w / 2, bandY + bandH / 2);

  // the frame, scaled to fit below the band with a rounded mask and a shadow
  const img = new Image();
  img.src = `data:image/png;base64,${png}`;
  await img.decode();
  const top = bandY + bandH + 10 * k;
  const availH = h - top - 30 * k;
  const s = Math.min(availH / img.height, (w - 80 * k) / img.width);
  const dw = img.width * s;
  const dh = img.height * s;
  const dx = (w - dw) / 2;
  const dy = top;
  const r = 40 * k;
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(dx + r, dy);
    ctx.arcTo(dx + dw, dy, dx + dw, dy + dh, r);
    ctx.arcTo(dx + dw, dy + dh, dx, dy + dh, r);
    ctx.arcTo(dx, dy + dh, dx, dy, r);
    ctx.arcTo(dx, dy, dx + dw, dy, r);
    ctx.closePath();
  };
  ctx.save();
  ctx.shadowColor = 'rgba(20,40,70,0.35)';
  ctx.shadowBlur = 40 * k;
  ctx.shadowOffsetY = 14 * k;
  ctx.fillStyle = '#1e2a44';
  path();
  ctx.fill();
  ctx.restore();
  ctx.save();
  path();
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();
  ctx.lineWidth = 6 * k;
  ctx.strokeStyle = '#ffffff';
  path();
  ctx.stroke();

  if (bits < 8) {
    // keep the top `bits` of every channel (rounded, so mid-tones do not darken)
    const id = ctx.getImageData(0, 0, c.width, c.height);
    const d = id.data;
    const step = 1 << (8 - bits);
    const max = 255 - (step - 1);
    for (let i = 0; i < d.length; i += 4) {
      for (let ch = 0; ch < 3; ch++) {
        const v = Math.round(d[i + ch] / step) * step;
        d[i + ch] = v > max ? max : v;
      }
    }
    ctx.putImageData(id, 0, 0);
  }

  return c.toDataURL('image/png').split(',')[1];
};

/** Dithered 256-colour palette PNG at the same size (only when `sharp` is available). */
async function toPalette(buf) {
  if (!sharp) return null;
  return sharp(buf).png({ palette: true, colours: 256, dither: 1.0, compressionLevel: 9, effort: 10 }).toBuffer();
}

/** Google set: colour levels tried per over-budget file at the current scale (8 = untouched) before the set is scaled down. */
const GOOGLE_POSTERISE_BITS = [8, 6];

/** Google set: whole-image scale steps until every file fits (any 9:16 size ≥ 320 px is accepted). */
async function composeScaled(page, set) {
  const sizes = [];
  for (let scale = 1; scale >= 0.5; scale -= 0.125) {
    sizes.length = 0;
    const shots = shotsFor(set);
    for (let i = 0; i < shots.length; i++) {
      for (const lang of set.langs) {
        const raw = readFileSync(rawFile(set, lang, i)).toString('base64');
        const file = outFile(set, lang, i);
        let buf;
        for (const bits of GOOGLE_POSTERISE_BITS) {
          const b64 = await page.evaluate(composeInPage, { png: raw, caption: shots[i][lang], w: set.out.w, h: set.out.h, scale, bits });
          buf = recompressPng(Buffer.from(b64, 'base64'));
          if (buf.length <= MAX_BYTES) break;
          console.log(`[${set.id}] ${lang}/${String(i + 1).padStart(2, '0')}.png ${kb(buf.length)} at bits ${bits}, scale ${scale} > 600 KB, reducing`);
        }
        writeFileSync(file, buf);
        sizes.push([file, statSync(file).size]);
      }
    }
    const largest = Math.max(...sizes.map(([, s]) => s));
    if (largest <= MAX_BYTES) {
      console.log(`[${set.id}] captioned shots at ${set.out.w * scale}×${set.out.h * scale}, largest ${kb(largest)}`);
      return;
    }
    console.log(`[${set.id}] scale ${scale}: largest ${kb(largest)} > 600 KB, shrinking`);
  }
  throw new Error(`[${set.id}] could not get captioned screenshots under 600 KB`);
}

/** Apple sets: exact pixel size; per file, step down the quality ladder until it fits. */
async function composeExact(page, set) {
  const shots = shotsFor(set);
  for (let i = 0; i < shots.length; i++) {
    for (const lang of set.langs) {
      const raw = readFileSync(rawFile(set, lang, i)).toString('base64');
      const file = outFile(set, lang, i);
      let done = false;
      const composed = new Map(); // bits → canvas PNG, so palette steps reuse the same pixels
      for (const q of APPLE_QUALITY_LADDER) {
        if (q.palette && !sharp) continue;
        if (!composed.has(q.bits)) {
          const b64 = await page.evaluate(composeInPage, { png: raw, caption: shots[i][lang], w: set.out.w, h: set.out.h, scale: 1, bits: q.bits });
          composed.set(q.bits, Buffer.from(b64, 'base64'));
        }
        const buf = q.palette ? await toPalette(composed.get(q.bits)) : recompressPng(composed.get(q.bits));
        const [w, h] = pngSize(buf);
        if (w !== set.out.w || h !== set.out.h) throw new Error(`${file}: composed ${w}×${h}, expected ${set.out.w}×${set.out.h}`);
        const label = `bits ${q.bits}${q.palette ? ', 256-colour palette' : ''}`;
        if (buf.length <= MAX_BYTES) {
          writeFileSync(file, buf);
          console.log(`[${set.id}] ${lang}/${String(i + 1).padStart(2, '0')}.png ${w}×${h} ${kb(buf.length)} (${label})`);
          done = true;
          break;
        }
        console.log(`[${set.id}] ${lang}/${String(i + 1).padStart(2, '0')}.png ${kb(buf.length)} at ${label} > 600 KB, reducing`);
      }
      if (!done) throw new Error(`[${set.id}] ${file}: could not get under 600 KB at exact size`);
    }
  }
}

async function composeAll(browser, set) {
  const page = await browser.newPage({ viewport: { width: set.out.w, height: set.out.h } });
  await page.setContent(CANVAS_PAGE);
  for (const lang of set.langs) mkdirSync(set.outDir(lang), { recursive: true });
  try {
    if (set.exact) await composeExact(page, set);
    else await composeScaled(page, set);
  } finally {
    await page.close();
  }
}

/* ---------- feature graphic 1024×500 ---------- */

/**
 * ART-19: the feature graphic is drawn by src/render/featureGraphic.ts (the app icon's "Sunburst"
 * field and clay hero tower, the game's own soldiers / badges / wordmark), bundled with esbuild for
 * the page like scripts/renderIcons.ts does with appIcon.ts. It needs no game build and no preview
 * server: the page is a fake origin that only serves the bundled Fredoka faces from public/fonts.
 */
const FEATURE_ORIGIN = 'http://tower-clash.feature';
const FEATURE_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Fredoka'; font-weight: 700; src: url('/fonts/fredoka-700-latin.woff2') format('woff2'); }
@font-face { font-family: 'Fredoka'; font-weight: 500; src: url('/fonts/fredoka-500-latin.woff2') format('woff2'); }
</style></head><body style="margin:0"></body></html>`;
/** Google Play: 1024×500, 24-bit PNG or JPEG, no alpha, at most 1 MB (we keep it under MAX_BYTES). */
const FEATURE_W = 1024;
const FEATURE_H = 500;

async function featureGraphic(browser) {
  const { build } = await import('esbuild');
  const bundle = await build({
    entryPoints: [join(ROOT, 'src/render/featureGraphic.ts')],
    bundle: true,
    format: 'iife',
    globalName: 'TCFeature',
    target: 'es2022',
    write: false,
    logLevel: 'error',
  });
  const page = await browser.newPage({ viewport: { width: FEATURE_W, height: FEATURE_H } });
  await page.route(`${FEATURE_ORIGIN}/**`, (route) => {
    const path = new globalThis.URL(route.request().url()).pathname;
    if (path.startsWith('/fonts/')) return route.fulfill({ contentType: 'font/woff2', body: readFileSync(join(ROOT, 'public', path)) });
    return route.fulfill({ contentType: 'text/html', body: FEATURE_PAGE });
  });
  await page.goto(`${FEATURE_ORIGIN}/`);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const variants = await page.evaluate(() => [window.TCFeature.DEFAULT_FEATURE, window.TCFeature.FEATURE_VARIANTS]);
  const variant = FEATURE_VARIANT ?? variants[0];
  if (!variants[1].includes(variant)) throw new Error(`unknown feature variant ${variant} (${variants[1].join(', ')})`);
  const b64 = await page.evaluate(async (v) => {
    await document.fonts.load('700 100px Fredoka');
    if (!document.fonts.check('700 100px Fredoka')) throw new Error('Fredoka 700 did not load');
    const c = document.createElement('canvas');
    c.width = window.TCFeature.FEATURE_W;
    c.height = window.TCFeature.FEATURE_H;
    window.TCFeature.drawFeatureGraphic(c.getContext('2d'), { variant: v });
    return c.toDataURL('image/png').split(',')[1];
  }, variant);
  await page.close();
  const png = recompressPng(Buffer.from(b64, 'base64'));
  // Play rejects an alpha channel: the canvas is opaque, so the re-encoder must have dropped it
  const [w, h] = pngSize(png);
  if (w !== FEATURE_W || h !== FEATURE_H) throw new Error(`feature graphic is ${w}×${h}, not ${FEATURE_W}×${FEATURE_H}`);
  if (png[25] !== 2) throw new Error(`feature graphic PNG colour type ${png[25]} (want 2 = RGB, no alpha)`);
  if (png.length > MAX_BYTES) throw new Error(`feature graphic is ${png.length} bytes (> 600 KB)`);
  const file = join(STORE, 'feature-graphic.png');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, png);
  console.log(`feature graphic "${variant}" written to ${file} (${w}×${h} RGB, ${kb(png.length)})`);
}

/* ---------- main ---------- */

if (FEATURE_ONLY) {
  const browser = await chromium.launch(existsSync(HEADLESS_SHELL) ? { executablePath: HEADLESS_SHELL } : {});
  try {
    await featureGraphic(browser);
  } finally {
    await browser.close();
  }
  process.exit(0);
}

/** Our own preview server (never a foreign one, BUG-49); `null` with `--compose-only`. */
let server = null;
if (!COMPOSE_ONLY) {
  try {
    const dist = resolveDist({ root: ROOT, distArg: DIST_ARG, envDist: process.env.PW_DIST });
    server = await startPreview({ root: ROOT, dist, port: PORT });
    console.log(`vite preview of ${dist} on ${URL} (pid ${server.child.pid}, index.html verified)`);
  } catch (e) {
    if (!(e instanceof PreviewError)) throw e;
    console.error(`renderStoreShots: ${e.message}`);
    process.exit(1);
  }
}
let finished = false;
const cleanup = () => {
  finished = true;
  server?.killSync();
};
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));
// a preview that dies mid-run must not leave the port to whatever starts on it next (the PUB-24 Apple pass)
server?.child.once('exit', (code, signal) => {
  if (finished) return;
  console.error(`renderStoreShots: our vite preview on port ${PORT} exited mid-run (${signal ?? `code ${code}`}) — stopping:\n${server.output().slice(-2000)}`);
  process.exit(1);
});

try {
  const browser = await chromium.launch(existsSync(HEADLESS_SHELL) ? { executablePath: HEADLESS_SHELL } : {});
  try {
    const sets = [];
    if (DO_GOOGLE) sets.push(SETS.google);
    if (DO_APPLE) sets.push(SETS['apple-6.7'], SETS['apple-6.5']);
    for (const set of sets) {
      if (!COMPOSE_ONLY) for (const lang of set.langs) await captureRaw(browser, set, lang);
      await composeAll(browser, set);
    }
    if (DO_GOOGLE && !NO_FEATURE && !COMPOSE_ONLY) await featureGraphic(browser);
  } finally {
    await browser.close();
  }
} finally {
  cleanup();
}
