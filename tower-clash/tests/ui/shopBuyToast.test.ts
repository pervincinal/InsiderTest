import type { MockInstance } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { View } from '../../src/render/view';
import { getPalette } from '../../src/render/palette';
import type { Rect } from '../../src/render/widgets';
import { createAdSession } from '../../src/economy/adsFlow';
import { IAP_PRODUCTS } from '../../src/economy/catalog';
import type { IapProductDef } from '../../src/economy/catalog';
import { getStore } from '../../src/economy/store';
import type { PurchaseResult } from '../../src/economy/store';
import type { SaveData } from '../../src/ui/save';
import { SAVE_KEY, defaultSave, loadSaveFrom, setSaveStorageForTests } from '../../src/ui/save';
import { restorePurchases } from '../../src/economy/purchases';
import type { StoreProvider } from '../../src/economy/store';
import type { App } from '../../src/ui/screens';
import { ShopScreen } from '../../src/ui/shop';
import { t } from '../../src/ui/i18n';

/*
 * REV-20 / REV-27: what the shop says (and grants) when the store confirms a purchase the wallet
 * will not pay out again. A crystal pack delivered once and confirmed again — a retry with the same
 * transaction id, or RevenueCat's "already purchased" without an id — adds no crystals and gets
 * the neutral "already delivered" toast; a non-consumable the save owns keeps "already owned".
 *
 * REV-92: a real-money grant must reach storage. While the save is read-only (a newer build's save)
 * or storage is blocked no purchase starts (the store would consume the transaction for goods that
 * live in memory only), and a grant whose write is refused gets the "not saved — keep your receipt /
 * RESTORE" toast instead of the celebration.
 */

vi.mock('../../src/render/menusShop', () => ({ drawShop: () => undefined }));

const RECT: Rect = { x: 0, y: 0, w: 100, h: 50 };
const product = (id: string): IapProductDef => (IAP_PRODUCTS as readonly IapProductDef[]).find((p) => p.id === id)!;

function fakeApp(save: SaveData): App {
  return {
    view: {} as View,
    save,
    ads: createAdSession(),
    palette: () => getPalette(false),
    goTitle() {},
    goLevels() {},
    goShop() {},
    goAchievements() {},
    startLevel: () => Promise.resolve(true),
    go() {},
    openSettings() {},
    openHowTo() {},
    setSpeed() {},
    setLanguage() {},
    dayKey: () => '2026-11-22',
    weekKey: () => '2026-11-16',
  };
}

/** localStorage stand-in whose getter (`blockGet`: storage disabled) or setter (`refuse`: quota) can throw. */
class TestStorage {
  map = new Map<string, string>();
  refuse = false;
  blockGet = false;
  getItem(key: string): string | null {
    if (this.blockGet) throw new DOMException('The operation is insecure.', 'SecurityError');
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.refuse) throw new DOMException('quota', 'QuotaExceededError');
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

let storage: TestStorage;
let save: SaveData;
let screen: ShopScreen;
let toasts: string[];

function storeAnswers(results: PurchaseResult[]): MockInstance<StoreProvider['purchase']> {
  const queue = [...results];
  vi.spyOn(getStore(), 'isAvailable').mockImplementation(() => true);
  return vi.spyOn(getStore(), 'purchase').mockImplementation((id) => Promise.resolve(queue.shift() ?? { ok: false, productId: id, error: 'failed' }));
}

/** A shop over `s`, its toasts recorded. */
function mount(s: SaveData): void {
  save = s;
  screen = new ShopScreen(fakeApp(save), 'crystals');
  toasts = [];
  vi.spyOn(screen.toast, 'show').mockImplementation((text) => void toasts.push(text));
}

beforeEach(() => {
  storage = new TestStorage();
  setSaveStorageForTests(storage);
  mount(defaultSave());
});

afterEach(() => {
  vi.restoreAllMocks();
  loadSaveFrom(new TestStorage()); // a healthy load clears the session's read-only / failing flags and the write retry
  setSaveStorageForTests(undefined);
});

describe('shop.buy toasts for a confirmed-but-not-granted purchase', () => {
  it('a crystal pack confirmed again with the same transaction id: no second grant, "already delivered"', async () => {
    storeAnswers([
      { ok: true, productId: 'crystals_100', transactionId: 'GPA.1' },
      { ok: true, productId: 'crystals_100', transactionId: 'GPA.1' },
    ]);
    expect(await screen.buy(product('crystals_100'), RECT)).toBe(true);
    expect(save.crystals).toBe(100);
    expect(await screen.buy(product('crystals_100'), RECT)).toBe(false);
    expect(save.crystals).toBe(100);
    expect(toasts.at(-1)).toBe(t('shop.toast.alreadyDelivered'));
    expect(toasts.at(-1)).not.toBe(t('shop.toast.alreadyOwned'));
  });

  it('REV-20: a crystal pack the store reports "already purchased" (ok, no id) is not granted again', async () => {
    storeAnswers([{ ok: true, productId: 'crystals_100', transactionId: 'GPA.1' }, { ok: true, productId: 'crystals_100' }]);
    expect(await screen.buy(product('crystals_100'), RECT)).toBe(true);
    expect(await screen.buy(product('crystals_100'), RECT)).toBe(false);
    expect(save.crystals).toBe(100);
    expect(save.purchases).toEqual(['GPA.1']);
    expect(toasts.at(-1)).toBe(t('shop.toast.alreadyDelivered'));
  });

  it('a non-consumable the save already owns keeps the "already owned" toast', async () => {
    storeAnswers([{ ok: true, productId: 'remove_ads', transactionId: 'GPA.2' }, { ok: true, productId: 'remove_ads' }]);
    expect(await screen.buy(product('remove_ads'), RECT)).toBe(true);
    expect(save.entitlements.noAds).toBe(true);
    expect(await screen.buy(product('remove_ads'), RECT)).toBe(false);
    expect(toasts.at(-1)).toBe(t('shop.toast.alreadyOwned'));
  });
});

describe('REV-92: a real-money grant must be able to land in storage', () => {
  const pack = product('crystals_100');

  it('a read-only save (written by a newer build) refuses to start a purchase: nothing bought, nothing granted, the update notice as a toast', async () => {
    storage.map.set(SAVE_KEY, JSON.stringify({ ...defaultSave(), version: 99 }));
    mount(loadSaveFrom(storage));
    const purchase = storeAnswers([{ ok: true, productId: 'crystals_100', transactionId: 'GPA.1' }]);
    expect(await screen.buy(pack, RECT)).toBe(false);
    expect(purchase).not.toHaveBeenCalled();
    expect(save.crystals).toBe(0);
    expect(save.purchases).toEqual([]);
    expect(toasts).toEqual([t('save.updateToKeep')]);
  });

  it('blocked storage (the getter throws at boot) refuses too, with the "could not be saved" notice', async () => {
    storage.blockGet = true;
    mount(loadSaveFrom(storage));
    const purchase = storeAnswers([{ ok: true, productId: 'crystals_100', transactionId: 'GPA.1' }]);
    expect(await screen.buy(pack, RECT)).toBe(false);
    expect(purchase).not.toHaveBeenCalled();
    expect(save.crystals).toBe(0);
    expect(toasts).toEqual([t('save.writeFailed')]);
  });

  it('a healthy save buys as before: the celebration toast, the grant persisted', async () => {
    storeAnswers([{ ok: true, productId: 'crystals_100', transactionId: 'GPA.1' }]);
    expect(await screen.buy(pack, RECT)).toBe(true);
    expect(save.crystals).toBe(100);
    expect(toasts).toEqual([`${pack.title}: ${t('amount.crystals', { n: 100 })}`]);
    expect((JSON.parse(storage.map.get(SAVE_KEY)!) as SaveData).purchases).toEqual(['GPA.1']);
  });

  it('a grant whose write is refused (quota) is kept in memory but told as "not saved — keep your receipt / RESTORE", and a later Restore delivers it', async () => {
    storage.refuse = true;
    storeAnswers([{ ok: true, productId: 'crystals_100', transactionId: 'GPA.1' }]);
    expect(await screen.buy(pack, RECT)).toBe(true);
    expect(save.crystals).toBe(100); // the player paid: the goods are theirs, in memory
    expect(save.purchases).toEqual(['GPA.1']);
    expect(storage.map.has(SAVE_KEY)).toBe(false);
    expect(toasts).toEqual([t('shop.toast.grantNotSaved')]);
    // the next session (nothing persisted) restores the pack under the same transaction id, once (REV-91)
    storage.refuse = false;
    const next = defaultSave();
    const store: StoreProvider = {
      init: async () => undefined,
      getProducts: async () => [],
      purchase: async (id) => ({ ok: false, productId: id, error: 'unavailable' }),
      restore: async () => [{ productId: 'crystals_100', transactionId: 'GPA.1' }],
      isAvailable: () => true,
      getSupportId: async () => null,
    };
    expect(await restorePurchases(next, store)).toEqual(['crystals_100']);
    expect(next.crystals).toBe(100);
    expect(await restorePurchases(next, store)).toEqual([]);
    expect(next.crystals).toBe(100);
  });
});
