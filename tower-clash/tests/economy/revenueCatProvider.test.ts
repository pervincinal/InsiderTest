/**
 * REV-90 / REV-91 / REV-97: the RevenueCat provider inside a (mocked) native shell, against a fake
 * `@revenuecat/purchases-capacitor` whose customer info the test shapes. Real-money paths:
 *   - "already purchased" (PRODUCT_ALREADY_PURCHASED) on a CONSUMABLE is a paid, undelivered pack:
 *     `purchase()` hands back the newest recorded transaction id so the idempotent grant pays it out
 *     exactly once; a non-consumable keeps the id-less `{ ok: true }`;
 *   - `restore()` reports consumable transactions (`nonSubscriptionTransactions`) as
 *     `{ productId, transactionId }` next to the owned non-consumable ids, so a PAYMENT_PENDING pack
 *     the store completed later is delivered by Restore;
 *   - owned non-consumables are the active entitlements' products ∪ `allPurchasedProductIdentifiers`
 *     ∩ the catalog's non-consumables (two products on one entitlement both restore).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeTransaction {
  transactionIdentifier: string;
  productIdentifier: string;
  purchaseDate: string;
}

interface FakeCustomerInfo {
  entitlements: { active: Record<string, { identifier: string; isActive: boolean; productIdentifier: string }>; all: Record<string, never> };
  allPurchasedProductIdentifiers: string[];
  nonSubscriptionTransactions: FakeTransaction[];
}

const sdk = vi.hoisted(() => ({
  info: { entitlements: { active: {}, all: {} }, allPurchasedProductIdentifiers: [], nonSubscriptionTransactions: [] } as FakeCustomerInfo,
  /** What `purchaseStoreProduct` rejects with (null: it resolves with a fresh transaction). */
  purchaseError: null as unknown,
  getCustomerInfoFails: false,
  restoreFails: false,
  calls: { getCustomerInfo: 0, restorePurchases: 0, purchase: 0 },
  reset(): void {
    this.info = { entitlements: { active: {}, all: {} }, allPurchasedProductIdentifiers: [], nonSubscriptionTransactions: [] };
    this.purchaseError = null;
    this.getCustomerInfoFails = false;
    this.restoreFails = false;
    this.calls = { getCustomerInfo: 0, restorePurchases: 0, purchase: 0 };
  },
}));

vi.mock('@revenuecat/purchases-capacitor', () => {
  const product = (id: string) => ({ identifier: id, title: id, priceString: '$0.99', price: 0.99, currencyCode: 'USD' });
  const Purchases = {
    configure: async () => undefined,
    setLogLevel: async () => undefined,
    getOfferings: async () => ({ all: {} }),
    getProducts: async ({ productIdentifiers }: { productIdentifiers: string[] }) => ({ products: productIdentifiers.map(product) }),
    purchaseStoreProduct: async ({ product: p }: { product: { identifier: string } }) => {
      sdk.calls.purchase++;
      if (sdk.purchaseError) throw sdk.purchaseError;
      return { productIdentifier: p.identifier, transaction: { transactionIdentifier: 'GPA.fresh', productIdentifier: p.identifier } };
    },
    purchasePackage: async () => {
      throw new Error('no packages in this fake');
    },
    getCustomerInfo: async () => {
      sdk.calls.getCustomerInfo++;
      if (sdk.getCustomerInfoFails) throw new Error('offline');
      return { customerInfo: sdk.info };
    },
    restorePurchases: async () => {
      sdk.calls.restorePurchases++;
      if (sdk.restoreFails) throw new Error('store problem');
      return { customerInfo: sdk.info };
    },
    getAppUserID: async () => ({ appUserID: '$RCAnonymousID:test' }),
  };
  return { Purchases, PRODUCT_CATEGORY: { NON_SUBSCRIPTION: 'NON_SUBSCRIPTION' }, LOG_LEVEL: { DEBUG: 'DEBUG' } };
});

vi.mock('../../src/native/index', () => ({
  isNative: () => true,
  getPlatform: () => 'android',
}));

vi.mock('../../src/economy/providers/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/economy/providers/config')>()),
  revenueCatApiKey: () => 'goog_test_key',
}));

import { revenueCatStore, resetRevenueCatForTests } from '../../src/economy/providers/revenueCat';
import { restorePurchases, tryGrantProduct } from '../../src/economy/purchases';
import type { SaveData } from '../../src/ui/save';
import { defaultSave, setSaveStorageForTests } from '../../src/ui/save';

const tx = (productIdentifier: string, transactionIdentifier: string, purchaseDate: string): FakeTransaction => ({ productIdentifier, transactionIdentifier, purchaseDate });
const entitlement = (identifier: string, productIdentifier: string) => ({ identifier, isActive: true, productIdentifier });

function memStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

let save: SaveData;

beforeEach(async () => {
  sdk.reset();
  resetRevenueCatForTests();
  setSaveStorageForTests(memStorage());
  save = defaultSave();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  await revenueCatStore.init();
  expect(revenueCatStore.isAvailable()).toBe(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  setSaveStorageForTests(undefined);
});

describe('REV-90: "already purchased" on a consumable', () => {
  it('returns the newest recorded transaction of that pack, which the grant pays out exactly once', async () => {
    sdk.purchaseError = { code: '6', message: 'PRODUCT_ALREADY_PURCHASED' };
    sdk.info.nonSubscriptionTransactions = [
      tx('crystals_100', 'GPA.old', '2026-10-01T10:00:00Z'),
      tx('crystals_100', 'GPA.new', '2026-11-02T09:30:00Z'), // newest of this pack, not last in the list
      tx('crystals_550', 'GPA.other', '2026-11-05T12:00:00Z'), // another pack: not this purchase
      tx('crystals_100', 'GPA.mid', '2026-10-20T08:00:00Z'),
    ];
    const res = await revenueCatStore.purchase('crystals_100');
    expect(res).toEqual({ ok: true, productId: 'crystals_100', transactionId: 'GPA.new' });
    expect(sdk.calls.getCustomerInfo).toBe(1);
    // the shop's grant: paid out once under that id, a duplicate from then on
    expect(tryGrantProduct(save, res.productId, res.transactionId)).toMatchObject({ crystals: 100, saved: true });
    expect(save.crystals).toBe(100);
    expect(tryGrantProduct(save, res.productId, res.transactionId)).toBe('duplicate');
    expect(save.crystals).toBe(100);
  });

  it('a pack already delivered under that id is a duplicate (no second payout, "already delivered")', async () => {
    sdk.purchaseError = { code: 6 };
    sdk.info.nonSubscriptionTransactions = [tx('crystals_100', 'GPA.1', '2026-11-01T00:00:00Z')];
    expect(tryGrantProduct(save, 'crystals_100', 'GPA.1')).toMatchObject({ crystals: 100 });
    const res = await revenueCatStore.purchase('crystals_100');
    expect(res.transactionId).toBe('GPA.1');
    expect(tryGrantProduct(save, 'crystals_100', res.transactionId)).toBe('duplicate');
    expect(save.crystals).toBe(100);
  });

  it('stays unverified (ok, no id) when the backend has no transaction for it or cannot be read', async () => {
    sdk.purchaseError = { code: '6' };
    sdk.info.nonSubscriptionTransactions = [tx('crystals_550', 'GPA.other', '2026-11-05T12:00:00Z'), tx('crystals_100', '', '2026-11-06T12:00:00Z')];
    let res = await revenueCatStore.purchase('crystals_100');
    expect(res).toEqual({ ok: true, productId: 'crystals_100', transactionId: undefined });
    expect(tryGrantProduct(save, res.productId, res.transactionId)).toBe('unverified');
    sdk.getCustomerInfoFails = true;
    res = await revenueCatStore.purchase('crystals_100');
    expect(res).toEqual({ ok: true, productId: 'crystals_100', transactionId: undefined });
    expect(save.crystals).toBe(0);
  });

  it('a non-consumable "already purchased" is unchanged: ok without an id, no customer-info lookup', async () => {
    sdk.purchaseError = { code: '6' };
    sdk.info.nonSubscriptionTransactions = [tx('remove_ads', 'GPA.r', '2026-11-01T00:00:00Z')];
    expect(await revenueCatStore.purchase('remove_ads')).toEqual({ ok: true, productId: 'remove_ads' });
    expect(sdk.calls.getCustomerInfo).toBe(0);
    expect(tryGrantProduct(save, 'remove_ads')).toMatchObject({ noAds: true }); // a restore-style grant, once
    expect(tryGrantProduct(save, 'remove_ads')).toBe('owned');
  });

  it('a fresh purchase still returns the store transaction id', async () => {
    expect(await revenueCatStore.purchase('crystals_100')).toEqual({ ok: true, productId: 'crystals_100', transactionId: 'GPA.fresh' });
    expect(sdk.calls.getCustomerInfo).toBe(0);
  });
});

describe('REV-91: restore() reports consumable transactions', () => {
  it('owned non-consumables as ids, pack transactions as { productId, transactionId }; restorePurchases delivers each once', async () => {
    sdk.info.entitlements.active = { no_ads: entitlement('no_ads', 'remove_ads') };
    sdk.info.allPurchasedProductIdentifiers = ['remove_ads', 'crystals_100'];
    sdk.info.nonSubscriptionTransactions = [
      tx('remove_ads', 'GPA.r', '2026-10-01T00:00:00Z'), // a non-consumable's transaction is not a pack
      tx('crystals_100', 'GPA.pending', '2026-11-20T00:00:00Z'), // the PAYMENT_PENDING pack, completed later
      tx('crystals_100', '', '2026-11-21T00:00:00Z'), // no id: nothing to dedupe on, not reported
      tx('mystery_pack', 'GPA.x', '2026-11-22T00:00:00Z'), // not in the catalog
    ];
    expect(await revenueCatStore.restore()).toEqual(['remove_ads', { productId: 'crystals_100', transactionId: 'GPA.pending' }]);
    expect(sdk.calls.restorePurchases).toBe(1);
    expect(await restorePurchases(save, revenueCatStore)).toEqual(['remove_ads', 'crystals_100']);
    expect(save.entitlements.noAds).toBe(true);
    expect(save.crystals).toBe(50 + 100); // remove_ads grants 50 crystals; the pack 100
    expect(save.purchases).toEqual(['owned:remove_ads', 'GPA.pending']);
    // Restore again: the entitlement is owned, the transaction a duplicate — nothing moves
    expect(await restorePurchases(save, revenueCatStore)).toEqual([]);
    expect(save.crystals).toBe(150);
  });

  it('the getCustomerInfo fallback (restorePurchases rejected) reports the same', async () => {
    sdk.restoreFails = true;
    sdk.info.nonSubscriptionTransactions = [tx('crystals_550', 'GPA.p', '2026-11-20T00:00:00Z')];
    expect(await revenueCatStore.restore()).toEqual([{ productId: 'crystals_550', transactionId: 'GPA.p' }]);
    expect(sdk.calls).toMatchObject({ restorePurchases: 1, getCustomerInfo: 1 });
    sdk.getCustomerInfoFails = true;
    expect(await revenueCatStore.restore()).toEqual([]);
  });
});

describe('REV-97: owned non-consumables', () => {
  it('two non-consumables behind one entitlement both restore; a purchased pack is never an owned id', async () => {
    sdk.info.entitlements.active = { no_ads: entitlement('no_ads', 'premium_bundle') }; // the entitlement names only the latest unlocker
    sdk.info.allPurchasedProductIdentifiers = ['remove_ads', 'premium_bundle', 'crystals_100'];
    expect(await revenueCatStore.restore()).toEqual(['premium_bundle', 'remove_ads']);
    expect(await restorePurchases(save, revenueCatStore)).toEqual(['premium_bundle', 'remove_ads']);
    expect(save.purchases).toEqual(['owned:premium_bundle', 'owned:remove_ads']);
  });

  it('an entitlement product outside the catalog is still reported (the caller filters), inactive ones are not', async () => {
    sdk.info.entitlements.active = { vip: entitlement('vip', 'legacy_vip') };
    sdk.info.allPurchasedProductIdentifiers = ['legacy_vip', 'premium_bundle'];
    expect(await revenueCatStore.restore()).toEqual(['legacy_vip', 'premium_bundle']);
    expect(await restorePurchases(save, revenueCatStore)).toEqual(['premium_bundle']);
  });
});
