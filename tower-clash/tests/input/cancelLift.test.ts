import { describe, expect, it } from 'vitest';
import type { Command, GameState, LevelDef } from '../../src/sim/types';
import { createState } from '../../src/sim/create';
import { applyCommand } from '../../src/sim/commands';
import type { PointerPoint } from '../../src/input/pointer';
import { PlayGestures } from '../../src/input/pointer';
import { TOWER_HIT_RADIUS } from '../../src/render/layout';

/*
 * REV-99 (2026-12-01): a platform `pointercancel` mid-drag from an own tower (iOS WKWebView hands the
 * touch to its scroll view) finishes the drag only when a tower is under the pointer's last point (the
 * link the player had clearly reached, BUG-33). Over empty ground the press is dropped: the finger never
 * lifted, so the AUD-U8 slash must not cut the own streams the path crossed. A cancel without a point
 * (pause, stall card, booster ad) cuts nothing, as before.
 * REV-104: a lift with no live press (a `cancel` already ended it — pause by key and unpause during one
 * press reaches `up` through play.ts's 'world' press record) is not a tap at the lift point: a finger
 * that travelled across the map and lifts on a tower neither selects it nor links to it.
 */

/** Player `p` (L2) and `q`, neutral `n` above `p`, enemy `e` above `q`; every pair has a clear lane. */
function fixture(): GameState {
  const level: LevelDef = {
    id: 995,
    name: 'cancelLift',
    lesson: 'cancelLift',
    star3: 30_000,
    star2: 60_000,
    enemies: [{ owner: 'enemy1', personality: 'rusher', aggression: 0.5 }],
    towers: [
      { id: 'p', x: 200, y: 1000, owner: 'player', units: 10, level: 2 },
      { id: 'q', x: 520, y: 1000, owner: 'player', units: 10, level: 1 },
      { id: 'n', x: 200, y: 600, owner: 'neutral', units: 5 },
      { id: 'e', x: 520, y: 400, owner: 'enemy1', units: 10, level: 1 },
    ],
  };
  return createState(level, 1);
}

function harness(state: GameState) {
  const sent: Command[] = [];
  const g = new PlayGestures({ getState: () => state, onCommand: (cmd) => sent.push(cmd) });
  let now = 1000;
  const pt = (x: number, y: number): PointerPoint => ({ id: 1, x, y, timeMs: now });
  const at = (id: string): PointerPoint => pt(state.towers[id]!.x, state.towers[id]!.y);
  const wait = (ms = 16): void => {
    now += ms;
  };
  const tap = (id: string): void => {
    g.down(at(id));
    g.up(at(id));
  };
  return { g, sent, pt, at, wait, tap };
}

const link = (state: GameState, from: string, to: string): void => applyCommand(state, { type: 'link', owner: 'player', from, to });

/** On `p`'s hit disc, right of its stream to `n` (x = 200). */
const ON_P = { x: 240, y: 970 };
/** Left of the p → n lane: the piece ON_P → ACROSS crosses it (dragCut.test.ts geometry). */
const ACROSS = { x: 160, y: 940 };
/** Empty ground: no tower within its hit radius. */
const GROUND = { x: 120, y: 900 };

describe('REV-99: a platform cancel of a drag from an own tower finishes only on a tower', () => {
  it('the geometry: GROUND is on no tower', () => {
    for (const t of Object.values(fixture().towers)) expect(Math.hypot(GROUND.x - t.x, GROUND.y - t.y)).toBeGreaterThan(TOWER_HIT_RADIUS);
  });

  it('cancelled over empty ground after crossing an own stream: no unlink, no slash trail, the press dropped', () => {
    const state = fixture();
    link(state, 'p', 'n');
    const { g, sent, pt, wait, tap } = harness(state);
    g.down(pt(ON_P.x, ON_P.y));
    wait();
    g.move(pt(ACROSS.x, ACROSS.y)); // across p → n
    wait();
    g.move(pt(GROUND.x, GROUND.y));
    expect(g.drag).toMatchObject({ fromId: 'p' });
    g.cancel(pt(GROUND.x, GROUND.y)); // pointercancel: the finger never lifted
    expect(sent).toEqual([]);
    expect(g.trail).toEqual([]);
    expect(g.drag).toBeNull();
    expect(g.dragging).toBe(false);
    expect(g.hoverTowerId).toBeNull();
    expect(g.selectedTowerId).toBeNull();
    expect(state.links.map((l) => `${l.from}>${l.to}`)).toEqual(['p>n']);
    // nothing is left half-pressed: the next tap works normally
    tap('p');
    expect(g.selectedTowerId).toBe('p');
    expect(sent).toEqual([]);
  });

  it('the last piece to the cancel point crosses a stream: still nothing is cut', () => {
    const state = fixture();
    link(state, 'p', 'n');
    const { g, sent, pt, wait } = harness(state);
    g.down(pt(ON_P.x, ON_P.y));
    wait();
    g.move(pt(260, 900)); // right of the lane: crosses nothing
    g.cancel(pt(GROUND.x, GROUND.y)); // the cancel's own piece would run across p → n
    expect(sent).toEqual([]);
    expect(g.trail).toEqual([]);
  });

  it('cancelled over a reached tower still links there (BUG-33) and cuts nothing', () => {
    const state = fixture();
    link(state, 'p', 'n');
    const { g, sent, pt, at, wait } = harness(state);
    g.down(pt(ON_P.x, ON_P.y));
    wait();
    g.move(pt(ACROSS.x, ACROSS.y)); // across p → n
    wait();
    g.move(at('e'));
    expect(g.hoverTowerId).toBe('e');
    g.cancel(at('e'));
    expect(sent).toEqual([{ type: 'link', owner: 'player', from: 'p', to: 'e' }]);
    expect(g.trail).toEqual([]);
    expect(g.selectedTowerId).toBe('p');
  });

  it('a cancel without a point (pause / stall / booster ad) cuts nothing, as before', () => {
    const state = fixture();
    link(state, 'p', 'n');
    const { g, sent, pt, wait } = harness(state);
    g.down(pt(ON_P.x, ON_P.y));
    wait();
    g.move(pt(ACROSS.x, ACROSS.y));
    wait();
    g.move(pt(GROUND.x, GROUND.y));
    g.cancel();
    expect(sent).toEqual([]);
    expect(g.trail).toEqual([]);
    expect(g.drag).toBeNull();
  });
});

describe('REV-104: a lift with no live press is not a tap at the lift point', () => {
  it('after a cancel (pause by key) the lift on a tower neither links to the selection nor selects it', () => {
    const state = fixture();
    const { g, sent, pt, at, wait, tap } = harness(state);
    tap('p');
    expect(g.selectedTowerId).toBe('p');
    wait(500); // past the AUD-U6 guard: a real tap on n would link now
    g.down(pt(GROUND.x, GROUND.y));
    g.cancel(); // pause by key: the gestures drop the press, the finger stays down
    wait();
    g.up(at('n')); // unpaused, the finger travelled onto n and lifts there
    expect(sent).toEqual([]);
    expect(g.selectedTowerId).toBe('p');
    wait();
    g.down(pt(GROUND.x, GROUND.y));
    g.cancel();
    g.up(at('q')); // … or onto another own tower
    expect(g.selectedTowerId).toBe('p');
    expect(sent).toEqual([]);
  });

  it('a lift that never had a down does nothing; a cancelled press from an own tower is not a drag onto the lift point', () => {
    const state = fixture();
    const { g, sent, at, wait } = harness(state);
    g.up(at('p'));
    expect(g.selectedTowerId).toBeNull();
    g.down(at('p'));
    wait();
    g.move(at('n'));
    g.cancel();
    g.up(at('n'));
    expect(sent).toEqual([]);
    expect(g.selectedTowerId).toBeNull();
    // the next real tap works normally
    g.down(at('p'));
    g.up(at('p'));
    expect(g.selectedTowerId).toBe('p');
  });
});
