import type { Command, GameState } from './types';
import { C } from './constants';
import { roadIdFor } from './geometry';
import { capacityOf, linksFrom, maxLinksOf, relaysOnward, removeLink } from './step';

/**
 * Apply a command to the state. Invalid commands (wrong owner, no lane, unknown tower, …)
 * are ignored silently — the sim never throws on input.
 */
export function applyCommand(state: GameState, cmd: Command): void {
  if (cmd.owner === 'neutral') return;
  switch (cmd.type) {
    case 'link':
      link(state, cmd);
      return;
    case 'unlink':
      unlink(state, cmd);
      return;
    case 'sendUnits':
      // Rules v3: the legacy one-shot send no longer exists; the command is accepted and ignored.
      return;
    case 'upgrade':
      upgrade(state, cmd);
      return;
    case 'booster':
      booster(state, cmd);
      return;
  }
}

/**
 * Rules v3: start a persistent stream `from → to`. Valid when the owner holds `from`, `from` holds at
 * least 1 unit (rule 6: a stream needs soldiers), a lane joins the two towers, the link does not already
 * exist and `from` is under its per-level link limit.
 * The link is a relay (supply line, GDD §2.0b rule 13) when its target is the owner's, full and
 * relaying onward at this moment; otherwise it is a plain stream (attack or reinforcement).
 * A source holding < 1 unit cannot be linked (the command is ignored and the tower is left to grow); a
 * linked source that later drops below 1 loses its links on the next prune with `sourceEmpty`.
 */
function link(state: GameState, cmd: Extract<Command, { type: 'link' }>): void {
  const from = state.towers[cmd.from];
  const to = state.towers[cmd.to];
  if (!from || !to || from === to || from.owner !== cmd.owner) return;
  if (from.units < 1) return; // rules v3 rule 6: a stream needs soldiers (an empty tower is left to grow)
  const road = state.roads[roadIdFor(from.id, to.id)];
  if (!road) return;
  const existing = linksFrom(state, from.id);
  if (existing.some((l) => l.to === to.id)) return;
  if (existing.length >= maxLinksOf(from)) return;
  // RELAY-1: streaming into an own full tower that already streams onward is the supply-line gesture.
  const relay = to.owner === cmd.owner && to.units >= capacityOf(to, state) && relaysOnward(state, to);
  state.links.push({ owner: cmd.owner, from: from.id, to: to.id, roadId: road.id, createdMs: state.time, emitAccMs: 0, relay });
  state.events.push({ type: 'linked', owner: cmd.owner, from: from.id, to: to.id });
}

/** Remove one (`to` given) or every link leaving `from`, if they belong to the owner. */
function unlink(state: GameState, cmd: Extract<Command, { type: 'unlink' }>): void {
  for (const l of linksFrom(state, cmd.from)) {
    if (l.owner !== cmd.owner) continue;
    if (cmd.to !== undefined && l.to !== cmd.to) continue;
    removeLink(state, l, 'manual');
  }
}

/**
 * @deprecated Rules v2: towers upgrade automatically when full (see `tryAutoUpgrade`). The command is
 * still accepted for save/replay compatibility but changes nothing.
 */
function upgrade(state: GameState, cmd: Extract<Command, { type: 'upgrade' }>): void {
  const tower = state.towers[cmd.towerId];
  if (!tower || tower.owner !== cmd.owner) return;
  // intentionally a no-op
}

/**
 * REV-131: only a side of this match casts a booster — `player`, or an owner listed in `state.enemies`.
 * Any other owner (an enemy the level does not have, a made-up string from a replay record) is ignored:
 * `isFrozen` reads "a freeze cast by someone else", so a Freeze from an absent owner froze every side.
 * An unknown booster kind matches no case and is ignored as well.
 */
function booster(state: GameState, cmd: Extract<Command, { type: 'booster' }>): void {
  if (cmd.owner !== 'player' && !state.enemies.some((e) => e.owner === cmd.owner)) return;
  switch (cmd.booster) {
    case 'overdrive':
      state.boosters.push({ type: 'overdrive', owner: cmd.owner, untilMs: state.time + C.OVERDRIVE_MS });
      return;
    case 'freeze':
      state.boosters.push({ type: 'freeze', owner: cmd.owner, untilMs: state.time + C.FREEZE_MS });
      return;
    case 'airstrike': {
      if (cmd.towerId === undefined) return;
      const tower = state.towers[cmd.towerId];
      if (!tower || tower.owner === cmd.owner || tower.owner === 'neutral') return;
      tower.units = Math.max(0, tower.units - C.AIRSTRIKE_DAMAGE);
      return;
    }
  }
}
