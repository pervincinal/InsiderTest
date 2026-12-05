import { describe, expect, it } from 'vitest';
import { makeLevel } from '../helpers';
import type { LevelDef, PlayerModifiers, TowerDef } from '../../src/sim/types';
import { DEFAULT_MODIFIERS } from '../../src/sim/types';
import { createState } from '../../src/sim/create';
import { capacityOf, step } from '../../src/sim/step';
import { loadAllLevels } from '../../src/levels/index';

function mods(over: Partial<PlayerModifiers>): PlayerModifiers {
  return { ...DEFAULT_MODIFIERS, ...over };
}
function solo(p: Partial<TowerDef>): LevelDef {
  return makeLevel({
    towers: [
      { id: 'p', x: 360, y: 1000, owner: 'player', units: 10, ...p },
      { id: 'e', x: 360, y: 400, owner: 'enemy1', units: 10 },
    ],
  });
}

describe('REV-135: the start-garrison bonus never lowers a garrison', () => {
  it('a player tower authored above its capacity keeps its garrison at createState, bonus or not', () => {
    // L1 (capacity 25) authored at 30: `Math.min(25, 30 + 2)` made it 25 before the match began
    expect(createState(solo({ units: 30 }), 1).towers['p']!.units).toBe(30);
    expect(createState(solo({ units: 30 }), 1, mods({ startGarrisonBonus: 2 })).towers['p']!.units).toBe(30);
    expect(createState(solo({ units: 120, level: 3 }), 1, mods({ startGarrisonBonus: 5 })).towers['p']!.units).toBe(120);
    expect(createState(solo({ units: 80, kind: 'fortress', level: 2 }), 1, mods({ startGarrisonBonus: 5 })).towers['p']!.units).toBe(80); // fortress L2 holds 75
  });

  it('so the first tick treats it as it does without the bonus: an L1 at 30 upgrades holding 30', () => {
    const plain = createState(solo({ units: 30 }), 1);
    const bonus = createState(solo({ units: 30 }), 1, mods({ startGarrisonBonus: 2 }));
    step(plain);
    step(bonus);
    expect(plain.towers['p']).toMatchObject({ level: 2, units: 30 });
    expect(bonus.towers['p']).toMatchObject({ level: 2, units: 30 }); // before the fix: level 2 holding 25
    // and a top-level tower above its holding cap is clamped by the tick, as before
    const l3 = createState(solo({ units: 120, level: 3 }), 1, mods({ startGarrisonBonus: 5 }));
    step(l3);
    expect(l3.towers['p']).toMatchObject({ level: 3, units: 100 });
  });

  it('at or below capacity nothing changes: the bonus adds and is capped at capacityOf', () => {
    expect(createState(solo({ units: 10 }), 1, mods({ startGarrisonBonus: 5 })).towers['p']!.units).toBe(15);
    expect(createState(solo({ units: 22 }), 1, mods({ startGarrisonBonus: 5 })).towers['p']!.units).toBe(25);
    expect(createState(solo({ units: 25 }), 1, mods({ startGarrisonBonus: 5 })).towers['p']!.units).toBe(25);
    expect(createState(solo({ units: 98, level: 3 }), 1, mods({ startGarrisonBonus: 5, capacityMul: 1.25 })).towers['p']!.units).toBe(103);
    expect(createState(solo({ units: 123, level: 3 }), 1, mods({ startGarrisonBonus: 5, capacityMul: 1.25 })).towers['p']!.units).toBe(125);
  });

  it('no shipped level authors a tower at or above its capacity, so every shipped match starts as before', async () => {
    const levels = await loadAllLevels();
    expect(levels).toHaveLength(50);
    let towers = 0;
    for (const level of levels) {
      const state = createState(level, 1);
      for (const def of level.towers) {
        towers++;
        const tower = state.towers[def.id]!;
        expect(def.units ?? 0, `level ${level.id} tower ${def.id}`).toBeLessThan(capacityOf(tower));
      }
      // the reinforced twist (+5) and the Reinforcements fallback (+2 +15) on the real maps: only additions
      for (const bonus of [5, 17]) {
        const boosted = createState(level, 1, mods({ startGarrisonBonus: bonus }));
        for (const def of level.towers) {
          const t = boosted.towers[def.id]!;
          const authored = def.units ?? 0;
          expect(t.units).toBe(def.owner === 'player' ? Math.min(capacityOf(t), authored + bonus) : authored);
        }
      }
    }
    expect(towers).toBe(460);
  });
});
