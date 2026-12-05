import { describe, expect, it } from 'vitest';
import { makeLevel } from '../helpers';
import type { PlayerModifiers } from '../../src/sim/types';
import { DEFAULT_MODIFIERS } from '../../src/sim/types';
import { C, MODIFIER_LIMITS } from '../../src/sim/constants';
import { createState } from '../../src/sim/create';
import { applyCommand } from '../../src/sim/commands';
import { rulesId, runReplay } from '../../src/sim/replay';
import type { Replay } from '../../src/sim/replay';
import { TWISTS } from '../../src/daily/challenge';
import { maxedModifiers } from '../../src/economy/maxUpgrades';
import { CRYSTAL_SERVICES } from '../../src/economy/catalog';
import { run } from './util';

function mods(over: Partial<PlayerModifiers>): PlayerModifiers {
  return { ...DEFAULT_MODIFIERS, ...over };
}

describe('REV-132: createState rejects player modifiers outside MODIFIER_LIMITS', () => {
  it('the limits are 0.001..10 for the multipliers and 1000 for the start-garrison bonus', () => {
    expect(MODIFIER_LIMITS).toEqual({ MUL_MIN: 0.001, MUL_MAX: 10, GARRISON_BONUS_MAX: 1000 });
    expect(Object.isFrozen(MODIFIER_LIMITS)).toBe(true);
  });

  it('a multiplier above the range throws, naming the field (productionMul = 1e12 hung the emit loop)', () => {
    expect(() => createState(makeLevel(), 1, mods({ productionMul: 1e12 }))).toThrow(/productionMul must be within 0\.001\.\.10/);
    expect(() => createState(makeLevel(), 1, mods({ productionMul: 10.0001 }))).toThrow(/productionMul/);
    expect(() => createState(makeLevel(), 1, mods({ capacityMul: 11 }))).toThrow(/capacityMul/);
    expect(() => createState(makeLevel(), 1, mods({ unitSpeedMul: 1e6 }))).toThrow(/unitSpeedMul/);
  });

  it('a multiplier below the range throws too (1e-320 made the interval Infinity)', () => {
    expect(() => createState(makeLevel(), 1, mods({ productionMul: 1e-320 }))).toThrow(/productionMul/);
    expect(() => createState(makeLevel(), 1, mods({ capacityMul: 0.0009 }))).toThrow(/capacityMul/);
    expect(() => createState(makeLevel(), 1, mods({ unitSpeedMul: 0.0001 }))).toThrow(/unitSpeedMul/);
  });

  it('a start-garrison bonus above 1000 throws', () => {
    expect(() => createState(makeLevel(), 1, mods({ startGarrisonBonus: 1001 }))).toThrow(/startGarrisonBonus must be an integer within 0\.\.1000/);
    expect(() => createState(makeLevel(), 1, mods({ startGarrisonBonus: 1e15 }))).toThrow(/startGarrisonBonus/);
  });

  it('what was refused before is still refused: NaN, 0, a negative multiplier, a negative or fractional bonus', () => {
    expect(() => createState(makeLevel(), 1, mods({ productionMul: Number.NaN }))).toThrow(/Invalid modifiers: productionMul/);
    expect(() => createState(makeLevel(), 1, mods({ capacityMul: 0 }))).toThrow(/Invalid modifiers: capacityMul/);
    expect(() => createState(makeLevel(), 1, mods({ unitSpeedMul: -1 }))).toThrow(/Invalid modifiers: unitSpeedMul/);
    expect(() => createState(makeLevel(), 1, mods({ unitSpeedMul: Number.POSITIVE_INFINITY }))).toThrow(/Invalid modifiers: unitSpeedMul/);
    expect(() => createState(makeLevel(), 1, mods({ startGarrisonBonus: -1 }))).toThrow(/Invalid modifiers: startGarrisonBonus/);
    expect(() => createState(makeLevel(), 1, mods({ startGarrisonBonus: 1.5 }))).toThrow(/Invalid modifiers: startGarrisonBonus/);
  });

  it('the bounds themselves are accepted and stored unchanged', () => {
    const hi = mods({ productionMul: 10, capacityMul: 10, unitSpeedMul: 10, startGarrisonBonus: 1000 });
    expect(createState(makeLevel(), 1, hi).modifiers).toEqual(hi);
    const lo = mods({ productionMul: 0.001, capacityMul: 0.001, unitSpeedMul: 0.001 });
    expect(createState(makeLevel(), 1, lo).modifiers).toEqual(lo);
  });

  it('at the top of the range a stream stays bounded: an L3 barracks under Overdrive emits 3 units per tick', () => {
    const state = createState(
      makeLevel({
        towers: [
          { id: 'p', x: 360, y: 1000, owner: 'player', units: 60, level: 3 },
          { id: 'e', x: 360, y: 400, owner: 'enemy1', units: 10 },
        ],
      }),
      1,
      mods({ productionMul: 10 }),
    );
    applyCommand(state, { type: 'link', owner: 'player', from: 'p', to: 'e' });
    applyCommand(state, { type: 'booster', owner: 'player', booster: 'overdrive' });
    run(state, 10);
    expect(state.units.length).toBe(30); // 500 ms / 10 = 50 ms per unit, x3 under Overdrive, 10 ticks
    expect(C.GEN_MS[3] / MODIFIER_LIMITS.MUL_MAX).toBe(C.TICK_MS);
  });

  it('a replay record with an out-of-range modifier is refused by runReplay instead of hanging', () => {
    const level = makeLevel();
    const replay: Replay = {
      v: 1,
      levelId: level.id,
      seed: 1,
      modifiers: mods({ productionMul: 1e12 }),
      rules: rulesId(),
      // no link on purpose: with one, the code before the fix does not fail this test, it never returns
      commands: [],
    };
    expect(() => runReplay(level, replay, { maxMs: 2000 })).toThrow(/Invalid modifiers: productionMul/);
  });

  it('every modifier the game produces is inside the range: twists, maxed commander upgrades, the Reinforcements bonus', () => {
    const produced: PlayerModifiers[] = [
      ...TWISTS.map((t) => ({ ...t.modifiers })),
      { ...maxedModifiers() },
      { ...maxedModifiers(), startGarrisonBonus: maxedModifiers().startGarrisonBonus + CRYSTAL_SERVICES.continue.bonusInfantry },
    ];
    const muls = produced.flatMap((m) => [m.productionMul, m.capacityMul, m.unitSpeedMul]);
    expect(Math.max(...muls)).toBe(1.25);
    expect(Math.min(...muls)).toBe(0.8);
    expect(Math.max(...produced.map((m) => m.startGarrisonBonus))).toBe(17);
    for (const m of produced) expect(createState(makeLevel(), 1, m).modifiers).toEqual(m);
  });
});
