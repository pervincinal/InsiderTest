import { beforeEach, describe, expect, it } from 'vitest';
import type { SaveData } from '../../src/ui/save';
import { defaultSave, setSaveStorageForTests } from '../../src/ui/save';
import type { AdSession } from '../../src/economy/adsFlow';
import { createAdSession, rewardedUsedToday, showRewarded } from '../../src/economy/adsFlow';
import { createFakeAds } from '../../src/economy/fakeAds';

/*
 * REV-130: `showRewarded` serialises per placement. Two overlapping calls for the same placement both
 * passed `canShowRewarded` (the counter is booked only after the video), so with a provider that does not
 * serialise shows (the dev fake) a double tap could count — and reward — twice and exceed the daily cap.
 * The second call now resolves false without reaching the provider; other placements are independent.
 */

const T0 = new Date(2026, 8, 13, 12, 0, 0).getTime();
let save: SaveData;
let session: AdSession;

beforeEach(() => {
  setSaveStorageForTests(null);
  save = defaultSave();
  session = createAdSession();
});

describe('showRewarded in-flight guard (REV-130)', () => {
  it('two overlapping calls for one placement: one video, one booking', async () => {
    const ads = createFakeAds(10);
    const [a, b] = await Promise.all([showRewarded(session, save, 'rv_double_gold', T0, ads), showRewarded(session, save, 'rv_double_gold', T0, ads)]);
    expect([a, b]).toEqual([true, false]);
    expect(ads.rewarded).toBe(1);
    expect(rewardedUsedToday(save, 'rv_double_gold', T0)).toBe(1);
    expect(session.rewardedShown).toBe(1);
  });

  it('a burst at the cap never exceeds it', async () => {
    const ads = createFakeAds(5);
    save.adCounters = { ...save.adCounters, day: '2026-09-13', rewardedByPlacement: { rv_double_gold: 4 } }; // dailyCap 5: one left
    const results = await Promise.all([1, 2, 3].map(() => showRewarded(session, save, 'rv_double_gold', T0, ads)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(rewardedUsedToday(save, 'rv_double_gold', T0)).toBe(5);
    expect(ads.rewarded).toBe(1);
  });

  it('different placements may overlap', async () => {
    const ads = createFakeAds(10);
    const [a, b] = await Promise.all([showRewarded(session, save, 'rv_double_gold', T0, ads), showRewarded(session, save, 'rv_continue', T0, ads)]);
    expect([a, b]).toEqual([true, true]);
    expect(ads.rewarded).toBe(2);
  });

  it('the guard is released after the video (reward, no reward, or a throwing provider)', async () => {
    const ads = createFakeAds(5);
    ads.rewardNext = false;
    expect(await showRewarded(session, save, 'rv_double_gold', T0, ads)).toBe(false);
    ads.rewardNext = true;
    expect(await showRewarded(session, save, 'rv_double_gold', T0, ads)).toBe(true);
    const broken = { ...ads, showRewarded: () => Promise.reject(new Error('sdk')) };
    expect(await showRewarded(session, save, 'rv_continue', T0, broken)).toBe(false);
    expect(await showRewarded(session, save, 'rv_continue', T0, ads)).toBe(true);
  });
});
