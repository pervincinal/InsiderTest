import type { GameState, LevelDef } from './sim/types';
import { LEVEL_META, getLoadedLevel, levelChunkKey, levelIndex, loadLevel } from './levels/index';
import { chunkFailures, loadChunk, loadWithRetry, recoverChunk } from './lazyChunk';
import type { Palette } from './render/palette';
import { settingsPalette } from './render/palette';
import { setSpritePalette } from './render/spriteCache';
import type { View } from './render/view';
import { createView, insetProbe, refreshSafeInsets, resize } from './render/view';
import { blankLayer, createLayers } from './render/layers';
import { setRussianFaces } from './render/fonts';
import { setTextScale } from './render/widgets';
import { preloadCosmetics, warmCosmetics } from './render/cosmetics';
import { warmHudOverlays } from './render/hud';
import { equippedSkin } from './economy/entitlements';
import { attachPointer } from './input/pointer';
import type { PointerPoint } from './input/pointer';
import type { SaveData, SaveLoadIssue } from './ui/save';
import type { SaveNoticeRecord } from './render/saveNotice';
import { currentLevelIndex, isSaveFailing, isSaveReadOnly, loadSave, saveLoadIssue, writeSave, writeSaveAtBoot } from './ui/save';
import type { App, NativeInfoOverride, QueuedToast, Screen, StartOptions } from './ui/screens';
import { TitleScreen, beginMapFrame, endMapFrame, handOverToasts } from './ui/screens';
import { PlayScreen } from './ui/play';
import { AI_CHUNK, aiLoaded, loadAi } from './ui/ai';
import { preloadTutorialSteps } from './ui/tutorialChunk';
import { warmResultChunk } from './ui/resultChunk';
import { preloadCamera } from './render/camera';
import { preloadTutorialBubble } from './render/tutorialDraw';
import { applyMotionPref } from './ui/motion';
import type { Language } from './ui/i18n';
import { ENGLISH_MENUS_CHUNK, browserLanguages, detectLanguage, loadEnglishMenus, onLanguageChange, setLanguage, t } from './ui/i18n';
import { drawSpinner } from './render/economyWidgets';
import { initAudio, setAudioBackground, toggleMuted, unlockAudio } from './audio/index';
import { initNative, isNative, startSaveMirror } from './native/index';
import type { ShopTab } from './render/menuLayout';
import type { AdSession } from './economy/adsFlow';
import { createAdSession } from './economy/adsFlow';
import { getAds } from './economy/ads';
import type { FakeStoreOptions } from './economy/providers/fakeStore';
import type { GrantResult } from './economy/purchases';
import type { DailyChallenge, WeeklyChallenge } from './daily/challenge';
import { dayKeyOf, weekKeyOf } from './daily/core'; // not ./daily/challenge: the generator stays in the lazy chunks (PERF-11)
import type { PerfOverlay, PerfOverlayStats } from './ui/perfOverlay';

/**
 * The level map, shop, achievements and settings screens (and the menu drawing they need) are a
 * separate chunk (PERF-1): `import()` on demand, preloaded once the first frame is on screen.
 * Only types cross this boundary statically — see scripts/checkBundle.mjs.
 */
type LazyScreens = typeof import('./ui/lazyScreens');
const LAZY_SCREENS_KEY = 'lazyScreens';
/**
 * Longest a level start waits for the equipped cosmetic chunks (PERF-5). They are small and usually
 * warm (idle preload / shop), so the wait is normally nil; on a stalled connection the level starts
 * with the default look and the skins land later, as before.
 */
const COSMETIC_WAIT_MS = 2000;

/** `p`, or undefined once `ms` have passed — whichever comes first. */
function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return Promise.race([p, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms))]);
}

/** Test/debug surface for Playwright. */
export interface TowerClashDebug {
  getState(): GameState | null;
  getScreen(): Screen['name'];
  /**
   * FEEL-1-6: false while the title ↔ menu slide runs (≈ 120 ms after the screen changed; input is not
   * delivered meanwhile), true otherwise. Specs that tap or press right after a screen change poll it.
   */
  transitionDone(): boolean;
  /**
   * Start a level; `seed` (optional) makes the run reproducible for tests. Resolves true once the
   * play screen is up (the level chunk may have to download first — PERF-2), false for an unknown
   * id or when another navigation won meanwhile. `autoplay()`, `setSpeed()` and `economy.autoLose()`
   * may be called right after it without awaiting: they apply to the level being started.
   */
  loadLevel(id: number, seed?: number): Promise<boolean>;
  /** Hand the running (or starting) level to the reference player; false when no level is up. Starts a held match (AUD-B11). */
  autoplay(): boolean;
  /**
   * AUD-B11: end the lesson card's hold of the running (or starting) level as a first input would —
   * the sim runs from the next frame. For specs and capture scripts that need sim time without a tap
   * or a bot; the player's path stays strict (only an input on the map or the card starts it). False
   * when no level is up.
   */
  startMatch(): boolean;
  setSpeed(n: number): void;
  getSpeed(): number;
  /**
   * Client px of a logical point. On the play screen (not paused) a point of the map's band
   * (HUD.mapTop..HUD.mapBottom) is a map point and goes through the tilted camera (ART-21,
   * `PlayScreen.fromLayout`), so towers / lanes land where they are drawn; anything else is the plain
   * letterbox mapping.
   */
  toClient(x: number, y: number): { x: number; y: number };
  /**
   * Client px of a point on a play-HUD rect (layout.ts `HUD` / `BOOSTERS`, layout coordinates): the
   * bands are anchored to the screen's safe-area edges (BUG-34), so on a screen taller than 9:16 they
   * are not where `toClient` puts the layout rect. Identical to `toClient` off the bands.
   */
  hudToClient(x: number, y: number): { x: number; y: number };
  /**
   * Client px of a layout point of the current screen (FE-11): the menus anchor their header (and
   * bottom chrome) to the safe-area edges of a tall screen, so their 9:16 rects (menuLayout.ts) are
   * drawn elsewhere; each screen maps them (`Screen.fromLayout`). FE-12: the title's groups follow its
   * island to the safe edges the same way (TITLE in layout.ts; PLAY / settings / SHOP stay put). The
   * identity on screens without bands (result card, pause card); the play world's map points go
   * through the tilted camera like `toClient` (ART-21).
   */
  layoutToClient(x: number, y: number): { x: number; y: number };
  /** Inverse of `layoutToClient` before the client step: logical (720×1280 space) point → the current screen's layout point. */
  logicalToLayout(x: number, y: number): { x: number; y: number };
  /** The menus' / play HUD's safe-edge offsets in logical px (`hudAnchors`): top ≤ 0, bottom ≥ 0; both 0 on 9:16. */
  getAnchors(): { top: number; bottom: number };
  /** Text of the tutorial hint on screen, or null. */
  getTutorialHint(): string | null;
  /** The tutorial's step index on the play screen (gated steps included; a timed-out step is told from a same-text successor), or null. */
  getTutorialStep(): number | null;
  /** Text of the link-limit refusal bubble while it is on screen (rules v2), or null. */
  getLimitHint(): string | null;
  /** On the "How to play" card: each rule's wrapped line count at the last frame, before the 3-line cut (GD-5f); else null. */
  getHowtoLines(): readonly number[] | null;
  /** The drag preview from an own tower while the finger is down and past the drag threshold (BUG-35), or null. */
  getDrag(): { fromId: string; x: number; y: number; hoverTowerId: string | null } | null;
  /** Current UI language code and a translation lookup (I18N e2e). */
  getLanguage(): string;
  /**
   * FE-14 team colours: the saved set (`settings.tones`, absent = classic), the set on screen (the
   * `?tones=` override wins), whether the lazy chunk of the alternatives is in, and the player's mid
   * colour of the palette drawn now.
   */
  getTones(): { setting: string; active: string; loaded: boolean; player: string };
  /**
   * `t(key, params)`: with params the string is formatted (plural forms included, L10N-2), without them the raw template.
   * Async since PERF-8: an English menu string may first have to arrive with its lazy chunk (`page.evaluate` awaits it).
   */
  getText(key: string, params?: Record<string, string | number>): Promise<string>;
  /** Text of the current screen's toast while it is on screen, or null. */
  getToast(): string | null;
  /**
   * AUD-Q8 frame-time overlay (TF-13): whether it is switched on (`?perf=1` / `settings.perfOverlay`),
   * its numbers once its lazy chunk drew a frame (else null), and on the settings screen the About
   * card's version row (layout px) whose five taps within 2 s switch it (else null).
   */
  perf: { isOn(): boolean; getStats(): PerfOverlayStats | null; versionRow(): { x: number; y: number; w: number; h: number } | null };
  /**
   * What the last result-screen SHARE tap did (SHARE-1), or null before the first: the outcome of
   * the fallback chain, the share text, and the PNG's name, MIME type, byte size and pixel size.
   */
  readonly lastShare: { result: 'shared' | 'saved' | 'unavailable' | 'cancelled'; text: string; name: string; type: string; bytes: number; width: number; height: number } | null;
  /** What the rating-prompt hook returned on the last result screen (MM-9); null before any result. */
  readonly lastReview: 'requested' | 'unavailable' | 'disabled' | 'skipped' | null;
  /** Result screen numbers, or null when not on the result screen. */
  getResult(): { outcome: string; stars: number; coinsEarned: number; coinsTotal: number; crystalsEarned: number; achievements: string[]; tip: string | null; howto: boolean; practice: boolean } | null;
  /** Level-select lock state for a level id (undefined id → false). */
  isLevelUnlocked(id: number): boolean;
  /** Level-select path map scroll (logical px); setting is a no-op on other screens. */
  setLevelSelectScroll(y: number): void;
  getLevelSelectScroll(): number;
  /** Coin balance of the live save. */
  getCoins(): number;
  /** Simulate the platform back button (Android); true when a screen handled it. */
  back(): boolean;
  /** Open the shop (default tab: crystals) from the current screen; resolves once it is on screen (perf/e2e hook). */
  openShop(tab?: ShopTab): Promise<void>;
  aiAvailable: boolean;
  /** `getStore().isAvailable()` right now (false on the web with `?store=off`, FE-6). */
  readonly storeAvailable: boolean;
  /** Override "today" (UTC `YYYY-MM-DD`) for the Daily Challenge; null returns to the real clock. */
  setDayKey(key: string | null): void;
  /** Daily Challenge (GDD §7) test surface. */
  daily: {
    /** The challenge for `dayKey` (default: today / the override) and the save's progress on it. */
    get(dayKey?: string): DailyDebugInfo;
    /** Start the challenge for `dayKey` (default: today / the override); resolves like `loadLevel`. */
    start(dayKey?: string): Promise<boolean>;
    /** Start yesterday's challenge of `dayKey` (default: today / the override) as practice (DAILY-6). */
    startYesterday(dayKey?: string): Promise<boolean>;
  };
  /** Override "this week" (a Monday UTC `YYYY-MM-DD`; any day is mapped to its Monday) for the Weekly Challenge; null returns to the real clock. */
  setWeekKey(key: string | null): void;
  /** Weekly Challenge (GDD §8) test surface. */
  weekly: {
    /** The weekly for `weekKey` (default: this week / the override) and the save's progress on it. */
    get(weekKey?: string): WeeklyDebugInfo;
    /** Start the weekly for `weekKey` (default: this week / the override); resolves like `loadLevel`. */
    start(weekKey?: string): Promise<boolean>;
    /** The level-map card's active tab, or null when the map is not open. */
    tab(): 'daily' | 'weekly' | null;
  };
  /** Economy test surface (Phase A): the live save, direct grants, fake ads, fake-store knobs. */
  economy: {
    getSave(): SaveData;
    /** Apply a catalog product's grants as if bought (dedupes like a real transaction). */
    grant(productId: string): GrantResult | null;
    /** Install (true) or remove (false) an always-available fake ads provider that rewards at once. */
    setAdsAvailable(on: boolean): void;
    configureFakeStore(opts: FakeStoreOptions): void;
    /** Session ad counters + what the fake provider showed. */
    getAdStats(): { interstitialsShown: number; rewardedShown: number; fakeInterstitials: number; fakeRewarded: number };
    /** Open the shop on a tab (from the current screen); resolves once it is on screen. */
    openShop(tab: ShopTab): Promise<void>;
    /** Lose the running level as fast as the sim allows (every garrison marches into the enemy). */
    autoLose(): boolean;
    /** Tap-equivalents on the result screen (economy offers). */
    resultAction(action: 'doubleGold' | 'continueCrystals' | 'continueAd' | 'skip'): boolean;
    /** Continue clock of the current attempt (ECONOMY.md §3.5): sim time, star-clock time, whether the continue was used. */
    getClock(): { timeMs: number; elapsedMs: number; continued: boolean } | null;
    /** Shop scroll (logical px, clamped); `y` omitted = read only. -1 when the shop is not open. */
    shopScroll(y?: number): number;
    /** Open the achievements screen (from the current screen); resolves once it is on screen. */
    openAchievements(): Promise<void>;
    /** Pretend the native providers report this support id / privacy requirement (settings → About). */
    setNativeInfo(info: NativeInfoOverride | null): void;
    /** What the settings About block shows, or null when not on the settings screen. */
    getAboutInfo(): { version: string; supportId: string | null; privacyOptions: boolean } | null;
  };
  /** AUD-Q10 save-write failures (src/ui/save.ts): force them, read the session's state and the notice drawn. */
  save: {
    /** The next `n` localStorage writes of the save (retries count) throw a QuotaExceededError; 0 heals. */
    failWrites(n: number): void;
    status(): { failing: boolean; readOnly: boolean; issue: SaveLoadIssue; forcedLeft: number; thrown: number };
    /** The last save notice drawn (screen, text, pill), or null when none was drawn yet. */
    notice(): SaveNoticeRecord | null;
  };
}

export interface DailyDebugInfo {
  challenge: DailyChallenge;
  unlocked: boolean;
  done: boolean;
  streak: number;
  lastWinDay: string | null;
  best: { stars: number; timeMs: number } | null;
  /** Yesterday's challenge when the "Yesterday's map" row is offered for `dayKey` (DAILY-6), else null. */
  yesterday: DailyChallenge | null;
}

export interface WeeklyDebugInfo {
  challenge: WeeklyChallenge;
  unlocked: boolean;
  done: boolean;
  /** The 3★ target crystals of this week are paid. */
  target: boolean;
  streak: number;
  lastWinWeek: string | null;
  best: { stars: number; timeMs: number; target: boolean } | null;
}

declare global {
  interface Window {
    __towerclash: TowerClashDebug;
  }
}

/**
 * Placeholder while a lazy chunk downloads: the map background with a small spinner that fades
 * in, so a fast load (the usual case after the idle preload) shows nothing at all. No input.
 */
class LoadingScreen implements Screen {
  readonly name = 'loading' as const;
  private shownAt = 0;

  /** `from`: the screen a failed download returns to — never a spinner (REV-36: a start superseding another start's spinner carries that start's `from`). */
  constructor(
    private readonly app: App,
    readonly from: Screen,
  ) {}

  draw(view: View, nowMs: number): void {
    if (!this.shownAt) this.shownAt = nowMs;
    const pal = this.app.palette();
    beginMapFrame(view, pal);
    const alpha = Math.max(0, Math.min(1, (nowMs - this.shownAt - 80) / 200));
    if (alpha > 0) {
      view.ctx.save();
      view.ctx.globalAlpha = alpha;
      drawSpinner(view.ctx, pal.paper, 360, 640, 18, nowMs);
      view.ctx.restore();
    }
    endMapFrame(view);
  }
}

/** The screen a failed download returns to: under a spinner, the one that spinner would return to (REV-36). */
function backOf(screen: Screen): Screen {
  return screen instanceof LoadingScreen ? screen.from : screen;
}

/** Run `fn` when the browser is idle (after the first frame); falls back to a short timeout. */
function whenIdle(fn: () => void): void {
  const w = window as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
  if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(fn, { timeout: 1500 });
  else setTimeout(fn, 50);
}

/** The app; the non-`private` fields and methods are read by the lazy debug surface (src/debug.ts) as well. */
export class TowerClashApp implements App {
  readonly view: View;
  readonly save: SaveData;
  readonly ads: AdSession;
  current: Screen;
  private lastFrame = 0;
  /** Re-reads the safe-area insets on the first frames / after un-hiding (MM-7). */
  private readonly insets: ReturnType<typeof insetProbe>;
  speed = 1;
  play: PlayScreen | null = null;
  lazy: LazyScreens | null = null;
  private lazyPromise: Promise<LazyScreens> | null = null;
  private preloadQueued = false;
  /** Level start in flight (its chunk downloading), so debug hooks can target the coming play screen. */
  pendingStart: Promise<PlayScreen | null> | null = null;
  private startSeq = 0;
  nativeInfo?: NativeInfoOverride;
  /** Debug override of the Daily Challenge day (e2e determinism). */
  dayKeyOverride: string | null = null;
  /** Debug override of the Weekly Challenge week (a Monday key). */
  weekKeyOverride: string | null = null;
  /** Queued toasts of a screen the player left before they showed, waiting for the next menu screen (FE-9). */
  private carriedToasts: QueuedToast[] = [];
  /** AUD-Q8: the frame-time overlay (src/ui/perfOverlay.ts, a lazy chunk) while `perfOverlayOn`. */
  perf: PerfOverlay | null = null;
  perfOverlayOn = false;

  constructor(canvas: HTMLCanvasElement, save: SaveData) {
    this.view = createView(canvas);
    this.insets = insetProbe(this.view);
    this.view.layers = createLayers(canvas);
    resize(this.view);
    this.save = save;
    setTextScale(save.settings.textScale); // AUD-U2: Settings → Text size (absent = 100 %)
    this.ads = createAdSession(save.adCounters.levelsCompleted); // the interstitial cadence counts this session's wins (AUD-B7)
    this.current = new TitleScreen(this);
    // AUD-Q2: an unreadable save was copied aside and the game starts fresh: the lazy chunk (fetched
    // now instead of at idle) tidies the copies and says so once (src/ui/saveRecovery.ts)
    const issue = saveLoadIssue();
    if (issue?.kind === 'corrupt') void this.loadLazy().then((L) => L.noticeUnreadableSave(this, issue.kept), () => undefined);
    initAudio(this.save);
    applyMotionPref(this.save.settings.reducedMotion);
    // Store / ads providers (fake store on the web; `?fakeads=1` installs the dev ads provider).
    // PERF-11: the store provider (src/economy/store.ts + the web fake) is a lazy chunk, initialised when
    // the browser is idle — queued here, ahead of the debug surface's idle hook (boot) — or by the shop's
    // first open (ShopScreen.enter), whichever comes first. Nothing earlier reads it: purchases and
    // restore live in the shop, and "remove ads" is the save's entitlement the interstitial gate reads.
    whenIdle(() => void loadChunk('store', () => import('./economy/store'), 'getStore').then((m) => m.getStore().init(), () => undefined));
    void getAds().init();
    const query = new URLSearchParams(window.location.search);
    // the dev ads provider is a lazy chunk (PERF-12): installed as soon as it is in, long before any ad can be asked for
    if (query.get('fakeads') === '1') void loadChunk('fakeAds', () => import('./economy/fakeAds'), 'setFakeAds').then((m) => m.setFakeAds(true, 1000), () => undefined);
    this.setPerfOverlay(save.settings.perfOverlay === true || query.get('perf') === '1'); // AUD-Q8 (TF-13)
    void initNative({ onBack: () => this.onBack(), isTitleScreen: () => this.current.name === 'title' });

    // FEEL-1-6: nothing reaches a screen while the title ↔ menu slide runs (src/ui/screenSlide.ts)
    const forward = <K extends 'down' | 'move' | 'up' | 'cancel'>(k: K) => (p: PointerPoint) => this.lazy?.slideHeld(k) || this.current[k]?.(p);
    attachPointer(canvas, this.view, {
      down: forward('down'),
      move: forward('move'),
      up: forward('up'),
      cancel: forward('cancel'),
    });
    // WebAudio may only start inside a user gesture (iOS/Android WebView): unlock on the first
    // pointer/key, and keep trying on later gestures in case the context was suspended again.
    canvas.addEventListener('pointerdown', () => {
      unlockAudio();
      this.lazy?.hideFocus(); // AUD-U27: pointer use hides the keyboard focus ring
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const lines = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? window.innerHeight : 1;
        if (!this.lazy?.slideHeld('wheel')) this.current.wheel?.((e.deltaY * lines) / this.view.scale);
      },
      { passive: false },
    );
    window.addEventListener('keydown', (e) => {
      unlockAudio();
      if (this.lazy?.keyIn(this, e)) return; // AUD-U27: Tab / arrows / Enter on the menus' focus ring (src/ui/focus.ts); FEEL-1-6: none during a slide
      if (e.key === ' ') e.preventDefault();
      if (e.key === 'm' || e.key === 'M') {
        toggleMuted();
        return;
      }
      this.current.key?.(e);
    });
    const onResize = (): void => resize(this.view);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    // Background/tab switch: freeze the sim so the player never returns to a lost game, and
    // silence audio ourselves instead of trusting the WebView to mute a hidden page (MM-7).
    document.addEventListener('visibilitychange', () => {
      setAudioBackground(document.hidden);
      if (document.hidden) {
        this.play?.pause();
        return;
      }
      this.lastFrame = 0; // drop the hidden interval instead of feeding it to the loop
      refreshSafeInsets(this.view); // insets may have changed while hidden without a resize event
      this.insets.rearm();
    });

    requestAnimationFrame((t) => this.frame(t));
  }

  /**
   * The palette everything draws with this frame (title island, menus, shop previews, play world,
   * HUD): colour-blind × team-colour set (FE-14: the URL `?tones=` override, else `settings.tones`). A
   * non-classic set answers the shipped palette until its lazy chunk lands (`getPalette` starts the
   * download); any change of the answer empties the sprite cache (`setSpritePalette`).
   */
  palette(): Palette {
    const pal = settingsPalette(this.save.settings);
    setSpritePalette(pal);
    return pal;
  }

  go(screen: Screen): void {
    const queued = this.current.toast?.takeQueued() ?? [];
    this.current.exit?.();
    this.lazy?.startSlide(this, screen); // FEEL-1-6: title ↔ menu slide, from the outgoing frame
    this.current = screen;
    screen.enter?.();
    this.handOverToasts(queued);
  }

  /**
   * FE-9: toasts still queued on a screen the player leaves (the achievement toast behind a daily
   * reward) follow them to the next menu screen instead of being lost (rules: `handOverToasts`).
   */
  private handOverToasts(queued: readonly QueuedToast[]): void {
    this.carriedToasts = handOverToasts([...this.carriedToasts, ...queued], this.current);
  }

  /** REV-37: toasts of a screen that is no longer current (a late rewarded chest) — onto the current menu screen. */
  carryToasts(queued: readonly QueuedToast[]): void {
    this.handOverToasts(queued);
  }

  goTitle(): void {
    this.play = null;
    this.go(new TitleScreen(this));
  }

  /* ----- lazy screens (PERF-1) ----- */

  /** The lazy chunk, fetched once; a failed fetch is retried on the next call (src/lazyChunk.ts). */
  private loadLazy(): Promise<LazyScreens> {
    if (!this.lazyPromise) {
      // the screens' English strings are a chunk of their own (PERF-8): the screens count as in once both are
      this.lazyPromise = Promise.all([loadChunk(LAZY_SCREENS_KEY, () => import('./ui/lazyScreens'), 'LevelSelectScreen'), loadEnglishMenus()])
        .then(([m]) => {
          this.lazy = m;
          return m;
        })
        .catch((err: unknown) => {
          this.lazyPromise = null;
          throw err;
        });
    }
    return this.lazyPromise;
  }

  /**
   * Navigate to a lazily loaded screen: at once when the chunk is in, otherwise through the
   * spinner. A navigation that happened meanwhile wins; a failed download returns to `from`.
   * Resolves once the target screen is current (or the navigation was abandoned).
   */
  private goLazy(make: (screens: LazyScreens) => Screen): Promise<void> {
    if (this.lazy) {
      this.go(make(this.lazy));
      return Promise.resolve();
    }
    const from = backOf(this.current);
    const loading = new LoadingScreen(this, from);
    this.go(loading);
    // the key of what failed is read after the failure: the screens' chunk or their English strings (PERF-8)
    const failedKey = (): string => (chunkFailures(ENGLISH_MENUS_CHUNK) > 0 ? ENGLISH_MENUS_CHUNK : LAZY_SCREENS_KEY);
    return loadWithRetry(failedKey, () => this.loadLazy()).then(
      (screens) => {
        if (this.current === loading) this.go(make(screens));
      },
      () => {
        if (this.current !== loading) return;
        this.current = from; // no enter(): the screen never left
        this.chunkFailed(failedKey(), from);
        this.handOverToasts([]);
      },
    );
  }

  /**
   * A user-initiated chunk download failed (BUG-8) — after `loadWithRetry` gave it one more try (REV-89): tell the
   * player on the screen they are back on; the next tap re-fetches. When the chunk keeps failing on an idle screen
   * (the title / level map — never over a match or a result), src/lazyChunk.ts `recoverChunk` reloads the page once
   * per session where a reload can help: at once when the browser never named the URL (the module map keeps the
   * first failure, so a plain retry can never succeed), or after the QA-49-1 probe when the URL is known and the
   * chunk's own bytes arrive (a static dependency pinned as failed — one aborted fetch of challengeRecord-*.js at title
   * idle once made every PLAY fail without a request for it) while the player is still here and the chunk is still
   * failed (REV-85). The toast comes first either way; the probe may take a moment, and offline it just says no.
   */
  private chunkFailed(key: string, from: Screen): void {
    if (recoverChunk(key, from.name === 'title' || from.name === 'levelSelect', () => this.current === from)) return;
    from.toast?.show(t('common.loadFailed'), 'error');
  }

  /**
   * Warm the lazy chunk and the player's current level once the first frame is painted, so the
   * first tap on SHOP / settings and the first PLAY are instant.
   */
  private preloadLazy(): void {
    if (this.preloadQueued) return;
    this.preloadQueued = true;
    whenIdle(() => {
      // FEEL-1-6: then the shop's skin / theme previews (opening it fetched them), so a first SHOP is drawn in full at once.
      // PERF-11: and the result screen, in (and in the worker's cache) before the first outcome — only once the lazy
      // screens are in (REV-88): result-*.js shares daily-*.js / diagnostics-*.js with the lazyScreens graph, and a
      // standalone idle request that aborted on one of those pinned it in the module map, so every SHOP / map / settings
      // open failed until the probe-reload — the QA-49-1 hazard the challenge chunk had. The play screen's start warms
      // the result chunk on its own, so a failed lazyScreens preload costs the result nothing.
      void this.loadLazy().then(() => {
        warmCosmetics();
        warmResultChunk();
      }, () => undefined);
      this.preloadLevel(LEVEL_META[currentLevelIndex(this.save, LEVEL_META)]?.id);
      void loadAi().catch(() => undefined); // PERF-9: the enemy AI, so the first PLAY is instant
      // PERF-16's Daily / Weekly result rules (src/ui/challengeChunk.ts) are NOT warmed on their own here: the level map
      // chunk above imports them statically, a challenge only starts from the map, and the play screen warms them at a
      // challenge's start. QA-49-1: a standalone request that failed pinned the module map and made the map unreachable.
      void this.preloadCosmetics(); // equipped skins / theme, so the title and the first PLAY are already skinned
      void preloadCamera(); // PERF-9: the `?tilt=` perspective camera chunk, when one is asked for
    });
  }

  /** Start the lazy chunks the equipped skins draw with (PERF-5); null when they are all in. Never rejects. */
  private preloadCosmetics(): Promise<void> | null {
    return preloadCosmetics(equippedSkin(this.save));
  }

  /**
   * Fetch a level chunk in the background (no-op for unknown ids; errors are swallowed, `startLevel` retries),
   * and on a first play of levels 2–4 their tutorial steps (PERF-10).
   */
  private preloadLevel(id: number | undefined): void {
    if (id === undefined) return;
    void loadLevel(id).catch(() => undefined);
    void preloadTutorialSteps(id, this.save.stars[String(id)] ?? 0);
    void preloadTutorialBubble(id, this.save.stars[String(id)] ?? 0); // GD-5c: the tutorial bubble's placement chunk
  }

  openSettings(from: Screen): void {
    void this.goLazy((L) => new L.SettingsScreen(this, () => this.go(from)));
  }

  /** "How to play" card (FE-3): from the settings screen or the pause menu; closing returns to `from`. */
  openHowTo(from: Screen): void {
    void this.goLazy((L) => new L.HowToScreen(this, () => this.go(from)));
  }

  setLanguage(code: Language): void {
    this.save.settings.language = code;
    writeSave(this.save);
    void setLanguage(code);
  }

  /**
   * Platform back button: pause during play (a second press leaves to the level map), otherwise
   * step back one screen. False on the title so the OS may close the app.
   */
  onBack(): boolean {
    const cur = this.current;
    if (cur instanceof PlayScreen) {
      if (cur.back()) return true; // the stalemate card: back = Keep playing (GDD §2.4)
      if (!cur.loop.paused && !cur.over) cur.pause();
      else this.goLevels();
      return true;
    }
    if (cur.name === 'loading') return true; // swallowed: the pending screen arrives in a moment
    if (cur.name === 'settings' || cur.name === 'howto' || cur.name === 'result' || cur.name === 'levelSelect' || cur.name === 'shop' || cur.name === 'achievements') {
      cur.key?.(new KeyboardEvent('keydown', { key: 'Escape' }));
      return true;
    }
    return false;
  }

  goLevels(notice?: string): void {
    this.play = null;
    void this.goLazy((L) => {
      const map = new L.LevelSelectScreen(this);
      if (notice) map.toast.show(notice, 'ok', performance.now(), 3500);
      return map;
    });
  }

  goShop(tab?: ShopTab, back: () => void = () => this.goTitle()): void {
    void this.openShop(tab, back);
  }

  goAchievements(back: () => void = () => this.goTitle()): void {
    void this.openAchievements(back);
  }

  /** `tab` undefined: the session's last-picked tab, else SKINS (AUD-U25, shop.ts `shopBrowseTab`). */
  openShop(tab: ShopTab | undefined, back: () => void): Promise<void> {
    warmCosmetics(); // the shop previews every roof / helmet / theme: fetch both chunks alongside the screen
    return this.goLazy((L) => new L.ShopScreen(this, tab, back));
  }

  openAchievements(back: () => void): Promise<void> {
    return this.goLazy((L) => new L.AchievementsScreen(this, back));
  }

  setSpeed(n: number): void {
    this.speed = Math.max(0.1, Math.min(20, n));
    this.play?.setSpeed(this.speed);
  }

  /** Today's UTC day key (the UI's only clock read for the challenge), or the debug override. */
  dayKey(): string {
    return this.dayKeyOverride ?? dayKeyOf(new Date());
  }

  /** This week's Monday UTC key (the UI's only clock read for the weekly), or the debug override. */
  weekKey(): string {
    return this.weekKeyOverride ?? weekKeyOf(new Date());
  }

  /**
   * Start a level: at once when its chunk is in (the usual case — the current level is preloaded
   * after the first frame and the next one when a level starts), otherwise through the spinner.
   * The cosmetic chunks the equipped skins need (PERF-5) and a `?tilt=` override's perspective camera
   * (PERF-9) are requested first and awaited alongside the level (bounded by `COSMETIC_WAIT_MS`), so
   * the first frame is already skinned / themed / tilted; so are a first play's level 2–4 tutorial steps
   * (PERF-10: late or failed, the tutorial shows once they land). The enemy AI chunk (PERF-9) is awaited like
   * the level itself. A navigation or another start that happened meanwhile wins; a failed download
   * returns to the screen the player was on. Resolves true once the play screen is current.
   */
  startLevel(levelId: number, seed?: number, opts?: StartOptions): Promise<boolean> {
    if (levelIndex(levelId) < 0) return Promise.resolve(false); // REV-36: before the bump, so an in-flight start is not superseded by nothing
    const seq = ++this.startSeq;
    const cosmetics = this.preloadCosmetics(); // kicked off before the level chunk
    const camera = preloadCamera();
    const tutorial = preloadTutorialSteps(levelId, this.save.stars[String(levelId)] ?? 0);
    void preloadTutorialBubble(levelId, this.save.stars[String(levelId)] ?? 0); // GD-5c: not awaited (until it lands the bubble waits a frame)
    const cached = getLoadedLevel(levelId);
    if (cached && !cosmetics && !camera && !tutorial && aiLoaded()) {
      this.enterLevel(cached, seed, opts);
      return Promise.resolve(true);
    }
    const from = backOf(this.current);
    const loading = new LoadingScreen(this, from);
    this.go(loading);
    // REV-89: the level / AI download gets one more try before its failure is shown (src/lazyChunk.ts `loadWithRetry`);
    // the cosmetic waits are re-raced from the retry (they are small and usually in by then)
    const load = () =>
      Promise.all([
        getLoadedLevel(levelId) ?? loadLevel(levelId),
        loadAi(),
        cosmetics ? within(cosmetics, COSMETIC_WAIT_MS) : undefined,
        camera ? within(camera, COSMETIC_WAIT_MS) : undefined,
        tutorial ? within(tutorial, COSMETIC_WAIT_MS) : undefined,
      ]);
    const failedKey = (): string => (chunkFailures(AI_CHUNK) > 0 ? AI_CHUNK : levelChunkKey(levelId));
    const start = loadWithRetry(failedKey, load).then(
      ([level]) => {
        if (seq !== this.startSeq || this.current !== loading) return null; // superseded
        if (!level) {
          this.current = from; // no enter(): the screen never left
          this.handOverToasts([]);
          return null;
        }
        return this.enterLevel(level, seed, opts);
      },
      () => {
        if (seq === this.startSeq && this.current === loading) {
          this.current = from;
          this.chunkFailed(failedKey(), from);
          this.handOverToasts([]);
        }
        return null;
      },
    );
    this.pendingStart = start;
    void start.finally(() => {
      if (this.pendingStart === start) this.pendingStart = null;
    });
    return start.then((play) => play !== null);
  }

  private enterLevel(level: LevelDef, seed: number | undefined, opts: StartOptions | undefined): PlayScreen {
    const play = new PlayScreen(this, level, seed, this.speed, opts);
    this.play = play;
    this.go(play);
    whenIdle(() => {
      this.preloadLevel(LEVEL_META[levelIndex(level.id) + 1]?.id); // NEXT is instant
      warmHudOverlays(); // pause menu / result card chunk (PERF-6), in before the first pause or capture
    });
    return play;
  }

  /** AUD-Q8: switch the frame-time overlay; its chunk is fetched on the first switch-on (the flag check is all the eager bundle holds). */
  setPerfOverlay(on: boolean): void {
    this.perfOverlayOn = on;
    if (!on) this.perf = null;
    else if (!this.perf) void loadChunk('perfOverlay', () => import('./ui/perfOverlay'), 'createPerfOverlay').then((m) => void (this.perfOverlayOn && (this.perf ??= m.createPerfOverlay())), () => undefined);
  }

  /** The shop returns to the screen that opened it (result screens stay alive underneath). */
  backFromShop(): () => void {
    const from = this.current;
    if (from.name === 'shop') return () => this.goTitle();
    if (from.name === 'result') return () => this.go(from);
    if (from.name === 'levelSelect') return () => this.goLevels();
    return () => this.goTitle();
  }

  private frame(now: number): void {
    const dt = this.lastFrame ? now - this.lastFrame : 0;
    this.lastFrame = now;
    this.insets.tick(); // no-op after the first INSET_PROBE_FRAMES frames
    this.current.update?.(dt, now);
    if (this.current.name !== 'play' && this.current.name !== 'title') {
      // menus paint their own background; nothing may paint over them, and a stale ground (old level /
      // theme) must not survive into the next match (the title paints or blanks its own, AUD-Q11)
      blankLayer(this.view.layers?.hud);
      blankLayer(this.view.layers?.ground);
    }
    this.current.draw(this.view, now);
    this.lazy?.afterDraw(this, now); // FEEL-1-6: a running title ↔ menu slide; AUD-U27: the keyboard focus ring, only after a key press
    // AUD-Q3 / AUD-Q10: a newer build's save is played read-only, or localStorage refuses the save — the
    // title (and, for failing writes, the result footer) says so for as long as it lasts
    const name = this.current.name;
    if ((name === 'title' || name === 'result') && (isSaveFailing() || isSaveReadOnly())) this.lazy?.drawSaveNotice(this.view, this.palette(), name);
    this.perf?.frame(this, now); // AUD-Q8: over everything the screen drew
    this.preloadLazy(); // after the first paint; a no-op from then on
    requestAnimationFrame((f) => this.frame(f));
  }
}

/**
 * Offline shell for the PWA build; native apps ship their own bundle and skip it. Registered after
 * the window's `load` — or at once when `load` has already fired: `boot` calls this after awaiting
 * the fonts, and a Russian boot (Nunito faces) routinely outlasts `load`, which left Russian players
 * with no worker at all (found with FE-8, measured 2026-10-09: `load` at ~80 ms, never registered).
 */
function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || isNative()) return; // REV-39: a web @capacitor/core import defines the global too
  // FE-8: on the first claim, route the files loaded before it (dictionary, SFX, RU font) through the worker's cache.
  // PERF-16: the listener stays registered here, before `register()` can let the worker claim; only the warming
  // body (src/swWarm.ts) is a lazy chunk, fetched at idle while no worker controls the page (a claim is still to
  // come) and in any case on the claim itself. warmWorkerCache reads Resource Timing (buffered), so the few ms
  // the import takes lose nothing; a failed import only skips the warm-up, as a failed re-request did.
  const swWarm = () => loadChunk('swWarm', () => import('./swWarm'), 'warmWorkerCache');
  navigator.serviceWorker.addEventListener('controllerchange', () => void swWarm().then((m) => m.warmWorkerCache(), () => undefined));
  if (!navigator.serviceWorker.controller) whenIdle(() => void swWarm().catch(() => undefined));
  const register = () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* e.g. insecure context or file:// — the game runs fine without it */
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

/**
 * Wait for the bundled faces (index.html @font-face) so the first canvas frame is not painted in
 * the fallback face: Fredoka 500/700, plus both Nunito faces (Cyrillic + Latin, ART-13) when the UI
 * is Russian — Russian lines are set wholly in Nunito, digits included (render/widgets.ts uiFont()).
 * The Latin Nunito face is registered in Russian only (render/fonts.ts) and the Cyrillic one's
 * `unicode-range` keeps it off the wire until Cyrillic is drawn, so EN / AZ / TR fetch neither.
 * Bounded by a timeout: a missing/slow font must never block the game.
 */
async function waitForFonts(language: Language, timeoutMs = 1500): Promise<void> {
  const fonts = (document as { fonts?: FontFaceSet }).fonts;
  if (!fonts || typeof fonts.load !== 'function') return;
  // the Latin Nunito face exists only while the UI is Russian (render/fonts.ts: never fetched in EN / AZ / TR)
  setRussianFaces(language === 'ru');
  const loads = [fonts.load('700 32px Fredoka'), fonts.load('500 32px Fredoka')];
  if (language === 'ru') {
    for (const weight of [700, 500]) loads.push(fonts.load(`${weight} 32px Nunito`, 'Пауза'), fonts.load(`${weight} 32px Nunito`, '0123456789:·'));
  }
  const load = Promise.all(loads).then(() => undefined);
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, timeoutMs));
  await Promise.race([load, timeout]).catch(() => undefined);
}

/**
 * UI language: the persisted choice, else the browser's preference on the first run (persisted so
 * a later browser change does not silently switch the game). The dictionary is awaited so the
 * title never flashes English. The detection is a boot write (`writeSaveAtBoot`, AUD-Q2): it never
 * overwrites an unreadable save still under the v3 key — it lands with the player's first change.
 */
async function bootLanguage(save: SaveData): Promise<Language> {
  let code = save.settings.language;
  if (!code) {
    code = detectLanguage(browserLanguages());
    save.settings.language = code;
    writeSaveAtBoot(save);
  }
  await setLanguage(code);
  return code;
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('game');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('#game canvas missing');
  await startSaveMirror(); // AUD-Q4: native shell only — restores the v3 save from Preferences when localStorage lost it, then mirrors every write
  const save = loadSave();
  const language = await bootLanguage(save);
  await waitForFonts(language);
  onLanguageChange((code) => void waitForFonts(code, 800)); // warm the Nunito faces when switching to Russian
  const app = new TowerClashApp(canvas, save);
  registerServiceWorker();
  // the Playwright surface is a lazy chunk (PERF-6): installed after the first paint, off the eager bundle;
  // compiled out of the store builds (AUD-Q18: `__DEBUG_SURFACE__` is false under `npm run build:native`)
  if (__DEBUG_SURFACE__) whenIdle(() => void loadChunk('debug', () => import('./debug'), 'installDebug').then((m) => void (window.__towerclash = m.installDebug(app))).catch(() => undefined));
}

void boot();
