# Flake sweep 4: the e2e surface changed since 2026-11-30 (QA-55, 2026-12-07, qa-engineer)

## Scope
Chosen from `git log --since=2026-11-30 --stat -- tower-clash/src tower-clash/e2e` (REV-87 … REV-125, QA-51):
- `lazy.spec` (QA-51's level-chunk probe assertion; QA-52's QA-49-1 test), the `pwa` project (REV-87 test, REV-95/96 worker).
- `economy`, `shopNoStore`, `shopLayout` (REV-90…94); `gestures430`, `dragBand`, `tapSync` (REV-99/104); `keyboard`, `howto` (REV-100…107, 120).
- `smoke`, `stalemate` (REV-108…113); `daily`, `weekly`, `weeklyMilestones`, `share`, `shareLocales` (REV-116/117/122); `review` (REV-125); `tutorial` (REV-121); the `android-webview` project.
- Both chromium shards, once each.

## Method
Same as sweep 3 (QA-50): HEAD `a0ff839`, clean tree, one scratch `npx vite build` (`<scratchpad>/fs4-dist`), `CI=1 --workers 2 --trace retain-on-failure --reporter=list`, `PW_DIST=<dist>`, `PW_PORT` 4192–4196 only, one `PW_OUTPUT` per run. Two `node -e 'for(;;){}'` hogs beside every run, started with `&` so `$!` is the hog, killed by a `trap … EXIT INT TERM` together with the 10 s `/proc/loadavg` sampler. Runs went one after another from `<scratchpad>/fs4/chain.sh` (harness `<scratchpad>/fs4/run.sh`; evidence `out-*.log`, `load-*.log`, `hogs-*.txt` in `<scratchpad>/fs4/`).

**Extra load (not CI-shaped):** another QA engineer ran a playtest dry run on ports 4190–4191 in parallel, plus other agents. The 1-min load was already 5–13 before several runs started (table), against 0.3–3 idle. 4 vCPUs.

## Runs
| Run | What | Tests | Passed | Failed | Flaky | Load 1-min before → peak | Wall |
|---|---|---|---|---|---|---|---|
| lazy | chromium ×10 lazy.spec | 140 | 140 | 0 | 0 | 3.33 → 11.76 | 513 s |
| pwa | `--project=pwa` ×10 | 70 | 70 | 0 | 0 (no `retry #1`) | 8.31 → 10.12 | 321 s |
| shop | chromium ×5 economy + shopNoStore + shopLayout | 120 | 120 | 0 | 0 | 8.70 → 8.83 | 566 s |
| gest | chromium ×10 gestures430 + dragBand + tapSync | 150 | 150 | 0 | 0 | 5.07 → 13.60 | 760 s |
| kbd | chromium ×10 keyboard + howto | 50 | 50 | 0 | 0 | 13.11 → 13.11 | 99 s |
| smoke | chromium ×3 smoke + stalemate | 18 | 18 | 0 | 0 | 7.82 → 7.82 | 155 s |
| dws | chromium ×5 daily + weekly + weeklyMilestones + share + shareLocales | 105 | 105 | 0 | 0 | 5.32 → 11.39 | 710 s |
| rev | chromium ×10 review.spec | 20 | 20 | 0 | 0 | 6.54 → 7.00 | 92 s |
| tut | chromium ×5 tutorial | 40 | 40 | 0 | 0 | 7.24 → 7.62 | 294 s |
| wv | `--project=android-webview` ×5 | 20 | 20 | 0 | 0 | 4.79 → 5.43 | 62 s |
| sh1 | chromium `--shard=1/2` | 114 | 114 | 0 | 0 | 4.98 → 8.44 | 390 s |
| sh2 | chromium `--shard=2/2` | 85 | 85 | 0 | 0 | 7.36 → 7.36 | 421 s |

**Total: 932 test runs, 932 passed, 0 failed, 0 flaky.** No `screen-stall.json` (QA-46) anywhere under the `pw-fs4-*` output dirs, no `RENDERER HUNG`, no retry. (Spec file counts per run are per-test: e.g. kbd = 5 tests × 10, review = 2 × 10, smoke+stalemate = 6 × 3.) Peak load is the highest 10 s sample of the run's own sampler, which started after the run began, so "before" can exceed "peak" when the load was falling or flat.

## Slowest tests per spec (max over the repeats) against the budget
| Spec:line | Max | Budget |
|---|---|---|
| lazy.spec:464 (QA-49-2 challenge chunk) | 17.7 s | 90 s default |
| lazy.spec:506 (QA-49-1 reload), 10 runs | 7.3 s (5.6–7.3) | 90 s |
| pwa.spec:323 first launch / offline | 14.8 s | 60 s (pwa project) |
| economy:486 / :531 | 21.0 / 16.5 s | 90 s |
| shopLayout:364 / :341 (72 cells) | 15.7 / 12.4 s | 45 s / 30 s |
| shopNoStore:161 | 10.5 s | 30 s |
| gestures430:570 | 39.8 s | 90 s |
| keyboard:43 / howto:43 | 5.7 / 4.6 s | 90 s |
| smoke.spec:145 (main smoke) | 47.9 s (smoke run), 51.1 s (shard 1) | 90 s |
| stalemate:170 | 19.4 s | 90 s |
| daily:232 streak milestone (`test.slow()`) / weekly:134 | 34.4 / 30.9 s | 270 s |
| shareLocales:379 (24 runs) | 29.9 s | 60 s |
| review:107 / :113 | 9.1 / 8.4 s | 45 s |
| tutorial:308 / :383 | 26.7 / 21.3 s | 90 s |
| webview:176 | 8.3 s | 90 s |

## Watch items
- **Smoke level-1 win budget (sweep 3 watch item): max 51.1 s of 90 s (57 %)**, 47.9 s in the dedicated ×3 run (45.9–47.9, 51.1 in shard 1), at load 7.8–8.4. Sweep 3 reached 78.0 s at load 17–19. Nothing near the "above about 70 s" trigger. The load this time was lower than sweep 3's worst case, so this is not a re-test of the 17–19 case; it only shows the test is comfortable at load 8–13.
- **QA-52 (lazy.spec QA-49-1, one failure on Day 73):** 10/10 passed in the ×10 run, 5.6–7.3 s each, and it also passed in both shards (full-suite context, where it failed once). Together with sweep 3 (10/10) and the Day 73 follow-ups (6/6 alone, 24/24 under load) that is no recurrence. Not reproduced; recommend leaving it as a watch item for one more full-chain cycle, not closing on this evidence alone. QA-51's probe assertion, in the same file, passed 140/140 across the lazy run.
- `shareLocales:379` peaked at 50 % of its budget (29.9 of 60 s); `gestures430:570` at 44 %.

## Verdict
**Clean: 932/932, no failures, no flakes, no stall dumps, nothing to fix.** The REV-87/95/96 service-worker path, the REV-99/104 gesture and tap-sync work, the REV-100…107/120 keyboard and how-to work, REV-116/117/122 challenge and share, REV-121 tutorial, REV-125 review and the WebView project were stable under 2 workers plus two hogs plus the dry-run engineer's load.

## What changed
Nothing in `e2e/`, `src/` or `tests/`. No bug filed.

## Deviations
- The load was set by the hogs plus other agents and was not controlled: it ran 5–13 for most of the sweep (peak sample 13.6), below sweep 3's 17–19 worst case. The smoke budget figures should be read with that in mind.
- Hog / process cleanup: after the chain finished, `pgrep -f "for(;;)"`, `pgrep -f playwright` and `pgrep -f "vite preview"` were empty.
