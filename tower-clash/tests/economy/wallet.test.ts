import { beforeEach, describe, expect, it } from 'vitest';
import type { SaveData } from '../../src/ui/save';
import { SAVE_KEY, SAVE_KEY_V2, defaultSave, loadSaveFrom, resetProgress, setSaveStorageForTests } from '../../src/ui/save';
import { claimDaily, dailyStatus, dayKey, earnCrystals, earnGold, payMilestones, recordResult, spendCrystals, spendGold } from '../../src/economy/wallet';
import { CONVERSION_PACKS, buyBoosterCrate, conversionGold, convertCrystals, goldTradeState, grantProduct, restorePurchases, tradeGold, treeComplete, tryGrantProduct } from '../../src/economy/purchases';
import { boosterDiscount, boosterPrice, equippedSkin, highestClearedLevel, interstitialsDisabled, ownsProduct, spriteSkinId } from '../../src/economy/entitlements';
import { shopSkins, skinFamily, visibleProducts } from '../../src/economy/shopListing';
import { HELMET_SKINS, ROOF_SKINS, THEME_IDS } from '../../src/render/sprites';
import { modifiersFromSave, upgradeTier } from '../../src/ui/upgrades';
import { commanderSummary } from '../../src/ui/upgradesSummary';
import { buyUpgrade, upgradeCost } from '../../src/ui/shopUpgrades';
import { COMMANDER_UPGRADES, CONVERSION, CRYSTAL_SERVICES, EARN_RULES, GOLD_TRADE, IAP_PRODUCTS, SKINS } from '../../src/economy/catalog';
import type { StoreProvider } from '../../src/economy/store';
import { makeLevel } from '../helpers';

function memStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

let store: ReturnType<typeof memStore>;
let save: SaveData;

beforeEach(() => {
  store = memStore();
  setSaveStorageForTests(store);
  save = defaultSave();
});

const NOON = new Date(2026, 8, 13, 12, 0, 0).getTime(); // local 2026-09-13
const DAY = 86_400_000;

describe('balances', () => {
  it('earn adds, spend deducts, never negative, and every change persists', () => {
    expect(earnGold(save, 25)).toBe(25);
    expect(earnCrystals(save, 7)).toBe(7);
    expect(spendGold(save, 30)).toBe(false);
    expect(save.gold).toBe(25);
    expect(spendGold(save, 25)).toBe(true);
    expect(save.gold).toBe(0);
    expect(spendCrystals(save, -1)).toBe(false);
    expect(spendCrystals(save, 7)).toBe(true);
    expect(save.crystals).toBe(0);
    expect(earnGold(save, -50)).toBe(0);
    expect(earnGold(save, Number.NaN)).toBe(0);
    const written = JSON.parse(store.dump()[SAVE_KEY]!) as { gold: number; crystals: number; version: number };
    expect(written).toMatchObject({ gold: 0, crystals: 0, version: 3 });
  });
});

describe('crystals → gold conversion (ECONOMY.md §2)', () => {
  it('pays goldPerCrystal per crystal for a catalog pack, persists, and refuses odd sizes or an empty wallet', () => {
    const [small, mid] = CONVERSION_PACKS as [number, number, ...number[]];
    expect(CONVERSION_PACKS).toEqual(CONVERSION.packsCrystals);
    expect(conversionGold(small)).toBe(small * CONVERSION.goldPerCrystal);
    save.crystals = mid;
    expect(convertCrystals(save, small + 1)).toBeNull(); // not an offered pack
    expect(convertCrystals(save, mid + 1)).toBeNull(); // not offered either
    expect(save).toMatchObject({ crystals: mid, gold: 0 });
    expect(convertCrystals(save, small)).toBe(small * CONVERSION.goldPerCrystal);
    expect(save).toMatchObject({ crystals: mid - small, gold: small * CONVERSION.goldPerCrystal });
    expect(convertCrystals(save, mid)).toBeNull(); // unaffordable now: nothing changes
    expect(save).toMatchObject({ crystals: mid - small, gold: small * CONVERSION.goldPerCrystal });
    const written = JSON.parse(store.dump()[SAVE_KEY]!) as { gold: number; crystals: number };
    expect(written).toEqual(expect.objectContaining({ gold: small * CONVERSION.goldPerCrystal, crystals: mid - small }));
  });

  it('convertCrystals never turns gold into crystals (the way back is tradeGold, AUD-B8)', () => {
    save.gold = 10_000;
    expect(convertCrystals(save, CONVERSION_PACKS[0]!)).toBeNull();
    expect(save.crystals).toBe(0);
    expect(save.gold).toBe(10_000);
  });
});

describe('gold → crystals trade (AUD-B8, ECONOMY.md §3.7)', () => {
  const maxTree = (): Record<string, number> => Object.fromEntries(COMMANDER_UPGRADES.map((d) => [d.id, d.maxTier as number]));

  it('is locked until every Commander track is at its cap — one tier short is still locked', () => {
    save.gold = 10_000;
    const tiers = maxTree();
    tiers.booster_cost = tiers.booster_cost! - 1;
    save.upgrades = tiers;
    expect(treeComplete(save)).toBe(false);
    expect(goldTradeState(save, NOON)).toBe('locked');
    expect(tradeGold(save, NOON)).toBeNull();
    expect(save).toMatchObject({ gold: 10_000, crystals: 0, goldTradeDay: '' });
    save.upgrades = maxTree();
    expect(treeComplete(save)).toBe(true);
    expect(goldTradeState(save, NOON)).toBe('ready');
  });

  it('800 gold → 5 crystals once per local day, persisted; short of gold = nothing; the next day trades again', () => {
    save.upgrades = maxTree();
    save.gold = GOLD_TRADE.gold - 1;
    expect(goldTradeState(save, NOON)).toBe('short');
    expect(tradeGold(save, NOON)).toBeNull();
    save.gold = GOLD_TRADE.gold * 3;
    expect(tradeGold(save, NOON)).toBe(5);
    expect(save).toMatchObject({ gold: GOLD_TRADE.gold * 2, crystals: 5, goldTradeDay: dayKey(NOON) });
    const written = JSON.parse(store.dump()[SAVE_KEY]!) as SaveData;
    expect(written).toMatchObject({ gold: GOLD_TRADE.gold * 2, crystals: 5, goldTradeDay: dayKey(NOON) });
    expect(goldTradeState(save, NOON + 3_600_000)).toBe('done');
    expect(tradeGold(save, NOON + 3_600_000)).toBeNull(); // same day: refused, nothing moves
    expect(save).toMatchObject({ gold: GOLD_TRADE.gold * 2, crystals: 5 });
    expect(tradeGold(save, NOON + DAY)).toBe(5);
    expect(save).toMatchObject({ gold: GOLD_TRADE.gold, crystals: 10, goldTradeDay: dayKey(NOON + DAY) });
  });

  it('the day survives a reload, a bad day key loads as never, and a progress reset clears it with the tree', () => {
    save.upgrades = maxTree();
    save.gold = GOLD_TRADE.gold;
    tradeGold(save, NOON);
    const loaded = loadSaveFrom(store);
    expect(loaded.goldTradeDay).toBe(dayKey(NOON));
    expect(goldTradeState(loaded, NOON)).toBe('done');
    store.setItem(SAVE_KEY, JSON.stringify({ ...loaded, goldTradeDay: 'tomorrow' }));
    expect(loadSaveFrom(store).goldTradeDay).toBe('');
    resetProgress(save);
    expect(save.goldTradeDay).toBe('');
    expect(goldTradeState(save, NOON)).toBe('locked');
  });
});

describe('booster crate (ECONOMY.md §3.1)', () => {
  it('60 crystals → 5 / 3 / 2 charges, stacking with owned charges; unaffordable = nothing', () => {
    const crate = CRYSTAL_SERVICES.boosterCrate;
    expect(buyBoosterCrate(save)).toBeNull();
    expect(save.charges).toEqual({ overdrive: 0, freeze: 0, airstrike: 0 });
    save.crystals = crate.costCrystals * 2 - 1;
    save.charges.freeze = 1;
    expect(buyBoosterCrate(save)).toEqual(crate.charges);
    expect(save.charges).toEqual({ overdrive: 5, freeze: 4, airstrike: 2 });
    expect(save.crystals).toBe(crate.costCrystals - 1);
    expect(buyBoosterCrate(save)).toBeNull();
    expect(save.charges).toEqual({ overdrive: 5, freeze: 4, airstrike: 2 });
    const written = JSON.parse(store.dump()[SAVE_KEY]!) as { charges: typeof save.charges };
    expect(written.charges).toEqual({ overdrive: 5, freeze: 4, airstrike: 2 });
  });
});

describe('grantProduct', () => {
  it('applies the catalog grants exactly once per transaction id', () => {
    const first = grantProduct(save, 'crystals_100', 'tx-1');
    expect(first).toMatchObject({ crystals: 100, gold: 0, noAds: false, premium: false });
    expect(save.crystals).toBe(100);
    expect(grantProduct(save, 'crystals_100', 'tx-1')).toBeNull(); // retry of the same transaction
    expect(save.crystals).toBe(100);
    expect(grantProduct(save, 'crystals_100', 'tx-2')).not.toBeNull();
    expect(save.crystals).toBe(200);
    expect(save.purchases).toEqual(['tx-1', 'tx-2']);
  });

  it('REV-20: a consumable is granted once per transaction id, the same id again is a duplicate, and never without an id', () => {
    const first = tryGrantProduct(save, 'crystals_100', 'tx-1');
    expect(first).toMatchObject({ crystals: 100 });
    expect(save.crystals).toBe(100);
    expect(tryGrantProduct(save, 'crystals_100', 'tx-1')).toBe('duplicate');
    expect(save.crystals).toBe(100);
    // RevenueCat "already purchased" (Play ITEM_ALREADY_OWNED on an unconsumed pack): ok, no id
    expect(tryGrantProduct(save, 'crystals_100')).toBe('unverified');
    expect(tryGrantProduct(save, 'crystals_100', undefined)).toBe('unverified');
    expect(save.crystals).toBe(100);
    expect(save.purchases).toEqual(['tx-1']);
    expect(grantProduct(save, 'crystals_100')).toBeNull();
    expect(save.crystals).toBe(100);
    expect(tryGrantProduct(save, 'nope', 'tx-x')).toBe('unknown');
  });

  it('REV-92: `saved` tells whether the grant reached storage (false while the write is refused: in memory only)', () => {
    expect(grantProduct(save, 'crystals_100', 'tx-1')).toMatchObject({ crystals: 100, saved: true });
    expect(JSON.parse(store.dump()[SAVE_KEY]!)).toMatchObject({ crystals: 100, purchases: ['tx-1'] });
    const refusing = { ...memStore(), setItem: () => { throw new DOMException('quota', 'QuotaExceededError'); } };
    setSaveStorageForTests(refusing);
    expect(grantProduct(save, 'crystals_100', 'tx-2')).toMatchObject({ crystals: 100, saved: false });
    expect(save.crystals).toBe(200); // the player paid: granted in memory either way
    expect(save.purchases).toEqual(['tx-1', 'tx-2']);
    setSaveStorageForTests(store);
    loadSaveFrom(store); // drops the refused write's retry
    expect(grantProduct(save, 'remove_ads')).toMatchObject({ noAds: true, saved: true });
  });

  it('REV-20: a non-consumable without an id (restore on a fresh save) is still granted once, then owned', () => {
    const g = tryGrantProduct(save, 'remove_ads');
    expect(g).toMatchObject({ noAds: true });
    expect(save.entitlements.noAds).toBe(true);
    expect(save.purchases).toEqual(['owned:remove_ads']);
    expect(tryGrantProduct(save, 'remove_ads')).toBe('owned');
    expect(tryGrantProduct(save, 'remove_ads', 'tx-r2')).toBe('owned');
    expect(save.purchases).toEqual(['owned:remove_ads']);
  });

  it('non-consumables set entitlements, grant skins and are never granted twice', () => {
    const g = grantProduct(save, 'premium_bundle', 'tx-p');
    expect(g).toMatchObject({ crystals: 600, noAds: true, premium: true, skins: ['roof_gold', 'helmet_royal'] });
    expect(save.entitlements).toEqual({ noAds: true, premium: true, starterPack: false });
    expect(ownsProduct(save, 'premium_bundle')).toBe(true);
    expect(interstitialsDisabled(save)).toBe(true);
    expect(grantProduct(save, 'premium_bundle', 'tx-p2')).toBeNull(); // a second transaction still does not double-grant
    expect(save.crystals).toBe(600);
    expect(grantProduct(save, 'premium_bundle')).toBeNull(); // restore without an id
    const starter = grantProduct(save, 'starter_pack', 'tx-s');
    expect(starter).toMatchObject({ crystals: 400, gold: 400, skins: ['helmet_bronze'] });
    expect(save.entitlements.starterPack).toBe(true);
    expect(grantProduct(save, 'nope', 'tx-x')).toBeNull();
  });

  it('visibleProducts keeps owned packs (shown as OWNED), swaps premium bundle for the upgrade, hides LiveOps', () => {
    const ids = () => visibleProducts(save).map((p) => p.id);
    for (let lv = 1; lv <= 8; lv++) save.stars[String(lv)] = 1; // past the Starter Pack gate (level 8, a later session)
    expect(ids()).toEqual(['crystals_100', 'crystals_550', 'crystals_1200', 'crystals_2600', 'crystals_7000', 'starter_pack', 'remove_ads', 'premium_bundle']);
    grantProduct(save, 'remove_ads', 'tx-r');
    expect(ids()).toContain('premium_upgrade'); // nobody pays for no-ads twice
    expect(ids()).not.toContain('premium_bundle');
    expect(ids()).toContain('remove_ads'); // listed as OWNED
    grantProduct(save, 'premium_upgrade', 'tx-u');
    expect(ids()).toEqual(['crystals_100', 'crystals_550', 'crystals_1200', 'crystals_2600', 'crystals_7000', 'starter_pack', 'remove_ads', 'premium_upgrade']);
    expect(IAP_PRODUCTS.some((p) => p.availability === 'liveops')).toBe(true); // Phase C products are never listed
    expect(ids()).not.toContain('weekend_pack');
  });

  it('the Starter Pack is listed only after level 8 is cleared and never in the first session (ECONOMY.md §4, AUD-B14); an owner always sees it', () => {
    const listed = (firstSession = false) => visibleProducts(save, firstSession).some((p) => p.id === 'starter_pack');
    expect(IAP_PRODUCTS.find((p) => p.id === 'starter_pack')).toMatchObject({ minClearedLevel: 8, notFirstSession: true });
    expect(highestClearedLevel(save)).toBe(0);
    expect(listed()).toBe(false);
    for (let lv = 1; lv <= 7; lv++) save.stars[String(lv)] = 3;
    expect(highestClearedLevel(save)).toBe(7);
    expect(listed()).toBe(false); // level 5 (the pre-AUD-B14 gate) and 7: not yet
    save.stars['8'] = 0; // played, never won: not cleared
    expect(listed()).toBe(false);
    save.stars['8'] = 1;
    expect(highestClearedLevel(save)).toBe(8);
    expect(listed()).toBe(true); // a later session
    expect(listed(true)).toBe(false); // the session that started with no level won: held back, whatever was cleared since
    // the other bundles never had a gate, in either session
    const fresh = defaultSave();
    const others = ['crystals_100', 'crystals_550', 'crystals_1200', 'crystals_2600', 'crystals_7000', 'remove_ads', 'premium_bundle'];
    expect(visibleProducts(fresh).map((p) => p.id)).toEqual(others);
    expect(visibleProducts(save, true).map((p) => p.id)).toEqual(others);
    // restored on a fresh install before level 8, in its first session: shown as OWNED, not hidden
    grantProduct(fresh, 'starter_pack');
    expect(visibleProducts(fresh, true).some((p) => p.id === 'starter_pack')).toBe(true);
  });

  it('restorePurchases grants owned non-consumables idempotently and ignores consumables', async () => {
    const fake: StoreProvider = {
      init: async () => undefined,
      getProducts: async () => [],
      purchase: async (id) => ({ ok: false, productId: id, error: 'unavailable' }),
      restore: async () => ['remove_ads', 'crystals_100', 'remove_ads'],
      isAvailable: () => true,
      getSupportId: async () => null,
    };
    expect(await restorePurchases(save, fake)).toEqual(['remove_ads']);
    expect(save.entitlements.noAds).toBe(true);
    expect(save.crystals).toBe(50); // remove_ads grants 50; the crystal pack is not restored
    expect(await restorePurchases(save, fake)).toEqual([]);
    expect(save.crystals).toBe(50);
  });

  it('REV-91: restorePurchases delivers consumable transactions once (a duplicate afterwards) and still ignores bare consumable ids', async () => {
    const fake: StoreProvider = {
      init: async () => undefined,
      getProducts: async () => [],
      purchase: async (id) => ({ ok: false, productId: id, error: 'unavailable' }),
      restore: async () => [
        'crystals_100', // a pack named without a transaction: nothing to dedupe on, ignored (as before)
        { productId: 'crystals_100', transactionId: 'GPA.pending' }, // the deferred payment the store completed
        { productId: 'crystals_550', transactionId: '' }, // no id: ignored
        { productId: 'nope', transactionId: 'GPA.x' }, // not in the catalog
      ],
      isAvailable: () => true,
      getSupportId: async () => null,
    };
    expect(await restorePurchases(save, fake)).toEqual(['crystals_100']);
    expect(save.crystals).toBe(100);
    expect(save.purchases).toEqual(['GPA.pending']);
    expect(await restorePurchases(save, fake)).toEqual([]);
    expect(save.crystals).toBe(100);
    expect(grantProduct(save, 'crystals_100', 'GPA.pending')).toBeNull(); // the shop's own grant of that transaction: a duplicate too
  });

  /** A store that reports `owned` from restore() (RevenueCat after a reinstall / on a second device). */
  const restoringStore = (owned: string[]): StoreProvider => ({
    init: async () => undefined,
    getProducts: async () => [],
    purchase: async (id) => ({ ok: true, productId: id, transactionId: `tx-${id}-again` }),
    restore: async () => owned,
    isAvailable: () => true,
    getSupportId: async () => null,
  });
  const ONE_TIME = ['starter_pack', 'remove_ads', 'premium_upgrade'];

  it('ECON-12 (2) grant once per purchase: a fresh save restores the currency once, every later restore adds nothing', async () => {
    // bought on device A: currency once
    const deviceA = defaultSave();
    for (const id of ONE_TIME) expect(grantProduct(deviceA, id, `tx-${id}`)).not.toBeNull();
    expect({ gold: deviceA.gold, crystals: deviceA.crystals }).toEqual({ gold: 400, crystals: 400 + 50 + 550 });
    // the store reports them again on device A (restore button, launch-time restore): nothing moves
    expect(await restorePurchases(deviceA, restoringStore(ONE_TIME))).toEqual([]);
    expect({ gold: deviceA.gold, crystals: deviceA.crystals }).toEqual({ gold: 400, crystals: 1000 });
    // reinstall (fresh save): the first restore grants once — the player paid — and the second does not
    for (const owned of [ONE_TIME, ['premium_bundle']]) {
      const fresh = defaultSave();
      const first = await restorePurchases(fresh, restoringStore(owned));
      expect(first).toEqual(owned);
      const afterFirst = { gold: fresh.gold, crystals: fresh.crystals, skins: [...fresh.skins.owned], purchases: [...fresh.purchases] };
      expect(afterFirst.purchases).toEqual(owned.map((id) => `owned:${id}`));
      for (let i = 0; i < 3; i++) expect(await restorePurchases(fresh, restoringStore(owned))).toEqual([]);
      // a store re-purchase of an owned non-consumable (StoreKit answers ok) does not pay again either
      for (const id of owned) expect(grantProduct(fresh, id, `tx-${id}-again`)).toBeNull();
      expect({ gold: fresh.gold, crystals: fresh.crystals, skins: fresh.skins.owned, purchases: fresh.purchases }).toEqual(afterFirst);
    }
  });

  it('a reset keeps the ownership marks, so a restore after "reset progress" does not re-pay the currency', async () => {
    grantProduct(save, 'premium_bundle', 'tx-p');
    save.crystals = 0;
    resetProgress(save);
    expect(save.purchases).toEqual(['tx-p', 'owned:premium_bundle']);
    expect(await restorePurchases(save, restoringStore(['premium_bundle']))).toEqual([]);
    expect(save.crystals).toBe(0);
    expect(save.skins.owned).toEqual(['roof_gold', 'helmet_royal']);
  });

  it('an owned product whose entitlement went missing is re-ensured (skins, flags) without paying currency again', async () => {
    grantProduct(save, 'premium_bundle', 'tx-p');
    grantProduct(save, 'starter_pack', 'tx-s');
    const balances = { gold: save.gold, crystals: save.crystals };
    // a hand-edited / partially restored save: the marks are there, the goods are not
    save.skins.owned = ['roof_slate'];
    save.entitlements = { noAds: false, premium: false, starterPack: false };
    store.removeItem(SAVE_KEY);
    expect(await restorePurchases(save, restoringStore(['premium_bundle', 'starter_pack']))).toEqual([]);
    expect(save.skins.owned).toEqual(['roof_slate', 'roof_gold', 'helmet_royal', 'helmet_bronze']);
    expect(save.entitlements).toEqual({ noAds: true, premium: true, starterPack: true });
    expect(interstitialsDisabled(save)).toBe(true);
    expect({ gold: save.gold, crystals: save.crystals }).toEqual(balances);
    expect(JSON.parse(store.getItem(SAVE_KEY) ?? 'null')?.entitlements).toEqual({ noAds: true, premium: true, starterPack: true }); // persisted
    // already whole: nothing to write
    store.removeItem(SAVE_KEY);
    expect(grantProduct(save, 'premium_bundle')).toBeNull();
    expect(store.getItem(SAVE_KEY)).toBeNull();
  });
});

describe('earn rules on a result', () => {
  const level = makeLevel({ id: 3, star3: 30_000, star2: 60_000 });

  it('first clear pays 10 per star, an improvement pays the delta, a repeat pays replay gold', () => {
    expect(recordResult(save, level, 'won', 50_000, NOON)).toMatchObject({ stars: 2, gold: 20, crystals: 0 });
    expect(recordResult(save, level, 'won', 20_000, NOON)).toMatchObject({ stars: 3, gold: 10 });
    expect(recordResult(save, level, 'won', 20_000, NOON)).toMatchObject({ stars: 3, gold: 9, replayCapped: false });
    expect(save.gold).toBe(39);
    expect(save.stars['3']).toBe(3);
  });

  it('replay gold is capped at 100 per calendar day and resets the next day', () => {
    recordResult(save, level, 'won', 20_000, NOON);
    save.gold = 0;
    for (let i = 0; i < 12; i++) recordResult(save, level, 'won', 20_000, NOON); // 12 × 9 = 108 wanted
    expect(save.gold).toBe(EARN_RULES.replayGoldDailyCap);
    const capped = recordResult(save, level, 'won', 20_000, NOON);
    expect(capped).toMatchObject({ gold: 0, replayCapped: true });
    expect(recordResult(save, level, 'won', 20_000, NOON + DAY)).toMatchObject({ gold: 9, replayCapped: false });
  });

  it('a defeat counts the streak (for the skip offer) and a win clears it; only the win counts toward the interstitial (AUD-B7)', () => {
    expect(recordResult(save, level, 'lost', 90_000, NOON).gold).toBe(0);
    recordResult(save, level, 'lost', 90_000, NOON);
    expect(save.defeats['3']).toBe(2);
    expect(save.adCounters.levelsCompleted).toBe(0);
    recordResult(save, level, 'won', 90_000, NOON);
    expect(save.defeats['3']).toBeUndefined();
    expect(save.adCounters.levelsCompleted).toBe(1);
  });

  it('pays crystal milestones at 10/20/30/40 levels and 20 per full-3★ band, once', () => {
    for (let id = 1; id <= 9; id++) save.stars[String(id)] = 1;
    expect(payMilestones(save)).toEqual({ crystals: 0, notes: [] });
    save.stars['10'] = 1;
    expect(payMilestones(save)).toEqual({ crystals: 20, notes: ['10 levels cleared'] });
    expect(payMilestones(save)).toEqual({ crystals: 0, notes: [] });
    for (let id = 1; id <= 8; id++) save.stars[String(id)] = 3;
    expect(payMilestones(save)).toEqual({ crystals: 20, notes: ['Band 1 at 3★'] });
    for (let id = 11; id <= 40; id++) save.stars[String(id)] = 1;
    const rest = payMilestones(save);
    expect(rest.crystals).toBe(30 + 40 + 60);
    expect(save.crystals).toBe(20 + 20 + 130);
    const r = recordResult(save, makeLevel({ id: 9 }), 'won', 1000, NOON); // 9..16 now all 3★? no: 10..16 are 1★
    expect(r.crystals).toBe(0);
  });
});

describe('daily streak', () => {
  it('claims day 1, then 2 the next day, resets after a missed day and loops after day 7', () => {
    expect(dailyStatus(save, NOON)).toMatchObject({ claimed: false, day: 1, gold: 20, crystals: 0 });
    expect(claimDaily(save, NOON)).toMatchObject({ day: 1, gold: 20 });
    expect(claimDaily(save, NOON)).toBeNull();
    expect(dailyStatus(save, NOON).claimed).toBe(true);
    expect(save.gold).toBe(20);
    expect(claimDaily(save, NOON + DAY)).toMatchObject({ day: 2, gold: 30 });
    expect(claimDaily(save, NOON + 3 * DAY)).toMatchObject({ day: 1 }); // missed day 3 → reset
    let t = NOON + 3 * DAY;
    for (let d = 2; d <= 7; d++) {
      t += DAY;
      expect(claimDaily(save, t)?.day).toBe(d);
    }
    expect(save.daily.streak).toBe(7);
    expect(claimDaily(save, t + DAY)?.day).toBe(1);
    expect(save.crystals).toBe(5 + 15); // day 4 and day 7 of the full week
    expect(dayKey(NOON)).toBe('2026-09-13');
  });
});

describe('commander upgrades', () => {
  it('production tiers cost 200/350/550 gold (1100 per track) and unlock in order', () => {
    save.gold = 1100;
    expect(upgradeCost(save, 'production')).toBe(200);
    expect(buyUpgrade(save, 'production')).toBe(true);
    expect(upgradeTier(save, 'production')).toBe(1);
    expect(upgradeCost(save, 'production')).toBe(350);
    for (let i = 0; i < 2; i++) expect(buyUpgrade(save, 'production')).toBe(true);
    expect(save.gold).toBe(0);
    expect(upgradeCost(save, 'production')).toBeNull();
    expect(buyUpgrade(save, 'production')).toBe(false);
    expect(buyUpgrade(save, 'capacity')).toBe(false); // unaffordable
    expect(upgradeTier(save, 'capacity')).toBe(0);
    expect(commanderSummary(save)).toBe('+6 % prod');
  });

  it('modifiersFromSave maps tiers onto the sim modifiers (max = the advantage limit)', () => {
    expect(modifiersFromSave(save)).toEqual({ productionMul: 1, capacityMul: 1, startGarrisonBonus: 0, unitSpeedMul: 1 });
    save.upgrades = { production: 2, capacity: 3, garrison: 4, march_speed: 1, booster_cost: 5 };
    expect(modifiersFromSave(save)).toEqual({ productionMul: 1.04, capacityMul: 1.15, startGarrisonBonus: 2, unitSpeedMul: 1.02 });
    save.upgrades = { production: 5, capacity: 5, garrison: 5, march_speed: 5, booster_cost: 5 };
    expect(modifiersFromSave(save)).toEqual({ productionMul: 1.06, capacityMul: 1.25, startGarrisonBonus: 2, unitSpeedMul: 1.04 });
    expect(modifiersFromSave(save, 15).startGarrisonBonus).toBe(17); // "Reinforcements" continue
    save.upgrades = { production: 99 };
    expect(modifiersFromSave(save).productionMul).toBe(1.06); // clamped to maxTier
  });

  it('booster discount stacks the track and premium, capped at 30 %, and prices round up', () => {
    expect(boosterPrice(save, 'overdrive')).toBe(30);
    save.upgrades.booster_cost = 3; // −15 %
    expect(boosterDiscount(save)).toBeCloseTo(0.15);
    expect(boosterPrice(save, 'overdrive')).toBe(26); // 25.5 → 26
    expect(boosterPrice(save, 'freeze')).toBe(34);
    save.entitlements.premium = true; // −10 % more
    expect(boosterDiscount(save)).toBeCloseTo(0.25);
    save.upgrades.booster_cost = 5; // 25 + 10 → capped at 30
    expect(boosterDiscount(save)).toBe(0.3);
    expect(boosterPrice(save, 'airstrike')).toBe(35);
  });
});

describe('skins', () => {
  it('equippedSkin maps owned catalog ids onto sprite ids and ignores unowned ones', () => {
    expect(equippedSkin(save)).toEqual({ roof: undefined, helmet: undefined, theme: undefined });
    save.skins.owned = ['roof_gold'];
    save.skins.equipped = { roof: 'roof_gold', helmet: 'helmet_royal', theme: 'theme_neon' };
    expect(equippedSkin(save)).toEqual({ roof: 'roof.gold', helmet: undefined, theme: undefined });
  });

  it('a terrain theme equips into its own slot (ECON-10) and flows to the renderer as theme.*', () => {
    save.skins.owned = ['theme_winter_night', 'helmet_viking'];
    save.skins.equipped = { roof: null, helmet: 'helmet_viking', theme: 'theme_winter_night' };
    expect(equippedSkin(save)).toEqual({ roof: undefined, helmet: 'helmet.viking', theme: 'theme.winter_night' });
    save.skins.equipped.theme = null;
    expect(equippedSkin(save).theme).toBeUndefined();
  });

  it('every catalog skin has a dedicated sprite id and the shop lists all three families', () => {
    const sprites = new Set<string>([...ROOF_SKINS, ...HELMET_SKINS, ...THEME_IDS]);
    for (const skin of SKINS) expect(sprites.has(spriteSkinId(skin.id)), skin.id).toBe(true);
    expect(shopSkins().map((s) => s.id)).toEqual(SKINS.map((s) => s.id));
    expect(shopSkins().filter((s) => s.category === 'terrainTheme').map((s) => s.id)).toEqual(['theme_dusk', 'theme_winter_night', 'theme_neon']);
    expect(skinFamily({ category: 'terrainTheme' })).toBe('theme');
    expect(skinFamily({ category: 'towerRoof' })).toBe('roof');
    expect(skinFamily({ category: 'unitHelmet' })).toBe('helmet');
    // silhouette skins (M3-2) share the roof / helmet slot
    expect(skinFamily({ category: 'towerShape' })).toBe('roof');
    expect(skinFamily({ category: 'unitShape' })).toBe('helmet');
  });

  it('the save keeps an equipped theme only when owned; a v3 save without the slot loads as none', () => {
    store.setItem(SAVE_KEY, JSON.stringify({ version: 3, skins: { owned: ['theme_dusk'], equipped: { roof: null, helmet: null, theme: 'theme_dusk' } } }));
    expect(loadSaveFrom(store).skins.equipped).toEqual({ roof: null, helmet: null, theme: 'theme_dusk' });
    store.setItem(SAVE_KEY, JSON.stringify({ version: 3, skins: { owned: [], equipped: { roof: null, helmet: null, theme: 'theme_dusk' } } }));
    expect(loadSaveFrom(store).skins.equipped.theme).toBeNull();
    store.setItem(SAVE_KEY, JSON.stringify({ version: 3, skins: { owned: ['theme_neon'], equipped: { roof: null, helmet: null } } }));
    expect(loadSaveFrom(store).skins.equipped).toEqual({ roof: null, helmet: null, theme: null });
  });
});

describe('save migration v2 → v3', () => {
  it('reads a v2 save (coins) into gold with default economy fields and writes the v3 key', () => {
    const v2 = { version: 2, stars: { '1': 3, '2': 2 }, coins: 120, settings: { sendRatio: 0.5, colorBlind: false, sound: true, reducedMotion: 'off' } };
    store.setItem(SAVE_KEY_V2, JSON.stringify(v2));
    const s = loadSaveFrom(store);
    expect(s.version).toBe(3);
    expect(s.gold).toBe(120);
    expect(s.crystals).toBe(0);
    expect(s.stars).toEqual({ '1': 3, '2': 2 });
    expect(s.settings.reducedMotion).toBe('off');
    expect(s.entitlements).toEqual({ noAds: false, premium: false, starterPack: false });
    expect(s.upgrades).toEqual({});
    expect(s.skins).toEqual({ owned: [], equipped: { roof: null, helmet: null, theme: null } });
    expect(s.charges).toEqual({ overdrive: 0, freeze: 0, airstrike: 0 });
    expect(s.daily).toEqual({ lastClaimDay: null, streak: 0 });
    expect(s.purchases).toEqual([]);
    expect(store.dump()[SAVE_KEY]).toBeDefined();
    expect(store.dump()[SAVE_KEY_V2]).toBe(JSON.stringify(v2));
  });

  it('normalises hostile v3 input: negative balances, unknown equipped skins, over-max tiers', () => {
    store.setItem(
      SAVE_KEY,
      JSON.stringify({ version: 3, gold: -5, crystals: 'x', upgrades: { production: 9, bogus: -1 }, skins: { owned: ['roof_slate'], equipped: { roof: 'roof_gold', helmet: 3 } } }),
    );
    const s = loadSaveFrom(store);
    expect(s.gold).toBe(0);
    expect(s.crystals).toBe(0);
    expect(s.upgrades).toEqual({ production: 5, bogus: 0 });
    expect(s.skins.equipped).toEqual({ roof: null, helmet: null, theme: null });
  });
});
