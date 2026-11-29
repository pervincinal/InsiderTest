import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecoveryEnv } from '../../src/lazyChunk';
import { PROBE_HEADER, PROBE_TIMEOUT_MS, RETRY_AFTER_MS, chunkBackoff, chunkFailures, chunkReachable, chunkRecoverable, chunkUrlFromError, loadChunk, loadWithRetry, recoverChunk, reloadOnce, resetChunkFailuresForTests, setChunkImportForTests, unwrapChunk } from '../../src/lazyChunk';
import type { LevelDef } from '../../src/sim/types';
import { LEVEL_MANIFEST } from '../../src/levels/manifest';
import { levelChunkKey, levelFromChunk, loadLevel } from '../../src/levels/index';

/*
 * BUG-8: a lazy chunk that failed once must be reachable again without a page reload. The browser's
 * module map keeps the failed URL, so the recovery is (a) a re-fetch under a fresh query when the
 * error names the URL, (b) a plain retry otherwise (draw-time callers back off via `chunkBackoff`), and (c) as the
 * last resort a one-shot page reload guarded by a sessionStorage flag (main.ts `chunkFailed`).
 */

beforeEach(() => {
  resetChunkFailuresForTests();
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => vi.useRealTimers());

const CHROMIUM = new TypeError('Failed to fetch dynamically imported module: http://localhost:4173/assets/003-tRetwDss.js');
const FIREFOX = new TypeError('error loading dynamically imported module: https://play.example/assets/skinShapes-abc.js');
const SAFARI = new TypeError('Importing a module script failed.');

describe('chunkUrlFromError', () => {
  it('reads the module URL from Chromium and Firefox messages, none from Safari', () => {
    expect(chunkUrlFromError(CHROMIUM)).toBe('http://localhost:4173/assets/003-tRetwDss.js');
    expect(chunkUrlFromError(FIREFOX)).toBe('https://play.example/assets/skinShapes-abc.js');
    expect(chunkUrlFromError(new TypeError('Failed to fetch dynamically imported module: capacitor://localhost/assets/x-1.js?r=5'))).toBe('capacitor://localhost/assets/x-1.js');
    expect(chunkUrlFromError(SAFARI)).toBeNull();
    expect(chunkUrlFromError('offline')).toBeNull();
  });
});

/** What a lazy module looks like to `loadChunk`: an object with the export the caller names. */
interface Mod {
  ResultScreen: string;
}
const MODULE: Mod = { ResultScreen: 'class' };

describe('loadChunk', () => {
  afterEach(() => setChunkImportForTests(null));

  it('resolves through `load` and forgets earlier failures on success', async () => {
    const load = vi.fn<() => Promise<Mod>>().mockRejectedValueOnce(SAFARI).mockResolvedValue(MODULE);
    await expect(loadChunk('k', load, 'ResultScreen')).rejects.toBe(SAFARI);
    expect(chunkFailures('k')).toBe(1);
    expect(chunkRecoverable('k')).toBe(false);
    // no URL known: the next call is a plain retry (works in browsers that do not pin the failure)
    expect(await loadChunk('k', load, 'ResultScreen')).toBe(MODULE);
    expect(load).toHaveBeenCalledTimes(2);
    expect(chunkFailures('k')).toBe(0);
  });

  it('counts consecutive failures and keeps the URL from the first error that named it', async () => {
    const load = vi.fn<() => Promise<Mod>>().mockRejectedValueOnce(SAFARI).mockRejectedValueOnce(CHROMIUM);
    await expect(loadChunk('k', load, 'ResultScreen')).rejects.toBe(SAFARI);
    await expect(loadChunk('k', load, 'ResultScreen')).rejects.toBe(CHROMIUM);
    expect(chunkFailures('k')).toBe(2);
    expect(chunkRecoverable('k')).toBe(true); // the next call re-fetches `<url>?r=<time>` instead of `load`
  });

  it('chunkBackoff is true for RETRY_AFTER_MS after a failure (draw-time callers skip the load), never blocks a tap', async () => {
    const load = vi.fn<() => Promise<Mod>>().mockRejectedValue(SAFARI);
    expect(chunkBackoff('k')).toBe(false);
    await expect(loadChunk('k', load, 'ResultScreen')).rejects.toBe(SAFARI);
    expect(chunkBackoff('k')).toBe(true);
    await expect(loadChunk('k', load, 'ResultScreen')).rejects.toBe(SAFARI); // a tap retries at once
    expect(load).toHaveBeenCalledTimes(2);
    vi.setSystemTime(1_000_000 + RETRY_AFTER_MS);
    expect(chunkBackoff('k')).toBe(false);
    expect(chunkBackoff('other')).toBe(false);
  });

  it('keys are independent', async () => {
    await expect(loadChunk('a', () => Promise.reject<Mod>(SAFARI), 'ResultScreen')).rejects.toBe(SAFARI);
    expect(await loadChunk('b', () => Promise.resolve(MODULE), 'ResultScreen')).toBe(MODULE);
    expect(chunkFailures('a')).toBe(1);
    expect(chunkFailures('b')).toBe(0);
  });

  /*
   * QA-49-2: the `?r=` re-fetch resolves the chunk's raw namespace. Where Rollup wrapped the dynamic import
   * (`import("./result-*.js").then(e => e.r)`: the module is a nested namespace export of a chunk that also
   * exports shared modules), the retry used to resolve `{ R, a, l, r }` and `new m.ResultScreen` threw —
   * the result and challenge chunks never recovered from one failed download (dry run 3). The caller's
   * `expect` finds the module in either shape; `load` is not called again (the module map pins its URL).
   */
  describe('the `?r=` re-fetch yields what `load` would have (QA-49-2)', () => {
    const RETRY_URL = /^http:\/\/localhost:4173\/assets\/003-tRetwDss\.js\?r=\d+$/;

    it('a wrapped namespace (`.then(e => e.r)` chunks): the nested module that carries `expect`', async () => {
      const load = vi.fn<() => Promise<Mod>>().mockRejectedValue(CHROMIUM);
      const raw = { R: 'translateNote', a: 'lastShareRecord', l: 'logLevelEnd', r: MODULE }; // the built result-*.js exports
      const importUrl = vi.fn<(url: string) => Promise<unknown>>().mockResolvedValue(raw);
      setChunkImportForTests(importUrl);
      await expect(loadChunk('result', load, 'ResultScreen')).rejects.toBe(CHROMIUM);
      expect(await loadChunk('result', load, 'ResultScreen')).toBe(MODULE);
      expect(importUrl).toHaveBeenCalledTimes(1);
      expect(importUrl.mock.calls[0]![0]).toMatch(RETRY_URL);
      expect(load, 'the pinned URL is never imported again').toHaveBeenCalledTimes(1);
      expect(chunkFailures('result')).toBe(0);
    });

    it('a facade chunk (the module is the chunk): the raw namespace itself', async () => {
      setChunkImportForTests(() => Promise.resolve({ ...MODULE, other: 1 }));
      await expect(loadChunk('k', () => Promise.reject<Mod>(FIREFOX), 'ResultScreen')).rejects.toBe(FIREFOX);
      expect(await loadChunk('k', () => Promise.reject<Mod>(new Error('must not run')), 'ResultScreen')).toEqual({ ...MODULE, other: 1 });
    });

    it('a top-level export wins over a nested namespace with the same name', async () => {
      const nested = { ResultScreen: 'nested' };
      setChunkImportForTests(() => Promise.resolve({ ResultScreen: 'top', n: nested }));
      await expect(loadChunk('k', () => Promise.reject<Mod>(CHROMIUM), 'ResultScreen')).rejects.toBe(CHROMIUM);
      expect((await loadChunk('k', () => Promise.reject<Mod>(SAFARI), 'ResultScreen')).ResultScreen).toBe('top');
    });

    it('a namespace without `expect` anywhere rejects (TypeError naming the chunk) and counts as a failure that keeps the URL', async () => {
      setChunkImportForTests(() => Promise.resolve({ a: 1, b: { c: 2 } }));
      await expect(loadChunk('k', () => Promise.reject<Mod>(CHROMIUM), 'ResultScreen')).rejects.toBe(CHROMIUM);
      await expect(loadChunk('k', () => Promise.reject<Mod>(SAFARI), 'ResultScreen')).rejects.toThrow(/003-tRetwDss\.js has no export 'ResultScreen'/);
      expect(chunkFailures('k')).toBe(2);
      expect(chunkRecoverable('k')).toBe(true);
    });

    it('unwrapChunk on its own: module object, nested namespace, a `default`-only level chunk', () => {
      expect(unwrapChunk<Mod>(MODULE, 'ResultScreen', 'x')).toBe(MODULE);
      expect(unwrapChunk<Mod>({ r: MODULE }, 'ResultScreen', 'x')).toBe(MODULE);
      const level = { id: 3, towers: [] };
      expect(unwrapChunk<typeof level>({ default: level }, 'towers', 'x')).toBe(level); // levels/index.ts: `entry.load` resolves `m.default`
      expect(() => unwrapChunk<Mod>(null, 'ResultScreen', 'x')).toThrow(TypeError);
      expect(() => unwrapChunk<Mod>({ r: null }, 'ResultScreen', 'x')).toThrow(TypeError);
    });
  });

  /*
   * REV-83 (regression from 2ac106d): a level JSON chunk keeps Vite's named exports next to `default`
   * (`export { _ as default, towers, roads, … }`), so `hasExport(raw, 'towers')` was true at the top level and the
   * `?r=` re-fetch resolved the Module Namespace object (a frozen object with an extra `default` key) where the first
   * load (levels/manifest.ts `def`) resolves `m.default`. The caller passes its mapping (`levelFromChunk`) and the
   * retry applies it to whichever namespace carries `expect`.
   */
  describe('REV-83: a level re-fetched under `?r=` resolves what its `load` resolves (`m.default`)', () => {
    const level = { id: 3, towers: [{ id: 'home' }], roads: [{ from: 'home', to: 'west' }] };
    /** The built chunk's shape: the level's fields as named exports, the level as `default`, frozen like a namespace. */
    const namespace = Object.freeze({ default: level, id: level.id, towers: level.towers, roads: level.roads });

    it('unwrapChunk with the level mapping picks `default` of the namespace that carries `towers`, top or nested', () => {
      expect(unwrapChunk<typeof level>(namespace, 'towers', 'x'), 'without the mapping: the namespace itself — the defect').toBe(namespace);
      expect(unwrapChunk<typeof level>(namespace, 'towers', 'x', levelFromChunk)).toBe(level);
      expect(unwrapChunk<typeof level>({ n: namespace }, 'towers', 'x', levelFromChunk), 'a wrapped chunk').toBe(level);
      expect(() => unwrapChunk<typeof level>({ towers: [] }, 'towers', 'x', levelFromChunk), 'no `default` anywhere').toThrow(/has no export 'towers'/);
      expect(() => unwrapChunk<typeof level>({ default: 'text' }, 'towers', 'x', levelFromChunk)).toThrow(TypeError);
    });

    it('loadChunk: the re-fetch of the frozen namespace resolves the level, deep-equal to the first load and without `default`', async () => {
      const load = vi.fn<() => Promise<typeof level>>().mockRejectedValue(CHROMIUM);
      setChunkImportForTests(() => Promise.resolve(namespace));
      await expect(loadChunk('level:3', load, 'towers', levelFromChunk)).rejects.toBe(CHROMIUM);
      const retried = await loadChunk('level:3', load, 'towers', levelFromChunk);
      expect(retried).toBe(level);
      expect(retried).toEqual(level);
      expect(retried).not.toHaveProperty('default');
      expect(Object.isFrozen(retried)).toBe(false);
      expect(load).toHaveBeenCalledTimes(1);
    });

    it('loadLevel (the real call site, src/levels/index.ts): after a failed download the retry of the real JSON namespace is the very object `load` resolves', async () => {
      const entry = LEVEL_MANIFEST.find((e) => e.id === 3)!;
      const expected = await entry.load();
      const raw = (await import('../../src/levels/003-free-real-estate.json')) as Record<string, unknown>;
      expect(Object.keys(raw), "Vite's JSON namespace: named exports next to `default`").toEqual(expect.arrayContaining(['default', 'id', 'towers']));
      expect('towers' in raw, 'the shape that fooled `hasExport`').toBe(true);
      // a failed download of level 3 that named its URL (recorded under the key loadLevel uses)
      await expect(loadChunk<LevelDef>(levelChunkKey(3), () => Promise.reject(CHROMIUM), 'towers', levelFromChunk)).rejects.toBe(CHROMIUM);
      expect(chunkRecoverable(levelChunkKey(3))).toBe(true);
      setChunkImportForTests(() => Promise.resolve(raw));
      const retried = await loadLevel(3);
      expect(retried).toBe(expected);
      expect(retried).toEqual(expected);
      expect(retried).not.toHaveProperty('default');
      expect(() => structuredClone(retried)).not.toThrow();
      expect(chunkFailures(levelChunkKey(3))).toBe(0);
    });
  });
});

/*
 * REV-89: main.ts `chunkFailed` counted the idle preload's failure towards its reload rule, so one failed tap after a
 * failed preload already probed and reloaded, and two transient failures reloaded where a third attempt would have
 * landed. A user-initiated load that fails when the chunk already failed once on this page is tried once more before
 * the failure is shown.
 */
describe('loadWithRetry (REV-89)', () => {
  afterEach(() => setChunkImportForTests(null));

  it("the page's first failure of a chunk is shown as is: no second try", async () => {
    const attempt = vi.fn<() => Promise<Mod>>().mockRejectedValue(SAFARI);
    const load = vi.fn(() => loadChunk('k', attempt, 'ResultScreen'));
    await expect(loadWithRetry(() => 'k', load, () => true)).rejects.toBe(SAFARI);
    expect(load).toHaveBeenCalledTimes(1);
    expect(chunkFailures('k')).toBe(1);
  });

  it('after an earlier failure (the idle preload), a failed attempt runs once more — a transient failure lands, nothing to reload', async () => {
    await expect(loadChunk('k', () => Promise.reject<Mod>(SAFARI), 'ResultScreen')).rejects.toBe(SAFARI); // the preload
    const attempt = vi.fn<() => Promise<Mod>>().mockRejectedValueOnce(SAFARI).mockResolvedValue(MODULE);
    const load = vi.fn(() => loadChunk('k', attempt, 'ResultScreen'));
    expect(await loadWithRetry(() => 'k', load, () => true)).toBe(MODULE);
    expect(load).toHaveBeenCalledTimes(2);
    expect(chunkFailures('k')).toBe(0);
  });

  it('two failures in a row reject with the last one (three recorded: preload, tap, retry)', async () => {
    await expect(loadChunk('k', () => Promise.reject<Mod>(SAFARI), 'ResultScreen')).rejects.toBe(SAFARI);
    const attempt = vi.fn<() => Promise<Mod>>().mockRejectedValueOnce(SAFARI).mockRejectedValueOnce(CHROMIUM);
    await expect(loadWithRetry(() => 'k', () => loadChunk('k', attempt, 'ResultScreen'), () => true)).rejects.toBe(CHROMIUM);
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(chunkFailures('k')).toBe(3);
  });

  it('offline (the browser says so): no second try — a tap retries when the player is back', async () => {
    await expect(loadChunk('k', () => Promise.reject<Mod>(SAFARI), 'ResultScreen')).rejects.toBe(SAFARI);
    const load = vi.fn(() => loadChunk('k', () => Promise.reject<Mod>(SAFARI), 'ResultScreen'));
    await expect(loadWithRetry(() => 'k', load, () => false)).rejects.toBe(SAFARI);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('the key is read after the failure (which of two chunks failed is known only then)', async () => {
    await expect(loadChunk('b', () => Promise.reject<Mod>(SAFARI), 'ResultScreen')).rejects.toBe(SAFARI);
    const key = vi.fn(() => (chunkFailures('b') > 0 ? 'b' : 'a'));
    const attempt = vi.fn<() => Promise<Mod>>().mockRejectedValueOnce(SAFARI).mockResolvedValue(MODULE);
    const load = () => Promise.all([loadChunk('a', () => Promise.resolve(MODULE), 'ResultScreen'), loadChunk('b', attempt, 'ResultScreen')]);
    expect(await loadWithRetry(key, load, () => true)).toEqual([MODULE, MODULE]);
    expect(key).toHaveBeenCalledTimes(1);
    expect(key).toHaveReturnedWith('b');
  });
});

/*
 * The app shell's recovery after a user-initiated failure (main.ts `chunkFailed` → `recoverChunk`): a reload once per
 * session only from an idle screen, only when it can help — at once with no URL known, after the QA-49-1 probe
 * otherwise, and (REV-85) not when the chunk recovered while the probe was out.
 */
describe('recoverChunk (QA-49-1, REV-85)', () => {
  // once the URL is known the next failure comes from the `?r=` re-fetch (never Node's import())
  beforeEach(() => setChunkImportForTests(() => Promise.reject(CHROMIUM)));
  afterEach(() => setChunkImportForTests(null));
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const fail = (key: string, err: Error) => expect(loadChunk(key, () => Promise.reject<Mod>(err), 'ResultScreen')).rejects.toBe(err);
  function env(over: Partial<RecoveryEnv> = {}) {
    const reload = vi.fn();
    const reloadOnce = vi.fn(() => true);
    const reachable = vi.fn((_key: string) => Promise.resolve(true));
    return { env: { online: () => true, reachable, reloadOnce, reload, ...over } as RecoveryEnv, reload, reloadOnce, reachable };
  }

  it("the page's first failure, a non-idle screen, or offline: the toast only (false) — no reload, no probe", async () => {
    await fail('k', SAFARI);
    const e = env();
    expect(recoverChunk('k', true, () => true, e.env), 'first failure').toBe(false);
    await fail('k', SAFARI);
    expect(recoverChunk('k', false, () => true, e.env), 'over a match / result').toBe(false);
    expect(recoverChunk('k', true, () => true, { ...e.env, online: () => false }), 'offline').toBe(false);
    await settle();
    expect(e.reload).not.toHaveBeenCalled();
    expect(e.reloadOnce).not.toHaveBeenCalled();
    expect(e.reachable).not.toHaveBeenCalled();
  });

  it('URL unknown (Safari) and failing again on an idle screen: reload now (true, no toast), once per session', async () => {
    await fail('k', SAFARI);
    await fail('k', SAFARI);
    const e = env();
    expect(recoverChunk('k', true, () => true, e.env)).toBe(true);
    expect(e.reload).toHaveBeenCalledTimes(1);
    expect(e.reachable).not.toHaveBeenCalled();
    const spent = env({ reloadOnce: () => false });
    expect(recoverChunk('k', true, () => true, spent.env), 'the session reload is spent: the toast').toBe(false);
    expect(spent.reload).not.toHaveBeenCalled();
  });

  it('URL known: the toast (false) and the probe; reachable, still on the screen, still failed → one reload', async () => {
    await fail('k', CHROMIUM);
    await fail('k', CHROMIUM);
    const e = env();
    expect(recoverChunk('k', true, () => true, e.env)).toBe(false);
    expect(e.reachable).toHaveBeenCalledWith('k');
    await settle();
    expect(e.reloadOnce).toHaveBeenCalledTimes(1);
    expect(e.reload).toHaveBeenCalledTimes(1);
  });

  it('the probe says no (offline, or the chunk itself is gone), or the player left the screen → no reload', async () => {
    await fail('k', CHROMIUM);
    await fail('k', CHROMIUM);
    const down = env({ reachable: () => Promise.resolve(false) });
    expect(recoverChunk('k', true, () => true, down.env)).toBe(false);
    const gone = env();
    expect(recoverChunk('k', true, () => false, gone.env)).toBe(false);
    await settle();
    expect(down.reload).not.toHaveBeenCalled();
    expect(gone.reload).not.toHaveBeenCalled();
    expect(gone.reloadOnce, 'the session reload is kept for a case that needs it').not.toHaveBeenCalled();
  });

  it('REV-85: the chunk recovered while the probe was out (up to PROBE_TIMEOUT_MS) → no reload, the session reload kept', async () => {
    await fail('k', CHROMIUM);
    await fail('k', CHROMIUM);
    let answer: ((reachable: boolean) => void) | null = null;
    const e = env({ reachable: () => new Promise<boolean>((resolve) => (answer = resolve)) });
    expect(recoverChunk('k', true, () => true, e.env)).toBe(false);
    // a retry (the player's next tap, or a draw-time warm) lands the chunk under `?r=` meanwhile
    setChunkImportForTests(() => Promise.resolve(MODULE));
    expect(await loadChunk('k', () => Promise.reject<Mod>(new Error('must not run')), 'ResultScreen')).toBe(MODULE);
    expect(chunkFailures('k')).toBe(0);
    answer!(true);
    await settle();
    expect(e.reload).not.toHaveBeenCalled();
    expect(e.reloadOnce).not.toHaveBeenCalled();
  });
});

/*
 * QA-49-1: a static dependency the module map pinned as failed makes every `?r=` re-fetch of the top chunk
 * fail without a request (the dependency's URL never changes). The probe tells that case — the chunk's own
 * bytes arrive — from a network that is still down, so main.ts `chunkFailed` reloads once only when it helps.
 */
describe('chunkReachable', () => {
  const okResponse = { ok: true } as Response;

  it('no failure or no URL known → false without a request', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    expect(await chunkReachable('none', fetchFn)).toBe(false);
    await expect(loadChunk('k', () => Promise.reject<Mod>(SAFARI), 'ResultScreen')).rejects.toBe(SAFARI);
    expect(await chunkReachable('k', fetchFn)).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('GETs the failed URL under a fresh query with no cache, marked as the probe (REV-87: the worker leaves it to the network); true on 2xx', async () => {
    await expect(loadChunk('k', () => Promise.reject<Mod>(CHROMIUM), 'ResultScreen')).rejects.toBe(CHROMIUM);
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(okResponse);
    expect(await chunkReachable('k', fetchFn)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(String(url)).toMatch(/^http:\/\/localhost:4173\/assets\/003-tRetwDss\.js\?r=\d+$/);
    expect(init?.cache).toBe('no-store');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(PROBE_HEADER).toBe('x-chunk-probe'); // public/sw.js `isProbe` reads the same name
    expect(init?.headers).toEqual({ [PROBE_HEADER]: '1' });
  });

  it('a network error or a non-2xx answer → false, never rejects', async () => {
    await expect(loadChunk('k', () => Promise.reject<Mod>(CHROMIUM), 'ResultScreen')).rejects.toBe(CHROMIUM);
    expect(await chunkReachable('k', () => Promise.reject(new TypeError('Failed to fetch')))).toBe(false);
    expect(await chunkReachable('k', () => Promise.resolve({ ok: false, status: 404 } as Response))).toBe(false);
  });

  it('a request that hangs is aborted after PROBE_TIMEOUT_MS → false', async () => {
    await expect(loadChunk('k', () => Promise.reject<Mod>(CHROMIUM), 'ResultScreen')).rejects.toBe(CHROMIUM);
    const fetchFn: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    const probe = chunkReachable('k', fetchFn);
    await vi.advanceTimersByTimeAsync(PROBE_TIMEOUT_MS + 1);
    expect(await probe).toBe(false);
  });
});

describe('reloadOnce', () => {
  function memory(): Pick<Storage, 'getItem' | 'setItem'> & { data: Record<string, string> } {
    const data: Record<string, string> = {};
    return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
  }

  it('grants exactly one reload per storage (session)', () => {
    const s = memory();
    expect(reloadOnce(s)).toBe(true);
    expect(reloadOnce(s)).toBe(false);
    expect(reloadOnce(memory())).toBe(true);
  });

  it('never reloads without a working storage (no way to stop a loop)', () => {
    expect(reloadOnce(null)).toBe(false);
    const broken: Pick<Storage, 'getItem' | 'setItem'> = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(reloadOnce(broken)).toBe(false);
  });

  /*
   * REV-35: the default argument probes the real `sessionStorage`. Node has none (→ null → false); a
   * browser with storage blocked throws SecurityError on the getter itself, which used to escape
   * `reloadOnce` (and main.ts `chunkFailed`'s rejection handler: no load-failed toast, an unhandled
   * rejection). `globalThis.sessionStorage` is defined per test and restored after.
   */
  describe('default storage (REV-35)', () => {
    const define = (desc: PropertyDescriptor) => Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, ...desc });
    afterEach(() => {
      delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
    });

    it('no sessionStorage at all (Node) → false, no throw', () => {
      expect(typeof sessionStorage).toBe('undefined');
      expect(reloadOnce()).toBe(false);
    });

    it('a working sessionStorage grants exactly one reload', () => {
      define({ value: memory(), writable: true });
      expect(reloadOnce()).toBe(true);
      expect(reloadOnce()).toBe(false);
    });

    it('a blocked sessionStorage (the getter throws SecurityError, Chromium) → false, no throw', () => {
      define({
        get() {
          throw new DOMException('Failed to read the sessionStorage property from Window: Access is denied for this document.', 'SecurityError');
        },
      });
      expect(() => typeof sessionStorage, 'the probe itself throws without the guard').toThrow(DOMException);
      expect(reloadOnce()).toBe(false);
      expect(reloadOnce()).toBe(false);
    });
  });
});
