import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState, LevelDef, Outcome } from '../../src/sim/types';
import { createState } from '../../src/sim/create';
import type { View } from '../../src/render/view';
import { getPalette } from '../../src/render/palette';
import type { HudPlayUi } from '../../src/render/hud';
import { RESULT } from '../../src/render/layout';
import type { Rect } from '../../src/render/widgets';
import { createAdSession } from '../../src/economy/adsFlow';
import type { ReviewHookResult } from '../../src/native/review';
import type { SaveData } from '../../src/ui/save';
import { defaultSave, setSaveStorageForTests } from '../../src/ui/save';
import type { App } from '../../src/ui/screens';
import type { ResultInfo } from '../../src/ui/result';
import { ResultScreen, resetDefeatStreakForTests } from '../../src/ui/result';
import { makeLevel } from '../helpers';

/*
 * REV-125: the rating prompt (`maybeAskForReview`, fired from `ResultScreen.enter`) and the level-break
 * interstitial (`maybeShowInterstitial`, fired on NEXT / RETRY / MENU) are both full-screen OS surfaces on
 * the same result. The review ask has priority: when it was requested on this result — or is still being
 * requested when the player leaves — the interstitial is skipped (its session counter / cooldown untouched,
 * so the next eligible result shows it). The rewarded ×2-gold button is the player's choice and is not touched.
 */

const hooks = vi.hoisted(() => ({
  review: null as null | (() => Promise<ReviewHookResult>),
  interstitialCalls: 0,
  rewarded: null as null | (() => Promise<boolean>),
}));
vi.mock('../../src/native/review', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/native/review')>()),
  maybeAskForReview: () => (hooks.review ? hooks.review() : Promise.resolve<ReviewHookResult>('disabled')),
}));
vi.mock('../../src/economy/interstitial', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/economy/interstitial')>()),
  maybeShowInterstitial: () => {
    hooks.interstitialCalls += 1;
    return Promise.resolve(true);
  },
}));
vi.mock('../../src/economy/adsFlow', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/economy/adsFlow')>();
  return {
    ...real,
    canShowRewarded: () => true,
    showRewarded: (...a: Parameters<typeof real.showRewarded>) => (hooks.rewarded ? hooks.rewarded() : real.showRewarded(...a)),
  };
});

const VIEW = { ctx: {} as CanvasRenderingContext2D, cssW: 360, cssH: 640, scale: 0.5, offsetX: 0, offsetY: 0, dpr: 1, insets: { top: 0, right: 0, bottom: 0, left: 0 } } as unknown as View;

const calls = { startLevel: [] as unknown[][], goLevels: 0 };
function fakeApp(save: SaveData): App {
  return {
    view: VIEW,
    save,
    ads: createAdSession(),
    palette: () => getPalette(false),
    goTitle() {},
    goLevels() {
      calls.goLevels += 1;
    },
    goShop() {},
    goAchievements() {},
    startLevel: (...a: unknown[]) => {
      calls.startLevel.push(a);
      return Promise.resolve(true);
    },
    go() {},
    openSettings() {},
    openHowTo() {},
    setSpeed() {},
    setLanguage() {},
    dayKey: () => '2026-12-04',
    weekKey: () => '2026-11-30',
  } as unknown as App;
}

function result(outcome: Outcome, id = 12, extra: Partial<ResultInfo> = {}): ResultScreen {
  const lvl: LevelDef = makeLevel({ id });
  const state: GameState = createState(lvl, 1);
  const ui: HudPlayUi = {
    level: lvl,
    palette: getPalette(false),
    alpha: 0,
    selectedTowerId: null,
    hoverTowerId: null,
    paused: false,
    outcome,
    stars: outcome === 'won' ? 3 : 0,
    hasNext: true,
    speed: 1,
    coinsEarned: outcome === 'won' ? 40 : 0,
    coinsTotal: 0,
    hud: { boosters: [], targeting: false, muted: false },
  };
  return new ResultScreen(fakeApp(save), {
    state,
    level: lvl,
    ui,
    earnings: { stars: ui.stars, gold: ui.coinsEarned, crystals: 0, notes: [], replayCapped: false },
    continued: false,
    achievements: { unlocked: [], crystals: 0 },
    ...extra,
  });
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const centre = (r: Rect) => ({ id: 1, x: r.x + r.w / 2, y: r.y + r.h / 2, timeMs: 0 });
function tap(s: ResultScreen, r: Rect): void {
  s.down(centre(r));
  s.up(centre(r));
}
/** The session the screen's `leave` would book into (unchanged by the interstitial mock; asserts the untouched state). */
const session = (s: ResultScreen) => (s as unknown as { app: App }).app.ads;

let save: SaveData;
beforeEach(() => {
  setSaveStorageForTests(null);
  save = defaultSave();
  save.adCounters.levelsCompleted = 9; // the interstitial's own gates would be open
  resetDefeatStreakForTests();
  hooks.review = null;
  hooks.interstitialCalls = 0;
  hooks.rewarded = null;
  calls.startLevel = [];
  calls.goLevels = 0;
});
afterEach(() => {
  setSaveStorageForTests(null);
});

describe('REV-125: the review ask has priority over the level-break interstitial', () => {
  it('review requested, then NEXT: the interstitial is skipped, navigation happens, the ad session is untouched', async () => {
    hooks.review = () => Promise.resolve('requested');
    const s = result('won');
    s.enter();
    await flush();
    expect(s.reviewBlocksInterstitial()).toBe(true);
    tap(s, RESULT.next);
    await flush();
    expect(hooks.interstitialCalls).toBe(0);
    expect(calls.startLevel).toHaveLength(1);
    expect(session(s).interstitialsShown).toBe(0);
    expect(session(s).lastAdAtMs).toBe(-Infinity);
  });

  it('NEXT while the review request is still running (the OS sheet may be opening): no interstitial either', async () => {
    let settle!: (r: ReviewHookResult) => void;
    hooks.review = () => new Promise<ReviewHookResult>((resolve) => (settle = resolve));
    const s = result('won');
    s.enter();
    await flush();
    expect(s.reviewBlocksInterstitial()).toBe(true);
    tap(s, RESULT.next);
    await flush();
    expect(hooks.interstitialCalls).toBe(0);
    expect(calls.startLevel).toHaveLength(1);
    settle('requested');
    await flush();
    expect(hooks.interstitialCalls).toBe(0);
  });

  it.each(['disabled', 'skipped', 'unavailable'] as const)('review %s, then NEXT: the interstitial runs as before', async (verdict) => {
    hooks.review = () => Promise.resolve(verdict);
    const s = result('won');
    s.enter();
    await flush();
    tap(s, RESULT.next);
    await flush();
    expect(hooks.interstitialCalls).toBe(1);
    expect(calls.startLevel).toHaveLength(1);
  });

  it('a review requested on this result also covers RETRY and MENU (every leave of this screen)', async () => {
    hooks.review = () => Promise.resolve('requested');
    for (const rect of [RESULT.retry, RESULT.menu]) {
      const s = result('won');
      s.enter();
      await flush();
      tap(s, rect);
      await flush();
    }
    expect(hooks.interstitialCalls).toBe(0);
    expect(calls.startLevel).toHaveLength(1);
    expect(calls.goLevels).toBe(1);
  });

  it('re-entering the screen (back from the How-to card) keeps a recorded ask', async () => {
    let asks = 0;
    hooks.review = () => Promise.resolve(asks++ === 0 ? 'requested' : 'skipped');
    const s = result('won');
    s.enter();
    await flush();
    s.enter(); // app.go(result) after HowToScreen closes
    await flush();
    expect(asks).toBe(1);
    expect(s.reviewBlocksInterstitial()).toBe(true);
    tap(s, RESULT.next);
    await flush();
    expect(hooks.interstitialCalls).toBe(0);
    expect(calls.startLevel).toHaveLength(1);
  });

  it('a rejected hook (belt and braces) counts as no ask: the interstitial runs', async () => {
    hooks.review = () => Promise.reject(new Error('plugin exploded'));
    const s = result('won');
    s.enter();
    await flush();
    tap(s, RESULT.next);
    await flush();
    expect(hooks.interstitialCalls).toBe(1);
  });

  it('the rewarded ×2 gold stays the player’s choice after a review was requested', async () => {
    hooks.review = () => Promise.resolve('requested');
    hooks.rewarded = () => Promise.resolve(true);
    const s = result('won');
    s.enter();
    await flush();
    const gold = save.gold;
    expect(s.extras().doubleGold).not.toBeNull();
    s.doubleGold();
    await flush();
    expect(s.extras().doubled).toBe(true);
    expect(save.gold).toBe(gold + 40);
    // and leaving afterwards still skips the interstitial
    tap(s, RESULT.next);
    await flush();
    expect(hooks.interstitialCalls).toBe(0);
    expect(calls.startLevel).toHaveLength(1);
  });
});
