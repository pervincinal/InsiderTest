# Post-playtest decision pack (PT-PACK, 2026-12-23)

Owner: Game Designer. For: the decision session on the day the stakeholder's build-27 playtest log arrives (AUD-Q1 / AUD-A2). Docs only. Nothing in `tower-clash/` and no patch was changed. Patches were checked with `git apply --check` only (§5).

Tree: HEAD `4e7101e` (clean). Since the patches were made, `src/ai` and `src/sim` have not changed except for the outcome-neutral REV-80 / 82 (AI, `73e7250`) and REV-131 / 132 / 135 / 136 / 137 (sim, `3872c15`), and neither did the level JSON. The measured numbers in the two review notes therefore still describe today's tree.

Sources: `docs/BACKLOG.md` (lines 23, 40, 43, 208, 267, 278–280, 307, 538), [`2026-11-05-human-playtest-sheet.md`](2026-11-05-human-playtest-sheet.md) (§B–§D), [`2026-12-07-playtest-dry-run-4.md`](2026-12-07-playtest-dry-run-4.md), [`2026-11-28-ai-review-measurement.md`](2026-11-28-ai-review-measurement.md), [`2026-12-05-rev0s-sim-measurement.md`](2026-12-05-rev0s-sim-measurement.md), [`2026-12-08-replay-record-size.md`](2026-12-08-replay-record-size.md), [`2026-11-05-ai-engagement.md`](2026-11-05-ai-engagement.md), [`2026-11-03-difficulty-and-stars.md`](2026-11-03-difficulty-and-stars.md), the patch headers under `patches/`, and `src/ui/diagnostics.ts`, `src/sim/replay.ts` and `scripts/lib/reclockPins.ts` for what the log and the tools actually record.

---

## 0. What the playtest can and cannot tell us

| Source | Exact fields / lines | Used by |
|---|---|---|
| COPY LOG CSV row (`src/ui/diagnostics.ts` `DIAG_COLUMNS`) | `v, t, build, lvl, mode, attempt, outcome (won / lost / retreat / skip), timeMs, stars, first, continued, boosters, textScale, speed, had` | B4, B5, C.3, A12, validity (C.0) |
| COPY LOG `#replay N {…}` lines | the match record (seed, modifiers, **every side's commands, AI included**), or `{"dropped":"size","bytes":N}` over 32 kB | QA-56-1; sim-patch probe (§3 step 3) |
| `npm run playtest:log -- <log> --tester <name> --since <UTC> --out <csv> --verify` | `N/N MATCH`, `row N: NO RECORD — dropped for size: … B, over the 32 kB cap`, `NOTHING RE-RUN`, `TIMEOUT`, `WARNING build … is below build 27` | intake, QA-56-1 |
| `npm run -s playtest:decide -- <csv> --date <d>` | C.1 table (Zone F / M / S / `L` / `X`, New `star3`), band lines (incl. `conflicting — designer decides`), `Not valid (C.0)`, `Difficulty list`, `H3: …`, C.2 table + `First-win 2★ share on the GD-12 floored levels` + `Human half: …`, C.3 per-tester table + `Bands 5–6: …` + `LV-1.0.1a levers: …`, C.4 `SWITCH ON / stays off`, C.5, HUMAN JSON block; every line tagged `DECISION` (N ≥ 3) or `PROVISIONAL` | B4, B5, A3, C.3, C.5 |
| Sheet §4 per-level line (hand) | `before`, tries `W/L/R · mm:ss · ★`, **"Did you understand what the enemy was doing?"** `yes / partly / no`, on 17 / 33 / 49 **"Which colour came for you first?"** (CSV `named`, recording-coded `log`), the one free line | A3 (H2), A4–A6, A12, REV-115 |
| Sheet §5 (hand / voice) | Q1 "a moment you wanted to stop?", Q2 "the other colours, what were they doing?", Q3 "could you get better, or was it luck?" (CSV `iv` on the level-50 row = C.3 (iv)) | C.3, A3, A4–A6 |

Five facts shape every row below:

1. **The protocol forbids boosters, CONTINUE and SKIP** (sheet §1 item 7). On a valid session `boosters` = 0 and `continued` = false on every row, so **the log carries no Freeze or Continue data at all**. REV-78, REV-133 and REV-115 cannot be measured by this playtest. Any row with `boosters > 0` or `continued = true` is off-protocol and shows up under `Not valid (C.0)`. Read it as an anecdote, not as data.
2. **At N = 1** (the stakeholder alone, the default) every `playtest:decide` line is `PROVISIONAL`. No clock moves without the stakeholder's own sign-off on that row (sheet §C.0).
3. **A replay re-applies the recorded commands of every side** (`runReplay`: `applyCommand` over the record; no AI is re-run). An AI patch can never turn a playtest `#replay` into a mismatch. A sim patch can, and **`rulesId()` hashes only `C`**, so a sim behaviour patch keeps the rules id. An old record then fails on `hash` / `time` / `outcome`, never on rules. Hence: verify every record **before** any sim patch lands, and use the records as a probe on a scratch copy (§3 step 3).
4. **Star clocks are not in the sim state** (`star3` / `star2` live only in `LevelDef`). A B4 / B5 clock write does not touch replay hashes. It changes the level JSON, `levels:manifest` and the weekly 3★ target on 33–50.
5. **The human played against the build-27 enemy.** H (the human's time) is only comparable with B (the bot median) measured on that same tree. Run `playtest:log` / `playtest:decide` on the untouched build tree, and land any AI patch only after the clocks have been decided (§3 step 5).

---

## 1. Summary: 19 items

| # | Item | Owner (decides → implements) | Playtest can decide it? | Default with no signal | Patch applies on HEAD |
|---|---|---|---|---|---|
| 1 | REV-75 | GD → ai-engineer | no (correctness) | **adopt** | alone: yes |
| 2 | REV-76 | GD → ai-engineer | no (correctness; moves clocks) | **adopt** | needs 75 |
| 3 | REV-77 | GD → ai-engineer | no | **adopt** | needs 75 + 81 + 76 |
| 4 | REV-78 | GD → ai-engineer | no (protocol has no Freeze) | **adopt** | alone: yes |
| 5 | REV-79 | GD → ai-engineer | indirectly (C.3 / C.4) | **hold** (with AUD-A12) | alone: yes |
| 6 | REV-81 | GD → ai-engineer | no | **adopt** (77 needs it) | alone: yes |
| 7 | REV-134 | GD → gameplay | yes, by replay probe | **adopt** | alone: yes |
| 8 | REV-133 | GD → gameplay | no (no Freeze in protocol) | **adopt** (capped variant) | needs 134 |
| 9 | REV-135-validate | GD → level-designer | no | **do not apply**; `levels:check` rule instead | alone: yes |
| 10 | REV-115 | GD → frontend | words only | **(a) defer** | no patch |
| 11 | QA-56-1 | GD / QA → qa-engineer | yes (`--verify` output) | **option 4** (harness only, cap stays 32 kB) | no patch |
| 12 | AUD-A12 | GD → ai-engineer | weakly (38 row) | **stays open P2**, scheduled with REV-79 | no patch |
| 13 | AUD-B4 / A13 (`star3`) | GD + level-designer | yes (C.1) | **no clock moves** without sign-off | no patch |
| 14 | AUD-B5 (2★ floor past 16) | GD + level-designer | yes (C.2), can refute only at N ≥ 3 | **adopt** (stakeholder default) | no patch |
| 15 | AUD-A3 engagement flag (C.4) | GD → ai-engineer + level-designer | yes at N ≥ 3 | **off** | no patch |
| 16 | Bands 5–6 re-open (C.3; AUD-A7 / A8, AUD-B18 memo §4.3) | GD → level-designer | yes at N ≥ 3 | **closed** | no patch |
| 17 | AUD-A4 / A5 / A6 (feeding, churn, opportunist victim) | GD → ai-engineer | weakly (words) | **untouched in 1.0** | no patch |
| 18 | AI-D1-1 rule LEAN-X | Producer → GD; gameplay implements | no (sheet is campaign only) | **accept, no change** | no patch |
| 19 | C.5 side outputs + difficulty list (H3, AUD-B19 rung, LV-12 procedure, LV-1.0.1a levers) | GD, level-designer | yes | **record only** | — |

GD = Game Designer. Items 1–6 are the backlog's "REV-75 … REV-79, REV-81" line. Items 15–17 are the explicitly playtest-gated part of the "AUD P2 / P3" line (the audit summary's "after the human playtest: … the AI engagement changes (A3 – A6, A9)"; A9 is done).

---

## 2. Per item

Every block has the same fields. Validation always starts with a baseline taken **the same day on the same tree before applying**, because the daily / weekly windows move with the date. Outside the gates the baseline is the 300-run dump of the AI note §7 (`dump.mts`, with `FREEZE_AT=15000,45000` and `ENEMY_FREEZE_AT=15000,45000` probes per the sim note §6). The gate set is the six commands of the AI note §2 (from `tower-clash/`: `npm run playtest -- --seeds 3`, `--naive --seeds 5 --gate 1-16 --tie both`, `--tier-gate --seeds 5`, `--daily <today> --days 90 --seeds 3`, `--weekly <Monday> --weeks 26 --seeds 5`, `--twist {plain,lean,fastFeet,thinWalls,reinforced} --seeds 5`). "REV-28 protocol" means: in the tree only when the dump is hash-identical and every gate table is identical; otherwise it is an accepted, measured behaviour change with its numbers in the commit and the release notes.

### 2.1 REV-75: walking landing credited to the wrong owner on exact ties

- **Owner:** game designer decides → ai-engineer applies.
- **For the player:** on a symmetric map, when two rivals' columns land on one tower at the same instant, the enemy now knows which side takes it. Practically invisible.
- **Files:** `patches/2026-11-28-rev0l-REV-75.patch` → `src/ai/common.ts` (`WalkingLanding` with `owner` / `id`), `tests/ai/rev75.test.ts` (3 tests).
- **Adopt / reject from the playtest:** nothing in the log can refute it. It is a model correctness fix.
- **Default:** adopt.
- **Depends:** none. It is the prerequisite of 76 (textual and type) and of 77.
- **Validate:** `npm run check` (+3 tests). Isolated dump: **1 hash diff** (lvl 42 seed 3 idle, hash only, 0 flips, 0 win-time). Gate tables otherwise identical.

### 2.2 REV-76: one opposing walker erased a whole column in the threat model

- **Owner:** GD → ai-engineer.
- **For the player:** enemies (and the reference bot) stop believing that one unit sent back cancels a whole incoming column. They reinforce and shield more and pour fewer units into lanes that are already lost. No level flips, but match lengths shift on 17–50.
- **Files:** `…-REV-76.patch` → `src/ai/common.ts`, `tests/ai/rev76.test.ts` (2).
- **Adopt / reject:** not refutable by the log. Its effect on the clocks is the real question. With 75: **68 hash diffs, 0 flips, 25 of 150 reference win times move −19.1 … +14.4 s** (10 faster / 15 slower).
- **Default:** adopt, landed **after** the B4 / B5 clocks are decided and **before** the single clock write (§3 step 7).
- **Depends:** 75 (does **not** apply alone on HEAD; see §5).
- **Validate:** check; gate set (expect `--seeds 3` rows to move); `npx tsx scripts/reclock.ts --seeds 20` dry run to list `CHANGED` levels; the B4 cross-check of §3 step 5.

### 2.3 REV-77: a reverse link swept walkers it could never meet

- **Owner:** GD → ai-engineer.
- **For the player:** a freshly raised enemy shield no longer "erases" an attack that lands before the shield's first unit leaves. The bot and enemies commit to a few captures they used to read as hopeless.
- **Files:** `…-REV-77.patch` → `src/ai/common.ts` (`emitPhaseMs`, the consumption loop), `tests/ai/rev77.test.ts` (4).
- **Adopt / reject:** not refutable by the log. Own footprint over 75 + 81 + 76: +9 hash diffs and +3 win-time changes (77 diffs / 28 win-time cumulative).
- **Default:** adopt with 76.
- **Depends:** 75, 81, 76. **Textual:** its context contains REV-81's `surplusW` lines, so the backlog default "75 + 76 + 77 + 78 without 81" does not apply (verified, §5). Rejecting 81 means the ai-engineer must rebase 77.
- **Validate:** as 76.

### 2.4 REV-78: the player's Freeze made enemies tear down every attack stream

- **Owner:** GD → ai-engineer.
- **For the player:** after **Freeze** (40 gold) or a **Continue** (its free 5 s Freeze), enemy attack streams pause for 5 s and resume. Today the enemy drops its whole plan and loses 6–8 s re-planning. Freeze and Continue become slightly weaker, exactly as GDD §2.6 words it ("stops generating **and streaming** for 5 s").
- **Files:** `…-REV-78.patch` → `src/ai/tactics.ts` (`maintain` skips attack-stream judgements while `isFrozen`), `tests/ai/rev78.test.ts` (2).
- **What the playtest must show:** the protocol cannot show it (fact 1). The review's own input ("how often Freeze is used") is not in this log. **Hold** only if the stakeholder's words (§4 one line, §5 Q1 / Q3) say a level was beatable only with Freeze / Continue, or an off-protocol row with `boosters > 0` / `continued = true` won one of the levels 78 slows by > 5 s (5, 31, 36, 37, 39, 41, 42, 43, 45).
- **Default:** adopt. It is the GDD rule, and today's Freeze is stronger than designed.
- **Depends:** applies alone. Last in the AI series.
- **Validate:** plain dump **0 hash diffs** and all gate tables identical (no bot casts a booster). The Freeze probe must reproduce **119 hash diffs, 0 flips, 80 win-time changes (−19.4 … +12.5 s)**. Release-note line: "Freeze now pauses enemy streams instead of cancelling them". Booster prices unchanged.

### 2.5 REV-79: `siegeOf` ignored `exclude` for "linked"

- **Owner:** GD → ai-engineer.
- **For the player:** enemies judge more correctly whether a tower would fall if they stopped streaming. As a result they give up more attacks and break for upgrades less, so **they become less decisive**. Idle player lost → still playing at 180 s on 37 s3, 38 s3, 39 s2, 47 s3. 161 hash diffs, 66 win times −27.1 … +16.4 s.
- **Files:** `…-REV-79.patch` → `src/ai/common.ts`, `tests/ai/rev79.test.ts` (2). It **breaks 2 tests in `tests/ai/standoffRelease.test.ts`** that pin AUD-A11 / A12 behaviour; the patch does not update them.
- **Adopt if:** C.3 says `Bands 5–6: RE-OPEN` or C.4 says `SWITCH ON` (both N ≥ 3), so that the engagement work happens anyway and 79 rides with A3 / A12 as the AI note §3.5 asks.
- **Reject (hold) if:** `Bands 5–6: …` is not re-open and the "enemy understood" answers on 38 / 41 / 45 / 49 / 50 are mostly `yes`. 79 would then make enemies less engaged against a human who already reads them.
- **Default:** hold for the 1.0.1 AI engagement pass with AUD-A12.
- **Depends:** applies alone and also last on top of 75 / 81 / 76 / 77 / 78 (verified). Re-measure the two standoffRelease expectations with it.
- **Validate:** check (after the 2 tests are re-measured); dump 161 diffs / 4 flips; then AUD-A12's acceptance (item 12).

### 2.6 REV-81: mine burn time from the raw weight instead of the clash surplus

- **Owner:** GD → ai-engineer.
- **For the player:** on mined lanes with a stream coming back (17, 20, 35, 45) the AI stops committing to captures that land up to 6 s late.
- **Files:** `…-REV-81.patch` → `src/ai/common.ts`, `tests/ai/rev81.test.ts` (3).
- **Adopt / reject:** not refutable by the log. 17 and 45 are sampled, but the human's time on them is against today's enemy. Gate effect alone: naive lvl 45 median 75.3 → 75.9 s, weekly 2027-02-08 lvl 35 (lean) fixed seed 38.4 → 36.4 s, lean twist ticks 217 264 → 217 296 (all green).
- **Default:** adopt. **Designer ruling proposed here:** it is a model improvement, and 77 depends on it textually.
- **Depends:** applies alone. Third in the series.
- **Validate:** check; the three moved tables above reproduce; dump 0 hash diffs alone.

### 2.7 REV-134: relay round-robin into a target that filled this tick

- **Owner:** GD → gameplay-engineer.
- **For the player:** when a full own tower passes soldiers on (supply line) and one of its targets filled earlier in the same tick, the soldiers go to the next target that takes them instead of being capped away. A few units saved, only when the player reinforces a nearly full own tower through a relaying one.
- **Files:** `…-REV-134.patch` → `src/sim/step.ts` `relay()`, `tests/sim/rev134.test.ts` (4; no existing test changes).
- **What the playtest must show (probe):** on a **scratch copy** (`git archive HEAD`), apply 134 and run `npx tsx scripts/replay.ts --from-log <log> --row N` for every row. The count of rows that stop printing MATCH is the number of human matches that reached the case.
  - 0 → neutral for this human: adopt.
  - ≥ 1 → read those rows, then adopt anyway, because the fix only keeps units the player sent. Put the count in the commit.
- **Default:** adopt.
- **Depends:** none. It must land **before** 133.
- **Validate:** check; dump byte-identical, gate tables identical, both fixtures MATCH (`replay-l15-s1.json` 9fd848c2, `replay-daily-2026-11-11.json` d4fef9af), `rulesId()` unchanged. GDD §2.0b rule 13 (a) gains "…the next of T's links **whose target takes the unit**" (GD edits on adoption).

### 2.8 REV-133: a frozen owner's full tower kept relaying

- **Owner:** GD → gameplay-engineer.
- **For the player:** during the player's Freeze, an enemy supply line through a full enemy tower also stops. Today it keeps passing arrivals. An enemy unit that lands on its frozen full relay is absorbed at the cap (lost), as at any full tower that does not stream onward.
- **Files:** `…-REV-133.patch` → `src/sim/step.ts`, `tests/sim/relay.test.ts` (four set-ups rewritten), `tests/sim/rev133.test.ts` (4).
- **What the playtest must show:** nothing it can record (fact 1; only the player casts Freeze, and the protocol has none). The same replay probe as 134, on a copy with 134 + 133, will show 0 mismatches on a valid session. The decision is a design reading.
- **Default:** adopt the patch as written. **Designer reading proposed here:** a frozen tower "stops streaming" (GDD §2.6), and a full tower that does not stream onward caps its arrivals (rule 13). The capped behaviour therefore uses only existing vocabulary. The "hold the unit until the freeze lifts" variant the sim note mentions would be a new mechanic, a queued unit not in the GDD, and is not proposed. "Units already on a lane keep walking" stays true: they walk, they just do not pass through a frozen relay.
- **Depends:** **needs 134 applied first** (its context carries 134's doc lines; see §5).
- **Validate:** check (`tests/sim` 412 passed per the note); plain dump 0 diffs; player-Freeze probes 0; enemy-Freeze ×2 probe **1 hash diff** (lvl 47 s1 ref, clash 90 → 92, still won 70.3 s). GDD §2.0b rule 13 sentence: "while T's owner is frozen T relays nothing; an arrival at a full T is absorbed at the cap".

### 2.9 REV-135-validate: `createState` throws for a tower above capacity

- **Owner:** GD → level-designer (authoring rule).
- **For the player:** nothing (0 of 460 shipped towers is at or above capacity). The narrow fix is already in the tree (`3872c15`).
- **Files:** `…-REV-135-validate.patch` → `src/sim/create.ts`, `tests/sim/rev135validate.test.ts`. It breaks **53 tests** whose fixtures author over-capacity towers on purpose.
- **Adopt / reject:** the playtest is irrelevant to it.
- **Default:** do **not** apply. The level-designer adds the authoring rule to `scripts/lib/validateLevel.ts` (`npm run levels:check`), which has no capacity rule today. The patch stays parked until the 47 existing fixtures are migrated (after 1.0).
- **Depends:** applies alone and after 134 / 133.
- **Validate (rule):** `npm run levels:check` → 50 valid. No hash changes.

### 2.10 REV-115: achievements granted at a DEFEAT before the continue window

- **Owner:** GD → frontend-engineer.
- **For the player:** after a defeat, `first_fortress` / `first_l3` / `first_tank` / `first_triple_stream` (5 crystals each, once per save, so at most 20 crystals) earned in the 20 s that a Continue would rewind are granted only once the continue offer is declined or unavailable (RETRY, MENU, offer expired). Today they are paid at the DEFEAT card.
- **Files:** `src/ui/play.ts` `finish()` (`evaluateAchievements(this.app.save, this.match)` at ≈ line 811), the result flow (`src/ui/result.ts`, `ResultToast`). No patch exists.
- **What the playtest must show:** the log has no achievement column and the protocol forbids CONTINUE, so there is no data. Only words count. If the stakeholder's one line mentions an achievement toast on a DEFEAT card and liked it, take option (b): accept the leak and do nothing.
- **Default:** (a), defer.
- **Depends:** none (UI only, independent of every other item).
- **Validate:** `npm run check`; e2e chromium (`economy.spec.ts` "defeat → CONTINUE … rewinds" and the result-toast tests); `node scripts/checkBundle.mjs` (eager 81.6 of 82 kB). No sim hash change and no playtest gate needed.

### 2.11 QA-56-1: dry-run harness vs the 32 kB replay cap

- **Owner:** GD (cap) / QA → qa-engineer.
- **For the player:** nothing (tooling, or one Diagnostics constant).
- **Files:** option 2 = `DIAG_REPLAY_MAX` in `src/ui/diagnostics.ts` 32 → 64 kB plus the sheet's "each ≤ 32 kB" text. Option 4 = the dry-run harness's forced loser (QA scratch / `src/debug.ts` `suicideCommands` is the churn bot), no game code.
- **What the playtest must show:** in the `playtest:log --verify` output, any line `row N: NO RECORD — dropped for size: … B, over the 32 kB cap` on a **real** row, or a `#replay N {"dropped":"size",…}` line. Also note the human record sizes (≈ 211 + 80 × commands bytes). They give the first real human command rate.
  - ≥ 1 dropped real row → option 2.
  - Real records near 64 kB → option 3 (replay-format change, later).
  - None → option 4.
- **Default:** option 4. The cap stays at 32 kB.
- **Depends:** decided at intake (§3 step 1).
- **Validate (option 2):** check (`tests/ui/diagnosticsReplay.test.ts`), e2e diagnostics; no sim hash change.

### 2.12 AUD-A12: idle player not eliminated on 28 / 38 / 39 / 42

- **Owner:** GD → ai-engineer (no patch yet: a two-lane joint attack after N s barred, or a plan horizon that grows with the match clock).
- **For the player:** a very passive player on those four levels is eventually beaten (≤ 150 s) instead of the match idling to 180 s.
- **What the playtest must show:** only 38 is sampled, and a human is rarely idle, so expect no signal. Adopt-now signals: on the 38 row an `outcome` of `retreat` (R, the stalemate card's RETREAT), a won `timeMs` > 120 s, or a one-line like "nothing was happening". Also C.3 re-opening or C.4 switching on, since that is the same engagement work.
- **Default:** stays open P2, scheduled with REV-79. 79 makes it worse: 4 idle runs lost → playing on 37 / 38 / 39 / 47.
- **Validate (its acceptance):** idle player eliminated ≤ 150 s on 28 / 38 / 39 / 42 on 10 / 10 seeds; reference 1000 / 1000; naive 1–16, tier gate and twists 0 failed; no level's reference median moves > 5 %.

### 2.13 AUD-B4 / A13: `star3` from human timings

- **Owner:** GD + level-designer (JSON and pins).
- **For the player:** the 3★ clock moves on the sampled levels and possibly on unsampled levels of the same band. Zone F (human > 15 % faster than the bot) tightens to `round5(1.1 × H)`. Zone S (> 10 % slower) loosens to `round5(B)`, i.e. "3★ = beat the bot". Zone M is unchanged.
- **Files:** `tower-clash/src/levels/NNN-*.json` `star3`; `scripts/lib/reclockPins.ts` `HUMAN` (one entry per signed row: `star3`, `source: 'sheet <date>'`, `note: 'zone S, H … / B …, r …'`); `tests/scripts/reclock.test.ts` pins `HUMAN` as empty and must be updated deliberately; `levels:manifest`.
- **What the playtest must show:** `playtest:decide` C.1 table rows (Zone, New `star3`), the band lines, the HUMAN JSON block.
  - At N ≥ 3: act on the `DECISION` rows.
  - At N = 1: act only on rows the stakeholder signs off **by number in their own message**.
  - Not moved: `L` / `X` rows (they go to the difficulty list), levels 1 and 33 (`KEEP`), and any band printed as `conflicting — designer decides` (I decide that band in the session from the two groups listed).
- **Default:** no clock moves.
- **Depends:** same release as B5 ("the ladder changes once"), never mid-week. Write after the AI patches (§3 step 7). **Proposed rule for the session:** a signed pin on a level whose reference median moves > 5 % under the adopted AI series is held, because H was measured against the old enemy (same 5 % bar as AUD-A12).
- **Validate (sheet §D.5):**
  - `npx tsx scripts/reclock.ts --seeds 20` dry run: only the boundary step may move.
  - `npm run levels:manifest`, `npm run check`, `npm run playtest -- --seeds 20`, and the weekly gate `--weekly <Monday> --weeks 26 --seeds 5` (`star3` is the weekly 3★ target on 33–50).
  - Docs: GDD §3 star-clock bullet and items 8 / 10; How to Play and store text if zone S; `TESTFLIGHT_TEST_PLAN.md` §0 item 10 clock list; `RELEASE_NOTES.md`; ECONOMY 3★-gated rows.
  - Replay hashes unchanged (fact 4).

### 2.14 AUD-B5: the 2★ card-reader floor past 16 (GD-12)

- **Owner:** GD + level-designer.
- **For the player:** past level 16 the 2★ clock gets longer, by +5 … +30 s, on the levels where it is below the card-reader floor. The backlog's current list is 15 levels: 17, 18, 19, 21, 23, 24, 25, 28, 29, 34, 35, 38, 43, 44, 49. The sheet §B.2's "32 → 90" predates that list. On decision day `reclock.ts --gd12` is authoritative.
- **Files:** level JSON `star2` via `reclock.ts --write --gd12-apply`; `levels:manifest`.
- **What the playtest must show:** `playtest:decide` C.2.
  - `Human half: REFUTED` (only possible at N ≥ 3: ≥ 2 testers first-try ≥ 2★ on ≥ 4 of 17 / 23 / 32 / 38 / 49) → hold the floor for the GD-12 telemetry trigger.
  - `not refuted` → adopt.
  - `First-win 2★ share on the GD-12 floored levels` < 30 % → the trigger fires and confirms the floor.
  - The economy half already passed (ECONOMY §6.4, 2026-11-06: day-15 +6.2 %, day-30 +1.7 %).
- **Default:** adopt (stakeholder default; at N = 1 the human half cannot refute).
- **Depends:** a human-pinned `star2` blocks the floor on that level. Same release as B4, one write, on a release day (the daily scores re-map).
- **Validate:**
  - `npx tsx scripts/reclock.ts --seeds 20 --gd12` (report), then `--write --gd12-apply` (together with the B4 pins, one write).
  - `levels:manifest`, check, `npm run playtest -- --seeds 20`, the naive gate, daily `--days 90`, weekly `--weeks 26`.
  - GDD GD-12 status line, TF plan, release notes.

### 2.15 AUD-A3: enemy "opponent awareness" (C.4)

- **Owner:** GD → ai-engineer + level-designer.
- **For the player:** on the levels that set it (49 / 50 first), enemies aim at the player earlier instead of fighting each other.
- **Files:** per level `ai: { opponentAwareness: true, frontBiasS? }` in the level JSON (LV-13 plumbing; no level sets it today). `tests/ai/levelAi.test.ts`'s "no shipped level sets `ai`" hygiene test changes on purpose.
- **What the playtest must show:** C.4 `SWITCH ON` (N ≥ 3 and C.3 re-opens, or H2 fails for ≥ 2 of 3: ≤ 1 of the three `named` colours on 17 / 33 / 49 matches the recording-coded `log` column).
- **Default:** off. At N = 1 it is a hypothesis. It also stays off if the AI memo's own acceptance (reference ≥ 95 % on 17–50) fails.
- **Depends:** with REV-79 / AUD-A12 / A4–A6. Before any 49 / 50 re-layout (C.3).
- **Validate:** the AI memo §2 table re-measured; `reclock.ts --seeds 20` (with the option globally the clocks of 15, 16, 18, 39, 40, 47 and 50 would move; per level only the flagged levels); gate set; GDD §3 band table.

### 2.16 Bands 5–6 re-open (C.3; AUD-A7 / A8, AUD-B18 memo §4.3)

- **Owner:** GD → level-designer (AI first).
- **For the player:** 33–50 become a real exam for a first-timer (today the final band is the easiest for a no-decision player).
- **What the playtest must show:** the C.3 per-tester table and `Bands 5–6: RE-OPEN`. That needs N ≥ 3 and, for ≥ 2 of 3 testers, (i) a first-try win on each of 45 / 49 / 50 **and** ≥ 2 tries on one of 23 / 27 / 32, plus one of (ii) 49 or 50 first won at ≥ 2★ or faster than the same tester's 33, (iii) H2 fails on 49, or (iv) the `iv` column ("easy" / "nothing happened" / "luck"). The verdict is "do not re-open" when ≥ 2 testers needed ≥ 2 tries on any of 45–50. The line `LV-1.0.1a levers: …` (32 not won within 3, 41 not won within 2, ≥ 2 testers) is a level-designer finding; nothing is reverted.
- **Default:** closed.
- **Depends:** the order of work is A3 first (2.15); a re-layout of 49 / 50 only if A3 leaves the naive line ≥ 19 / 20 there.
- **Validate:** as 2.15, plus level-authoring checks for any re-layout.

### 2.17 AUD-A4 / A5 / A6: enemies feed each other, ribbon churn, opportunist as victim

- **Owner:** GD → ai-engineer.
- **For the player:** fewer enemy-vs-enemy ping-pong flips and ribbons that vanish within 5 s (more readable intent), and the opportunist no longer dies first to its rivals.
- **What the playtest must show:** words. `no` / `partly` in "Did you understand what the enemy was doing?" on 38 / 41 / 45 / 49 / 50, §5 Q2 answers about the other colours, and the coded recordings of 33 / 49 (a king's colour vanishing early).
- **Default:** untouched in 1.0. The AI memo's recommendation (c) (`2026-11-05-ai-engagement.md`, closing section) makes them "the next lever once an opponent exists", so they follow 2.15.
- **Depends:** after A3.
- **Validate:** their own audit metrics (ribbons ended < 5 s per minute, re-flip within 5 s %, opportunist eliminated by a rival) plus the gate set.

### 2.18 AI-D1-1: rule LEAN-X (no Lean twist on levels 23 / 41 in challenges)

- **Owner:** Producer decides (with GD) → gameplay-engineer implements in `src/daily/challenge.ts`, QA pins it, ai-engineer re-measures.
- **For the player:** a daily that would pair Lean rations with level 23 or 41 plays another twist that day (`FNV(dayKey + "#twist3")`). The weekly draws from the three non-Lean twists. Level and seed never move.
- **What the playtest must show:** nothing. `playtest:log` excludes `mode` daily / weekly ("the sheet's sample is campaign only"). Only the stakeholder's words, if they happened to play a Lean daily on 23 / 41 and found it unfair.
- **Default:** accept, no change. This is the GDD §7.5 "AI-D1 ruling": the challenge gate is the reference player (60 / 60, 180 / 180).
- **Depends:** before the launch build or never ("after launch never").
- **Validate (if adopted):** check with the new unit pins; `--daily <today> --days 90 --seeds 3`, `--weekly <Monday> --weeks 26 --seeds 5`, the AI-D1 forward sweep with `--naive`. Future days' twists change, so land on a release day.

### 2.19 C.5 side outputs and the difficulty list (record only)

- **Owner:** GD, level-designer.
- **What is recorded:**
  - `H3: …`: if it holds (≤ 10 % of valid first wins at 3★), no new 3★-gated reward (AUD-A13's other half).
  - `First-win 2★ share past 16`: ≥ 60 % makes the 15-gold 2★ rung the 1.1 candidate (AUD-B19).
  - Tries to first clear per level.
  - `Difficulty list (C.1 sampled-lost …)`: the level-designer files a finding by the level-authoring skill's "Difficulty-list finding" section (LV-12). Nothing is retuned automatically.
- **Default:** record in `docs/reviews/<play date>-playtest.md`; no change.

---

## 3. Suggested order for the decision session (≈ 90 min, Producer + GD, level-designer and ai-engineer on call)

1. **Intake (10 min, Producer).** Check that every log row's `build` reads `1.0.0 (build 27)` or higher (`playtest:log` prints `WARNING build … below build 27` otherwise). Run sheet §D step 2's `git diff --stat e2b6044 <build commit> -- tower-clash/src/levels tower-clash/src/ai tower-clash/src/sim`. Run `playtest:log --verify` on the **untouched build tree**: all records must MATCH. **Decide item 11 (QA-56-1)** from its output. Close the AUD-Q1 / A2 line with the session.
2. **Clocks and bands (30 min).** `playtest:decide` (§D step 3, recordings coded first, §D step 4). Decide **items 14 (B5)**, **13 (B4)** (the stakeholder's sign-off list at N = 1; `conflicting` bands ruled here), **16 (C.3)**, **15 (C.4)**, and record **19**. Nothing is written yet.
3. **Sim pair (15 min, gameplay on a scratch copy).** `git archive HEAD` → apply 134, replay every row; then 133 on top, replay again. **Decide items 7, 8, 9.**
4. **AI set (20 min).** Rule **6 (81)** first (77 depends on it), then **1, 2, 3** as one correctness set, then **4 (78, Freeze)**, then **5 (79)** together with **12 (A12)** and **17 (A4–A6)** in the light of steps 2's C.3 / C.4.
5. **Cross-check (10 min, ai-engineer on a scratch copy).** Gate set and `reclock.ts --seeds 20` on build + adopted AI patches against the same-day baseline. Any signed B4 level whose reference median moves > 5 % is held (2.13 proposed rule).
6. **The rest (5 min).** **Item 10 (REV-115)** and **item 18 (LEAN-X)**.
7. **Implementation order (after the session, one commit per step, each with `npm run check` and the gates):**
   1. sim 134 → 133;
   2. AI 75 → (79 if adopted) → 81 → 76 → 77 → 78;
   3. one clock write: HUMAN pins + `reclock.ts --seeds 20 --write --gd12-apply` → `levels:manifest`, so the boundary step and the GD-12 floor read the final enemy and the ladder changes once;
   4. REV-115 (independent, any time);
   5. LEAN-X if adopted.

   Then the release notes. The launch build is no longer the build that was played (§4 item 3).

---

## 4. Items that need the stakeholder's words, not data

1. **Tester count (C.0).** Two fresh testers or the stakeholder alone. This decides whether any line is `DECISION` or every line `PROVISIONAL`, and with it whether items 15, 16 and the B5 refutation can fire at all.
2. **B4 row sign-off at N = 1 (item 13).** No `star3` moves unless the stakeholder names the rows in their own message (sheet §C.0, `reclockPins.ts` header). The default is no move.
3. **Answered 2026-12-29 (HOLD-101, Devil's Advocate after the stakeholder moved the sheet to 1.0.1 on 2026-12-28): 1.0.0 ships as build 27 unchanged; every item of this pack is a 1.0.1 decision.** **Which build carries the post-playtest changes.** Any adopted AI / sim / clock change means the launch build is not build 27, which was tested. The options are a build 28 through TestFlight and the 20-minute box before submission, or launch on 27 and ship these as 1.0.1. The backlog says both "before the launch build" (REV-75…81, LEAN-X) and "the AI's 1.0.1 correctness pass", so only the stakeholder can settle it. It also sets the release day B4 + B5 need.
4. **Freeze (item 4) and the defeat-card achievements (item 10)** are words-only by protocol. One question each in the follow-up message, if the stakeholder used Freeze or Continue outside the session: "Did Freeze ever feel like the only way through a level?" and "Did an achievement pop up on a defeat card, and did that feel right?" Without an answer, the defaults (adopt / (a)) stand.
5. **Optional: LEAN-X (item 18).** Only if they played a Lean daily on 23 / 41; otherwise the default stands.

Everything else is decided by the rules above or by the designer.

---

## 5. Patch status against HEAD `4e7101e` (`git apply --check` only, nothing applied)

Single patches were checked with `git apply --check <patch>`. Series were checked as one concatenated stream, `cat p1 p2 … | git apply --check`, because git does not chain separate patch files that touch the same path; I confirmed that on a toy repository in the scratchpad.

| Patch | Alone on HEAD | In order | Verdict |
|---|---|---|---|
| `2026-11-28-rev0l-REV-75.patch` | **OK** | — | clean |
| `2026-11-28-rev0l-REV-79.patch` | **OK** | also OK last, on top of 75 / 81 / 76 / 77 / 78 | clean |
| `2026-11-28-rev0l-REV-81.patch` | **OK** | — | clean |
| `2026-11-28-rev0l-REV-76.patch` | fails (`common.ts:380`) | OK after 75 (also 75 + 81, 75 + 79 + 81) | not stale: **needs 75 textually**. The AI note §6 says "textually yes" alone; that is wrong on HEAD |
| `2026-11-28-rev0l-REV-77.patch` | fails (`common.ts:335`) | OK after 75 + 81 + 76; **fails after 75 + 76 without 81** | not stale: needs 75, 81, 76 as documented. The backlog default (adopt 77 without 81) does not apply |
| `2026-11-28-rev0l-REV-78.patch` | **OK** | OK last | clean |
| `2026-12-05-rev0s-REV-134.patch` | **OK** | — | clean |
| `2026-12-05-rev0s-REV-133.patch` | fails (`step.ts:480`) | OK after 134 | not stale: **needs 134**. Its context carries 134's doc comment because it was cut on a tree that still had 134 in it (the sim note §5 "each alone" predates the Producer moving 134 out) |
| `2026-12-05-rev0s-REV-135-validate.patch` | **OK** | OK after 134 + 133 | clean |

Also verified: the full backlog series 75, 79, 81, 76, 77, 78 → OK; the proposed adopt set 134, 133, 75, 81, 76, 77, 78 → OK; all nine together (AI series, then 134, 133, 135-validate) → OK.

**No patch is stale against the current tree.** Three dependencies are textual rather than only semantic: 76 → 75, 77 → 81, 133 → 134. Two of them contradict the recorded notes (76 "applies alone"; the backlog default leaving out 81). The measured numbers still hold, because neither `src/ai`, `src/sim` nor the level JSON changed since the patches were cut except by changes proven hash-identical on the dump.

---

## 6. Not in this pack (not playtest-gated)

LV-11 (weekly 3★ target, after telemetry), REV-0u-7b and PERF-17 (after 1.0), FEEL-2-1 (decided at the phone-speaker listen of FEEL-1-4, a device check, not the sheet), MM-4 / M3-5 / MM-1 / QA-2 (device pass), QA-57-2 / 57-3 / 57-4, REV-0w-2 / 0w-3, ECON-1 / ECON-8, MM-15 / MM-21, PUB-9 (accounts, store and tag).
