import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/*
 * public/sw.js run in a fake worker global (node:vm, as tests/ui/swProbe.test.ts does):
 * - REV-95: the runtime cache-first store is registered with the fetch event's `waitUntil` (it was fire-and-forget,
 *   so a worker terminated once `respondWith` settled never stored the chunk); the response does not wait for it and
 *   a failed store is swallowed;
 * - REV-96: the install precaches the shell's modules one by one, so a module that 404s (deploy in flight) no longer
 *   rejects the whole install (`cache.addAll`); the other module is cached, the missing one is fetched on first use.
 */
const SW_SOURCE = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
const SCOPE = 'https://example.test/game/';
const SW_CACHE = `towerclash-${/const CACHE_VERSION = '(v\d+)'/.exec(SW_SOURCE)?.[1]}`;
const ENTRY = './assets/index-AbC123.js';
const PRELOAD = './assets/vendor-XyZ789.js';
const SHELL_HTML = `<!doctype html><script type="module" crossorigin src="${ENTRY}"></script><link rel="modulepreload" crossorigin href="${PRELOAD}">`;

interface FakeResponse {
  ok: boolean;
  status: number;
  type: string;
  body: string;
  clone(): FakeResponse;
  text(): Promise<string>;
}
const response = (body: string, status = 200): FakeResponse => ({
  ok: status >= 200 && status < 300,
  status,
  type: 'basic',
  body,
  clone: () => response(body, status),
  text: async () => body,
});
type Keyed = string | { url: string };
const keyOf = (r: Keyed) => new URL(typeof r === 'string' ? r : r.url, SCOPE).href;
const pathOf = (r: Keyed) => new URL(keyOf(r)).pathname;

function loadWorker(opts: { missing?: string[]; put?: 'ok' | 'reject' | 'hang' } = {}) {
  const missing = new Set((opts.missing ?? []).map(pathOf));
  const stores = new Map<string, Map<string, FakeResponse>>();
  const fetch = async (r: Keyed): Promise<FakeResponse> => {
    const path = pathOf(r);
    if (missing.has(path)) return response('not found', 404);
    if (path === '/game/' || path === '/game/index.html') return response(SHELL_HTML);
    return response(`net:${path}`);
  };
  const open = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    const put = async (r: Keyed, res: FakeResponse) => {
      if (opts.put === 'reject') throw new DOMException('Quota exceeded', 'QuotaExceededError');
      if (opts.put === 'hang') return new Promise<void>(() => undefined);
      store.set(keyOf(r), res);
    };
    // the Cache API: add / addAll reject on a non-ok response, addAll stores nothing then
    const add = async (r: Keyed) => {
      const res = await fetch(r);
      if (!res.ok) throw new TypeError(`bad response ${res.status}`);
      store.set(keyOf(r), res);
    };
    return {
      match: async (r: Keyed, o?: { ignoreSearch?: boolean }) => {
        const k = keyOf(r);
        return store.get(o?.ignoreSearch ? k.split('?')[0]! : k);
      },
      put,
      add,
      addAll: async (rs: Keyed[]) => {
        const all = await Promise.all(rs.map(async (r) => [keyOf(r), await fetch(r)] as const));
        if (all.some(([, res]) => !res.ok)) throw new TypeError('addAll: a response was not ok');
        for (const [k, res] of all) store.set(k, res);
      },
      keys: async () => [...store.keys()].map((url) => ({ url })),
    };
  };
  const caches = {
    open: async (name: string) => open(name),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const handlers: Record<string, (e: unknown) => void> = {};
  const self = {
    registration: { scope: SCOPE },
    location: { origin: new URL(SCOPE).origin },
    addEventListener: (type: string, fn: (e: unknown) => void) => void (handlers[type] = fn),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  runInNewContext(SW_SOURCE, { self, caches, fetch, URL, Promise, console, TypeError });
  const install = () => {
    let done: Promise<unknown> = Promise.resolve();
    handlers.install!({ waitUntil: (p: Promise<unknown>) => void (done = p) });
    return done;
  };
  const request = (path: string) => {
    let responded: Promise<FakeResponse> | null = null;
    const extended: Promise<unknown>[] = [];
    const req = { method: 'GET', url: new URL(path, SCOPE).href, mode: 'cors', headers: { get: () => null } };
    handlers.fetch!({
      request: req,
      respondWith: (p: Promise<FakeResponse>) => void (responded = p),
      waitUntil: (p: Promise<unknown>) => void extended.push(p),
    });
    return { responded: responded as Promise<FakeResponse> | null, extended };
  };
  const paths = () => [...(stores.get(SW_CACHE)?.keys() ?? [])].map((k) => new URL(k).pathname).sort();
  return { install, request, paths, deployLanded: () => missing.clear() };
}

describe('public/sw.js runtime store lifetime (REV-95)', () => {
  it('the cache-first store is registered with event.waitUntil and has landed once that promise settles', async () => {
    const sw = loadWorker();
    const { responded, extended } = sw.request('./assets/lazyScreens-CaOGa4tv.js');
    expect((await responded)?.body).toBe('net:/game/assets/lazyScreens-CaOGa4tv.js');
    expect(extended, 'one store kept alive by the event').toHaveLength(1);
    await Promise.all(extended);
    expect(sw.paths()).toEqual(['/game/assets/lazyScreens-CaOGa4tv.js']);
  });

  it('the response does not wait for the store, and a store that rejects is swallowed', async () => {
    const hang = loadWorker({ put: 'hang' });
    const slow = hang.request('./fonts/nunito-latin.woff2');
    expect((await slow.responded)?.ok, 'answered while the store is still pending').toBe(true);
    expect(slow.extended).toHaveLength(1);

    const reject = loadWorker({ put: 'reject' });
    const failed = reject.request('./assets/lazyScreens-CaOGa4tv.js');
    expect((await failed.responded)?.ok).toBe(true);
    expect(failed.extended).toHaveLength(1);
    await expect(Promise.all(failed.extended)).resolves.toBeDefined();
    expect(reject.paths()).toEqual([]);
  });

  it('a cache hit registers nothing', async () => {
    const sw = loadWorker();
    const miss = sw.request('./assets/a-1.js');
    await miss.responded;
    await Promise.all(miss.extended);
    const hit = sw.request('./assets/a-1.js');
    await hit.responded;
    expect(hit.extended).toEqual([]);
  });
});

describe('public/sw.js install with a shell module missing (REV-96)', () => {
  it('both modules reachable: the install precaches the entry chunk and the modulepreload', async () => {
    const sw = loadWorker();
    await sw.install();
    expect(sw.paths()).toEqual(expect.arrayContaining(['/game/assets/index-AbC123.js', '/game/assets/vendor-XyZ789.js']));
  });

  it('one of two modules 404s: the install still resolves, the other module is cached, the missing one is fetched on first use', async () => {
    const sw = loadWorker({ missing: [PRELOAD] });
    await expect(sw.install()).resolves.toBeUndefined();
    const cached = sw.paths();
    expect(cached).toContain('/game/index.html');
    expect(cached).toContain('/game/assets/index-AbC123.js');
    expect(cached).not.toContain('/game/assets/vendor-XyZ789.js');
    sw.deployLanded(); // the preload is reachable now: its first use fetches and stores it
    const firstUse = sw.request(PRELOAD);
    expect((await firstUse.responded)?.body).toBe('net:/game/assets/vendor-XyZ789.js');
    await Promise.all(firstUse.extended);
    expect(sw.paths()).toContain('/game/assets/vendor-XyZ789.js');
  });
});
