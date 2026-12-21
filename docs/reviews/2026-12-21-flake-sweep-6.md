# Flake sweep 6: the lazy probe waits and the perf gate re-measure, a week after sweep 5 (QA-62, 2026-12-21, qa-engineer)

## Scope
Test changes since sweep 5 (`docs/reviews/2026-12-15-flake-sweep-5.md`): QA-60 (82bd749, lazy.spec menu chunk waits for the probe), REV-0v (a79302f, perf gate: about:blank re-measure, x1.55 hard line, container baseline d03403c), REV-0x (931d86a, lazy.spec enMenus waits for the probe; hygiene pins), QA-61-1 (31054e7, CI workflow only, nothing to run locally). Local browser Chrome 158 (headless shell build 1243), 4 vCPUs. CI runs Chromium 129; that is not reproducible here.

## Method
HEAD `eb9df12`, tree clean (no uncommitted changes). Own build once with `PW_DIST=<scratchpad>/dist62 npx vite build --outDir <scratchpad>/dist62` (the config supports `PW_DIST`; the shared `dist/` was not touched). All runs: `PW_PORT=4198`, one `PW_OUTPUT=<scratchpad>/pw-qa62-<name>` per run, `--workers 2` (config), `--reporter=list`, no `CI` env, one chain script (runs in sequence, nothing else on the box). 1-min load at run start 1.1–4.5. Evidence: `<scratchpad>/s6/out-*.log`, `times.txt`.

## Runs
| Run | What | Tests | Passed | Failed | Flaky / retried | Wall |
|---|---|---|---|---|---|---|
| full1 | chromium, whole suite | 199 | 199 | 0 | 0 | 652 s |
| lazy | chromium `lazy.spec.ts` x10 | 140 | 140 | 0 | 0 | 391 s |
| perf | chromium `perf.spec.ts` x10 | 60 | 60 | 0 | 0 | 257 s |
| replay | chromium `replay.spec.ts` x5 | 30 | 30 | 0 | 0 | 99 s |
| share | chromium `share.spec.ts` x5 | 15 | 15 | 0 | 0 | 73 s |
| wv | `--project=android-webview` x2 | 8 | 8 | 0 | 0 | 20 s |
| pwa | `--project=pwa` x2 | 14 | 14 | 0 | 0 (no `retry #1`) | 50 s |
| full2 | chromium, whole suite | 199 | 199 | 0 | 0 | 637 s |

**Totals: 665 test runs, 665 passed, 0 failed, 0 flaky.** No `[screen-stall]` dump, no `RENDERER HUNG`, no `retry #`, no perf FAIL or WARN. Per spec: lazy 14 tests x10 all green (the QA-60 menu chunk test and the REV-0x enMenus test included, slowest 9.0 s), perf 6 x10, replay 6 x5, share 3 x5, webview 4 x2, pwa 7 x2, all green. QA-49-1 passed in every run on the no-reload branch (Chrome 158). Nothing to reproduce or classify.

## perf-table spread (12 readings: perf x10 + one per full run; ratios against the container baseline d03403c)
| Page | Readings | Min | Median | Max | Notes |
|---|---|---|---|---|---|
| level 50 | 12 | x0.68 | x1.03 | x1.08 | one LOW (x0.68, calib 20.9 ms) |
| title | 12 | x0.78 | x1.11 | x1.16 | no WARN (limit x1.2); the sweep-5 title tail (x1.35) is gone |
| shop | 12 | x0.75 | x1.08 | x1.18 | no WARN |

Verdicts over 36 gated readings: ok 35, LOW 1, WARN 0, FAIL 0. The LOW is the perf run's 4th reading (calib 20.9 ms, the calibration page ran slow, all three pages read x0.68–0.78 together): the gate prints "baseline stale" for it, but it is host noise on one reading, not a stale baseline (the other 11 readings are centred). Calib 13.2–20.9 ms. Compared with sweep 5, the re-derived baseline (d03403c) centres level 50 and shop near x1.0–1.1 and the title near x1.1; the spread is narrower (max x1.18 against x1.35 before). The REV-0v about:blank re-measure and the x1.55 line never triggered here.

## Slowest
Smoke main (smoke.spec:145) 43.5 / 43.6 s of 90 s. Slow files per Playwright: camera 3.0 min, integrity/content 2.0 min, gestures430 1.6 min. Whole suite 10.6–10.9 min at 2 workers (sweep 5: 11.0–11.6).

## Verdict
**Clean.** The QA-60 / REV-0x lazy probe waits hold over 140 runs; the REV-0v perf gate produced no false FAIL or WARN over 36 gated page readings (12 per page x 3 pages). Nothing filed. Open caveat as before: this is Chrome 158; CI's Chromium 129 (including the QA-49-1 reload branch) is only confirmed by CI.

## What changed
- `docs/BACKLOG.md`: QA-62 line.
- `docs/reviews/2026-12-21-flake-sweep-6.md` (this file). No test or product code changed; the build went to the scratchpad, `dist/` untouched.

## Deviations
- Repeat counts as instructed for this sweep (lazy x10, perf x10, replay / share x5, webview / pwa x2, full suite x2), fewer than sweep 5's x10 for replay / share; so 665 runs against 780.
- Runs without `CI=1`, so the perf host factor is computed.
