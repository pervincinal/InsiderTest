import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { View } from '../../src/render/view';
import { getPalette } from '../../src/render/palette';
import type { HudPlayUi } from '../../src/render/hud';
import { createAdSession } from '../../src/economy/adsFlow';
import { RETRY_AFTER_MS, resetChunkFailuresForTests } from '../../src/lazyChunk';
import type { SaveData, SaveStorage } from '../../src/ui/save';
import { defaultSave, setSaveStorageForTests } from '../../src/ui/save';
import type { App, Screen } from '../../src/ui/screens';
import { t } from '../../src/ui/i18n';
import { setReducedMotionOverride } from '../../src/ui/motion';
import { PlayScreen, RESULT_BEAT_MS } from '../../src/ui/play';
import { queuedResultDiagCount, registerResultChunk, resultChunkFailures, resultChunkLoaded, warmResultChunk } from '../../src/ui/resultChunk';
import { diagRows } from '../../src/ui/diagnostics';
import { makeLevel } from '../helpers';

/*
 * PERF-11: the result screen is a lazy chunk (src/ui/resultChunk.ts). This file does not import
 * tests/registerResult.ts: the chunk starts out missing (and is reset to missing before each test) and its
 * download fails until `net.offline` is cleared. The play screen must then hold the beat's undimmed frame
 * (never a blank, never a half-drawn result), say so once, let platform back leave for the map (the result
 * is booked), and open the result as soon as a retry lands. REV-86: the AUD-B6 diagnostics row the beat
 * was waiting to book must survive that back — booked once when the chunk lands later.
 */

const net = vi.hoisted(() => ({ offline: true }));
vi.mock('../../src/lazyChunk', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/lazyChunk')>();
  return {
    ...real,
    loadChunk: <T extends object>(key: string, load: () => Promise<T>, expect: keyof T & string): Promise<T> =>
      real.loadChunk(key, key === 'result' && net.offline ? () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')) : load, expect),
  };
});

function fakeApp(save: SaveData) {
  let current: Screen | null = null;
  let levels = 0;
  const app: App = {
    view: { scale: 0.5 } as View,
    save,
    ads: createAdSession(),
    palette: () => getPalette(false),
    goTitle() {},
    goLevels() {
      levels += 1;
    },
    goShop() {},
    goAchievements() {},
    startLevel: () => Promise.resolve(true),
    go(s: Screen) {
      current = s;
    },
    openSettings() {},
    openHowTo() {},
    setSpeed() {},
    setLanguage() {},
    dayKey: () => '2026-10-30',
    weekKey: () => '2026-10-26',
  };
  return { app, current: () => current, levels: () => levels };
}

/** A level won on the next tick (every tower the player's). */
function winning(shell: ReturnType<typeof fakeApp>): PlayScreen {
  const play = new PlayScreen(shell.app, makeLevel({ id: 5 }), 1, 1);
  shell.app.go(play);
  play.startMatch();
  for (const tw of Object.values(play.state.towers)) tw.owner = 'player';
  play.state.units = [];
  play.state.links = [];
  return play;
}

/*
 * QA-34 (2026-11-04): flaky under load (Days 44–46). The test waited for the result module's real `import()`
 * with `vi.waitFor`'s default 1 s budget inside vitest's default 5 s test budget, and for the constructor's failed
 * warm with one `setTimeout(0)`. On a loaded host the first transform + import of src/ui/result.ts and its graph
 * takes seconds. Now each wait polls the state it needs (the recorded failure, the loaded chunk) under a budget
 * sized for a loaded host; the assertions are unchanged.
 */
const CHUNK_IMPORT_BUDGET_MS = 30_000;
const POLL = { timeout: CHUNK_IMPORT_BUDGET_MS, interval: 10 } as const;
const beat = (play: PlayScreen) => (play as unknown as { buildUi(): HudPlayUi }).buildUi().resultBeat;

const memory = (): SaveStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};

let save: SaveData;
let clock = 1_000_000;
beforeEach(() => {
  setSaveStorageForTests(null);
  save = defaultSave();
  net.offline = true;
  resetChunkFailuresForTests();
  registerResultChunk(null);
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterEach(() => {
  setReducedMotionOverride(null);
  setSaveStorageForTests(undefined);
  vi.restoreAllMocks();
});

describe('result chunk (PERF-11)', () => {
  it('a failed download holds the undimmed last frame with a toast; a retry after the back-off opens the result', async () => {
    const shell = fakeApp(save);
    const play = winning(shell); // the constructor's warm fails
    await vi.waitFor(() => expect(resultChunkFailures()).toBe(1), POLL);
    expect(resultChunkLoaded()).toBe(false);
    play.update(50, 1000);
    expect(play.over).toBe(true);
    expect(save.stars['5']).toBeGreaterThan(0); // booked at the outcome, chunk or not
    play.update(16, 1000 + RESULT_BEAT_MS);
    // the beat is over but the chunk is not in: still the play screen, still undimmed, and the player is told
    expect(shell.current()).toBe(play);
    expect(beat(play)).toBe(true);
    expect(play.toast.opts(1000 + RESULT_BEAT_MS)?.text).toBe(t('common.loadFailed'));
    play.update(16, 2000);
    expect(shell.current()).toBe(play);
    expect(shell.levels()).toBe(0);

    // network back: the next frame after the back-off re-requests the chunk and the result opens once it lands
    net.offline = false;
    clock += RETRY_AFTER_MS + 1;
    play.update(16, 5000);
    await vi.waitFor(() => expect(resultChunkLoaded()).toBe(true), POLL);
    play.update(16, 5016);
    const result = shell.current();
    expect(result?.name).toBe('result');
    const { ResultScreen } = await import('../../src/ui/result');
    expect(result).toBeInstanceOf(ResultScreen);
    expect((result as InstanceType<typeof ResultScreen>).info.ui.outcome).toBe('won');
  }, 2 * CHUNK_IMPORT_BUDGET_MS + 10_000);

  /*
   * REV-86: `back()` with `pendingResult.failures > 0` called `goLevels()` and dropped the pending result with its
   * unbooked AUD-B6 `diag` — the row was lost although the result itself was saved. The row now goes to the chunk
   * loader (`queueResultDiag`) and is booked the moment a later download lands; the left screen opens nothing.
   */
  it('REV-86: back after a failed download leaves for the map (the result is saved); the diagnostics row waits with the loader and is booked once when the chunk lands', async () => {
    setSaveStorageForTests(memory());
    save.settings.diagnostics = true;
    const shell = fakeApp(save);
    const play = winning(shell);
    await vi.waitFor(() => expect(resultChunkFailures()).toBe(1), POLL);
    play.update(50, 1000);
    expect(play.over).toBe(true);
    expect(save.stars['5']).toBeGreaterThan(0);
    play.update(16, 1000 + RESULT_BEAT_MS);
    expect(play.toast.opts(1000 + RESULT_BEAT_MS)?.text).toBe(t('common.loadFailed'));
    expect(diagRows(), 'no row while the chunk is missing').toEqual([]);
    expect(queuedResultDiagCount()).toBe(0);
    // platform back is no longer swallowed once a failure was reported: the map (the result is saved)
    expect(play.back()).toBe(true);
    expect(shell.levels()).toBe(1);
    expect(queuedResultDiagCount(), 'the row went with the loader, not with the screen').toBe(1);
    expect(beat(play), 'nothing pending on the left screen').toBeFalsy();
    expect(play.back(), 'nothing more to swallow').toBe(false);

    // the chunk lands later (the next match's start warms it): the row is booked once; the left screen stays quiet
    net.offline = false;
    clock += RETRY_AFTER_MS + 1;
    warmResultChunk();
    await vi.waitFor(() => expect(resultChunkLoaded()).toBe(true), POLL);
    expect(queuedResultDiagCount()).toBe(0);
    expect(diagRows().map((r) => [r.lvl, r.mode, r.outcome])).toEqual([[5, 'campaign', 'won']]);
    play.update(16, 5000);
    play.update(16, 5000 + RESULT_BEAT_MS);
    expect(shell.current()?.name).toBe('play');
    expect(diagRows(), 'booked once').toHaveLength(1);
  }, 2 * CHUNK_IMPORT_BUDGET_MS + 10_000);
});
