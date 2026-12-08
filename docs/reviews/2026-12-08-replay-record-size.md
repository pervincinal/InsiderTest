# QA-56 — replay record size against the Diagnostics cap (2026-12-08, Day 81)

Owner: QA Engineer. For: Game Designer (design question after the human playtest). No `src/` change, no commit. Tree `2962f35`, rules id `3:79e900d4`. Raw rows (425 matches) and scripts: `/tmp/claude-0/-home-user-InsiderTest/27ff3ffe-c8bd-51f2-b6a9-550752bc37bb/scratchpad/qa56/` (`measure.test.ts`, `an.mjs`, `log.mjs`, `rows.json`, `an.txt`).

## 1. Short answer

- **Of the playtest sheet's 15 levels, 0 of 225 matches lose their record** with human-like players (reference player wins, idle player and naive player as long matches, seeds 1–5). The largest is 24 851 B (idle player, level 50, 159 s), 76 % of the 32 768 B cap. All 50 levels with the reference player, seed 1: 0 of 50 over, max 17 089 B (level 50).
- **The 39 579 B record of dry run 4 was made by the test harness, not by a plausible human.** Dry runs 3 / 4 forced their losses with `economy.autoLose()` (`suicideCommands`, `src/debug.ts`), a bot that unlinks and re-links every player tower every 500 ms. That is 5 player commands per second (7.6 with the reference player running too), against 0.25 (naive) to 1.0 (reference) for the players the sheet models. Rebuilding dry run 4's row headlessly (level 45, defeat 48–73 s) gives 36 412 – 52 277 B for the reference player plus the bot, and 16 561 – 31 341 B for the bot alone; the dry-run row (69.8 s, 39 579 B) is inside the first range.
- **Not a bug, does not block the playtest's verify step** (section 6). A human defeat would need about 400 recorded commands in a level-45-sized match to cross 32 kB, i.e. roughly 4 player commands per second for the whole match.

## 2. How Diagnostics builds and measures the record

`src/ui/diagnostics.ts`, `diagReplayOf(play, max = DIAG_REPLAY_MAX)`:

1. `replayOf(level, state, play.replayLog, false, challengeDescriptor(...))` (`src/sim/replay.ts`): header `{v, levelId, seed, modifiers, rules, ai?}`, `commands` = a copy of the play screen's `replayLog`, `outcome {result, timeMs, hash}`.
2. `bytes = serializeReplay(replay).length` = `JSON.stringify(replay).length`. The JSON is ASCII (level and tower ids, enum strings, numbers), so characters = bytes. `bytes <= 32 * 1024` keeps the record, else the row stores `{ dropped: 'size', bytes }`.
3. The play screen logs **every** applied command: `GameLoop` `onCommand: (c, t, a) => replayLog.push({ t, c, a })`. `a` is 1 for the commands of bots (all enemy AI commands, and any player bot), undefined for a human's taps, so the human's entries are `{"t":..,"c":{...}}` and the AI's carry `,"a":1`. The AI's commands are in the record on purpose (verify replays no AI).
4. COPY LOG writes `#replay <row> ` + `JSON.stringify(rep)` per kept record (same JSON, 10–12 chars more per line), newest first, under `DIAG_SHARE_MAX = 400 * 1024` chars; older records are left out with `# replays omitted n (size)`.

Diagnostics strips nothing from the replay file: same `replayOf` / `serializeReplay`. One difference to the repo recorder: `recordHeadless` (`scripts/lib/recordReplay.ts`, used by `scripts/replay.ts --record*`) marks the player's commands `a: 1` too ("both sides are bots"), which is +6 B per player command (+264 B on average for a reference win, max +756 B) over what the browser stores. My script mirrors `recordHeadless` (same loop, same rng streams, player commands first on each AI tick) but records the player's commands without `a`, i.e. exactly what Diagnostics measures. The CLI's own `--record 45 1` gives 11 034 B for a record that Diagnostics would size at about 10.7 kB. Rows with the repo recorder's tagging are in `rows.json` (`bytesRepo`); none of the sheet's 225 human-proxy rows is over the cap either way.

Record size model (all player types, fit on the 225 sheet rows): `bytes ≈ 211 + 80 × commands` (one command entry is 77–82 B). Size follows the command count, not directly the match length.

## 3. (a) (b) Sample levels, per level, seeds 1–5 (bytes: min / median / max)

Levels of the sheet: 3, 5, 9, 13, 16, 17, 23, 27, 32, 33, 38, 41, 45, 49, 50. Results: reference 75 / 75 wins; idle player: 68 defeats, 7 no result at 180 s (level 3 ×2, level 5 ×5: the enemy never finishes it); naive player: 74 wins, 1 no result at 180 s (level 32). Over-cap count is 0 / 5 in every cell below.

| level | reference (win) | idle player | naive player |
|--|--|--|--|
| 3 | 1 258 / 1 647 / 1 721 | 535 / 775 / 778 | 973 / 1 047 / 1 047 |
| 5 | 2 074 / 2 247 / 3 036 | 868 / 870 / 878 | 1 398 / 1 400 / 1 481 |
| 9 | 2 671 / 2 992 / 3 042 | 1 186 / 1 267 / 1 275 | 1 611 / 1 844 / 2 090 |
| 13 | 3 783 / 3 866 / 4 416 | 2 106 / 2 760 / 2 942 | 1 916 / 2 874 / 2 955 |
| 16 | 4 171 / 4 333 / 6 124 | 1 737 / 1 820 / 1 823 | 2 988 / 3 147 / 3 447 |
| 17 | 4 562 / 4 939 / 5 346 | 3 117 / 3 499 / 8 096 | 3 717 / 3 898 / 4 610 |
| 23 | 5 613 / 6 581 / 9 125 | 6 393 / 7 166 / 11 159 | 5 637 / 5 811 / 6 137 |
| 27 | 7 851 / 8 277 / 10 340 | 3 467 / 3 872 / 9 351 | 4 556 / 4 763 / 6 937 |
| 32 | 6 393 / 7 926 / 10 770 | 5 100 / 6 723 / 11 402 | 5 397 / 8 594 / 8 881 |
| 33 | 5 023 / 6 729 / 7 668 | 2 806 / 2 915 / 3 904 | 3 449 / 4 161 / 4 653 |
| 38 | 5 807 / 6 774 / 9 593 | 7 962 / 14 708 / 15 448 | 5 636 / 7 117 / 8 635 |
| 41 | 6 856 / 9 601 / 14 445 | 4 555 / 5 764 / 8 274 | 6 222 / 7 267 / 8 464 |
| 45 | 7 713 / 9 696 / 10 656 | 12 282 / 15 462 / 22 275 | 6 568 / 7 185 / 7 451 |
| 49 | 9 449 / 10 937 / 12 686 | 7 194 / 13 266 / 17 424 | 9 057 / 11 133 / 13 781 |
| 50 | 6 456 / 6 534 / 17 089 | 18 997 / 20 486 / 24 851 | 9 080 / 12 260 / 13 923 |
| over 32 768 B | 0 / 75 | 0 / 75 | 0 / 75 |

Match lengths (sim seconds, min / median / max): reference 24–89 (level 41 longest of the sample: 67–82; level 50 once 89), idle 34–180 (levels 45 / 50 / 38: 92–159), naive 52–152. Times per cell are in `an.txt`.

## 4. (c) All 50 levels, reference player, seed 1

0 of 50 over the cap. Min 502 B (level 1, 9 s), median 6 325 B, mean 6 941 B, max 17 089 B (level 50, 88.6 s). Largest: 50 (17 089), 31 (15 987), 42 (15 332), 41 (14 445), 37 (13 685), 48 (12 937), 49 (12 686), 40 (12 184), 39 (11 315), 45 (10 656). Full per-level table in `an.txt`.

## 5. Size against match length, who writes the bytes

| player type | bytes / sim second (mean) | slope of bytes on time | corr. | player cmds/s | AI cmds/s | AI share of commands |
|--|--|--|--|--|--|--|
| reference (win) | 155 | 151 B/s | 0.67 | 1.04 | 0.88 | 46 % |
| idle (defeat) | 66 | 70 B/s | 0.41 | 0 | 0.83 | 100 % |
| naive | 72 | 69 B/s | 0.49 | 0.25 | 0.62 | 72 % |
| autoLose bot (dry-run harness) | 450 | 683 B/s | 0.87 | 4.94 | 1.11 | 18 % |
| reference + autoLose bot | 675 | 991 B/s | 0.91 | 7.62 | 1.63 | 18 % |

- Time alone is a weak predictor for human-like players (corr. 0.4–0.7): the AI issues about 1 command per second whatever the level (so ~70 B/s, and it is the whole record for an idle player), and the level's tower count and the enemy count move it between 0.6 and 1.7 per second. A long defeat is large only through the player's side: each extra player command per second adds about 80 B/s.
- AI commands dominate only the passive types (idle 100 %, naive 72 %); then the record is still small, because a 130 s idle match on level 45 is about 190 AI commands = 15 kB (max 22 kB over 5 seeds, 150 s).
- The autoLose bot is the one thing that makes records large: it is the re-link churn, and it is a harness. Per level the dry-run-style records (autoLose, with and without the reference player also running), min / median / max over seeds 1–5:

| level | autoLose bot | reference + autoLose bot |
|--|--|--|
| 3 | 8 525 / 9 428 / 11 915 | 9 636 / 10 425 / 11 325 |
| 5 | 8 068 / 8 535 / 10 240 | 11 711 / 11 956 / 15 626 |
| 9 | 14 286 / 15 494 / 15 645 | 24 030 / 25 798 / 26 543 |
| 13 | 19 189 / 19 190 / 19 489 | 36 574 / 37 531 / 37 978 (5/5 over) |
| 16 | 16 966 / 17 070 / 17 719 | 32 160 / 35 732 / 38 124 (4/5) |
| 17 | 17 615 / 20 898 / 29 334 | 26 845 / 40 306 / 56 451 (4/5) |
| 23 | 9 981 / 10 150 / 24 233 | 19 833 / 27 494 / 46 519 (1/5) |
| 27 | 26 655 / 31 689 / 32 328 | 28 880 / 32 912 / 35 709 (3/5) |
| 32 | 29 131 / 32 190 / 39 141 (2/5) | 45 978 / 56 222 / 67 286 (5/5) |
| 33 | 18 954 / 19 566 / 19 775 | 32 584 / 34 995 / 43 052 (4/5) |
| 38 | 20 902 / 26 632 / 53 098 (2/5) | 36 458 / 56 523 / 112 119 (5/5) |
| 41 | 21 205 / 22 688 / 24 476 | 21 263 / 23 296 / 25 935 |
| 45 | 16 561 / 23 151 / 31 341 | 36 412 / 42 499 / 52 277 (5/5) |
| 49 | 44 172 / 56 897 / 79 842 (5/5) | 76 375 / 86 546 / 117 656 (5/5) |
| 50 | 47 185 / 50 107 / 63 102 (5/5) | 93 969 / 97 177 / 103 700 (5/5) |
| over 32 768 B | 14 / 75 | 46 / 75 |

(The dry-run 3 / 4 "tester" played wins with the plain reference player and only forced the planned losses, so only those rows were large: 23 try 1 = 25.8 kB, 45 try 2 = 39.6 kB, consistent with the rows above.)

## 6. Caps that keep the sheet's matches

Quantiles in bytes (serialised record, Diagnostics' measure):

| population | n | p90 | p95 | p99 | max | kept at 32 kB | 48 kB | 64 kB | 96 kB | 128 kB |
|--|--|--|--|--|--|--|--|--|--|--|
| sheet, human-like (reference + idle + naive) | 225 | 12 553 | 15 448 | 21 371 | 24 851 | 100 % | 100 % | 100 % | 100 % | 100 % |
| reference wins only | 75 | 10 770 | 12 357 | 17 089 | 17 089 | 100 % | 100 % | 100 % | 100 % | 100 % |
| all 50 levels, reference, seed 1 | 50 | 12 937 | 15 332 | 17 089 | 17 089 | 100 % | 100 % | 100 % | 100 % | 100 % |
| harness losses (autoLose, both variants) | 150 | 60 348 | 87 692 | 112 119 | 117 656 | 60 % | 79 % | 91 % | 97 % | 100 % |

- Cap for **≥ 95 % / ≥ 99 %** of the sheet's matches: the current 32 kB already keeps 100 % (p95 15.4 kB, p99 21.4 kB, max 24.9 kB; headroom 1.3× over the worst measured record). Any cap ≥ 25 kB gives ≥ 99 %.
- Cap for the same shares of **harness-forced losses** (what dry runs record with `autoLose`): ≥ 95 % needs about 88 kB (round up: 96 kB keeps 97 %), ≥ 99 % needs about 112 kB (128 kB keeps 100 %). Reference plus bot alone: 95 % at 96 kB (71 / 75), 100 % at 128 kB.
- Is it a bug? The cap is the documented behaviour (DIAG-2: a record over `DIAG_REPLAY_MAX` is kept as `{dropped:'size', bytes}`; tests/ui/diagnosticsReplay.test.ts pins it), and the loss only happened in a harness whose command rate no sheet player has. The playtest-day verify step is not blocked: `playtest:log --verify` now names a dropped row ("dropped for size: N B, over the 32 kB cap", QA-54-3, fixed 2026-12-07), the CSV row (time, stars, result) does not depend on the record, and the decision script reads the CSV. What is lost for such a row is only the replay check of that one row. **Verdict: not a bug, no blocker; recommend no `src/` change before the human playtest.** The risk that remains is a very busy human defeat: the human must put about 300+ commands into a 70 s level-45 match (on top of about 100 AI commands) to cross 32 kB. The reference player does about 1 command per second and wins level 45 in 51 s with 135 commands (11 kB); no sheet-like player is within 1.3× of the cap. The sheet's worst real risk is a 150+ s defeat on 38 / 45 / 49 / 50 by an idle-ish tester (22–25 kB today), and a tester who spams re-links the whole time.

## 7. Effect on COPY LOG (the sheet expects about 20 records, 400 kB)

Estimate for a sheet session: the 15 levels (median record per level) plus 5 retries (levels 45, 49, 50, 38, 23), plus about 3 kB of CSV rows and header:

| tester modelled as | 15 levels | + 5 retries | COPY LOG, about |
|--|--|--|--|
| reference-like (wins, bot-like pace) | 93 kB | 41 kB | 137 kB |
| naive first-timer | 83 kB | 44 kB | 130 kB |
| idle-like retries (long defeats) | 101 kB | 71 kB | 175 kB |
| (harness: autoLose losses, for comparison) | 364 kB | 167 kB | 531 kB (over 400 kB) |

- A real session is expected at 130–175 kB, 33–44 % of `DIAG_SHARE_MAX`; the dry runs' 191 kB / 177 kB are the same range (they hold a few harness defeats). A human with more commands than the models would still be far below 400 kB: 20 records at the cap 32 kB would be 640 kB worst case, so the text cap, not the per-record cap, would be what drops records (oldest first).
- **Raising `DIAG_REPLAY_MAX`** (the question): the COPY LOG text stays bounded by `DIAG_SHARE_MAX` (`diagShare` leaves the oldest `#replay` lines out), so the text can never exceed 400 kB; the cost is that big records push older ones out. At 64 kB, a session of 20 records from harness losses (about 42 kB each) would carry only about 9 of them (400 / 42); at 32 kB the same session loses about 40 % to the per-record cap instead. localStorage: worst case grows from 20 × 32 kB = 640 kB to 20 × 64 kB = 1.3 MB (20 × 128 kB = 2.6 MB), under `DIAG_KEY`; a refused write already drops the oldest records one by one (QA-39-2), but typical browser quota is about 5 MB shared with the save, so 128 kB per record is the largest I would not recommend without a quota test.
- **Clipboard / e-mail path.** The sheet (EN §D and the AZ text) says: send the whole text "as a file or e-mail"; "do not paste it into a chat: it can be up to 400 kB"; text up to 400 kB, newest 20 matches each ≤ 32 kB. The assumption is the 400 kB figure and the sheet's per-record bound of 32 kB. A larger cap keeps that assumption true as long as `DIAG_SHARE_MAX` stays at 400 kB (the text is bounded by it, not by the record cap); the sheet's "each ≤ 32 kB" sentence would need to change with the cap. The clipboard write itself (`navigator.clipboard.writeText`, plain string) has no size limit I know of at 400 kB; the dry runs copied 177–191 kB without a problem. I did not test beyond that, and a 400 kB e-mail body is a risk only for mail clients that wrap or truncate long lines (each `#replay` line is one line of up to 32 kB today, up to the cap after a change); a file attachment is not.

## 8. Design question for after the playtest

(For the Game Designer; no change before the human playtest.) Should a long defeat's record be kept at all costs, or is "the CSV row is the data, the record is a check" enough? Options if the playtest shows dropped rows:

1. Leave `DIAG_REPLAY_MAX` at 32 kB (sheet-like players: 0 / 225 dropped; the cost of a drop is one unverified row, now named in `--verify`).
2. Raise to 64 kB (keeps 99 % of harness-forced losses, the dry-run 4 row included; worst case COPY LOG unchanged at 400 kB; localStorage worst case 1.3 MB; the sheet's "each ≤ 32 kB" text changes).
3. Keep the cap but store the over-cap record compactly (omit the `a` flag on AI entries and the `owner` field for the player; or store `t` as a delta): the entry is 80 B, about 30 % could go, with no cap change. Needs a replay-format change (SIM-R1 is v1; verify must read both), so it is a bigger change than 2.
4. Change the dry-run harness, not the game: record dry runs' forced defeats with a slower loser (hold, do not churn), so that the dry run models a human defeat. This costs nothing in `src/`, and my recommendation if the playtest itself shows no drops.

My recommendation: 1 for the playtest; after it, if any real row shows `dropped`, take 2 (one constant, one sentence in the sheet); do 3 only if real records approach 64 kB.

## 9. Method notes and limits

- Headless, the repo's own loop (`recordHeadless`: `createState`, `newReplay`, `isAiTick`, `rngsFor`, `runAiTick`, `recordInto`, `applyCommand`, `step`), 180 s of sim time at most, 275 + 150 matches: 15 levels × 5 seeds × {reference, idle, naive} + 50 reference seed-1 + 15 × 5 × {autoLose bot, reference + autoLose bot}. The autoLose runs go through vitest with `tests/setup.ts` because `src/debug.ts` touches the DOM at import.
- The size of each record is `JSON.stringify(replay).length` with the player's commands unmarked, as Diagnostics does; the CLI (`scripts/replay.ts --record`) gives up to 756 B more on a reference win.
- Not measured: a real human's command rate (the playtest itself will show it: the `#replay` lines of its log), daily / weekly records (a `challenge` descriptor adds about 50 B), the Continue rewind entries (about 60 B each), ×2 speed (more sim time per real second, same command count per sim second).
- The naive and idle players are the sheet's loss and long-match proxies; the reference player is the sheet's win proxy. A human who loses level 45 probably looks like the naive row (7 kB, 75 s) or the idle row (15 kB, 130 s), not the autoLose rows.
