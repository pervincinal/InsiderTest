import { describe, expect, it } from 'vitest';
import { makeLevel } from '../helpers';
import type { Command, Owner } from '../../src/sim/types';
import { C } from '../../src/sim/constants';
import { createState } from '../../src/sim/create';
import { applyCommand } from '../../src/sim/commands';
import { isFrozen, hasOverdrive } from '../../src/sim/step';
import { hashState } from '../../src/sim/replay';
import { run } from './util';

/** One enemy (`enemy1`) on the map: `enemy2` / `enemy3` are not sides of this match. */
function oneEnemy() {
  return createState(
    makeLevel({
      towers: [
        { id: 'p', x: 0, y: 0, owner: 'player', units: 10 },
        { id: 'e', x: 100, y: 0, owner: 'enemy1', units: 10 },
      ],
    }),
    1,
  );
}

describe('REV-131: a booster is cast only by a side of the match', () => {
  it('a Freeze from an enemy the level does not have freezes nobody (a replay record with owner enemy3)', () => {
    const state = oneEnemy();
    applyCommand(state, { type: 'booster', owner: 'enemy3', booster: 'freeze' });
    expect(state.boosters).toEqual([]);
    expect(isFrozen(state, 'player')).toBe(false);
    expect(isFrozen(state, 'enemy1')).toBe(false);
    run(state, 100); // 5 s: both L1 towers recruit 5
    expect(state.towers['p']!.units).toBe(15);
    expect(state.towers['e']!.units).toBe(15);
  });

  it('an Overdrive or an Airstrike from an absent owner changes nothing either', () => {
    const state = oneEnemy();
    const before = hashState(state);
    applyCommand(state, { type: 'booster', owner: 'enemy2', booster: 'overdrive' });
    applyCommand(state, { type: 'booster', owner: 'enemy2', booster: 'airstrike', towerId: 'p' });
    applyCommand(state, { type: 'booster', owner: 'enemy2', booster: 'airstrike', towerId: 'e' });
    expect(hasOverdrive(state, 'enemy2')).toBe(false);
    expect(hashState(state)).toBe(before);
  });

  it('an owner that is not an Owner at all, and an unknown booster kind, are ignored without throwing', () => {
    const state = oneEnemy();
    const before = hashState(state);
    const bogus = [
      { type: 'booster', owner: 'enemy9' as Owner, booster: 'freeze' },
      { type: 'booster', owner: 'spectator' as Owner, booster: 'overdrive' },
      { type: 'booster', owner: 'neutral', booster: 'freeze' },
      { type: 'booster', owner: 'player', booster: 'nuke' as 'freeze' },
      { type: 'booster', owner: 'enemy1', booster: '' as 'freeze' },
    ] satisfies Command[];
    for (const cmd of bogus) expect(() => applyCommand(state, cmd)).not.toThrow();
    expect(hashState(state)).toBe(before);
  });

  it('the sides of the match still cast: the player and the listed enemy', () => {
    const state = oneEnemy();
    applyCommand(state, { type: 'booster', owner: 'player', booster: 'freeze' });
    expect(state.boosters).toEqual([{ type: 'freeze', owner: 'player', untilMs: C.FREEZE_MS }]);
    expect(isFrozen(state, 'enemy1')).toBe(true);
    applyCommand(state, { type: 'booster', owner: 'enemy1', booster: 'overdrive' });
    expect(hasOverdrive(state, 'enemy1')).toBe(true);
    applyCommand(state, { type: 'booster', owner: 'enemy1', booster: 'airstrike', towerId: 'p' });
    expect(state.towers['p']!.units).toBe(10 - C.AIRSTRIKE_DAMAGE);
  });
});
