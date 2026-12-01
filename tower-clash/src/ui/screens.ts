import type { Palette } from '../render/palette';
import type { View } from '../render/view';
import { applyTransform, clipToMap } from '../render/view';
import { drawSea } from '../render/sea';
import type { ShopTab } from '../render/menuLayout';
import { TITLE } from '../render/layout';
import type { Rect } from '../render/widgets';
import { hitRect } from '../render/widgets';
import { drawTitle } from '../render/menus';
import type { TitleOpts } from '../render/menus';
import { screenToTitle, titleRectShift, titleShifts, titleToScreen } from '../render/titleLayout';
import type { ToastOpts } from '../render/economyWidgets';
import type { PointerPoint } from '../input/pointer';
import type { SaveData } from './save';
import { isMuted, playSfx, toggleMuted } from '../audio/index';
import type { AdSession } from '../economy/adsFlow';
import { canShowRewarded, showRewarded } from '../economy/adsFlow';
import { claimDaily, dailyStatus, earnCrystals } from '../economy/wallet';
import { ACHIEVEMENTS, AD_PLACEMENTS } from '../economy/catalog';
import type { AchievementGrant } from '../economy/achievements';
import { evaluateAchievements } from '../economy/achievements';
import { equippedSkin } from '../economy/entitlements';
import type { Language } from './i18n';
import { currentLanguage, nextLanguage, t } from './i18n';
import { achievementName } from './catalogText';
import type { DailyChallenge, WeeklyChallenge } from '../daily/challenge';

/** A screen owns drawing and input while it is current. */
export interface Screen {
  readonly name: 'title' | 'levelSelect' | 'play' | 'result' | 'settings' | 'howto' | 'shop' | 'achievements' | 'loading';
  enter?(): void;
  exit?(): void;
  update?(dtMs: number, nowMs: number): void;
  draw(view: View, nowMs: number): void;
  down?(p: PointerPoint): void;
  move?(p: PointerPoint): void;
  up?(p: PointerPoint): void;
  /** The press ended without an `up` (`at`: the pointer's last known position on a platform `pointercancel`). */
  cancel?(at?: PointerPoint): void;
  key?(e: KeyboardEvent): void;
  /** Mouse wheel / trackpad scroll in logical px (positive = content moves up). */
  wheel?(dy: number): void;
  /** Status pill of the screen, when it has one (the app shell reports a failed chunk download on it). */
  readonly toast?: Toast;
  /**
   * FE-11: menus whose header / bottom chrome is anchored to the safe-area edges of a tall screen map
   * a layout point (their 9:16 rects) to where it is drawn, and back. Absent = the identity.
   */
  fromLayout?(x: number, y: number): { x: number; y: number };
  toLayout?(x: number, y: number): { x: number; y: number };
  /**
   * AUD-U27: the screen's tappable rects where they are drawn (screen logical px), in reading order, for
   * the keyboard focus ring (src/ui/focus.ts; the title and the pause card are listed there). A `band`
   * marks a scrolling list item and the screen y range it is seen in.
   */
  focusRects?(): readonly (Rect & { band?: readonly [number, number] })[];
}

/** Per-attempt options for `App.startLevel`. */
export interface StartOptions {
  /**
   * Fallback "Reinforcements" continue (ECONOMY.md §3.5) when no snapshot can be resumed: restart
   * with +15 starting infantry on every player tower; the new attempt offers no second continue.
   */
  reinforcements?: boolean;
  /**
   * Daily Challenge (GDD §7): the twist's modifiers replace the commander upgrades, boosters and
   * continues are off, the result goes through `recordChallengeResult` instead of `recordResult`.
   * `App.startLevel` is called with the challenge's own seed.
   */
  challenge?: DailyChallenge;
  /**
   * Yesterday's map (DAILY-6): with `challenge` (yesterday's), a practice run — same fixed-match
   * rules, but the result writes nothing (`practiceResult`: no reward, streak, best or milestone).
   */
  practice?: boolean;
  /** Weekly Challenge (GDD §8): as `challenge`, booked by `recordWeeklyResult` against its Monday key. */
  weekly?: WeeklyChallenge;
}

/** What screens may ask of the application shell. */
export interface App {
  readonly view: View;
  readonly save: SaveData;
  /** Session-scoped ad counters (interstitial cadence, rewarded cooldowns). */
  readonly ads: AdSession;
  palette(): Palette;
  goTitle(): void;
  /** Open the level map; `notice` is shown as a toast on it (e.g. a stale Daily Challenge, BUG-9). */
  goLevels(notice?: string): void;
  /** Open the shop on `tab` (none: the session's last-picked tab, else SKINS — AUD-U25); BACK runs `back` (default: the title). */
  goShop(tab?: ShopTab, back?: () => void): void;
  /** Open the achievements screen; BACK runs `back` (default: the title). */
  goAchievements(back?: () => void): void;
  /** Overrides for the About block (e2e / dev): undefined = ask the providers. */
  readonly nativeInfo?: NativeInfoOverride;
  /** Start a level (its chunk may have to download first); resolves true once the play screen is up. */
  startLevel(levelId: number, seed?: number, opts?: StartOptions): Promise<boolean>;
  go(screen: Screen): void;
  /** Open the settings screen; BACK returns to `from` (title, or the paused play screen). */
  openSettings(from: Screen): void;
  /** Open the "How to play" card (FE-3); CLOSE / BACK / ESC return to `from` (settings, or the paused play screen). */
  openHowTo(from: Screen): void;
  /** Sim speed multiplier for this and future levels (pause-menu toggle, debug). */
  setSpeed(n: number): void;
  /** Switch the UI language and persist it (settings picker, title chip). */
  setLanguage(code: Language): void;
  /** Today's UTC day key for the Daily Challenge (`dayKeyOf(new Date())`, or the debug override). */
  dayKey(): string;
  /** This week's Monday UTC key for the Weekly Challenge (`weekKeyOf(new Date())`, or the debug override). */
  weekKey(): string;
  /** AUD-Q8: the frame-time overlay's switch (main.ts; absent in test apps): on now, and switch it. */
  readonly perfOverlayOn?: boolean;
  setPerfOverlay?(on: boolean): void;
  /** The lazy screens chunk once it is in (src/ui/lazyScreens.ts; absent in test apps): AUD-Q11's idle title painter. */
  readonly lazy?: { paintTitle(view: View, pal: Palette, o: TitleOpts): void } | null;
  /** The screen on show (main.ts; absent in test apps). */
  readonly current?: Screen;
  /** FE-9: line `queued` up on the current menu screen (kept while the spinner is up; dropped by a match) — main.ts; absent in test apps. */
  carryToasts?(queued: readonly QueuedToast[]): void;
}

/** Test/dev override of what the native providers report for the settings About block. */
export interface NativeInfoOverride {
  supportId?: string | null;
  privacyOptionsRequired?: boolean;
}

/** `__APP_VERSION__` / `__APP_BUILD__` are injected by vite.config.ts; "dev" when absent (Vitest). */
export function appVersion(): string {
  const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
  const build = typeof __APP_BUILD__ === 'string' && __APP_BUILD__ ? ` (build ${__APP_BUILD__})` : '';
  return `${version}${build}`;
}

/** Toast text for freshly unlocked achievements (translated names, src/ui/catalogText.ts), or null. */
export function achievementToastText(grant: AchievementGrant): string | null {
  if (!grant.unlocked.length) return null;
  const names = grant.unlocked.length <= 2 ? grant.unlocked.map((a) => achievementName(a)).join(', ') : t('achievements.many', { n: grant.unlocked.length });
  return t('achievements.unlocked', { names, crystals: grant.crystals });
}

/** How long an achievement toast stays up (result screen, title claim follow-up). */
export const ACHIEVEMENT_TOAST_MS = 3500;

/** A toast waiting for its turn (`Toast.enqueue`). */
export interface QueuedToast {
  readonly text: string;
  readonly kind: ToastOpts['kind'];
  readonly durationMs: number;
}

/**
 * Transient status pill shared by the screens (purchase results, rewards, errors). `show` replaces
 * the pill on screen; `enqueue` lines a toast up behind it (FE-9: a daily reward and the
 * achievements it unlocked are two toasts one after the other, not one four-line pill). A queued
 * toast starts on the first `opts` call after the one before it ended, so its full time is seen.
 * When the player leaves the screen first, the app shell hands the queue to the next menu screen
 * (`takeQueued` / `adopt`, src/main.ts `go`).
 */
export class Toast {
  private text = '';
  private kind: ToastOpts['kind'] = 'ok';
  private bornMs = 0;
  private durationMs = 0;
  private queue: QueuedToast[] = [];

  show(text: string, kind: ToastOpts['kind'] = 'ok', nowMs = performance.now(), durationMs = 2400): void {
    this.text = text;
    this.kind = kind;
    this.bornMs = nowMs;
    this.durationMs = durationMs;
  }

  /** Show `text` after the toasts on screen and in the queue; at once when there are none. */
  enqueue(text: string, kind: ToastOpts['kind'] = 'ok', nowMs = performance.now(), durationMs = 2400): void {
    if (this.queue.length === 0 && !this.showing(nowMs)) this.show(text, kind, nowMs, durationMs);
    else this.queue.push({ text, kind, durationMs });
  }

  /** Toasts still waiting (oldest first). */
  queued(): readonly QueuedToast[] {
    return this.queue;
  }

  /** Remove and return the waiting toasts (the screen is being left; the one on screen stays). */
  takeQueued(): QueuedToast[] {
    const out = this.queue;
    this.queue = [];
    return out;
  }

  /** Line up toasts handed over from another screen, in order, behind whatever this one shows. */
  adopt(items: readonly QueuedToast[], nowMs = performance.now()): void {
    for (const q of items) this.enqueue(q.text, q.kind, nowMs, q.durationMs);
  }

  /** The current toast has been shown and has not ended yet at `nowMs` (or has not started). */
  private showing(nowMs: number): boolean {
    return this.durationMs > 0 && nowMs - this.bornMs < this.durationMs;
  }

  opts(nowMs: number): ToastOpts | null {
    if (this.queue.length > 0 && !this.showing(nowMs)) {
      const next = this.queue.shift()!;
      this.show(next.text, next.kind, nowMs, next.durationMs);
    }
    if (!this.durationMs) return null;
    const t = (nowMs - this.bornMs) / this.durationMs;
    if (t < 0 || t >= 1) return null;
    return { text: this.text, kind: this.kind, t };
  }
}

/**
 * FE-9 hand-over: toasts queued on a screen the player left (`carried`) go to `to` when it is a
 * menu screen with a toast — behind that screen's own toast — and the result is empty. The spinner
 * and a screen without a toast (the how-to card) keep them waiting (returned as they are); a match start drops them (no status pills over
 * the first seconds of play — what they named is paid and listed on its own screen either way).
 */
export function handOverToasts(carried: readonly QueuedToast[], to: Pick<Screen, 'name' | 'toast'>, nowMs = performance.now()): QueuedToast[] {
  if (carried.length === 0) return [];
  if (to.name === 'loading' || !to.toast) return [...carried]; // REV-105: the how-to card (no toast) keeps them too
  if (to.name !== 'play') to.toast.adopt(carried, nowMs);
  return [];
}

/** Fill the whole screen with the map background (BUG-34: full bleed, no bars), and leave the context in logical units + clipped. */
export function beginMapFrame(view: View, pal: Palette): void {
  const ctx = view.ctx;
  ctx.save();
  applyTransform(view);
  drawSea(ctx, view, { top: pal.background, bottom: pal.background });
  clipToMap(view);
}

export function endMapFrame(view: View): void {
  view.ctx.restore();
}

/* ---------- Title ---------- */

export const TITLE_PLAY: Rect = TITLE.play;
export const TITLE_SETTINGS: Rect = TITLE.settings;
export const TITLE_SOUND: Rect = TITLE.sound;

const DAILY_CHEST_PLACEMENT = AD_PLACEMENTS.find((p) => p.id === 'rv_daily_chest')!;

export class TitleScreen implements Screen {
  readonly name = 'title' as const;
  private pressed: Rect | null = null;
  readonly toast = new Toast();
  private nowMs = 0;
  private pendingAd = false;
  constructor(private readonly app: App) {}

  /** Rewarded crystal chest: streak already claimed today and a video is available (ECONOMY.md §5.2). */
  private adChestOffered(): boolean {
    return dailyStatus(this.app.save, Date.now()).claimed && canShowRewarded(this.app.ads, this.app.save, DAILY_CHEST_PLACEMENT.id);
  }

  draw(view: View, nowMs: number): void {
    this.nowMs = nowMs;
    const save = this.app.save;
    const total = Object.values(save.stars).reduce((a, b) => a + b, 0);
    const daily = dailyStatus(save, Date.now());
    const adChest = this.adChestOffered();
    // AUD-Q11: layered while idle once the lazy chunk is in
    (this.app.lazy?.paintTitle ?? drawTitle)(view, this.app.palette(), {
      playRect: TITLE_PLAY,
      settingsRect: TITLE_SETTINGS,
      soundRect: TITLE_SOUND,
      shopRect: TITLE.shop,
      dailyRect: TITLE.daily,
      achievementsRect: TITLE.achievements,
      achievements: { unlocked: save.achievements.unlocked.length, total: ACHIEVEMENTS.length },
      walletRect: TITLE.wallet,
      langRect: TITLE.lang,
      language: currentLanguage(),
      soundOn: !isMuted(),
      totalStars: total,
      gold: save.gold,
      crystals: save.crystals,
      daily: {
        claimable: !daily.claimed,
        day: daily.day,
        gold: daily.gold,
        crystals: adChest && DAILY_CHEST_PLACEMENT.reward.kind === 'crystals' ? DAILY_CHEST_PLACEMENT.reward.amount : daily.crystals,
        adChest,
      },
      theme: equippedSkin(save).theme,
      nowMs,
      pressed: this.pressed,
      toast: this.toast.opts(nowMs),
      over: this.app.perfOverlayOn,
    });
  }

  /**
   * FE-12: on a tall screen the title's groups move with the island (src/render/titleLayout.ts); a
   * rect is hit where it is drawn — its layout rect moved by the same shift the renderer applies.
   */
  private on(r: Rect, p: { x: number; y: number }): boolean {
    return hitRect(this.app.view, r, p.x, p.y - titleRectShift(titleShifts(this.app.view), r));
  }

  /** Screen logical point → title layout point (e2e: `logicalToLayout`). */
  toLayout(x: number, y: number): { x: number; y: number } {
    return screenToTitle(titleShifts(this.app.view), x, y);
  }

  /** Where title layout point (x, y) is drawn (e2e: `layoutToClient`). */
  fromLayout(x: number, y: number): { x: number; y: number } {
    return titleToScreen(titleShifts(this.app.view), x, y);
  }

  private hit(p: PointerPoint): Rect | null {
    for (const r of [TITLE_PLAY, TITLE_SETTINGS, TITLE_SOUND, TITLE.shop, TITLE.daily, TITLE.achievements, TITLE.wallet, TITLE.lang]) if (this.on(r, p)) return r;
    return null;
  }

  down(p: PointerPoint): void {
    this.pressed = this.hit(p);
  }

  move(p: PointerPoint): void {
    if (this.pressed && !this.on(this.pressed, p)) this.pressed = null;
  }

  /** REV-102: a button fires only when the finger lifts on the one it pressed (no slide from SOUND onto PLAY). */
  up(p: PointerPoint): void {
    const r = this.pressed;
    this.pressed = null;
    if (!r || !this.on(r, p)) return;
    if (r === TITLE_PLAY) this.app.goLevels();
    else if (r === TITLE_SETTINGS) this.app.openSettings(this);
    else if (r === TITLE_SOUND) toggleMuted(); // persists settings.sound via the audio facade
    // AUD-U25: SHOP browses (the last tab picked this session, else SKINS); the wallet pill is "buy crystals"
    else if (r === TITLE.shop) this.app.goShop(undefined, () => this.app.goTitle());
    else if (r === TITLE.wallet) this.app.goShop('crystals', () => this.app.goTitle());
    else if (r === TITLE.daily) this.claimChest();
    else if (r === TITLE.achievements) this.app.goAchievements(() => this.app.goTitle());
    else {
      playSfx('button');
      this.app.setLanguage(nextLanguage(currentLanguage()));
    }
  }

  /**
   * Toast a claimed reward. Achievements are re-evaluated on every claim (ECON-4); what unlocked is
   * its own toast right after the reward's (FE-9 — one combined toast filled all four lines in
   * Russian). Leaving the title before it shows hands it to the next menu screen (src/main.ts `go`).
   */
  private toastClaim(text: string, nowMs = this.nowMs): void {
    this.toast.show(text, 'ok', nowMs);
    const extra = achievementToastText(evaluateAchievements(this.app.save));
    if (extra) this.toast.enqueue(extra, 'ok', nowMs, ACHIEVEMENT_TOAST_MS);
  }

  /**
   * REV-37: the rewarded chest pays out seconds after the tap; the player may have pressed PLAY /
   * SHOP meanwhile. The toasts then go to the screen that is current now (FE-9 carry, `App.carryToasts`),
   * stamped with the clock of now — not this title's last frame.
   */
  private toastChest(text: string): void {
    const now = performance.now();
    const current = this.app.current;
    if (!current || current === this || !this.app.carryToasts) {
      this.toastClaim(text, now);
      return;
    }
    const extra = achievementToastText(evaluateAchievements(this.app.save));
    const queued: QueuedToast[] = [{ text, kind: 'ok', durationMs: 2400 }]; // Toast.show's default time
    if (extra) queued.push({ text: extra, kind: 'ok', durationMs: ACHIEVEMENT_TOAST_MS });
    this.app.carryToasts(queued);
  }

  /** Streak reward first; once claimed, the rewarded crystal chest (when a video is available). */
  claimChest(): void {
    const save = this.app.save;
    const claimed = claimDaily(save, Date.now());
    if (claimed) {
      playSfx('reward');
      const parts = [claimed.gold > 0 ? t('amount.gold', { n: claimed.gold }) : '', claimed.crystals > 0 ? t('amount.crystals', { n: claimed.crystals }) : ''].filter(Boolean);
      this.toastClaim(t('title.dailyReward', { day: claimed.day, parts: parts.join(' · ') }));
      return;
    }
    if (this.adChestOffered() && !this.pendingAd) {
      this.pendingAd = true;
      // REV-103: a rejection is "no video" — `pendingAd` is reset on every outcome
      void showRewarded(this.app.ads, save, DAILY_CHEST_PLACEMENT.id).catch(() => false).then((ok) => {
        this.pendingAd = false;
        if (!ok) return;
        const amount = DAILY_CHEST_PLACEMENT.reward.kind === 'crystals' ? DAILY_CHEST_PLACEMENT.reward.amount : 0;
        earnCrystals(save, amount);
        playSfx('reward');
        this.toastChest(t('title.crystalChest', { n: amount }));
      });
      return;
    }
    this.toast.show(t('title.comeBack'), 'ok', this.nowMs);
  }

  cancel(): void {
    this.pressed = null;
  }

  key(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ' ') this.app.goLevels();
  }
}

