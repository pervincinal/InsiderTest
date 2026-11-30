/**
 * The shop half of the wallet (ECONOMY.md §2–§4): crystal → gold conversion, the booster crate,
 * store grants (once per transaction / non-consumable) and restores. Split from ./wallet.ts for
 * PERF-11: only the shop and the debug surface use these — both lazy chunks — so this file is a
 * lazy chunk of its own (shared by the two). ./store.ts and the fake store are a lazy chunk too since
 * 2026-10-31 (main.ts initialises the store at idle, ShopScreen.enter on a first open before that). Same rules as
 * the wallet: every mutation persists through `writeSave`, balances never go negative.
 *
 * Owned by the Frontend Engineer.
 */
import type { BoosterCharges, SaveData } from '../ui/save';
import { writeSave } from '../ui/save';
import type { IapProductDef } from './catalog';
import { COMMANDER_UPGRADES, CONVERSION, CRYSTAL_SERVICES, GOLD_TRADE, IAP_PRODUCTS } from './catalog';
import type { StoreProvider } from './store';
import { getStore } from './store';
import { dayKey, earnCrystals, spendCrystals, spendGold } from './wallet';

/* ---------- crystal sinks: gold conversion, booster crate ---------- */

/** Gold a conversion of `crystals` pays (CONVERSION.goldPerCrystal). */
export function conversionGold(crystals: number): number {
  return Math.max(0, Math.floor(crystals)) * CONVERSION.goldPerCrystal;
}

/** Pack sizes (in crystals) the shop offers for conversion. */
export const CONVERSION_PACKS: readonly number[] = CONVERSION.packsCrystals;

/**
 * Crystals → gold, one catalog pack at a time (the way back is `tradeGold`, at a far worse rate).
 * Returns the gold added, or null (nothing changes) when the pack is not offered or unaffordable.
 */
export function convertCrystals(save: SaveData, crystals: number): number | null {
  if (!CONVERSION_PACKS.includes(crystals)) return null;
  if (!spendCrystals(save, crystals)) return null;
  const gold = conversionGold(crystals);
  save.gold += gold;
  writeSave(save);
  return gold;
}

/* ---------- gold → crystals: the late gold sink (AUD-B8, ECONOMY.md §3.7) ---------- */

/** Every Commander track at its cap (ECONOMY.md §3.2): the gold trade is listed only then. */
export function treeComplete(save: SaveData): boolean {
  return COMMANDER_UPGRADES.every((d) => (save.upgrades[d.id] ?? 0) >= d.maxTier);
}

/** `locked` until the tree is complete, `done` once today's trade is made, `short` under `GOLD_TRADE.gold`. */
export type GoldTradeState = 'locked' | 'done' | 'short' | 'ready';

export function goldTradeState(save: SaveData, nowMs = Date.now()): GoldTradeState {
  if (!treeComplete(save)) return 'locked';
  if (save.goldTradeDay === dayKey(nowMs)) return 'done';
  return save.gold < GOLD_TRADE.gold ? 'short' : 'ready';
}

/**
 * `GOLD_TRADE.gold` gold → `GOLD_TRADE.crystals` crystals, once per local day (the replay cap's day),
 * tree complete only. Returns the crystals added, or null (nothing changes).
 */
export function tradeGold(save: SaveData, nowMs = Date.now()): number | null {
  if (goldTradeState(save, nowMs) !== 'ready' || !spendGold(save, GOLD_TRADE.gold)) return null;
  save.goldTradeDay = dayKey(nowMs);
  earnCrystals(save, GOLD_TRADE.crystals); // persists the day too
  return GOLD_TRADE.crystals;
}

/**
 * Booster crate (ECONOMY.md §3.1): crystals → pre-paid charges of every booster. Returns the
 * charges added, or null (nothing changes) when unaffordable.
 */
export function buyBoosterCrate(save: SaveData): BoosterCharges | null {
  const crate = CRYSTAL_SERVICES.boosterCrate;
  if (!spendCrystals(save, crate.costCrystals)) return null;
  const added: BoosterCharges = { ...crate.charges };
  save.charges.overdrive += added.overdrive;
  save.charges.freeze += added.freeze;
  save.charges.airstrike += added.airstrike;
  writeSave(save);
  return added;
}

/* ---------- store grants ---------- */

export function productById(id: string): IapProductDef | undefined {
  return (IAP_PRODUCTS as readonly IapProductDef[]).find((p) => p.id === id);
}

export interface GrantResult {
  productId: string;
  gold: number;
  crystals: number;
  skins: string[];
  noAds: boolean;
  premium: boolean;
  /**
   * REV-92: whether `writeSave` took the grant. False while the save is read-only (newer-schema
   * save, blocked storage) or the write threw: the goods are in memory only, though the store has
   * consumed the transaction — the shop then says so ("keep your receipt, use Restore") instead of
   * celebrating; a consumable's id is not in a persisted `save.purchases`, so a later Restore pays
   * it out (REV-91).
   */
  saved: boolean;
}

/**
 * The non-currency side of a product (skins, no-ads / premium / starter flags). Idempotent; returns
 * the skins that were newly added.
 */
function applyEntitlements(save: SaveData, product: IapProductDef): string[] {
  const g = product.grants;
  const added: string[] = [];
  for (const skin of g.skins ?? []) {
    if (!save.skins.owned.includes(skin)) {
      save.skins.owned.push(skin);
      added.push(skin);
    }
  }
  if (g.removeAds === true) save.entitlements.noAds = true;
  if ((g.boosterDiscount ?? 0) > 0) save.entitlements.premium = true;
  if (product.id === 'starter_pack') save.entitlements.starterPack = true;
  return added;
}

/**
 * Why `tryGrantProduct` added nothing: the product is not in the catalog (`unknown`), the
 * non-consumable is already owned by this save (`owned`), the consumable's transaction was already
 * delivered (`duplicate`), or a consumable came without a transaction id (`unverified`).
 */
export type GrantSkip = 'unknown' | 'owned' | 'duplicate' | 'unverified';

/**
 * Apply a product's catalog grants exactly once. `transactionId` (from the store) is the dedupe
 * key of a consumable: the first grant writes it into `save.purchases`, the same id again is a
 * `duplicate`. A consumable WITHOUT an id is never granted (`unverified`, REV-20): RevenueCat
 * answers "already purchased" (Play's ITEM_ALREADY_OWNED — an earlier crystal-pack transaction not
 * yet consumed, e.g. after an offline sync) with `{ ok: true }` and no id, and that earlier
 * transaction was already paid out under its own id. The fake store and the debug hook always
 * send an id, so the dev path is unaffected.
 *
 * Non-consumables are granted once per save (ECON-12 (2), "grant once per purchase"): the first
 * grant writes `owned:<productId>` into `save.purchases`; from then on a purchase retry, a second
 * transaction or any number of `restore()`s add no currency again — they only re-ensure the
 * entitlement (skins, no-ads / premium / starter flags) in case the save lost it, and return
 * `owned`. A restore on a fresh save (reinstall, second device: no marker yet) grants once, with
 * or without an id, because the player paid; `resetProgress` keeps `purchases`, so a reset never
 * re-opens the grant.
 */
export function tryGrantProduct(save: SaveData, productId: string, transactionId?: string): GrantResult | GrantSkip {
  const product = productById(productId);
  if (!product) return 'unknown';
  const marker = product.kind === 'nonConsumable' ? `owned:${productId}` : null;
  if (marker && save.purchases.includes(marker)) {
    const flags = JSON.stringify(save.entitlements);
    const added = applyEntitlements(save, product);
    if (added.length > 0 || JSON.stringify(save.entitlements) !== flags) writeSave(save);
    return 'owned';
  }
  if (!marker && !transactionId) return 'unverified';
  if (transactionId && save.purchases.includes(transactionId)) return 'duplicate';
  const g = product.grants;
  const result: GrantResult = {
    productId,
    gold: g.gold ?? 0,
    crystals: g.crystals ?? 0,
    skins: [],
    noAds: g.removeAds === true,
    premium: (g.boosterDiscount ?? 0) > 0,
    saved: false,
  };
  save.gold += result.gold;
  save.crystals += result.crystals;
  result.skins = applyEntitlements(save, product);
  if (transactionId) save.purchases.push(transactionId);
  if (marker) save.purchases.push(marker);
  result.saved = writeSave(save);
  return result;
}

/** `tryGrantProduct` for callers that only need "granted or not": null for every skip. */
export function grantProduct(save: SaveData, productId: string, transactionId?: string): GrantResult | null {
  const r = tryGrantProduct(save, productId, transactionId);
  return typeof r === 'string' ? null : r;
}

/**
 * Ask the store what it has on record and grant each item idempotently: a bare id is an owned
 * non-consumable (granted once per save, then `owned`; a consumable named this way — the fake does —
 * is ignored: no transaction id, nothing to dedupe on); a `{ productId, transactionId }` item is a
 * consumable transaction (REV-91: a deferred payment the store completed after `purchase()` said
 * `pending`, a pack whose grant never ran) — granted once under its id, a `duplicate` from then on.
 * Returns the product ids granted for the first time.
 */
export async function restorePurchases(save: SaveData, store: StoreProvider = getStore()): Promise<string[]> {
  const items = await store.restore();
  const granted: string[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      const product = productById(item);
      if (!product || product.kind !== 'nonConsumable') continue;
      if (grantProduct(save, item)) granted.push(item);
    } else if (item.transactionId && grantProduct(save, item.productId, item.transactionId)) {
      granted.push(item.productId);
    }
  }
  return granted;
}
