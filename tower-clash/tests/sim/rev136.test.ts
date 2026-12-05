import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeLevel } from '../helpers';
import { createState } from '../../src/sim/create';
import { applyCommand } from '../../src/sim/commands';
import { step } from '../../src/sim/step';

/*
 * REV-136: the `link` doc said "a source holding < 1 unit may be linked; the next tick ends the link with
 * `sourceEmpty`", the guard (GDD §2.0b rule 6) refuses the command. The guard is the rule; the doc says so now.
 */
describe('REV-136: an empty source cannot be linked (the guard is the rule, the doc agrees)', () => {
  it('link from a tower holding 0 units is ignored: no link, no event, no sourceEmpty on the next tick', () => {
    const state = createState(
      makeLevel({
        towers: [
          { id: 'p', x: 360, y: 1000, owner: 'player', units: 0 },
          { id: 'e', x: 360, y: 400, owner: 'enemy1', units: 10 },
        ],
      }),
      1,
    );
    applyCommand(state, { type: 'link', owner: 'player', from: 'p', to: 'e' });
    expect(state.links).toEqual([]);
    expect(state.events).toEqual([]);
    step(state);
    expect(state.events.filter((e) => e.type === 'unlinked')).toEqual([]);
    state.towers['p']!.units = 1; // one soldier is enough
    applyCommand(state, { type: 'link', owner: 'player', from: 'p', to: 'e' });
    expect(state.links.map((l) => `${l.from}>${l.to}`)).toEqual(['p>e']);
  });

  it('the doc comment of `link` no longer says an empty source may be linked', () => {
    const src = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'sim', 'commands.ts'), 'utf8');
    const doc = src.slice(src.indexOf('Rules v3: start a persistent stream'), src.indexOf('function link('));
    expect(doc).not.toMatch(/may be linked/);
    expect(doc).toMatch(/A source holding < 1 unit cannot be linked/);
  });
});
