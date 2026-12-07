# Playtest-day dry run 4 (QA-54, 2026-12-07)

Re-run of the QA-49 dry run (`2026-11-28-playtest-dry-run-3.md`) on today's build, the day after REV-138 / 139 / 140 / 142 / 147 (d6b029d) fixed the playtest-day tools. Tree `a0ff839`, clean (no uncommitted file in the checkout); HEAD moved to `28033b4` during the run, a docs-only commit (PUB-54), so `tower-clash/src` is the build's. Scratch build `npx vite build --outDir <scratch>/dr4-dist --emptyOutDir`, `vite preview` on port 4190, Playwright Chromium headless shell (Chrome 129), Pixel 5 metrics (393 × 727, DPR 2.75), clipboard permission granted, service workers blocked. The "tester" is the reference player at **×1**, seed 1 through `loadLevel`, with `economy.autoLose` for the planned losses. Diagnostics, CLEAR LOG, the defeat card's RETRY, the pause card's SPEED toggle, the level map's DAILY / WEEKLY cards and tabs, the result card's NEXT and COPY LOG were tapped through the real UI (dry run 3's `session.cjs`, with the port and the output folder changed). Scripts and outputs: `/tmp/claude-0/-home-user-InsiderTest/27ff3ffe-c8bd-51f2-b6a9-550752bc37bb/scratchpad/dr4/` (`session.cjs`, `common.cjs`, `session.json`, `log.txt`, `t1.csv`, `t2.csv`, `t4.csv`, `*.filled.csv`, `levels.json`, `levels-all.json`, `decide1.md`, `decide2.md`, `hashes.txt`); screenshots in `…/scratchpad/pw-dr4/`.

The tools ran from the shared checkout (it was clean this time; dry run 3 needed a `git archive`).

## Steps and numbers

| Step | What happened | Result |
|---|---|---|
| Save | Levels 1–50 at 3★ except the 15 sample levels; 27 pre-set at 2★ | 12 / 15 sample levels open at boot (17, 33, 50 locked); daily and weekly locked at boot (they unlock in session) |
| 0a | Settings → About → Diagnostics on | on |
| 0b | 2 junk rows: level 3 loss ×20, level 1 win ×10 | 2 rows on the card |
| 0c | CLEAR LOG through the card | rows 0, card 0; stored key `{"v":1,"n":{},"rows":[]}` (counters reset) |
| 0d | Warm-up after the clear: level 1 win ×10 at 04:03Z | logged as attempt 1; `--since` drops it |
| Start | Next UTC minute: **2026-12-07T04:04Z**, sheet note `08:04 (UTC 04:04)` | |
| 1 | 3, 5, 9, 13, 16, 17, 23, 27, 32, 33, 38, 41, 45, 49, 50 at ×1, seed 1 | 13 wins on the first try (level 3 at 3★, 12 at 2★); the seed-1 times are identical to dry run 3 to the millisecond |
| 1 · 23 | autoLose (L, 64.45 s) → RETRY (seed 1320177237) → reference player | W 35.50 s, 2★, attempt 2 (dry run 3: 50.40 s on another retry seed) |
| 1 · 45 | autoLose (L, 39.25 s) → RETRY → autoLose (L, 69.80 s) | never won; `had` 0 on both rows |
| 1 · 17 ×2 | Pause card SPEED ×1 → ×2 (`getSpeed` 1 → 2), resume | W 28.40 s (same sim time as ×1); row `speed` 2, `had` 1 |
| 1 · daily | Level map → DAILY card → today's daily: level 38 "Ring of Fire", seed 360362, twist `lean` (productionMul 0.9); sim state matched the card | W 54.65 s, **1★**, mode `daily`; gold +40, crystals +5; one new row; nothing changed over the next 5 s; card DONE, streak 1; result 584 ms after the last tick |
| 1 · weekly | Level map → WEEKLY tab → card → this week's (2026-12-07, a Monday) weekly: level 36 "One Wide Ford", seed 759843, twist `fastFeet` (×1.25), target 45 s | W 57.95 s, 2★, mode `weekly`; gold +100, crystals +0 (target missed), one new row, DONE, week streak 1 |
| — | Session wall time 04:04:00 → 04:19:55 (≈ 15.9 min at ×1; dry run 3 15.3 min); **0 page errors** | |
| 2 | COPY LOG through Settings → About → clipboard | **176 693 B, 21 rows, 20 `#replay` lines (19 records + 1 `{"dropped":"size","bytes":39579}` marker)**, 15 columns, clipboard = `diag.text()`, toast "Diagnostics log copied", card 21 |
| 3 | `npm run playtest:log -- <log> --tester dryrun --since 2026-12-07T04:04Z --out … --verify` from `tower-clash/` | exit 0, 29.8 s; **21 log rows → 18 attempt rows on 15 levels**; `--verify: 19/19 MATCH; 2 log row(s) carry no record` (the warm-up and the dropped 45 try 2, see QA-54-1) |
| 3 · root | the same from the repo root, **relative** log and out paths (`npx --prefix tower-clash tsx tower-clash/scripts/playtestLog.ts ../../../tmp/…/log.txt …`) | exit 0, 30.7 s, 19 MATCH lines, the CSV is byte-identical to the one from `tower-clash/` (REV-138 **fixed**) |
| 3 · `--levels` | the same with `--levels levels.json` (`{ id: { s3, s2, bot } }`, the 15 sample levels with §B.1's bot cells, clocks from the level JSON, plus 1 and 36 — see QA-54-1) | exit 0, 17.1 s, 19 MATCH; the CSV differs from the tree-measured one only in the `bot` column, and every `bot` cell equals the file's value exactly (27.8, 37.4, 47.3 …; REV-139 **fixed**) |
| 4 | hand columns as in dry run 3 (named / log on 17, 33, 49; iv 0 on 50; notes on 45 and the ×2 row), then `npm run -s playtest:decide -- t1.filled.csv --date 2026-12-07` | exit 0, 12.3 s (it measured the bots of 42, 43, 44, 46, 47, 48); 18 tries, N = 1, all PROVISIONAL |
| 4 · `--levels` | `playtest:decide t2.filled.csv --levels levels-all.json` (50 levels) | exit 0, 1.0 s; same proposals (only 50's r reads 1.79 instead of 1.78 from §B.1's 49.6 against the tree's 49.65). The tree-measured CSV against the same file: exit 0 (every cell within 50 ms: the ones at exactly 50 ms are accepted); 27's bot edited to 49.8 (150 ms off): **exit 1** `CSV bot 49.95 s disagrees with the --levels file (49.8 s) by more than 50 ms` |
| 5 | `--verify` on `log-norec.txt` (log with every `#replay` line removed, 0 left) | **exit 1**, `--verify: 0/0 MATCH — NOTHING RE-RUN: the log has no #replay record, so §D 3a is not verified …`; the CSV was still written (995 B, byte-identical to `t1.csv`); 13.4 s (REV-147 **fixed**) |
| 6 | `npx tsx scripts/replay.ts --from-log log.txt --row 3` / `--row 13` | rows 3 (level 5, hash 996c2250) and 13 (level 38, 2bc0df82): **MATCH, exit 0** both |
| 6 · `--max-ms` | `npx tsx scripts/replay.ts --from-log log.txt --row 2 --max-ms abc` | **exit 2**: `--max-ms needs a number of milliseconds > 0, got "abc"` + usage; nothing re-run (REV-140 **fixed**) |

`playtest:log` exclusions and warnings (complete list):
- Excluded line 3 (the 04:03Z warm-up): "before --since". Excluded line 22, the daily (level 38), and line 23, the weekly (level 36): "the sheet's sample is campaign only". Both records still verify (rows 20 and 21: MATCH).
- WARNING build "1.0.0 (build 26)" is below build 27 (expected: `config.buildNumber` is still 26).
- The "fill named / log / iv / note" reminder. No "first try is attempt 2" warning, no "first_ever" or "speed left empty" warning (as in dry run 3).
- `--verify` prints "2 log row(s) carry no record (only the newest 20 per text do)". One of the two is not an age cap (QA-54-1).

## Replay hashes and verification

`replay.ts --from-log --row N` for every row of the log (`hashes.txt`): rows 2–15 and 17–21 MATCH, rules id `3:79e900d4` as in dry run 3. The 15 seed-1 campaign hashes are **identical to dry run 3's**: 3 cdccb1d7, 5 996c2250, 9 fef3b21f, 13 612d5f36, 16 5942d196, 17 8520027e (×1 and ×2), 23 43abf3d9, 27 925e8187, 32 fbc6ce8d, 33 4c24bbde, 38 2bc0df82, 41 1fbafb70, 45 a6cb4d04, 49 6d6dc9a0, 50 43d95c72. New today: 23 retry 08a37841, daily 44953ab8 (rebuilt from the key: level, seed, twist, modifiers agree), weekly 42a912bd (same). Row 16 (45 try 2): `cannot read … the record was not kept ({"dropped":"size","bytes":39579})`.

## Comparison with dry run 3

| Row | Dry run 3 | Dry run 4 |
|---|---|---|
| 3, 5, 9, 13, 16, 17 (×1 and ×2), 27, 32, 33, 38, 41, 49, 50 | 24.45, 31.75, 31.25, 45.05, 34.65, 28.40, 42.00, 54.65, 39.80, 32.50, 81.70, 40.10, 88.60 s | **identical to the millisecond, same stars** |
| 23 try 1 (autoLose) / 45 try 1 (autoLose) | L 64.45 s / L 39.25 s | **identical** |
| 23 try 2 (RETRY, new seed) | W 50.40 s | W 35.50 s (seed differs: expected) |
| 45 try 2 (RETRY, new seed, autoLose) | L 47.80 s | L 69.80 s (seed differs: expected) |
| daily | level 11, plain, W 30.10 s 2★ | level 38, lean, W 54.65 s 1★ (today's) |
| weekly | level 34, lean, W 55.50 s 2★ | level 36, fastFeet, W 57.95 s 2★ (this week's) |

REV-131…137 were outcome-neutral and the data agrees: 17 of 17 campaign rows on the sims that did not change are identical in time, stars and replay hash, and the 15 level hashes are the same. Only the two RETRY rows and the two challenge rows differ, which they must. `playtest -- --daily 2026-12-07 --days 1 --seeds 3` (3 / 3, 54.6 s, fixed-seed stars 0 / 0 / 1 / 0) and `--weekly 2026-12-07 --weeks 1 --seeds 5` (5 / 5, fixed seed 58.0 s, 3★ target 45 s on 2 of 5 seeds) give the browser's times.

**Decide** (`decide1.md`), C.1:
- M on 3, 9, 13, 17, 23, 33 (pinned), 38;
- F on 5 and 27 (no move);
- S on 16 20 → 30, 32 40 → 50, 41 70 → 75, 49 25 → 35, 50 40 → 50;
- 45: `L` "= (sampled, no valid win: L, 2 tries — 2 L, 0 R)"; "Not valid (C.0): 17 #2 W 00:28.400 — not ×1";
- band 41–50 (S on 41, 49, 50; median r 1.21): 42 → 65, 43 → 35, 44 → 30, 46 → 55, 47 → 45, 48 → 55, "held (sampled, no valid win): 45"; difficulty list: 45 dryrun 2 tries (2 L, 0 R), not won;
- measured bots 42–48: 67.0 / 33.0 / 30.6 / 55.8 / 44.1 / 54.5 s, the same as dry run 3. No band has two sampled levels in both F and S, so REV-142's "conflicting — designer decides" line does not fire here (not exercised by this session);
- H3 holds (1 / 14); C.2 not refuted (17, 32, 38, 49 at ≥ 2★ on the first try); bands 5–6 stay closed; A3 off; tries to first clear: 23 → 2, 45 → not won, all others 1.

The HUMAN block has **11 rows** (dry run 3: 12). The one difference in the rules is 23: the RETRY seed's win (35.5 s, r 0.96) is zone M, where dry run 3's 50.4 s was zone S (30 → 35). Not a tool change.

## What changed since dry run 3

- Tools: REV-138 (log path), REV-139 (exact `bot` cell, 50 ms tolerance in decide), REV-140 (`--max-ms`), REV-142 (conflicting band), REV-147 (NOTHING RE-RUN). Each of 138, 139, 140 and 147 was exercised above and works as written; 142 was not reachable with this session.
- The tools ran on a clean checkout (dry run 3 hit another agent's uncommitted `src/ai/` edit and used a `git archive`).
- Sim / UI: REV-131 / 132 / 135 / 136 / 137 (sim, outcome-neutral, verified above), the lazy-chunk recovery of QA-49-1 / 49-2 (2ac106d, 40f2e72), `warmChallengeChunk` dropped, REV-83…130 UI fixes. No level JSON changed.
- The daily and weekly are today's; the log is 176 693 B (44 % of the 400 kB cap; dry run 3: 191 493 B); 19 usable records instead of 20 (QA-54-1).
- Timings: session 15.9 min (15.3), `playtest:log --verify` 29.8 s (26.6; 17.1 s with `--levels`, which skips measuring 15 bots), decide 12.3 s (10.9). Host load not measured.

## Verdict

The pipeline holds end to end on `a0ff839`: real-UI session → COPY LOG → `playtest:log --verify` 19/19 MATCH from `tower-clash/` and from the repo root with relative paths → `playtest:decide` exit 0 with the same proposals as dry run 3. All of REV-138 / 139 / 140 / 147 behave as filed. The two findings below hit only a `--levels` file written like §B (15 rows) and a long lost match; neither blocks a session, but a Producer who follows §D 3 with a §B-style levels file will see exit 1 twice. **Ready for the playtest day**, with those two notes in the Producer's hands.

## Findings (proposed for "## Bugs"; not filed in BACKLOG.md by this run)

- **QA-54-1** (P3, tooling owner) **`playtest:log --levels <file>` validates the level of every log row against the file's ids before `--since` and the daily / weekly exclusion, so a file with only the 15 sample levels rejects a normal session.** Repro: `npm run playtest:log -- log.txt --tester dryrun --since 2026-12-07T04:04Z --levels levels15.json --out x.csv --verify` with `levels15.json` = the 15 sample levels `{ id: { s3, s2, bot } }` → exit 1, `playtestLog: log.txt: line 3: lvl "1" is not a level id` (the warm-up row, which `--since` would have dropped; the daily on 38 would pass but the weekly on 36 would fail the same way). Cause: `parseLog(text, (id) => fromFile.has(id))` in `scripts/playtestLog.ts` runs over every row. Expected: rows that the run excludes (before `--since`, daily, weekly) are not checked against the file, or the sheet's §D 3 says the file must hold every level a log row names. Workaround used: add the extra levels to the file. Without `--levels` the check is against `src/levels`, so no failure.
- **QA-54-2** (P3, tooling owner) **`playtest:decide --levels <file>` needs the `s3` / `s2` of every level a band move reaches, though §D 3 says it measures the bot of an unsampled level itself.** Repro: `npm run -s playtest:decide -- t2.filled.csv --levels levels15.json --date 2026-12-07` (the 15-row file) → it first prints "measured level 42 bot median 67.0 s …" for 42, 43, 44, 46, 47, 48 (≈ 10 s), then exit 1: `band 41–50 moves: level 42 has no clocks`, and no markdown. With the 50-level file (`levels-all.json`) it gives exit 0. Expected: take the clocks of an id the file lacks from `src/levels/*.json` (the bot is measured from the tree anyway), or fail before measuring; and §D 3 should say that a file must list every level of a band that moves. Same root as QA-54-1: a "file written like §B" is the 15 rows.
- **QA-54-3** (P3, tooling owner) **A `#replay` record dropped for size is reported as an age cap.** Row 16 (45 try 2, a 69.8 s defeat) was `{"dropped":"size","bytes":39579}` (the 32 kB per-record cap); `playtest:log --verify` says "2 log row(s) carry no record (only the newest 20 per text do)", which is wrong for that row (21 rows, 19 records, the 20 newest would all have fit). `replay.ts --from-log --row 16` names the real reason, so the information exists. Expected: `--verify` lists "row 16: record dropped (size 39579 B > cap)" next to the count. The cap matters beyond the message: the records hold the AI's commands too, so a long defeat is the likely record to be lost (23 try 1, 64.5 s, was 25.8 kB; level 50's 88.6 s win 17.8 kB), and a long defeat on 45 / 49 / 50 is what the human playtest wants to re-run. The CSV still has the row, only the §D 3a check for it is gone.
- **Not bugs:** the daily is 1★ for the reference player today (lean 0.9 on 38, 54.65 s against `star2` 50 s; the gate passes, fixed-seed stars 0 / 0 / 1 / 0). `npm run playtest:log` cannot be run from the repo root with `npm run` (no root `package.json`; `npm --prefix tower-clash run` makes the script's cwd `tower-clash`, so a relative path then reads from there). The REV-138 check therefore used `npx tsx tower-clash/scripts/playtestLog.ts` from the root.

## Not done

- `npm run check` / `npm run e2e` were not run (out of scope for this item).
- REV-142's conflicting-band line was not reachable with this session (no band with two sampled F and two sampled S levels); it has its own unit test.
- `--verify-timeout` and a multi-text log were not exercised.
- No change to `src/`, `scripts/` or `tests/`; nothing filed in BACKLOG.md and nothing committed.


## Addendum (same day, after the fixes)

QA-54-1…3 were fixed the same day (scripts only). Correction to QA-54-2: on the old code `playtest:decide` failed immediately, before measuring any bot. Re-run on this dry run's inputs: `playtest:log` with the 15-level §B file and no workaround exits 0, 19/19 MATCH, CSV byte-identical; `playtest:decide` with the 15-level file exits 0 and proposes the same band 41–50 move and HUMAN block as with the 50-level file; `--verify` names row 16 "dropped for size: 39579 B, over the 32 kB cap". Every other output byte-identical.
