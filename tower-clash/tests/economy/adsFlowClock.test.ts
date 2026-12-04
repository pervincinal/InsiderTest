import { beforeEach, describe, expect, it } from 'vitest';
import type { SaveData } from '../../src/ui/save';
import { defaultSave, setSaveStorageForTests } from '../../src/ui/save';
import type { AdSession } from '../../src/economy/adsFlow';
import { createAdSession, rewardedCooldownLeft, rewardedUsedToday, showRewarded } from '../../src/economy/adsFlow';
import { interstitialBlockedBy, maybeShowInterstitial } from '../../src/economy/interstitial';
import type { AdsProvider } from '../../src/economy/ads';
import { INTERSTITIAL_RULES } from '../../src/economy/catalog';
import { createFakeAds } from '../../src/economy/fakeAds';
import { dayKey } from '../../src/economy/wallet';

/*
 * REV-25: a rewarded video takes time. The cap / cooldown gate is checked when the player taps,
 * but the booking — cooldown start, per-day counter — is the moment the video finished: the clock
 * is re-sampled after the provider resolves. Local-time dates, so the midnight case holds in any
 * runner zone.
 */

const VIDEO_MS = 30_000;
let save: SaveData;
let session: AdSession;

beforeEach(() => {
  setSaveStorageForTests(null);
  save = defaultSave();
  session = createAdSession();
});

/** A fake provider whose videos (rewarded and interstitial) advance the injected clock by `VIDEO_MS` before they resolve. */
function slowAds(clock: { now: number }): AdsProvider {
  const fake = createFakeAds();
  return {
    ...fake,
    async showRewarded(placementId: string) {
      clock.now += VIDEO_MS;
      return fake.showRewarded(placementId);
    },
    async showInterstitial() {
      clock.now += VIDEO_MS;
      return fake.showInterstitial();
    },
  };
}

/*
 * REV-126: the same rule for the level-break interstitial — `session.lastAdAtMs` (the 120 s cooldown's start)
 * is the moment the ad was dismissed, not the moment the policy was asked.
 */
describe('maybeShowInterstitial books the post-ad time (REV-126)', () => {
  beforeEach(() => {
    save.adCounters.levelsCompleted = INTERSTITIAL_RULES.minLevelsCompleted + 1; // the gate is open
  });

  it('the cooldown runs from the end of the ad, not from the tap', async () => {
    const clock = { now: new Date(2026, 8, 13, 12, 0, 0).getTime() };
    const tapMs = clock.now;
    expect(await maybeShowInterstitial(session, save, undefined, slowAds(clock), () => clock.now)).toBe(true);
    expect(clock.now).toBe(tapMs + VIDEO_MS);
    expect(session.lastAdAtMs).toBe(tapMs + VIDEO_MS);
    expect(session.interstitialsShown).toBe(1);
    // VIDEO_MS longer than a booking at the tap would give (the Nth gate is opened first: it is checked before the cooldown)
    save.adCounters.levelsCompleted += INTERSTITIAL_RULES.everyNthCompletedLevel;
    expect(interstitialBlockedBy(session, save, tapMs + INTERSTITIAL_RULES.minMsSinceLastAd, true)).toBe('cooldown');
    expect(interstitialBlockedBy(session, save, tapMs + VIDEO_MS + INTERSTITIAL_RULES.minMsSinceLastAd - 1, true)).toBe('cooldown');
    expect(interstitialBlockedBy(session, save, tapMs + VIDEO_MS + INTERSTITIAL_RULES.minMsSinceLastAd, true)).toBeNull();
  });

  it('a fixed nowMs without a clock (the unit-test style) is booked as is', async () => {
    const t0 = new Date(2026, 8, 13, 12, 0, 0).getTime();
    expect(await maybeShowInterstitial(session, save, t0, createFakeAds())).toBe(true);
    expect(session.lastAdAtMs).toBe(t0);
  });

  it('with no clock arguments the real clock is sampled after the ad (the production call)', async () => {
    const fake = createFakeAds();
    let dismissedAt = 0;
    const ads: AdsProvider = {
      ...fake,
      async showInterstitial() {
        await new Promise((r) => setTimeout(r, 15));
        dismissedAt = Date.now();
        return fake.showInterstitial();
      },
    };
    const before = Date.now();
    expect(await maybeShowInterstitial(session, save, undefined, ads)).toBe(true);
    expect(session.lastAdAtMs).toBeGreaterThanOrEqual(dismissedAt);
    expect(session.lastAdAtMs).toBeGreaterThan(before);
    expect(session.lastAdAtMs).toBeLessThanOrEqual(Date.now());
  });

  it('a blocked or unshown ad books nothing', async () => {
    const clock = { now: new Date(2026, 8, 13, 12, 0, 0).getTime() };
    const fake = createFakeAds();
    const unshown: AdsProvider = { ...fake, showInterstitial: async () => false };
    expect(await maybeShowInterstitial(session, save, undefined, unshown, () => clock.now)).toBe(false);
    expect(session.lastAdAtMs).toBe(-Infinity);
    expect(session.interstitialsShown).toBe(0);
  });
});

describe('showRewarded books the post-ad time (REV-25)', () => {
  it('cooldown and last-ad time are the moment the video finished, not the tap', async () => {
    const clock = { now: new Date(2026, 8, 13, 12, 0, 0).getTime() };
    const tapMs = clock.now;
    const ads = slowAds(clock);
    expect(await showRewarded(session, save, 'rv_double_gold', undefined, ads, () => clock.now)).toBe(true);
    expect(clock.now).toBe(tapMs + VIDEO_MS);
    expect(session.lastRewardedAtMs['rv_double_gold']).toBe(tapMs + VIDEO_MS);
    expect(session.lastAdAtMs).toBe(tapMs + VIDEO_MS);
    // the cooldown runs from the end of the video: VIDEO_MS longer than a booking at the tap would give
    const def = (await import('../../src/economy/catalog')).AD_PLACEMENTS.find((p) => p.id === 'rv_double_gold')!;
    expect(rewardedCooldownLeft(session, 'rv_double_gold', tapMs + VIDEO_MS)).toBe(def.cooldownMs);
    expect(rewardedCooldownLeft(session, 'rv_double_gold', tapMs + def.cooldownMs)).toBe(VIDEO_MS);
  });

  it('a video that spans local midnight counts on the new day', async () => {
    const clock = { now: new Date(2026, 8, 13, 23, 59, 45).getTime() };
    const tapDay = dayKey(clock.now);
    expect(tapDay).toBe('2026-09-13');
    // an earlier video today on another placement, so the roll-over is visible
    save.adCounters = { ...save.adCounters, day: tapDay, rewardedByPlacement: { rv_continue: 1 } };
    const ads = slowAds(clock);
    expect(await showRewarded(session, save, 'rv_double_gold', undefined, ads, () => clock.now)).toBe(true);
    const doneDay = dayKey(clock.now);
    expect(doneDay).toBe('2026-09-14');
    expect(save.adCounters.day).toBe(doneDay);
    expect(save.adCounters.rewardedByPlacement).toEqual({ rv_double_gold: 1 });
    expect(rewardedUsedToday(save, 'rv_continue', clock.now)).toBe(0);
    expect(session.lastRewardedAtMs['rv_double_gold']).toBe(clock.now);
  });

  it('a fixed nowMs without a clock (the unit-test style) is booked as is', async () => {
    const t0 = new Date(2026, 8, 13, 12, 0, 0).getTime();
    const ads = createFakeAds();
    expect(await showRewarded(session, save, 'rv_double_gold', t0, ads)).toBe(true);
    expect(session.lastRewardedAtMs['rv_double_gold']).toBe(t0);
    expect(session.lastAdAtMs).toBe(t0);
  });

  it('with no arguments the real clock is sampled after the ad: never booked before the tap', async () => {
    const before = Date.now();
    const fake = createFakeAds();
    const ads: AdsProvider = {
      ...fake,
      async showRewarded(placementId: string) {
        await new Promise((r) => setTimeout(r, 5));
        return fake.showRewarded(placementId);
      },
    };
    expect(await showRewarded(session, save, 'rv_double_gold', undefined, ads)).toBe(true);
    expect(session.lastAdAtMs).toBeGreaterThanOrEqual(before);
    expect(session.lastAdAtMs).toBeLessThanOrEqual(Date.now());
    expect(save.adCounters.day).toBe(dayKey(session.lastAdAtMs));
  });
});
