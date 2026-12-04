/**
 * Level-break interstitial policy (ECONOMY.md §5.1) on top of `adsFlow.ts`'s session and provider.
 * Its only caller is the result screen, so it lives in that lazy chunk (PERF-12) rather than in the
 * eager bundle with the rewarded-video rules the play HUD needs.
 *
 * Owned by the Frontend Engineer.
 */
import type { SaveData } from '../ui/save';
import type { AdsProvider } from './ads';
import type { AdSession } from './adsFlow';
import { currentAds } from './adsFlow';
import { INTERSTITIAL_RULES } from './catalog';
import { interstitialsDisabled } from './entitlements';

/** Call once per result screen (win or loss) before deciding on an interstitial. */
export function onResultShown(session: AdSession): void {
  session.rewardedOnResult = false;
}

export type InterstitialBlock = 'disabled' | 'unavailable' | 'tooEarly' | 'defeatStreak' | 'notNth' | 'cooldown' | 'sessionCap' | 'rewarded';

/** Longest defeat streak (`save.defeats`, the skip offer's count) on a level not yet cleared. */
export function unclearedDefeatStreak(save: SaveData): number {
  return Math.max(0, ...Object.entries(save.defeats).map(([id, n]) => (save.stars[id] ? 0 : n)));
}

/**
 * Why an interstitial may not fire now, or null when it may (ECONOMY.md §5.1). The one side effect:
 * a win count below the session's anchor (progress was reset) moves the anchor down to it.
 */
export function interstitialBlockedBy(session: AdSession, save: SaveData, nowMs: number, available: boolean): InterstitialBlock | null {
  session.winsAtLastAd = Math.min(session.winsAtLastAd, save.adCounters.levelsCompleted);
  if (interstitialsDisabled(save)) return 'disabled';
  if (!available) return 'unavailable';
  if (save.adCounters.levelsCompleted <= INTERSTITIAL_RULES.minLevelsCompleted) return 'tooEarly';
  if (unclearedDefeatStreak(save) >= INTERSTITIAL_RULES.noneFromDefeatStreak) return 'defeatStreak';
  if (session.interstitialsShown >= INTERSTITIAL_RULES.sessionCap) return 'sessionCap';
  if (INTERSTITIAL_RULES.skipAfterRewarded && session.rewardedOnResult) return 'rewarded';
  if (save.adCounters.levelsCompleted - session.winsAtLastAd < INTERSTITIAL_RULES.everyNthCompletedLevel) return 'notNth';
  if (nowMs - session.lastAdAtMs < INTERSTITIAL_RULES.minMsSinceLastAd) return 'cooldown';
  return null;
}

/**
 * Show the level-break interstitial when every rule allows it. Resolves true iff an ad was shown;
 * never rejects, never blocks the caller's navigation on failure.
 *
 * Clocks (REV-126, the `adsFlow.showRewarded` pattern of REV-25): the gate is checked at `nowMs`;
 * `session.lastAdAtMs` — the start of the 120 s cooldown — is the time the ad was DISMISSED,
 * re-sampled from `clock` after the await, so a 30 s video does not start its cooldown 30 s early.
 * Production callers pass nothing (`Date.now` before and after); tests pass a fixed `nowMs` (booked
 * as is) or a `clock` they advance inside the fake provider.
 */
export async function maybeShowInterstitial(session: AdSession, save: SaveData, nowMs?: number, ads: AdsProvider = currentAds(), clock?: () => number): Promise<boolean> {
  const sample: (() => number) | null = clock ?? (nowMs === undefined ? Date.now : null);
  const startMs = nowMs ?? (sample ?? Date.now)();
  if (interstitialBlockedBy(session, save, startMs, ads.isAvailable())) return false;
  let shown = false;
  try {
    shown = await ads.showInterstitial();
  } catch {
    shown = false;
  }
  if (shown) {
    session.interstitialsShown += 1;
    session.winsAtLastAd = save.adCounters.levelsCompleted;
    session.lastAdAtMs = sample ? Math.max(startMs, sample()) : startMs;
  }
  return shown;
}
