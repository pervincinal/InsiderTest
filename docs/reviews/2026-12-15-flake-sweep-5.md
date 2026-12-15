# Flake sweep 5: the stall probe and perf gate changed since 2026-12-07 (QA-59, 2026-12-15, qa-engineer)

## Scope
Chosen from the e2e changes since sweep 4 (`docs/reviews/2026-12-07-flake-sweep-4.md`): QA-35-R1/R3 + REV-0u rewrote `e2e/helpers/screenPoll.ts` (every spec's `expectScreen` goes through it), QA-58 (Day 86) changed `e2e/perf.spec.ts` (re-measure over x1.2, LOW verdict, re-derived baselines in `e2e/perf.baseline.json`). First sweep on the new container (Chrome for Testing 158.0.8127.88 headless shell, build 1243; 4 vCPUs). Sweep 4's historically flaky list: lazy, pwa, share, replay, perf (plus the full chain).

## Method
HEAD `381f1cd` (tree clean apart from `scripts/producer/chain.sh`, not ours), one `npm run build` into `dist/` (new container), `--workers 2` (config), config-default tracing (`retain-on-failure`), no `CI` env (so the perf host factor is computed, not forced to 1), `--reporter=list`, `PW_PORT=4191`, one `PW_OUTPUT` per run (`<scratchpad>/pw-qa59-<run>`; a per-run suffix instead of one shared dir so the evidence of one run is not cleared by the next). One chain script, runs one after another, no hogs and no other engineer on the box: 1-min load at start 2.8–5.8, peak 10 s sample 4.4–8.0 (the run's own 2 workers). Evidence: `<scratchpad>/s5/out-*.log`, `load-*.log`, `times.txt`.

## Runs
| Run | What | Tests | Passed | Failed | Retried | Wall | Peak load |
|---|---|---|---|---|---|---|---|
| full1 | chromium, whole suite | 199 | 197 | 2 | 0 | 695 s | 8.0 |
| perf | chromium `perf.spec.ts` x10 | 60 | 60 | 0 | 0 | 284 s | 4.4 |
| replay | chromium `replay.spec.ts` x10 | 60 | 60 | 0 | 0 | 174 s | 6.1 |
| share | chromium `share.spec.ts` x10 | 30 | 30 | 0 | 0 | 127 s | 5.4 |
| full2 | chromium, whole suite | 199 | 198 | 1 | 0 | 680 s | 5.7 |
| wv | `--project=android-webview --repeat-each 3` | 12 | 12 | 0 | 0 | 42 s | 4.7 |
| pwa | `--project=pwa --repeat-each 3` | 21 | 21 | 0 | 0 (no `retry #1`) | 99 s | 5.5 |
| full3 | chromium, whole suite | 199 | 198 | 1 | 0 | 662 s | 5.4 |

**Totals: 780 test runs, 776 passed, 4 failed** (3 x the same lazy test, 1 x perf title). No `screen-stall.json`, no `RENDERER HUNG`, no stall dump, no `retry #`. replay, share, webview, pwa: 0 failures over 123 runs. (The ids: share x10 = 3 tests, replay x10 = 6, perf x10 = 6, webview = 4 tests x3, pwa = 7 x3.)

## Failures

### 1. `lazy.spec.ts:506` QA-49-1 — 3 of 3 full runs, 5 of 5 alone: deterministic, not a flake
First error line: `TimeoutError: page.waitForEvent: Timeout 15000ms exceeded while waiting for event "load"` at `e2e/lazy.spec.ts:523` (`const reloaded = page.waitForEvent('load', …)`, then `tapRect(TITLE_PLAY)`).

Repro: `npm run build`, then `PW_PORT=4191 PW_OUTPUT=<dir> npx playwright test --project=chromium e2e/lazy.spec.ts -g QA-49-1` on Chrome 158 (headless shell 1243 of this image). Fails every time, 7.0 s alone.

Diagnosis (trace network log + a scratch copy that waits 4 s after PLAY and prints state, deleted): the test's premise is that a failed fetch of the static dependency `challengeRecord-*.js` pins it in the module map, so PLAY's `lazyScreens-*.js?r=` re-fetch fails again without a request for it, the toast shows, and `reloadOnce` reloads the page. On Chrome 158 the dependency is **not** pinned: the `?r=` re-fetch requests `challengeRecord-*.js` again (`200`), and the map opens at once — screen `levelSelect`, navigation type `navigate`, `towerclash.chunkReload` flag `null`, `served` 1. So the player is never stranded; the product is fine (better than the Chromium 129 behaviour CI still runs), and the test waits for a reload that has no reason to happen. It passed in sweep 4 and in the Day 86 chain, so the browser behaviour is new on this image (Chrome 158.0.8127.88); nothing in `src/` changed for it (`git log --since=2026-12-07 -- src` is the licences row only).

Fix (test only, `e2e/lazy.spec.ts`): after PLAY the test races "a `load` event" against "screen is `levelSelect`"; a reload keeps the old assertions (nav type `reload`, flag `1`, fresh title, second PLAY opens the map), a direct open asserts nav type `navigate`, the dependency was served again and no page errors, and records a `browser-does-not-pin` annotation. Neither within 15 s still fails (`PLAY neither reloaded the page nor opened the level map` — the QA-49-1 strand). 5/5 pass afterwards, 2.8–3.0 s each. **Caveat:** the reload branch cannot run on this container; it is the old code path on CI's Chromium 129 and is not re-verified here. First CI run after this change must show QA-49-1 green on 129 (the reload branch).

### 2. `perf.spec.ts:634` title idle — 1 of 3 full runs (full1), 0 of 10 in the x10 run
First error line: `AUD-Q8 relative gate — title: 6.1 ms / calib 14.3 = 0.425 and again 5.7 ms / calib 16.4 = 0.345 → geometric mean 0.383 vs the container baseline 0.283 (30e84b1, 2026-12-13) → ×1.35 FAIL` (received 1.3523 against the 1.35 limit). It is the QA-58 gate working as designed (the re-measure ran, both readings were high), not a code regression: the title costs 4.4–6.1 ms per frame, whole-ms steps against a calibration page that itself reads 13.3–17.9 ms.

## perf-table distribution (13 readings per page: the x10 run + 3 full runs; 14 `[perf-table]` lines, the shop one prints alone in full1)
| Page | Readings | Min | Median | Max | vs the QA-58 prediction x0.9–1.1 |
|---|---|---|---|---|---|
| level 50 | 13 | x0.72 | x0.92 | x1.07 | median in range; one LOW (x0.72, calib 17.9 ms) |
| title | 13 | x0.90 | **x1.14** | **x1.35** | median and top out of range |
| shop | 13 | x0.75 | x0.99 | x1.16 | in range |

Verdicts over the 40 gated readings: ok 35, WARN 2 (title x1.32, x1.35), LOW 1, FAIL 1 (title x1.35, full1). No `re-measure` line is printed as such; the re-measure shows inside the title line (`… and again …`). Calib ran 13.3–18.6 ms (QA-58 container baseline calib was in that range). Level 50 and shop confirm the prediction; **title does not**: the container baseline 0.283 is about 12 % below this container's median (0.322 → x1.14), so the x1.35 fail line sits only 18 % above the median and 1 of 13 title readings reached it. Not a regression (level 50 and shop, the heavier pages, are centred); a baseline/threshold-width item for the QA-58 owner. Filed as QA-59-2; not changed here (one container, 13 readings — the re-derivation wants the QA-58 method, not a hand edit).

## Slowest tests
Smoke main (smoke.spec:145) 42.6 / 45.2 / 44.2 s of 90 s in the three full runs (sweep 4: 47.9–51.1 s). Slow files per Playwright: camera 2.8–3.0 min, integrity/content 1.9–2.1 min. Whole suite 11.0–11.6 min at 2 workers.

## Verdict
**Not clean, but nothing in the product.** The stall probe / `screenPoll.ts` changes are stable: 780 runs, no stall dump, no probe-induced failure, no hang. Android WebView, PWA (no retries), replay and share clean. Two findings: (1) QA-49-1 — a reproducible test-premise failure on Chrome 158, fixed in the test (QA-59-1), reload branch still to be confirmed on CI's Chromium 129; (2) the title perf baseline is off-centre on this container (QA-59-2, open).

## What changed
- `tower-clash/e2e/lazy.spec.ts`: QA-49-1 follows a reload or a direct map open (see failure 1).
- `docs/BACKLOG.md`: QA-59 line, QA-59-1 (done), QA-59-2 (open).
- `docs/reviews/2026-12-15-flake-sweep-5.md` (this file). `dist/` was built (new container).

## Deviations
- Per-run `PW_OUTPUT` suffixes (`pw-qa59-<run>`) instead of the bare `pw-qa59`.
- Runs without `CI=1` (the instruction said config defaults); the perf factor was therefore computed (calib / reference, floor 1) rather than forced to 1; the relative gate is calibration-based either way.
- No CPU hogs and no concurrent engineer: load was lower than sweep 4's 5–13, so this is a quieter box than CI-shaped sweeps 3 and 4.
- Final `npm run check`: 256 files, 3136 tests passed, level validation 50 valid, rc 0.
