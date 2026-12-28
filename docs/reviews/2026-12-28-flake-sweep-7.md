# Flake sweep 7: stability re-measure a week after sweep 6 (QA-64, 2026-12-28, qa-engineer)

## Scope
No e2e or product code changed since sweep 6 (`docs/reviews/2026-12-21-flake-sweep-6.md`, HEAD `eb9df12`). The only code change is LV-CAP (10b21b6: `scripts/lib/validateLevel.ts` + tests, not reachable from the browser build); the rest is docs. This is a stability re-measure, not a change check. Local browser Chrome 158 (headless shell build 1243), 4 vCPUs. CI runs Chromium 129, which is not reproducible here.

## Method
HEAD `8adf77c`, tree clean at the start. Own build once (`tsc --noEmit && vite build --outDir <scratchpad>/qa64/dist`, served through `PW_DIST`; the shared `dist/` was not touched). One `PW_PORT` per run in 4190-4196 (`full2` reused 4190), one `PW_OUTPUT=<scratchpad>/qa64/pw-<name>` per run, `--workers 2` (config), `--reporter=list`, no `CI` env, runs in sequence. The browser runs started at 04:14:01 UTC, after the producer's chain had exited; no `chain.sh` process was seen at the start or end of any run. 1-min load at run start 1.2-4.0. Evidence: `<scratchpad>/qa64/out/*.log`, `<scratchpad>/qa64/times.txt`.

## Runs
| Run | What | Tests | Passed | Failed | Flaky / retried | Wall |
|---|---|---|---|---|---|---|
| full1 | chromium, whole suite | 199 | 199 | 0 | 0 | 624 s |
| lazy | chromium `lazy.spec.ts` x10 | 140 | 140 | 0 | 0 | 378 s |
| perf | chromium `perf.spec.ts` x10 | 60 | 60 | 0 | 0 | 239 s |
| replay | chromium `replay.spec.ts` x5 | 30 | 30 | 0 | 0 | 98 s |
| share | chromium `share.spec.ts` x5 | 15 | 15 | 0 | 0 | 72 s |
| wv | `--project=android-webview` x2 | 8 | 8 | 0 | 0 | 19 s |
| pwa | `--project=pwa` x2 | 14 | 14 | 0 | 0 (no `retry #1`) | 47 s |
| full2 | chromium, whole suite | 199 | 199 | 0 | 0 | 605 s |

**Totals: 665 test runs, 665 passed, 0 failed, 0 flaky.** No `[screen-stall]` dump, no `RENDERER HUNG`, no `retry #`, no perf FAIL or WARN. Nothing to re-run 20x or classify. After the browser runs, `npm run check` passed: 257 test files, 3156 tests, 50 levels valid (levels 32 and 48 carry one `levels:check` warning each, which is not a failure).

## perf-table spread (12 readings: perf x10 + one per full run; ratios against the container baseline d03403c)
| Page | Sweep 6 min / median / max | Sweep 7 min / median / max | Notes |
|---|---|---|---|
| level 50 | x0.68 / x1.03 / x1.08 | x0.92 / x0.96 / x1.03 | sweep 6's one LOW did not recur |
| title | x0.78 / x1.11 / x1.16 | x1.05 / x1.08 / x1.12 | no WARN (limit x1.2) |
| shop | x0.75 / x1.08 / x1.18 | x1.01 / x1.03 / x1.17 | the x1.17 is `full2`; the other 11 are x1.01-1.09 |

Verdicts over 36 gated readings: ok 36, LOW 0, WARN 0, FAIL 0 (sweep 6: ok 35, LOW 1). Calib 11.9-15.3 ms (sweep 6: 13.2-20.9 ms). The narrower spread goes with a calibration page that never ran slow this time; the code under test is the same, so the difference is host conditions. Baseline stays as is.

## Slowest
Smoke main (smoke.spec:145) 42.4 / 41.2 s of 90 s (sweep 6: 43.5 / 43.6). Slowest lazy test 10.5 s (sweep 6: 9.0 s). Slow files: camera 2.8 min, integrity/content 1.9 min, gestures430 1.6 min. Whole suite 10.1-10.4 min at 2 workers (sweep 6: 10.6-10.9).

## Verdict
**Clean.** Same counts as sweep 6 (665 / 665), perf centred on the baseline. Nothing filed. Open caveat as before: this is Chrome 158; CI's Chromium 129 (including the QA-49-1 reload branch) is only confirmed by CI.

## What changed
- `docs/BACKLOG.md`: QA-64 line.
- `docs/reviews/2026-12-28-flake-sweep-7.md` (this file). No test or product code changed.
