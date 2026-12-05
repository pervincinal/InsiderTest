# REV-0s — sim second pass (REV-131…137): implementation, measurement, classification

Day 78, 2026-12-05 — Gameplay Engineer. Scope: `tower-clash/src/sim/**`, `tests/sim/**`. Protocol: REV-28 under the
stakeholder's standing rule (no clock / level / AI / sim behaviour retune before the human playtest). Every finding was
verified in the code, implemented with a unit test that fails on the old code, and measured **in isolation** (one fix on a
copy of the untouched tree) with the 300-run outcome dump, two Freeze probes and the gate set. A fix stays in the tree only
when it is outcome-neutral (0 hash diffs on the dump and every gate table identical); the rest are held as patches under
`docs/reviews/patches/` for the Game Designer after the playtest. Method and metrics: `2026-11-28-ai-review-measurement.md` §2 / §7.

## 1. Result in one table

| Finding | Verdict | Isolated 300-run dump (vs untouched tree) | Freeze probes | Gates | Classification | Where |
|---|---|---|---|---|---|---|
| REV-131 `booster` accepts any owner | bug, confirmed | 0 hash diffs | 0 / 0 | all identical | NEUTRAL | **in tree** (`commands.ts`, `tests/sim/rev131.test.ts`) |
| REV-132 `normaliseModifiers` unbounded | bug, confirmed (hang) | 0 hash diffs | 0 / 0 | all identical | NEUTRAL | **in tree** (`constants.ts` `MODIFIER_LIMITS`, `create.ts`, `index.ts`, `rev132.test.ts`) |
| REV-133 relay passes units while its owner is frozen | confirmed against the `isFrozen` contract | 0 hash diffs | player Freeze ×2: 0; ×17: 0. **Enemy Freeze ×2: 1 hash diff** (lvl 47 s1 ref, clash 90 → 92, same outcome and time); ×17: 0 | all identical | contract-neutral, rule change under Freeze → HELD | patch `2026-12-05-rev0s-REV-133.patch` |
| REV-134 relay round-robin picks a just-filled target | bug, confirmed (probe) | 0 hash diffs | 0 / 0 | all identical | NEUTRAL by measurement (the branch runs 0 times in 132 relays of the dump) — see §3.4; **held by the Producer**: a human-reachable rule change the bots never exercise (the REV-78 case) | patch `2026-12-05-rev0s-REV-134.patch` |
| REV-135 start-garrison bonus lowers an over-capacity tower | bug, confirmed; unreachable on shipped levels | 0 hash diffs (both variants) | 0 / 0 | all identical | narrow fix NEUTRAL; validation variant neutral on outcomes but breaks 53 tests → HELD | **in tree**: bonus never lowers (`create.ts`, `rev135.test.ts`); patch `2026-12-05-rev0s-REV-135-validate.patch` |
| REV-136 `link` doc contradicts the guard | nit, confirmed | 0 hash diffs | 0 / 0 | all identical | NEUTRAL (comment only) | **in tree** (`commands.ts`, `rev136.test.ts`) |
| REV-137 `cloneState` deep-copies nested obstacles | nit, confirmed | 0 hash diffs | 0 / 0 | all identical | NEUTRAL (by construction) | **in tree** (`snapshot.ts`, `rev137.test.ts`) |

Final tree = untouched tree + REV-131, 132, 134, 135 (narrow), 136, 137. Proof (§4): the 300-run dump is **byte-identical**
to the baseline file (run twice), both ×2 Freeze probes byte-identical, all five gate tables identical, both replay fixtures
`MATCH`, `npm run check` green (253 files, 3037 tests, 50 levels valid).

## 2. Baseline (untouched tree, HEAD c97dcbc sim; before any edit)

From `tower-clash/`, exactly as `scripts/producer/chain.sh` lines 20–22 run the first three:

```
npm run playtest -- --seeds 3
npm run playtest -- --naive --seeds 5 --gate 1-16 --tie both
npm run playtest -- --tier-gate --seeds 5
npm run playtest -- --daily 2026-12-05 --days 7
npm run playtest -- --weekly 2026-11-30 --weeks 4
```

```
pt      50 level(s) x 3 seed(s), 0 failed gate(s). perf: 447614 ticks
naive   naive: 50/50 levels won at >= 50 %, 32 within star2 (react 4000 ms, all seeds 249/250)
        naive tie desc: 50/50 levels won at >= 50 %, 30 within star2 (react 4000 ms, all seeds 248/250)
        naive gate lvl 1-16: 0 failed level(s) (asc 0, tie desc 0)          perf: 728170 ticks
tier    tier gate lvl 1-16: 0/12 tier(s) failed (0 level row(s))            perf: 3482437 ticks (every row 80/80 80/80 80/80)
daily   0 failed day(s). perf: 6523 ticks
weekly  0 failed week(s). perf: 3808 ticks
dump    300 runs (50 levels x seeds 1-3 x {reference, idle}): reference 150/150 won, clash deaths 20 529
probes  player Freeze x2 (15 s, 45 s): clash 17 721, ref 150/150   | x17 (every 10 s): clash 15 033, ref 150/150
        enemy  Freeze x2 (15 s, 45 s): clash 22 450, ref 145/150   | x17: clash 15 019, ref 58/150
```

The dump reproduced byte-identically on a second run before any edit, and the clash total is the 20 529 of 2026-11-23 and
2026-11-28. "Table identical" below means: the gate's whole output equal to the baseline's after removing wall-clock only
(the `in N s = N ticks/s` tail of the `perf:` lines and the tier rows' seconds column) — tick counts included.

Probes. `FREEZE_AT` is REV-78's probe (the reference player casts Freeze at those AI ticks → the enemies are frozen, the
case a human produces with the booster or a Continue). `ENEMY_FREEZE_AT` is new: the level's first enemy casts Freeze → the
player is frozen. No bot casts a booster (`grep booster src/ai` — nothing), so in the game only the player's Freeze exists;
the enemy probe is there to exercise the player's relays under REV-133.

## 3. Per finding

Each fix was made on its own copy of the untouched tree (`v/r131` … `v/r137`), its test run against the old `src/sim` file
(fails) and the new one (passes), then dump + probes + five gates compared with the baseline.

### 3.1 REV-131 (pre-existing) — `booster` accepted any owner

Verdict: bug. `applyCommand` only refused `neutral`; `{ type: 'booster', owner: 'enemy3', booster: 'freeze' }` on a one-enemy
level pushed a freeze whose owner is nobody, and `isFrozen` ("a freeze cast by someone else") then held for every side for 5 s.
Fix: `booster()` returns unless `cmd.owner === 'player'` or the owner is listed in `state.enemies`. An unknown booster kind
already matched no `case` and was ignored — covered by the test, no code needed.
Tests: `REV-131: a booster is cast only by a side of the match` (4; 3 fail on the old code).
Numbers: 0 hash diffs on the dump and on both probes; five gate tables identical. NEUTRAL — in the tree. Only invalid
commands change; a recorded replay that contained one would re-run differently (neither fixture does: both `MATCH`).

### 3.2 REV-132 (pre-existing) — modifiers only checked finite and > 0

Verdict: bug. `productionMul = 1e12` makes `streamIntervalMs` 5e-10 ms; the first `emit` after a link spawns ~10^11 units
in one tick (a hang — the reason the replay test below carries no link). Fix: `MODIFIER_LIMITS` in `sim/constants.ts`
(`MUL_MIN 0.001`, `MUL_MAX 10`, `GARRISON_BONUS_MAX 1000`); `normaliseModifiers` throws outside it, like it does for NaN.
The limits are a separate frozen object, **not** in `C`: `rulesId()` hashes `C`, so adding them there would have changed
every record's `rules` id.
Range chosen against everything the game produces — the maximum found: multipliers **0.8 … 1.25** (commander upgrades maxed
1.06 / 1.25 / 1.04 in `economy/catalog.ts` + `maxUpgrades.ts`; twists 0.9 lean, 0.8 thinWalls, 1.25 fastFeet in
`daily/challenge.ts`; boosters are not modifiers), start-garrison bonus **17** (+2 upgrades +15 Reinforcements fallback in
`ui/play.ts`; reinforced twist +5). No level carries modifiers. The largest value in any test is 2 (and `capacityMul 0.001`
in `tests/sim/modifiers.test.ts`, which is why the lower bound is 0.001 and not 0.1). At `MUL_MAX` an L3 barracks stream
emits one unit per tick, three under Overdrive.
Tests: `REV-132: createState rejects player modifiers outside MODIFIER_LIMITS` (9; 4 fail on the old code).
Numbers: 0 hash diffs, probes 0, gates identical. NEUTRAL — in the tree.
Note for the Game Designer: GDD §2 has no row for these limits (they are input validation, not a rule); add one if wanted.

### 3.3 REV-133 (pre-existing) — a relay passes units while its owner is frozen → HELD

Verdict: confirmed against the contract. `isFrozen` says "owner neither generates nor streams" and GDD §2.6 "stops generating
and streaming"; `emit` honours it, `arrive` → `relay` did not: a frozen owner's full tower kept re-emitting arrivals. Which
side: only the player casts Freeze, so in the game it is the **enemy's** relay that keeps passing during the player's Freeze
(the review's "when the player is frozen" cannot happen — no bot casts one).
Fix: no relay while `isFrozen(state, unit.owner)`; the arrival is absorbed at the cap (lost), as at a full tower without a link.
Tests: `REV-133: a frozen owner relays nothing` (4; 3 fail on the old code).
Numbers: plain dump 0 hash diffs; player-Freeze probe ×2 0, ×17 0; enemy-Freeze probe ×2 **1 hash diff** — level 47 seed 1
reference, still won at 70.3 s, clash deaths 90 → 92 — ×17 0; five gate tables identical. Instrumented count on the baseline:
the dump relays 132 units in 300 runs, none while frozen; the enemy ×2 probe relays 259, **one** while frozen.
Why held although the dump is clean: (a) a probe moves (the REV-78 precedent: contract-neutral, player-facing change);
(b) it is a rule decision, not only a fix — "frozen units already on a lane keep walking" (GDD §2.6) can be read either way
for a unit that arrives during the Freeze, and the fix **destroys** those units where today they pass; (c) four existing
tests in `tests/sim/relay.test.ts` use a Freeze to isolate the relay and encode today's behaviour — the patch rewrites their
set-up (Freeze after the relaying tick, or none).
Recommendation: tiny footprint (the bots almost never relay), so adopt or drop on the design reading alone. If adopted,
consider the gentler variant — hold the unit instead of capping it away — before taking this one, and add the sentence to
GDD §2.0b rule 13. A human meets it only by casting Freeze (or taking a Continue) while an enemy supply line is running.

### 3.4 REV-134 (pre-existing) — the relay's round-robin picked a link whose target had just filled

**Producer decision (2026-12-05):** held as `patches/2026-12-05-rev0s-REV-134.patch`, not in the tree. The dump is blind to it (no bot relays into a just-filled own tower), but a human reinforcing a nearly full tower from a relaying one reaches it — the same class as REV-78 (Freeze teardown: plain dump 0, player-facing). Under the standing rule (no human-reachable rule change before the playtest) it goes to the game designer with REV-133 and the REV-135 validation patch; candidate GDD rule 13 sentence: "a relay sends the unit down the next link whose target takes it".

Verdict: bug. A plain link into an own tower lives until the prune after the arrivals pass; when that tower fills during
the pass, later relays in the same pass were still sent down it and capped away on landing. Probe (`rev134.test.ts`): `m`
(L2 full) links to own `a` (L3, 99/100) and neutral `b`; one unit fills `a`, then three arrive at `m` — old code a, b, a
(two lost at `a`, `b` takes 1), fixed b, b, b (`b` takes 3).
Fix: `relay()` takes the next link from the cursor whose target `takesUnit(...)`, moves the cursor past it; with none it
returns false and the unit is absorbed at the cap (cursor untouched). When every target takes, the order is unchanged.
Tests: `REV-134: the relay skips a link whose target no longer takes the unit` (4; 3 fail on the old code).
Numbers: 0 hash diffs on the dump and on all four probes; five gate tables identical; no existing test changed.
Instrumented count on the baseline: of the 132 relays in the dump (120 / 259 / 119 / 10 in the probes) **none** chose a
target that would not take the unit — the bots never reach the case.
Classification: NEUTRAL by the protocol's measure (the REV-80 precedent: a fix for a case no shipped seed produces) — in the
tree. **Flag for the Producer:** unlike REV-131/132/136/137 this is a rule a human can reach (reinforcing a nearly full own
tower from a relaying one): for one tick the player keeps a few units that today are wasted. If the standing rule is read as
"no human-reachable rule change at all", revert the `relay()` hunk in `step.ts` and `tests/sim/rev134.test.ts`
(`git diff HEAD -- tower-clash/src/sim/step.ts` is exactly this fix). GDD §2.0b rule 13 (a) should gain "…the next of T's
links whose target takes the unit".

### 3.5 REV-135 (pre-existing) — the start-garrison bonus lowered a tower authored above capacity

Verdict: bug, unreachable today. `Math.min(cap, units + bonus)` turns a player L1 authored at 30 into 25 when any bonus is
set. **No shipped level has a tower above — or at — its capacity: 0 of 460 towers in 50 levels**; dailies and weeklies are
the shipped levels plus a twist's modifiers (no tower edits), and `thinWalls` (×0.8) only scales the player's top-level
holding cap. `npm run levels:check` has no capacity rule (`scripts/lib/validateLevel.ts`).
The fix as reviewed (`createState` throws for `units > capacityOf(tower)`) was implemented and measured: 0 hash diffs,
probes 0, gates identical — and **53 tests fail**, because fixtures author towers above capacity on purpose (neutral
200-unit sinks, "a player L1 at 30", the over-capacity clamp tests): 47 existing tests in 18 files (19 in `tests/sim`, 6
`tests/ai`, 3 `tests/render`, 19 `tests/ui`) plus 6 of today's (REV-134 / 135). More than half are outside this role's
files, so it is HELD: `2026-12-05-rev0s-REV-135-validate.patch` (src + `rev135validate.test.ts`, 3 tests, 2 fail on the old
code; the limit is `max(base capacity, the player's modified cap)`, so a twist never makes a valid level invalid).
In the tree instead, the narrow fix for the defect itself: the bonus only adds —
`Math.max(units, Math.min(cap, units + bonus))` — so an over-capacity tower meets the first tick exactly as it does without
a bonus (clamp at the top level, upgrade below it). Tests: `REV-135: the start-garrison bonus never lowers a garrison` (4; 2
fail on the old code; one asserts the 0-of-460 fact on the shipped levels). Numbers: 0 hash diffs, probes 0, gates identical. NEUTRAL.
Recommendation (Level Designer / QA, after the playtest): put the authoring rule where levels are authored —
`levels:check` — rather than in `createState`, or migrate the 47 fixtures first and then take the patch. No level was changed.

### 3.6 REV-136 (nit) — `link` doc said an empty source may be linked

Verdict: confirmed; the guard (`from.units < 1` → ignored, GDD §2.0b rule 6) is the rule. The doc now says so and lists the
garrison among the validity conditions. Tests: `REV-136: an empty source cannot be linked` (2; the source-text one fails on
the old file, the behaviour one pins the guard). 0 hash diffs. NEUTRAL — in the tree.

### 3.7 REV-137 (nit) — `cloneState` deep-copied the obstacles of a nested state

Verdict: confirmed. The loop snapshots `{ time, state, rng, match }` (`ui/play.ts`), so the top-level `obstacles` sharing
never applied in the game: each of the ring's ~21 entries and every rewind held its own copy. Fix: `cloneState` also shares
the obstacles of the record's `state` member. Tests: `REV-137: cloneState shares the obstacles of a state nested in a ring
record` (5; 3 fail on the old code): the nested array is shared and everything else is still a deep copy; every ring entry
and rewind share the one array; a rewind restores the state hash for hash and replaying from it reproduces all 400 tick
hashes of the first pass; the no-`structuredClone` fallback shares too. 0 hash diffs. NEUTRAL — in the tree.
(The copy is still made by `structuredClone` and then dropped; what is saved is the retained memory, not the clone cost.)

## 4. Final tree and its proof

```
dump    300 runs: byte-identical to the baseline file (0 hash diffs, 0 flips, 0 win-time changes, clash 20529 -> 20529); run twice
probes  player Freeze x2 and enemy Freeze x2 byte-identical; x17 both 0 hash diffs
pt      50 level(s) x 3 seed(s), 0 failed gate(s). perf: 447614 ticks                 table identical
naive   32 within star2 (249/250) | tie desc 30 within star2 (248/250) | gate lvl 1-16: 0 failed   table identical (728170 ticks)
tier    tier gate lvl 1-16: 0/12 tier(s) failed (0 level row(s))                      table identical (3482437 ticks)
daily   0 failed day(s). perf: 6523 ticks    weekly  0 failed week(s). perf: 3808 ticks     identical
replay  tests/fixtures/replay-l15-s1.json MATCH (won 43.80 s, 9fd848c2); replay-daily-2026-11-11.json MATCH (won 49.35 s, d4fef9af)
check   npm run check: Test Files 253 passed, Tests 3037 passed, 50 level(s) valid (2 with warnings), exit 0
bundle  eager JS gzip 81.5 -> 81.6 kB (budget 82): +184 bytes gzip, +466 raw
```

`npm run playtest:log -- --verify` needs a tester's COPY LOG text; the repository has none as a fixture (only the two replay
records above, which are what `--verify` re-runs per `#replay` line) — they were verified with `scripts/replay.ts`.

## 5. Held patches

Plain `git apply` from the repository root; both apply on the final tree (`git apply --check` clean), each alone.

| Patch | Contents | Needs |
|---|---|---|
| `2026-12-05-rev0s-REV-133.patch` | `step.ts` (frozen owner does not relay), `tests/sim/relay.test.ts` (four set-ups), `tests/sim/rev133.test.ts` | — (`tests/sim` 412 passed with it on a copy of the final tree) |
| `2026-12-05-rev0s-REV-135-validate.patch` | `create.ts` (throw above capacity), `tests/sim/rev135validate.test.ts` | the 53 fixtures listed in §3.5 migrated first |

## 6. Re-running

The dump script is the one in `2026-11-28-ai-review-measurement.md` §7 with two additions: the tree is a parameter
(`ROOT=<tower-clash dir>`, dynamic imports) and `ENEMY_FREEZE_AT=15000,45000` makes `level.enemies[0]` cast Freeze at those
AI ticks (appended to the enemies' commands). Compare two outputs line by line: hash, outcome, time, clash deaths. Scripts,
dumps, gate outputs and the per-finding tree copies are in this session's scratchpad under `sim78/` (ephemeral).

## 7. Notes

- Isolated only: no cumulative series was needed — the kept fixes touch disjoint code and the final tree's dump is the
  baseline byte for byte.
- `tsc --noEmit` and `eslint src tests` clean. Nothing committed. GDD not edited (not this role's file): candidates are the
  two sentences named in §3.3 / §3.4 and, optionally, the modifier limits of §3.2.
