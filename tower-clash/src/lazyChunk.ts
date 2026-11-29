/**
 * Recovery for lazy chunks (BUG-8). The browser's module map remembers a failed module fetch for
 * the life of the page, so a plain retry of the same `import()` rejects at once without a request:
 * a level, the menu screens or the silhouette skins that failed once on a flaky connection would
 * stay unreachable until a reload.
 *
 * `loadChunk` wraps every dynamic import in the game. On a failure it remembers the chunk's URL
 * when the error names it (Chromium: "Failed to fetch dynamically imported module: <url>",
 * Firefox: "error loading dynamically imported module: <url>") and the next call re-fetches that
 * URL under a cache-busting query (`?r=<time>`): a fresh module-map entry, and its relative
 * imports still resolve to the already loaded shared chunks. When the URL is unknown (Safari says
 * only "Importing a module script failed.") the caller can fall back to `reloadOnce`.
 *
 * QA-49-2: the URL re-fetch resolves the chunk's RAW namespace, which is not always what `load` resolves.
 * Where a dynamically imported module is not its chunk's facade (the chunk also exports modules other
 * chunks import statically — result-*.js, challengeRecord-*.js, store-*.js in the 2026-11-28 build),
 * Rollup exports the module as a nested namespace and rewrites the import to
 * `import("./result-*.js").then(e => e.r)`; the retry never ran that `.then`, so after a failed download
 * the result chunk resolved `{ R, a, l, r }` and `new m.ResultScreen` threw. Every caller therefore names
 * one export of the module it loads (`expect`), and the re-fetch resolves whichever of the raw namespace
 * or its nested namespaces carries it — the module itself whenever the module is the chunk's facade.
 *
 * REV-83: the re-fetch must resolve exactly what `load` resolves. A level's `load` is
 * `import('./NNN.json').then((m) => m.default)` and the JSON chunk keeps Vite's named exports (`towers`, `roads`, …)
 * next to `default`, so the raw namespace itself carries `expect` — the retry used to resolve the frozen Module
 * Namespace object (an extra non-writable `default` key, not structured-cloneable) where the first load resolved
 * `m.default`. A caller whose `load` maps the namespace passes the same mapping as `pick`, and the re-fetch applies it.
 *
 * QA-49-1: the re-fetch renews the top module only; a static dependency the module map pinned as
 * failed makes every retry fail without a request. `chunkReachable` tells that case (the chunk's own
 * bytes arrive) from a network that is still down, so the app shell reloads once only when a reload can help —
 * through `recoverChunk`, after `loadWithRetry` gave the download one more try (REV-85 / REV-89).
 */

interface ChunkFailure {
  /** Consecutive failures of this chunk on this page. */
  count: number;
  /** Chunk URL from the last error, when the browser named it. */
  url: string | null;
  at: number;
}

/** Draw-time callers (`chunkBackoff`) wait this long after a failure before another network attempt. */
export const RETRY_AFTER_MS = 3000;
/** `chunkReachable` gives up on its probe request after this long (a hanging network is "not reachable"). */
export const PROBE_TIMEOUT_MS = 10_000;
const RELOAD_FLAG = 'towerclash.chunkReload';

const failures = new Map<string, ChunkFailure>();

type ImportUrl = (url: string) => Promise<unknown>;
const importUrl: ImportUrl = (url) => import(/* @vite-ignore */ url) as Promise<unknown>;
let importForRetry: ImportUrl = importUrl;

/**
 * The mapping a caller's `load` applies to a module namespace before resolving (REV-83): a level's
 * `(m) => m.default`. The re-fetch applies the same one, to the raw namespace and to each nested namespace
 * (`unwrapChunk`), so the retry resolves exactly what the first load would have. Default: the namespace itself.
 */
export type ChunkPick = (namespace: object) => unknown;
const sameNamespace: ChunkPick = (namespace) => namespace;

/**
 * Load a chunk through `load`; after a failure that named the URL, re-fetch that URL under a fresh query.
 * `expect` names one export of the module `load` resolves (e.g. `'ResultScreen'` for the result chunk,
 * `'towers'` for a level): the re-fetch resolves the raw chunk namespace, and `expect` finds the module in
 * it where Rollup wrapped the dynamic import (QA-49-2, see `unwrapChunk`). Always required, so no caller
 * can resolve a wrapped namespace by accident. `pick` is the mapping `load` applies to the namespace, when it
 * applies one (REV-83: a level's `m.default`), so the re-fetch resolves the same object shape as the first load.
 */
export function loadChunk<T extends object>(key: string, load: () => Promise<T>, expect: keyof T & string, pick: ChunkPick = sameNamespace): Promise<T> {
  const prev = failures.get(key);
  const attempt = prev?.url ? importForRetry(`${prev.url}?r=${Date.now()}`).then((m) => unwrapChunk<T>(m, expect, prev.url ?? key, pick)) : load();
  return attempt.then(
    (m) => {
      failures.delete(key);
      return m;
    },
    (err: unknown) => {
      failures.set(key, { count: (prev?.count ?? 0) + 1, url: chunkUrlFromError(err) ?? prev?.url ?? null, at: Date.now() });
      throw err;
    },
  );
}

/** The module URL named by a failed-import error, or null. */
export function chunkUrlFromError(err: unknown): string | null {
  return /[a-z]+:\/\/\S+?\.js/.exec(String(err))?.[0] ?? null;
}

const isNamespace = (m: unknown): m is object => (typeof m === 'object' || typeof m === 'function') && m !== null;
const hasExport = (m: unknown, name: string): boolean => isNamespace(m) && name in m;

/**
 * The module with export `expect` inside the raw namespace of a URL re-fetch, as `pick` maps it: the namespace
 * itself when the module is the chunk's facade (its exports are the chunk's), else the nested namespace Rollup
 * exported it as (`export { r }` for a `.then(e => e.r)` import — QA-49-2). REV-83: `pick` runs on each candidate
 * before the check, so a level chunk (`{ default, towers, roads, … }`) resolves `default`, as its `load` does, not
 * the namespace that happens to carry `towers` too. Throws a TypeError naming the chunk when nothing carries it
 * (a stale or foreign chunk); the caller's failure path then runs, as for a failed download.
 */
export function unwrapChunk<T extends object>(raw: unknown, expect: keyof T & string, chunk: string, pick: ChunkPick = sameNamespace): T {
  if (isNamespace(raw)) {
    const top = pick(raw);
    if (hasExport(top, expect)) return top as T;
    for (const nested of Object.values(raw)) {
      const inner = isNamespace(nested) ? pick(nested) : undefined;
      if (hasExport(inner, expect)) return inner as T;
    }
  }
  throw new TypeError(`chunk ${chunk} has no export '${expect}' (QA-49-2)`);
}

/** Request header of the probe (`chunkReachable`); public/sw.js leaves a request carrying it to the network. */
export const PROBE_HEADER = 'x-chunk-probe';

/**
 * QA-49-1: after `key` failed again under a fresh URL — does the chunk itself arrive? True means the network
 * is fine and the failure is in the chunk's graph (a static dependency the module map pinned as failed),
 * which only a reload can clear; false means offline / still failing (or no URL known), where a reload
 * would not help. One `GET <url>?r=<time>` (no cache), bounded by `PROBE_TIMEOUT_MS`; never rejects.
 * REV-87: the request carries `PROBE_HEADER` — the service worker answers any query of a cached ./assets/*
 * file from its cache (`ignoreSearch`), so offline with a stale `navigator.onLine` the probe read "reachable"
 * from the cache and a useless reload followed; the worker lets a request with the header through (a header
 * rather than a query of its own, so the probe's URL stays the retry's `?r=` shape that routes and logs know).
 */
export function chunkReachable(key: string, fetchFn: typeof fetch = (...args) => fetch(...args)): Promise<boolean> {
  const url = failures.get(key)?.url;
  if (!url) return Promise.resolve(false);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS);
  return fetchFn(`${url}?r=${Date.now()}`, { cache: 'no-store', signal: abort.signal, headers: { [PROBE_HEADER]: '1' } })
    .then(
      (res) => res.ok,
      () => false,
    )
    .finally(() => clearTimeout(timer));
}

/** True within `RETRY_AFTER_MS` of a failure: callers that would otherwise retry every frame skip the load. */
export function chunkBackoff(key: string): boolean {
  const prev = failures.get(key);
  return prev !== undefined && Date.now() - prev.at < RETRY_AFTER_MS;
}

/** Consecutive failures of `key` on this page (0 after a success). */
export function chunkFailures(key: string): number {
  return failures.get(key)?.count ?? 0;
}

/** True when the next `loadChunk(key)` would re-fetch under a fresh URL (the browser named it). */
export function chunkRecoverable(key: string): boolean {
  return failures.get(key)?.url != null;
}

type ReloadStorage = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * `sessionStorage`, or null when it is absent or blocked. REV-35: with storage blocked, Chromium throws
 * SecurityError on the getter itself, so a bare `typeof sessionStorage` probe throws too — out of
 * `reloadOnce`'s own try/catch and out of `chunkFailed`'s rejection handler, i.e. no toast and an
 * unhandled rejection instead of "no storage → no reload". Same probe as src/ui/save.ts `storage()`.
 */
function sessionStorageOrNull(): ReloadStorage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Last resort when a chunk keeps failing and the browser never named its URL: reload the page,
 * once per tab session (a sessionStorage flag stops any loop; no storage → no reload). Returns
 * false when the reload was already spent or storage is unavailable or blocked; never throws.
 */
export function reloadOnce(storage: ReloadStorage | null = sessionStorageOrNull()): boolean {
  try {
    if (!storage || storage.getItem(RELOAD_FLAG)) return false;
    storage.setItem(RELOAD_FLAG, '1');
  } catch {
    return false;
  }
  return true;
}

/** What the app shell's recovery reads and does on the page; tests pass their own. */
export interface RecoveryEnv {
  /** `navigator.onLine !== false` (true when the browser cannot tell). */
  online: () => boolean;
  /** `chunkReachable(key)`. */
  reachable: (key: string) => Promise<boolean>;
  /** `reloadOnce()`. */
  reloadOnce: () => boolean;
  /** `location.reload()`. */
  reload: () => void;
}

const pageEnv: RecoveryEnv = {
  online: () => navigator.onLine !== false,
  reachable: (key) => chunkReachable(key),
  reloadOnce: () => reloadOnce(),
  reload: () => location.reload(),
};

/**
 * REV-89: a user-initiated load (the spinner is up) gets one more try before its failure is shown, when the failure
 * is not the page's first for the chunk and the browser does not say offline: the idle preload's failure counted
 * towards the reload rule in `recoverChunk`, so one failed tap after a failed preload already probed and reloaded,
 * and two transient failures reloaded where a third attempt would have landed. `key` is read after the failure
 * (the caller tells which of two chunks failed from the counters). A pinned dependency fails the second try at
 * once without a request, so that case costs nothing. Resolves `load`'s result; rejects with the last failure.
 */
export function loadWithRetry<T>(key: () => string, load: () => Promise<T>, online: () => boolean = pageEnv.online): Promise<T> {
  return load().catch((err: unknown) => (chunkFailures(key()) > 1 && online() ? load() : Promise.reject(err)));
}

/**
 * The app shell's recovery after a user-initiated download of `key` failed for good this attempt (BUG-8, QA-49-1).
 * `idle`: the player is back on the title / level map — the only screens a reload may leave from (never over a match
 * or a result). Not the page's first failure of the chunk, and not offline:
 * - the browser never named the URL (a plain retry can never succeed; the module map keeps the first failure): reload
 *   now, once per session — returns true, the caller shows nothing;
 * - the URL is known (this failure came from a `?r=` re-fetch, which renews the top chunk only): `reachable` tells a
 *   pinned static dependency (the chunk's own bytes arrive — only a reload clears it) from a network still down; the
 *   reload follows once per session while `stillThere()` and — REV-85 — the chunk is still failed (the probe takes up
 *   to `PROBE_TIMEOUT_MS`, and a retry meanwhile may have landed it).
 * Returns false whenever the caller should show the load-failed toast.
 */
export function recoverChunk(key: string, idle: boolean, stillThere: () => boolean, env: RecoveryEnv = pageEnv): boolean {
  if (!idle || chunkFailures(key) <= 1 || !env.online()) return false;
  if (!chunkRecoverable(key)) {
    if (!env.reloadOnce()) return false;
    env.reload();
    return true;
  }
  void env.reachable(key).then((reachable) => {
    if (reachable && stillThere() && chunkFailures(key) > 0 && env.reloadOnce()) env.reload();
  });
  return false;
}

/** Test hook: forget every recorded failure. */
export function resetChunkFailuresForTests(): void {
  failures.clear();
}

/** Test hook: what the `?r=` re-fetch imports with (default: the browser's `import(url)`); null restores it. */
export function setChunkImportForTests(fn: ImportUrl | null): void {
  importForRetry = fn ?? importUrl;
}
