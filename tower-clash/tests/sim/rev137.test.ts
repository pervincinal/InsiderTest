import { describe, expect, it } from 'vitest';
import { createState } from '../../src/sim/create';
import { step } from '../../src/sim/step';
import { C } from '../../src/sim/constants';
import { SnapshotRing, cloneState, deepCopy } from '../../src/sim/snapshot';
import { hashState } from '../../src/sim/replay';
import type { GameState } from '../../src/sim/types';
import { scenarioLevel, scriptedTick } from './util';

/*
 * REV-137: the game loop snapshots a record `{ time, state, rng, match }` (ui/play.ts `Snapshot`), not a bare
 * `GameState`. `cloneState` shared the static `obstacles` only of a top-level state, so every ring entry
 * and every rewind of the real game carried its own deep copy of the level's obstacles.
 */

/** The play screen's snapshot shape. */
interface Rec {
  time: number;
  state: GameState;
  rng: { player: number; enemies: Record<string, number> };
  match: { captures: number };
}
const rec = (state: GameState): Rec => ({ time: state.time, state, rng: { player: 7, enemies: { enemy1: 9 } }, match: { captures: 0 } });

describe('REV-137: cloneState shares the obstacles of a state nested in a ring record', () => {
  it('the nested state shares its obstacle array; everything else is still a deep copy', () => {
    const state = createState(scenarioLevel(), 1);
    expect(state.obstacles).toHaveLength(1);
    for (let tick = 0; tick < 60; tick++) scriptedTick(state, tick);
    const source = rec(state);
    const copy = cloneState(source);
    expect(copy.state.obstacles).toBe(state.obstacles); // before the fix: an equal but separate array
    expect(copy).toEqual(source);
    expect(copy).not.toBe(source);
    expect(copy.state).not.toBe(state);
    expect(copy.state.towers['p']).not.toBe(state.towers['p']);
    expect(copy.state.units).not.toBe(state.units);
    expect(copy.state.mines).not.toBe(state.mines);
    expect(copy.state.roads).not.toBe(state.roads);
    expect(copy.rng).not.toBe(source.rng);
    expect(copy.rng.enemies).not.toBe(source.rng.enemies);
    expect(copy.match).not.toBe(source.match);
    expect(hashState(copy.state)).toBe(hashState(state));
    expect(Object.keys(copy.state)).toEqual(Object.keys(state)); // key order is part of the hash
  });

  it('a record without a nested state, a nested non-state and a null are copied as before', () => {
    expect(cloneState({ time: 5, state: null })).toEqual({ time: 5, state: null });
    expect(cloneState({ time: 5, state: 3 })).toEqual({ time: 5, state: 3 });
    const odd = { time: 5, state: { obstacles: 'none' }, obstacles: undefined };
    expect(cloneState(odd)).toEqual(odd);
    expect(cloneState(null)).toBeNull();
    const plain = { time: 1, list: [{ a: 1 }] };
    const copy = cloneState(plain);
    expect(copy).toEqual(plain);
    expect(copy.list[0]).not.toBe(plain.list[0]);
  });

  it('every ring entry and every rewind share the one obstacle array of the match', () => {
    const state = createState(scenarioLevel(), 1);
    const ring = new SnapshotRing<Rec>();
    for (let tick = 0; tick < 100; tick++) {
      ring.record(rec(state));
      scriptedTick(state, tick);
    }
    expect(ring.size).toBe(5); // 0, 1000 … 4000 ms
    for (const ms of [0, 1000, 2500, C.SNAPSHOT_CAPACITY_MS]) {
      const snap = ring.rewind(ms)!;
      expect(snap.state.obstacles).toBe(state.obstacles);
      expect(snap.state).not.toBe(state);
    }
  });

  it('a rewind restores the state hash for hash, and replaying from it reaches the same hashes as the first pass', () => {
    const state = createState(scenarioLevel(), 1);
    const ring = new SnapshotRing<Rec>();
    const hashes: string[] = []; // hashes[k] = hash of the state at k x 50 ms
    for (let tick = 0; tick < 400; tick++) {
      hashes.push(hashState(state));
      ring.record(rec(state));
      scriptedTick(state, tick);
    }
    hashes.push(hashState(state));
    for (const ms of [0, 3000, 12_000, C.CONTINUE_REWIND_MS]) {
      const snap = ring.rewind(ms)!;
      const tick = snap.time / C.TICK_MS;
      expect(snap.time).toBe(snap.state.time);
      expect(hashState(snap.state)).toBe(hashes[tick]);
      expect(snap.rng).toEqual({ player: 7, enemies: { enemy1: 9 } });
      // the restored state is independent of the ring: replay it to the end of the first pass
      const replay = snap.state;
      for (let t = tick; t < 400; t++) {
        scriptedTick(replay, t);
        expect(hashState(replay)).toBe(hashes[t + 1]);
      }
      // and the ring's own entry was not touched by the replay
      expect(hashState(ring.rewind(ms)!.state)).toBe(hashes[tick]);
    }
  });

  it('the manual fallback (no structuredClone) shares the nested obstacles too', () => {
    const state = createState(scenarioLevel(), 1);
    step(state);
    const g = globalThis as { structuredClone?: unknown };
    const saved = g.structuredClone;
    g.structuredClone = undefined;
    try {
      const copy = cloneState(rec(state));
      expect(copy.state.obstacles).toBe(state.obstacles);
      expect(copy.state).toEqual(deepCopy(state));
      expect(copy.state.towers).not.toBe(state.towers);
    } finally {
      g.structuredClone = saved;
    }
  });
});
