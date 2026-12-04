/**
 * MM-9: rating prompt (`src/native/review.ts`). `requestReview()` lazily imports
 * `@capacitor-community/in-app-review` inside a Capacitor shell only and never rejects;
 * `maybeAskForReview()` is the result-screen hook: flag off → 'disabled' with the save untouched;
 * flag on → the first campaign 3★ win on level ≥ 10 asks once per install (`save.reviewAsked`).
 *
 * The plugin module is mocked with a factory that counts evaluations and calls, so the tests can
 * assert the lazy import; `isNative()` is mocked per test.
 *
 * MM-10: the flag is the build-time variable `VITE_RATING_PROMPT` (exactly 'on' = enabled). It is
 * read when the module is evaluated, so every test stubs it with `vi.stubEnv` BEFORE `fresh()`;
 * `beforeEach` pins it to unset so a developer's `.env.local` cannot leak into the suite.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ctl = {
  isNative: true,
  imports: 0,
  calls: 0,
  failImport: false,
  /** `InAppReview.requestReview()` rejects with this message. */
  failRequest: null as string | null,
  /** When set, `requestReview()` waits for this promise (to test overlapping calls). */
  gate: null as Promise<void> | null,
};

vi.mock('../../src/native/index', () => ({
  isNative: () => ctl.isNative,
  getPlatform: () => (ctl.isNative ? 'ios' : 'web'),
}));

type ReviewModule = typeof import('../../src/native/review');
type SaveModule = typeof import('../../src/ui/save');
type SaveData = import('../../src/ui/save').SaveData;
type Trigger = import('../../src/native/review').ReviewTrigger;

function memStore() {
  const m = new Map<string, string>();
  const writes: string[] = [];
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      writes.push(k);
      m.set(k, v);
    },
    removeItem: (k: string) => void m.delete(k),
    dump: () => Object.fromEntries(m),
    writes,
  };
}

let store: ReturnType<typeof memStore>;

/** Fresh review + save modules (same instance graph) with the plugin mock installed. */
async function fresh(): Promise<{ review: ReviewModule; saveMod: SaveModule }> {
  vi.resetModules();
  vi.doMock('@capacitor-community/in-app-review', () => {
    ctl.imports++;
    if (ctl.failImport) throw new Error('Failed to fetch dynamically imported module: in-app-review');
    return {
      InAppReview: {
        async requestReview() {
          ctl.calls++;
          if (ctl.gate) await ctl.gate;
          if (ctl.failRequest) throw new Error(ctl.failRequest);
        },
      },
    };
  });
  const saveMod = await import('../../src/ui/save');
  saveMod.setSaveStorageForTests(store);
  const review = await import('../../src/native/review');
  return { review, saveMod };
}

/** A campaign result (no challenge / daily / weekly). */
function campaign(levelId: number, stars: number, outcome = 'won'): Trigger {
  return { level: { id: levelId }, ui: { outcome, stars } };
}

beforeEach(() => {
  Object.assign(ctl, { isNative: true, imports: 0, calls: 0, failImport: false, failRequest: null, gate: null });
  store = memStore();
  vi.stubEnv('VITE_RATING_PROMPT', undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock('@capacitor-community/in-app-review');
});

describe('requestReview — web', () => {
  it('resolves "unavailable" without loading the plugin', async () => {
    ctl.isNative = false;
    const { review } = await fresh();
    await expect(review.requestReview()).resolves.toBe('unavailable');
    expect(ctl.imports).toBe(0);
    expect(ctl.calls).toBe(0);
  });
});

describe('requestReview — native', () => {
  it('does not load the plugin until requestReview() is called', async () => {
    await fresh();
    expect(ctl.imports).toBe(0);
  });

  it('calls InAppReview.requestReview() once and resolves "requested"', async () => {
    const { review } = await fresh();
    await expect(review.requestReview()).resolves.toBe('requested');
    expect(ctl.imports).toBe(1);
    expect(ctl.calls).toBe(1);
  });

  it('resolves "unavailable" (never rejects) when the plugin call throws', async () => {
    ctl.failRequest = 'Request review task Failed';
    const { review } = await fresh();
    await expect(review.requestReview()).resolves.toBe('unavailable');
    expect(ctl.calls).toBe(1);
  });

  it('resolves "unavailable" when the plugin fails to load', async () => {
    ctl.failImport = true;
    const { review } = await fresh();
    await expect(review.requestReview()).resolves.toBe('unavailable');
    expect(ctl.calls).toBe(0);
  });
});

describe('flag (VITE_RATING_PROMPT)', () => {
  it('ships off: unset → disabled', async () => {
    const { review } = await fresh();
    expect(import.meta.env.VITE_RATING_PROMPT).toBeUndefined();
    expect(review.RATING_PROMPT_ENABLED).toBe(false);
    expect(review.ratingPromptEnabled()).toBe(false);
  });

  it("'off' → disabled", async () => {
    vi.stubEnv('VITE_RATING_PROMPT', 'off');
    const { review, saveMod } = await fresh();
    expect(review.RATING_PROMPT_ENABLED).toBe(false);
    await expect(review.maybeAskForReview(campaign(10, 3), saveMod.defaultSave())).resolves.toBe('disabled');
    expect(ctl.imports).toBe(0);
  });

  it("'ON', ' on', 'true', '1' and '' → disabled (exact match only)", async () => {
    for (const value of ['ON', 'On', ' on', 'on ', 'true', '1', '']) {
      vi.stubEnv('VITE_RATING_PROMPT', value);
      const { review } = await fresh();
      expect(review.RATING_PROMPT_ENABLED, JSON.stringify(value)).toBe(false);
      expect(review.ratingPromptEnabled(), JSON.stringify(value)).toBe(false);
    }
  });

  it("'on' → enabled: a qualifying native win asks the OS once and persists", async () => {
    vi.stubEnv('VITE_RATING_PROMPT', 'on');
    const { review, saveMod } = await fresh();
    expect(review.RATING_PROMPT_ENABLED).toBe(true);
    expect(review.ratingPromptEnabled()).toBe(true);
    const save = saveMod.defaultSave();
    await expect(review.maybeAskForReview(campaign(9, 3), save)).resolves.toBe('skipped');
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('requested');
    expect(ctl.calls).toBe(1);
    expect(save.reviewAsked).toBe(true);
    expect(store.writes).toEqual([saveMod.SAVE_KEY]);
  });

  it("'on' in a browser build: the hook runs and resolves 'unavailable' without loading the plugin", async () => {
    vi.stubEnv('VITE_RATING_PROMPT', 'on');
    ctl.isNative = false;
    const { review, saveMod } = await fresh();
    expect(review.ratingPromptEnabled()).toBe(true);
    const save = saveMod.defaultSave();
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('unavailable');
    expect(save.reviewAsked).toBe(false);
    expect(ctl.imports).toBe(0);
  });

  it('the test override still wins over the variable in both directions', async () => {
    vi.stubEnv('VITE_RATING_PROMPT', 'on');
    const { review } = await fresh();
    review.setRatingPromptForTests(false);
    expect(review.ratingPromptEnabled()).toBe(false);
    review.setRatingPromptForTests(undefined);
    expect(review.ratingPromptEnabled()).toBe(true);
  });

  it('flag off → "disabled" for a qualifying result, without touching the save or the plugin', async () => {
    const { review, saveMod } = await fresh();
    const save = saveMod.defaultSave();
    const before = JSON.stringify(save);
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('disabled');
    expect(JSON.stringify(save)).toBe(before);
    expect(store.writes).toEqual([]);
    expect(ctl.imports).toBe(0);
  });

  it('?review=on turns it on in a browser only; there the hook resolves "unavailable" and the save stays as it was', async () => {
    ctl.isNative = false;
    vi.stubGlobal('location', { search: '?lang=en&review=on' });
    const { review, saveMod } = await fresh();
    expect(review.reviewOnByUrl()).toBe(true);
    expect(review.ratingPromptEnabled()).toBe(true);
    const save = saveMod.defaultSave();
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('unavailable');
    expect(save.reviewAsked).toBe(false);
    expect(store.writes).toEqual([]);
    expect(ctl.imports).toBe(0);
  });

  it('?review=on is ignored inside a native shell, and other values do not match', async () => {
    vi.stubGlobal('location', { search: '?review=on' });
    const { review } = await fresh();
    expect(review.reviewOnByUrl(true)).toBe(false);
    expect(review.ratingPromptEnabled()).toBe(false); // ctl.isNative = true
    vi.stubGlobal('location', { search: '?review=onx' });
    expect(review.reviewOnByUrl(false)).toBe(false);
    vi.stubGlobal('location', { search: '?preview=on' });
    expect(review.reviewOnByUrl(false)).toBe(false);
  });
});

describe('trigger rule (flag on, native)', () => {
  let review: ReviewModule;
  let saveMod: SaveModule;
  let save: SaveData;

  beforeEach(async () => {
    ({ review, saveMod } = await fresh());
    review.setRatingPromptForTests(true);
    save = saveMod.defaultSave();
  });

  afterEach(() => review.setRatingPromptForTests(undefined));

  it('level 9 with 3★ → skipped', async () => {
    await expect(review.maybeAskForReview(campaign(9, 3), save)).resolves.toBe('skipped');
    expect(ctl.calls).toBe(0);
    expect(save.reviewAsked).toBe(false);
    expect(store.writes).toEqual([]);
  });

  it('level 10 with 2★ → skipped; a defeat → skipped', async () => {
    await expect(review.maybeAskForReview(campaign(10, 2), save)).resolves.toBe('skipped');
    await expect(review.maybeAskForReview(campaign(12, 0, 'lost'), save)).resolves.toBe('skipped');
    expect(ctl.calls).toBe(0);
  });

  it('daily, Yesterday’s-map practice and weekly 3★ wins → skipped', async () => {
    const daily = { ...campaign(30, 3), challenge: {}, daily: { practice: false } };
    const practice = { ...campaign(30, 3), challenge: {}, daily: { practice: true } };
    const weekly = { ...campaign(30, 3), weekly: {}, weeklyOutcome: {} };
    for (const info of [daily, practice, weekly]) await expect(review.maybeAskForReview(info, save)).resolves.toBe('skipped');
    expect(ctl.calls).toBe(0);
    expect(save.reviewAsked).toBe(false);
  });

  it('level 10 with 3★ → requested once, persisted; the second qualifying win → skipped', async () => {
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('requested');
    expect(ctl.calls).toBe(1);
    expect(save.reviewAsked).toBe(true);
    expect(store.writes).toEqual([saveMod.SAVE_KEY]);
    expect((JSON.parse(store.dump()[saveMod.SAVE_KEY]!) as SaveData).reviewAsked).toBe(true);

    await expect(review.maybeAskForReview(campaign(11, 3), save)).resolves.toBe('skipped');
    // and after a restart (save reloaded from storage)
    const reloaded = saveMod.loadSaveFrom(store);
    await expect(review.maybeAskForReview(campaign(10, 3), reloaded)).resolves.toBe('skipped');
    expect(ctl.calls).toBe(1);
  });

  it('a failed plugin call → unavailable, nothing persisted, the next qualifying win asks again', async () => {
    ctl.failRequest = 'Request review task Failed';
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('unavailable');
    expect(save.reviewAsked).toBe(false);
    expect(store.writes).toEqual([]);
    ctl.failRequest = null;
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('requested');
    expect(ctl.calls).toBe(2);
  });

  it('a second result while the first request is running → skipped (no double ask)', async () => {
    let open!: () => void;
    ctl.gate = new Promise<void>((resolve) => (open = resolve));
    const first = review.maybeAskForReview(campaign(10, 3), save);
    await vi.waitFor(() => expect(ctl.calls).toBe(1));
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('skipped');
    open();
    await expect(first).resolves.toBe('requested');
    expect(ctl.calls).toBe(1);
  });

  it('on the web the hook resolves "unavailable" without loading the plugin', async () => {
    ctl.isNative = false;
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('unavailable');
    expect(ctl.imports).toBe(0);
    expect(save.reviewAsked).toBe(false);
  });
});

/*
 * REV-124: `requestReview()` spends one of the OS's few prompts (Apple: 3 per 365 days). When the save
 * cannot record the ask — read-only (a newer build's save), blocked storage, a failing write — the next
 * launch would ask again, so the hook skips the request until the save is healthy; a write refused after a
 * request is logged, never silent.
 */
describe('REV-124: the ask waits for a save that can persist', () => {
  let review: ReviewModule;
  let saveMod: SaveModule;

  beforeEach(async () => {
    ({ review, saveMod } = await fresh());
    review.setRatingPromptForTests(true);
  });

  afterEach(() => {
    review.setRatingPromptForTests(undefined);
    saveMod.setSaveStorageForTests(null); // drops a pending AUD-Q10 retry armed against a throwing store
  });

  it('read-only save (written by a newer build): a qualifying win → skipped, the OS is not asked, nothing written', async () => {
    store.setItem(saveMod.SAVE_KEY, JSON.stringify({ version: saveMod.SAVE_VERSION + 1, stars: {}, reviewAsked: false }));
    store.writes.length = 0;
    const save = saveMod.loadSaveFrom(store);
    expect(saveMod.isSaveReadOnly()).toBe(true);
    expect(review.saveCannotPersist()).toBe(true);
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('skipped');
    expect(ctl.imports).toBe(0);
    expect(ctl.calls).toBe(0);
    expect(save.reviewAsked).toBe(false);
    expect(store.writes).toEqual([]);
  });

  it('blocked storage (the getter throws at boot): skipped, the OS is not asked', async () => {
    const blocked = {
      getItem: () => {
        throw new Error('SecurityError: storage disabled');
      },
      setItem: () => {
        throw new Error('SecurityError: storage disabled');
      },
      removeItem: () => undefined,
    };
    saveMod.setSaveStorageForTests(blocked);
    const save = saveMod.loadSaveFrom(blocked);
    expect(saveMod.saveLoadIssue()).toEqual({ kind: 'blocked' });
    expect(review.saveCannotPersist()).toBe(true);
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('skipped');
    expect(ctl.calls).toBe(0);
    expect(save.reviewAsked).toBe(false);
  });

  it('once the save is healthy again the same result asks (the ask was deferred, not lost)', async () => {
    store.setItem(saveMod.SAVE_KEY, JSON.stringify({ version: saveMod.SAVE_VERSION + 1, stars: {} }));
    let save = saveMod.loadSaveFrom(store);
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('skipped');
    // next launch: a healthy save of this build
    store.setItem(saveMod.SAVE_KEY, JSON.stringify({ version: saveMod.SAVE_VERSION, stars: {}, reviewAsked: false }));
    store.writes.length = 0;
    save = saveMod.loadSaveFrom(store);
    expect(review.saveCannotPersist()).toBe(false);
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('requested');
    expect(ctl.calls).toBe(1);
    expect(store.writes).toEqual([saveMod.SAVE_KEY]);
    expect((JSON.parse(store.dump()[saveMod.SAVE_KEY]!) as SaveData).reviewAsked).toBe(true);
  });

  it('a write refused after the request is logged; the in-memory flag still stops a second ask this session', async () => {
    const save = saveMod.defaultSave();
    // the save was healthy at the gate; storage starts refusing writes (quota) just before the booking
    const flaky = { ...store, setItem: () => {
      throw new Error('QuotaExceededError');
    } };
    saveMod.setSaveStorageForTests(flaky);
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('requested');
    expect(ctl.calls).toBe(1);
    expect(save.reviewAsked).toBe(true);
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/review.*could not be written/i));
    await expect(review.maybeAskForReview(campaign(11, 3), save)).resolves.toBe('skipped');
    expect(ctl.calls).toBe(1);
  });

  it('a healthy write after the request logs nothing', async () => {
    const save = saveMod.defaultSave();
    await expect(review.maybeAskForReview(campaign(10, 3), save)).resolves.toBe('requested');
    expect(console.warn).not.toHaveBeenCalled();
    expect(store.writes).toEqual([saveMod.SAVE_KEY]);
  });
});

describe('save.reviewAsked', () => {
  it('defaults to false, keeps only a strict true, and survives a progress reset', async () => {
    const { saveMod } = await fresh();
    expect(saveMod.defaultSave().reviewAsked).toBe(false);
    expect(saveMod.normalizeSave({ version: 3 }).reviewAsked).toBe(false);
    expect(saveMod.normalizeSave({ version: 3, reviewAsked: true }).reviewAsked).toBe(true);
    expect(saveMod.normalizeSave({ version: 3, reviewAsked: 'yes' }).reviewAsked).toBe(false);
    const save = saveMod.defaultSave();
    save.reviewAsked = true;
    save.stars['10'] = 3;
    saveMod.resetProgress(save);
    expect(save.stars).toEqual({});
    expect(save.reviewAsked).toBe(true);
  });
});
