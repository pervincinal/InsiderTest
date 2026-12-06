# REV-0t — playtest + release tooling, and the code-review cycle summary (2026-12-06, Day 79)

## 1. REV-0t (twentieth review, medium)

Files: `scripts/playtestLog.ts`, `scripts/lib/playtestLog.ts`, `scripts/playtestDecide.ts`, `scripts/lib/playtestDecideRule.ts`,
`scripts/replay.ts`, `scripts/lib/recordReplay.ts`, `scripts/releaseRequest.mjs`, `scripts/syncVersion.mjs`, `scripts/buildNative.mjs`,
`scripts/stripSourcemaps.mjs` — the tools the human-playtest day (`playtest:log --verify` → `playtest:decide`) and the build 27
request (`version:sync`, the request parser, `build:native`) run. REV-0k (11-27) covered the gate tooling; these were not
reviewed before. Ten findings — five important, five nits. None is in the game.

| # | Sev | File | Finding | Owner |
|---|---|---|---|---|
| REV-138 | important | playtestLog.ts ~150 | `--verify` children run in tower-clash/ with the log path as typed → from another directory every record reads NOT MATCHED | QA |
| REV-139 | important | lib/playtestLog.ts ~356, playtestDecideRule.ts ~437 | the CSV `bot` cell is rounded to 0.1 s, decide compares it to the levels file in ms and rejects the sheet | QA |
| REV-140 | important | replay.ts ~49 | `--max-ms` unchecked: NaN hangs a verify run, writes a 0 ms record; a missing value silently caps at 180 s | QA |
| REV-141 | important | stripSourcemaps.mjs ~32 | the maps output folder is `rm -rf`'d unchecked — `--maps .` deletes the project | mobile |
| REV-142 | important | playtestDecideRule.ts ~461 | a band with F and S hits gets two opposite band moves; the human table keeps the last silently | QA (default: move nothing, flag the band) |
| REV-143 | nit | buildNative.mjs ~32 | the out dir goes through `shell: true` with JSON quoting (`$`, backtick expand) | mobile |
| REV-144 | nit | buildNative.mjs ~27, stripSourcemaps.mjs ~55 | a flag without a value becomes a folder named `undefined` | mobile |
| REV-145 | nit | syncVersion.mjs ~44 | Android version patterns not global; `--check` passes with a stale second occurrence | mobile |
| REV-146 | nit | releaseRequest.mjs ~41 | impossible dates (`02-31`) pass the timestamp check | mobile |
| REV-147 | nit | lib/playtestLog.ts ~441 | `--verify` with 0 records exits 0; the "rows without a record" count can go negative | QA |

## 2. The cycle: twenty reviews, 2026-11-19 → 12-06

Every module of `src/` has now been read twice (the second pass from REV-0m on, on the files the first pass changed most),
plus the PWA worker, the gate / playtest / release tooling and the CI workflow. Method each time: a medium review of 7–10
files, findings verified in the code by the owning engineer, a fix with a test that fails on the old code, the chain
(`check`, three gates, e2e 199 + 4 + 7) and CI on the pushed commit. Simulation and AI changes went through the REV-28
protocol (300-run outcome dump + every gate table; kept only when outcome-neutral).

| Pass | Area | Findings |
|---|---|---|
| REV-0 … 0c | tooling, play screen, save / input | first three passes |
| REV-0d … 0g | money, sim core, boot, menus | |
| REV-0h … 0j | renderer, audio, particles | |
| REV-0k | gate tooling | 10 |
| REV-0l | AI | 8 (2 in, 6 held) |
| REV-0m | lazy-chunk recovery (2nd pass) | 7 |
| REV-0n | money, save, worker (2nd) | 9 |
| REV-0o | input, menu screens (2nd) | 9 |
| REV-0p | play screen, HUD (2nd) | 7 |
| REV-0q | challenges, tutorial, share, i18n | 8 |
| REV-0r | native bridge, ads | 7 |
| REV-0s | sim (2nd) | 7 (5 in, 3 held) |
| REV-0t | playtest + release tooling | 10 |

**Totals after REV-0t:** 148 findings; 138 fixed in the tree once today's ten land; 9 held as patches for the designer
after the human playtest (AI REV-75, 76, 77, 78, 79, 81; sim REV-133, 134, 135-validate); 2 planned (MM-21 after the store
accounts, REV-115 after the playtest).

**What the cycle found that mattered most:** paid crystals lost on an "already purchased" consumable and pending purchases
never delivered (REV-90, 91); a real-money grant written to memory only on a read-only save (REV-92); iOS cancelling a touch
mid-drag cutting the player's own streams (REV-99); the "could not load" message never drawn at the result beat (REV-108);
a CONTINUE rewind granting achievements for an undone future (REV-109); the review prompt able to burn Apple's yearly quota
twice and overlap an ad (REV-124, 125); a lazy level chunk recovered as a raw module after a failed download (REV-83); and
today the playtest-day tools (REV-138, 139, 142).

**What is left:** nothing in `src/` that has not had two readings. The held patches are the designer's after the human
playtest (AUD-Q1 / A2, waiting for build 27, waiting for Apple's agreement MM-15). From Day 80 the quiet days go back to
CI watch, flake sweeps and the playtest-day dry run (dry run 4 on the fixed tooling) rather than further full review passes.
