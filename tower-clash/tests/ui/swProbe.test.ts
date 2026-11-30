import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { PROBE_HEADER } from '../../src/lazyChunk';

/*
 * REV-87: public/sw.js run in a fake worker global (node:vm, as tests/render/fonts.test.ts does for the font rule)
 * against the lazy-chunk recovery's two requests (src/lazyChunk.ts):
 * - the QA-49-1 reachability probe (`GET <chunk>?r=<time>` with the `x-chunk-probe: 1` header) must reach the
 *   network — answered from the cache (`ignoreSearch` on ./assets/*) it read "reachable" while offline and a useless
 *   reload followed;
 * - the `?r=<time>` re-fetch of a failed chunk that reaches the network is stored under the chunk's query-less URL,
 *   so retries never grow the cache (each used to add an entry of its own).
 */
const SW_SOURCE = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
const SCOPE = 'https://example.test/game/';
const SW_CACHE = `towerclash-${/const CACHE_VERSION = '(v\d+)'/.exec(SW_SOURCE)?.[1]}`;
const CHUNK = './assets/lazyScreens-CaOGa4tv.js';
const PROBE = { [PROBE_HEADER]: '1' };

interface FakeResponse {
  ok: boolean;
  type: string;
  body: string;
  clone(): FakeResponse;
}
const response = (body: string): FakeResponse => ({ ok: true, type: 'basic', body, clone: () => response(body) });
type Keyed = string | { url: string };
const keyOf = (r: Keyed) => new URL(typeof r === 'string' ? r : r.url, SCOPE).href;
const flush = () => new Promise((r) => setTimeout(r, 0));

function loadWorker() {
  const stores = new Map<string, Map<string, FakeResponse>>();
  const open = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      match: async (r: Keyed, o?: { ignoreSearch?: boolean }) => {
        const k = keyOf(r);
        return store.get(o?.ignoreSearch ? k.split('?')[0]! : k);
      },
      put: async (r: Keyed, res: FakeResponse) => void store.set(keyOf(r), res),
      keys: async () => [...store.keys()].map((url) => ({ url })),
      addAll: async (rs: Keyed[]) => rs.forEach((r) => store.set(keyOf(r), response(`net:${keyOf(r)}`))),
    };
  };
  const caches = {
    open: async (name: string) => open(name),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  let online = true;
  const fetched: string[] = [];
  const fetch = vi.fn(async (r: Keyed) => {
    fetched.push(keyOf(r));
    if (!online) throw new TypeError('Failed to fetch');
    return response(`net:${keyOf(r)}`);
  });
  const handlers: Record<string, (e: unknown) => void> = {};
  const self = {
    registration: { scope: SCOPE },
    location: { origin: new URL(SCOPE).origin },
    addEventListener: (type: string, fn: (e: unknown) => void) => void (handlers[type] = fn),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  runInNewContext(SW_SOURCE, { self, caches, fetch, URL, Promise, console });
  /** Dispatch a GET with `headers`; resolves to the worker's response, or null when it leaves the request to the network. */
  const request = async (path: string, headers: Record<string, string> = {}): Promise<FakeResponse | null> => {
    let responded: Promise<FakeResponse> | null = null;
    const req = { method: 'GET', url: new URL(path, SCOPE).href, mode: 'cors', headers: { get: (name: string) => headers[name.toLowerCase()] ?? null } };
    handlers.fetch!({ request: req, respondWith: (p: Promise<FakeResponse>) => void (responded = p), waitUntil: (p: Promise<unknown>) => void p });
    return responded;
  };
  const keys = (name: string) => [...(stores.get(name)?.keys() ?? [])].map((k) => k.slice(new URL(SCOPE).origin.length)).sort();
  return { request, keys, fetched, setOnline: (on: boolean) => void (online = on) };
}

describe('public/sw.js and the lazy-chunk recovery (REV-87)', () => {
  it('a `?r=` re-fetch that reaches the network is stored under the query-less URL: later retries hit that one entry, the cache never grows', async () => {
    const sw = loadWorker();
    const first = await sw.request(`${CHUNK}?r=1000`);
    expect(first?.body).toBe(`net:${SCOPE}assets/lazyScreens-CaOGa4tv.js?r=1000`);
    await flush();
    expect(sw.keys(SW_CACHE)).toEqual(['/game/assets/lazyScreens-CaOGa4tv.js']);
    const again = await sw.request(`${CHUNK}?r=2000`);
    expect(again?.body).toBe(first?.body);
    const plain = await sw.request(CHUNK);
    expect(plain?.body).toBe(first?.body);
    await flush();
    expect(sw.keys(SW_CACHE), 'one entry however the chunk was requested').toEqual(['/game/assets/lazyScreens-CaOGa4tv.js']);
    expect(sw.fetched).toHaveLength(1);
  });

  it('the reachability probe (the `x-chunk-probe` header) is left to the network even when the chunk is cached, so offline it fails like the network does', async () => {
    const sw = loadWorker();
    await sw.request(CHUNK); // cached on first use
    await flush();
    expect(sw.keys(SW_CACHE)).toEqual(['/game/assets/lazyScreens-CaOGa4tv.js']);
    sw.setOnline(false);
    expect(await sw.request(`${CHUNK}?r=1234`, PROBE), 'not answered by the worker').toBeNull();
    expect(sw.fetched, 'the worker made no request of its own either').toHaveLength(1);
    // the same URL without the header is a retry: the cached copy serves it offline, and the cache stays at one entry
    expect((await sw.request(`${CHUNK}?r=1234`))?.body).toBe(`net:${SCOPE}assets/lazyScreens-CaOGa4tv.js`);
    expect(sw.keys(SW_CACHE)).toEqual(['/game/assets/lazyScreens-CaOGa4tv.js']);
  });

  it('a probe of a precached shell file or a runtime font is left to the network too; the header value must be exactly "1"', async () => {
    const sw = loadWorker();
    expect(await sw.request('./icons/icon-192.png?r=1', PROBE)).toBeNull();
    expect(await sw.request('./fonts/nunito-latin.woff2?r=1', PROBE)).toBeNull();
    expect(await sw.request('./icons/icon-192.png'), "without the header the shell file is the worker's").not.toBeNull();
    expect(await sw.request('./icons/icon-192.png', { [PROBE_HEADER]: 'yes' }), 'a foreign value is no probe').not.toBeNull();
    expect(sw.fetched).toHaveLength(1);
  });
});
