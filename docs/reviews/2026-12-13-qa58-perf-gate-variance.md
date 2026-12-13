# QA-58: AUD-Q8 relative perf gate variance (2026-12-13, Day 86)

Owner: QA Engineer. Scope: `tower-clash/e2e/perf.spec.ts`, `tower-clash/e2e/perf.baseline.json`, `tower-clash/tests/scripts/perfBaseline.test.ts`. No game code changed. No rebuild: dist/ was current, and there has been no `src/` change since the 2026-12-10 build. Tree `30e84b1`, chromium_headless_shell-1243 (Chrome 153.0.8010.12), 4-core container. Raw logs and scripts are in `/tmp/claude-0/-home-user-InsiderTest/27ff3ffe-c8bd-51f2-b6a9-550752bc37bb/scratchpad/logs/` (one `*.log` per batch, plus `monitor.log`, which records the time, load and every live Playwright runner's port every 5 s) and `/tmp/claude-0/-home-user-InsiderTest/27ff3ffe-c8bd-51f2-b6a9-550752bc37bb/scratchpad/tools/` (`parse.mjs`, `decide.mjs`, `final.mjs`, `estim.mjs`). CI logs are in `/tmp/claude-0/-home-user-InsiderTest/27ff3ffe-c8bd-51f2-b6a9-550752bc37bb/scratchpad/ci/`.

## 1. Short answer

**Decision (b). A miss at ×1.35 was likely, and the gate had blind spots in both directions. Fixed in e2e only.**

- **Container: the baseline sat under what the chain measures.** `npm run perf:baseline` runs one worker on an idle box. `npm run e2e` runs perf.spec.ts in one worker while the other worker runs another spec. In the chain's condition the title norm is 0.278 (sd 3.7 %). The baseline was 0.240, so the title sat at **×1.16 before any noise**. Result: 5–11 WARN out of 30 per batch, 2 FAILs out of 30 (both while another agent's Playwright run shared the box), and c87's ×1.39.
- **Single-reading FAIL rate on the old baseline, by condition (lognormal fit; observed counts in brackets):**

  | condition | single-reading FAIL rate |
  |--|--|
  | chain, quiet box | ≈ 0 % (0 / 30) |
  | chain, another agent's run on the box | 2–6 % (2 / 16) |
  | 4 browsers busy | 6 % |
  | lone worker in one of the box's noisy phases | **10 %** |

- **CI: the title gate was blind.** The `ci` entry dated from before AUD-Q11's layered title (title 1.530). Every CI run since read the title at ×0.13–0.16, so CI would have passed a title regression of up to ≈ ×9.
- **Root cause of the noise (the backlog line's hunch was right): the calibration, not the title.** On a lone worker the calibration went from 17.4 to 26.7 ms between workers (windows inside one worker spread up to 40 %). The title's own work held at 5.3–5.7 ms. The title is a light, mostly-idle frame (≈ 1.8 ms fixed + 0.17 × calib) and does not follow the raster-heavy calibration. On this VM, noisy phases come and go within minutes.
- **The fix (four parts):**
  1. Both baselines were re-derived: `container` under the chain's condition, `ci` from CI's own median run.
  2. A title or shop reading over the warn line is measured once more (fresh calibration on its own page, fresh sample), and the gate uses the geometric mean of the two readings.
  3. A new LOW verdict, a warning only, flags a baseline sitting so far above the scene that a ×1.35 regression would pass.
  4. A detection self-check knob was added.
- **New FAIL rates:** ≈ 0 % in every two-worker condition, and 1.2 % → 0.02 % for a lone worker in a noisy phase.
- **Synthetic regressions still fail.** Measured with the final gate: 2× title → ×2.04–2.09 FAIL (5 / 5); 1.5× → ×1.51–1.57 FAIL (5 / 5); +0 → pass (5 / 5).
- **Two corrections to the QA-58 line:**
  - The c87 miss was the **title test** (`perf.spec.ts:565` at `0e1f4cc`), not `:625`. The `?perf=1` overlay test has no relative gate.
  - So the "×5 passed 5/5" re-run of `:625` never ran the gate that failed.

## 2. What enters the title ratio (perf.spec.ts as of `30e84b1`)

`ratio = norm / baseline.norm`, where `norm = title workMs / calibMs`.

- **calibMs:** measured once per worker by the first frame test (`calibrateHost`, cached in a module variable). Playwright gives each `--repeat-each` index its own worker, so every repeat recalibrates.
  - Page: `CALIBRATION_PAGE`, a 1080 × 1920 canvas repainted every frame.
  - Warm-up: 10 frames.
  - Sample: `CALIBRATION_WINDOWS` = 5 windows of `CALIBRATION_WINDOW_MS` = 1 s, each ≥ `CALIBRATION_WINDOW_FRAMES` = 12 frames, with ≥ 60 frames in total. Here each window had 40–55 frames, so the whole calibration had 202–262 frames.
  - Each window's value is ΔTaskDuration / frames on the renderer main thread's CPU clock (CDP `Performance.getMetrics`, `threadTicks`). calibMs is **the median of the 5 window values**.
  - In the full file, the calibration runs at the start of the level-50 test, about 25 s before the title sample. The ground-build test and the level-50 sample run in between.
- **title workMs:** one sample (`sampleFrames(page, SCREEN_SAMPLE_MS = 3000, MIN_FRAMES.screen = 60, { stayOn: 'title' })`). It is the mean ΔTaskDuration per frame over every rAF frame inside the metrics window: **≈ 180 frames** (3 s at 60 fps), and 127–135 for the shop.
- **Baseline:** `perf.baseline.json` → `hosts[container | ci].scenes.title.norm`, the median over the baseline script's runs. The old `container` entry was 5 runs on 2026-11-02, title 0.2401 (calib 17.93, title 4.29 ms). The old `ci` entry was 1 CI run, 2026-10-29, title 1.530.
- **Thresholds:** WARN over ×1.2 (`perf-regression` annotation), FAIL over ×1.35. The absolute check (≤ 50 ms × host factor) stays beside it.
- **Scenes gated:** `level50` (8 s, ≥ 120 frames, 246–358 in practice), `title` and `shop` (3 s, ≥ 60 frames). The ground-build test and the two overlay tests do not apply the relative gate.

So the title ratio is (mean of ≈ 180 title frames) / (median of five 1 s calibration windows, ≈ 45 frames each, taken ≈ 25 s earlier) / (median of the baseline's runs).

## 3. Local measurements (4-core container, chromium 1243)

Batches ran one after another, each on `PW_PORT=4193` (`PW_OUTPUT=…/pw-qa58`). The load runs used 4194 (`…/pw-qa58-b`). The coordinator flagged another agent's run on 4195. `monitor.log` shows it overlapping batch A from 04:09:38 to 04:14:56, and nothing on 4195 after that.

| batch | wall clock (UTC) | command | other runs on the box | result |
|--|--|--|--|--|
| A | 04:04–04:16 | `perf.spec.ts --repeat-each 30 --trace off` (2 workers) | 4195 from 04:09:38 to 04:14:56: 16 of the 30 title samples overlap, 14 are quiet | 178 passed, **2 failed (title ×1.39 / ×1.36, both at 04:13:35, under 4195)** |
| B | 04:17–04:30 | `perf.spec.ts --repeat-each 30` (config tracing: `retain-on-failure`, like CI) | none | 180 passed |
| D | 04:30–04:36 | `perf.spec.ts --repeat-each 10` while my own full chromium suite ran on 4194 (4 browsers, load 6–10) | 4194 (mine) | 60 passed |
| baseline 1 | 04:37–04:42 | `npm run perf:baseline -- --runs 9` (lone worker) | none | title 0.242, level 50 1.241, shop 1.110, calib 23.0 |
| E | 04:42–04:48 | frame tests `--repeat-each 10 --workers 1` (lone worker, idle box) | none | 30 passed (against the lone baseline 1) |
| baseline 2 | 04:49–04:54 | `npm run perf:baseline -- --runs 9` with one more worker busy (`PW_PORT=4194 … perf.spec.ts --workers 1 --repeat-each 8`) | 4194 (mine) | **title 0.2832, level 50 1.2608, shop 1.1038, calib 19.08** (committed) |
| self-check | 04:54–04:59 / 05:03–05:08 | title test, `PERF_SELFTEST_TITLE_EXTRA_MS` = 5 / 2.5 / 0, ×3 (before the re-measure) and ×5 (after) | none | section 6 |
| F | 05:08–05:13 | `perf.spec.ts --repeat-each 10` (final gate, 2 workers) | none | 60 passed, no re-measure triggered |

### 3.1 Title distribution per batch (min / median / p90 / max)

"Old" is the 2026-11-02 `container` entry (title 0.2401). "New" is today's entry (0.2832). W and F are counts over ×1.2 and ×1.35.

| batch | n | calibMs | title work ms | title norm | ratio vs old | ratio vs new | sd (ln) |
|--|--|--|--|--|--|--|--|
| A, trace off: all | 30 | 15.6 / 16.3 / 18.7 / 20.2 | 4.2 / 4.7 / 5.4 / 5.4 | 0.257 / 0.285 / 0.321 / 0.331 | 1.07 / 1.19 / 1.34 / 1.38 (11 W, 2 F) | 0.91 / 1.01 / 1.13 / 1.17 (0 W) | 6.2 % |
| A, quiet part | 14 | 15.8 / 16.25 / 19.3 / 20.2 | 4.2 / 4.85 / 5.4 / 5.4 | 0.257 / 0.279 / 0.295 / 0.295 | 1.07 / 1.16 / 1.23 / 1.23 (3 W, 0 F) | 0.91 / 0.99 / 1.04 / 1.04 | 4.3 % |
| A, under 4195 | 16 | 15.6 / 16.2 / 17.1 / 17.6 | 4.3 / 4.65 / 5.2 / 5.4 | 0.265 / 0.288 / 0.325 / 0.331 | 1.11 / 1.20 / 1.35 / 1.38 (8 W, 2 F) | 0.94 / 1.02 / 1.15 / 1.17 | 6.9 % |
| B, config tracing | 30 | 15.4 / 15.8 / 17.0 / 17.6 | 4.1 / 4.5 / 4.7 / 4.8 | 0.256 / 0.278 / 0.296 / 0.299 | 1.06 / 1.16 / 1.23 / 1.25 (5 W, 0 F) | 0.90 / 0.98 / 1.04 / 1.06 (0 W) | 3.7 % |
| D, 4 browsers | 10 | 16.3 / 19.4 / 22.2 / 22.2 | 4.7 / 5.0 / 6.1 / 6.1 | 0.225 / 0.283 / 0.307 / 0.307 | 0.94 / 1.18 / 1.28 / 1.28 (4 W) | 0.80 / 1.00 / 1.08 / 1.08 | 11.3 % |
| E, lone worker | 10 | 17.4 / 20.8 / 26.7 / 26.7 | 5.3 / 5.5 / 5.7 / 5.7 | 0.199 / 0.263 / 0.316 / 0.316 | 0.83 / 1.09 / 1.32 / 1.32 (4 W) | 0.70 / 0.93 / 1.12 / 1.12 | 16.6 % |
| F, final 2 workers | 10 | 15.5 / 19.6 / 24.0 / 24.0 | 4.4 / 4.8 / 5.3 / 5.3 | 0.210 / 0.248 / 0.284 / 0.284 | 0.87 / 1.03 / 1.18 / 1.18 | 0.74 / 0.88 / 1.00 / 1.00 | 10.5 % |

Tracing: B (config tracing) is tighter than A (trace off), but A's spread comes from the 4195 overlap. Tracing has no measurable effect on the title's norm: 0.278 in B, 0.279 in A's quiet part.

### 3.2 Level 50 and shop (ratios vs old → new)

| batch | level 50 ratio (old) | level 50 ratio (new) | shop ratio (old) | shop ratio (new) |
|--|--|--|--|--|
| A | 1.10 / 1.19 / 1.26 / 1.30 (11 W) | 0.94 / 1.02 / 1.08 / 1.12 | 0.89 / 1.02 / 1.14 / 1.17 | 0.88 / 1.01 / 1.13 / 1.16 |
| B | 1.08 / 1.16 / 1.20 / 1.24 (3 W) | 0.93 / 1.00 / 1.04 / 1.07 | 0.94 / 1.03 / 1.10 / 1.18 | 0.93 / 1.02 / 1.10 / 1.17 |
| D | 1.19 / 1.26 / 1.33 / 1.33 (8 W) | 1.02 / 1.08 / 1.15 / 1.15 | 0.92 / 1.12 / 1.23 / 1.23 | 0.91 / 1.12 / 1.22 / 1.22 |
| E | 0.81 / 1.17 / 1.47 / 1.47 (**2 F**) | 0.70 / 1.00 / 1.27 / 1.27 | 0.79 / 1.02 / 1.29 / 1.29 | 0.78 / 1.01 / 1.29 / 1.29 |
| F | 0.96 / 1.14 / 1.28 / 1.28 | 0.82 / 0.98 / 1.10 / 1.10 | 0.80 / 1.02 / 1.06 / 1.06 | 0.80 / 1.01 / 1.05 / 1.05 |

E's level 50 ran against baseline 1 (lone: 1.241), so it read ×1.29 max and passed. Against the old 1.084, two of its 10 runs would have failed.

### 3.3 Where the noise is: the calibration

| condition | within-worker sd of the 5 windows | sd of the worker means | window 1 vs 2–5 |
|--|--|--|--|
| chain-like, quiet (B) | 3.9 % | 3.8 % | +0.1 % |
| A (half under 4195) | 4.4 % | 7.0 % | +0.5 % |
| heavy (D) | 7.4 % | 12.3 % | +5.3 % |
| lone, noisy phase (E + self-checks + probe) | 11.2 % | 14.6 % | +1.0 % |

In a noisy phase most of the variance sits **between** workers: the box stays slow or fast for longer than a 5 s calibration. More windows, or a min-of-windows estimator, would not remove it (`estim.mjs`): min-of-windows cuts the lone title sd from 16.6 to 10.3 %, but it shifts the centre per condition (lone level 50 centre ×1.15, a 9.9 % FAIL rate). Normalising the title by the calibration **adds** noise in that phase: the raw title work sd is 2.7 % against 16.6 % for the norm. The title is ≈ 1.8 ms of fixed per-frame cost + 0.17 × calib (fitted from lone 23 ms → 5.7 ms, chain 16 → 4.5, c87 12.6 → 4.2). So a fast calibration (low calibMs) raises the title's norm, and a slow one lowers it. That is c87: calib 12.6 ms (no window went below 15.0 ms in any of the ≈ 660 logged today; max 36.4), title 4.2 ms → 0.334.

## 4. CI comparison (gh api REST, shard 2 runs perf.spec.ts; shard 1 prints no `[perf]` line)

The last 11 green `tower-clash-ci` runs. Ratios against the old `ci` entry (run 106, `b59785a`: title 1.530) and the new one (run 47476919403, `878a976`: level 50 1.199, title 0.2199, shop 1.1675):

| date | run | sha | calib (windows) | title ms | title norm | title ×old | title ×new | level 50 old → new | shop old → new |
|--|--|--|--|--|--|--|--|--|--|
| 2026-12-04 | 47266517692 | `47ccdc6` | 20.4 (20.3 / 21.6 / 20.1 / 20.4 / 20.7) | 4.6 | 0.225 | ×0.15 | ×1.03 | ×0.99 → ×1.03 | ×0.89 → ×1.03 |
| 2026-12-05 | 47476919403 | `878a976` | 19.1 (20.2 / 18.2 / 19.8 / 18.4 / 19.1) | 4.2 | 0.220 | ×0.14 | ×1.00 | ×0.96 → ×1.00 | ×0.87 → ×1.00 |
| 2026-12-05 | 47481257263 | `3872c15` | 21.0 (21.0 / 21.2 / 22.4 / 21.0 / 20.3) | 4.5 | 0.214 | ×0.14 | ×0.97 | ×0.97 → ×1.00 | ×0.86 → ×0.99 |
| 2026-12-06 | 47607396505 | `d6b029d` | 18.6 (18.4 / 18.4 / 18.8 / 18.6 / 18.7) | 4.1 | 0.220 | ×0.14 | ×1.00 | ×0.93 → ×0.97 | ×0.89 → ×1.02 |
| 2026-12-07 | 47750900136 | `8ec5e93` | 22.4 (22.4 / 20.8 / 23.2 / 20.4 / 22.8) | 4.8 | 0.214 | ×0.14 | ×0.97 | ×1.00 → ×1.04 | ×0.90 → ×1.04 |
| 2026-12-08 | 47990576849 | `3548d4d` | 22.4 (21.2 / 22.7 / 22.4 / 21.2 / 23.2) | 4.8 | 0.214 | ×0.14 | ×0.97 | ×0.94 → ×0.98 | ×0.89 → ×1.03 |
| 2026-12-09 | 48228376299 | `2c06aea` | 15.4 (14.8 / 14.9 / 16.0 / 15.4 / 15.4) | 3.7 | 0.240 | ×0.16 | ×1.09 | ×0.95 → ×0.99 | ×0.87 → ×1.00 |
| 2026-12-10 | 48469066159 | `c4d38c9` | 14.4 (14.6 / 13.9 / 13.9 / 15.0 / 14.4) | 3.3 | 0.229 | ×0.15 | ×1.04 | ×1.01 → ×1.04 | ×0.84 → ×0.98 |
| 2026-12-11 | 48712187171 | `802b699` | 22.0 (22.0 / 21.5 / 22.8 / 21.8 / 23.0) | 4.8 | 0.218 | ×0.14 | ×0.99 | ×1.00 → ×1.03 | ×0.95 → ×1.10 |
| 2026-12-12 | 48930018343 | `0e1f4cc` | 20.1 (22.4 / 20.1 / 20.1 / 20.3 / 19.6) | 4.1 | 0.204 | ×0.13 | ×0.93 | ×0.84 → ×0.87 | ×0.80 → ×0.93 |
| 2026-12-13 | 49064916205 | `959525b` | 14.4 (17.6 / 14.4 / 14.5 / 14.3 / 13.5) | 3.4 | 0.236 | ×0.15 | ×1.07 | ×0.94 → ×0.97 | ×0.89 → ×1.03 |

- **CI summary:** calib 14.4 / 20.25 / 22.4 / 22.4 (min / median / p90 / max), title work 3.3 / 4.35 / 4.8 / 4.8 ms, title norm 0.204 / 0.219 / 0.240 / 0.240. Window spread inside a run is 2–14 %, so CI's runner behaves like the container's quiet phases.
- **Earlier CI runs** (one per 3–4 days, 2026-11-03 to 12-02): title norm 0.194–0.218. Against the new entry that is ×0.88–0.99. The game's title cost on a fixed browser has not risen since AUD-Q11, so the container's ×1.16 was not a code regression.
- **The new `ci` entry** is the run closest to the medians of these 11 runs (sum of |ln(norm / median)| over the three scenes: 0.022). Against it, CI read 0.87–1.10 on every scene; no WARN, no LOW.

## 5. Why the gate missed, and why the fix is shaped this way

1. **Off-centre baseline.** The chain condition (`npm run e2e`) read the title, level 50 and shop at ×1.16 / ×1.16 / ×1.03 of an entry that `npm run perf:baseline` measured on a lone worker. The miss rate was a tail of a distribution already centred near the warn line. Re-centring helps most: chain FAIL rate ≈ 2–6 % → ≈ 0 % under another agent's run.
2. **Calibration noise both ways.** In noisy phases a single reading has sd ≈ 10–17 %. A low calibration fails a healthy title (c87). A high one hides a regression: before the re-measure, a lone run read **+5 ms of synthetic title work (2×) as ×1.28 WARN, a pass, at calib 28.8 ms** (windows 25.5 / 28.8 / 29.7 / 30.2 / 18.6).
   - Re-measuring when a reading is over ×1.2, then gating on the geometric mean, halves the variance where it matters and needs two unlucky readings to fail.
   - It does not trigger in the quiet chain: 0 of 60 in batch F.
   - Only the first reading feeds `npm run perf:baseline` (a re-measured reading is a conditioned draw).
   - Level 50 keeps one reading: a second would need a fresh match. Its chain-condition sd is 2.8–4.9 %.
3. **Stale `ci` entry.** It was measured before AUD-Q11, so CI's title gate could not fail. It was re-derived from CI's own log. The LOW verdict (ratio under ×1 / 1.35 = 0.74: "a ×1.35 regression would pass") now prints in `[perf-gate]` and as a `::warning` on Actions, so a drift like that is visible the first day. It is a warning, never a failure. On this container it can show in a noisy phase: E's title min would read ×0.70 against the new entry.

## 6. Detection self-check (`PERF_SELFTEST_TITLE_EXTRA_MS`, busy main-thread ms in a rAF callback on the title)

All runs: lone worker, `--grep "title screen idle" --workers 1`.

| extra per frame | gate | reading → verdict | result |
|--|--|--|--|
| +5 ms (≈ 2×) | before re-measure, ×3 (04:57) | ×2.02 FAIL, ×1.70 FAIL, **×1.28 WARN (calib 28.8)** | 2 failed, 1 passed |
| +2.5 ms (≈ 1.5×) | before re-measure, ×3 | ×1.60, ×1.42, ×1.57 FAIL | 3 failed |
| 0 | before re-measure, ×3 | ×1.01, ×1.11, ×1.10 | 3 passed |
| +5 ms (≈ 2×) | **final gate**, ×5 (05:03) | 0.594 & 0.575 → ×2.06; ×2.05; ×2.06; ×2.09; ×2.04: all FAIL after re-measuring | **5 failed** |
| +2.5 ms (≈ 1.5×) | final gate, ×5 | ×1.53, ×1.51, ×1.57, ×1.53, ×1.54 FAIL | **5 failed** |
| 0 | final gate, ×5 | ×0.97, ×1.13, ×1.01, ×0.96, ×1.07 | **5 passed** |

Every failure message was the AUD-Q8 assertion. The re-measure path (second page, calibration, close, re-sample) ran 20 times without another error.

## 7. Estimated title rates, old gate → new gate

Lognormal fit per batch, ratios against the respective baselines; re-measure simulated as two independent readings (Monte Carlo, 200 000 draws). That independence is optimistic inside one noisy phase: A's two FAILs were two workers at the same moment.

| condition | P(false FAIL) old (1 reading) | new, 1 reading | new, with re-measure | P(a real 2× passes) old | new, with re-measure |
|--|--|--|--|--|--|
| chain, quiet (B) | ≈ 0 % | ≈ 0 % | ≈ 0 % | ≈ 0 % | ≈ 0 % |
| chain, another agent's run (A) | 2.0 % (2 / 16 seen) | ≈ 0 % | ≈ 0 % | ≈ 0 % | ≈ 0 % |
| 4 browsers busy (D) | 6.3 % | 0.16 % | < 0.001 % | ≈ 0 % | < 0.001 % |
| lone worker, noisy phase (E) | 10 % | 1.2 % | 0.02 % | ≈ 0.2 % | 0.6 % |
| 2 workers, noisy phase (F) | 0.5 % | 0.02 % | ≈ 0 % | ≈ 0 % | 0.02 % |
| CI (11 runs) | 0 % (blind) | ≈ 0 % | ≈ 0 % | **100 %** (×0.13: up to ≈ ×9 passed) | ≈ 0 % |

The one cell where detection got weaker is a lone worker in a noisy phase: a real 2× now passes ≈ 0.6 % of the time (≈ 0.2 % on the old, off-centre entry). That run is not a gate of record, and it pays for a 10 % → 0.02 % false-FAIL rate there and a working CI title gate. If a lone re-run is used to clear a red chain, run it with a second worker busy (`--repeat-each 2`), not alone.

## 8. Changes

- `tower-clash/e2e/perf.baseline.json`:
  - `container`: `30e84b1` 2026-12-13, 9 runs under the chain condition (procedure in its `source`). calib 19.08; level 50 1.2608, title 0.2832, shop 1.1038.
  - `ci`: `878a976` 2026-12-05 from CI run 47476919403's log, via `npm run perf:baseline -- --host ci --from-log`. calib 19.1; level 50 1.199, title 0.2199, shop 1.1675.
  - Both were written by the script; no number was edited by hand.
- `tower-clash/e2e/perf.spec.ts`:
  - A QA-58 header paragraph.
  - `BASELINE_STALE_RATIO` and the LOW verdict.
  - `measureCalibration` split out of `calibrateHost` (which still caches once per worker), and `calibrateAgain` (uncached, on its own page).
  - `sampleScreenAgain` and an async `expectNoRegression(scene, f, h, again?)` that re-measures over the warn line and gates the geometric mean. Title and shop pass `again`; level 50 does not.
  - The `PERF_SELFTEST_TITLE_EXTRA_MS` self-check.
- `tower-clash/tests/scripts/perfBaseline.test.ts`:
  - The verdict pin now includes LOW.
  - The call-site pin now covers `await` and `sampleScreenAgain`.
  - New pins: the re-measure (fresh, uncached calibration on its own page, geometric mean, first reading stays the `perf-sample`); the `ci` entry's numbers; "every host entry's title < half its level 50" (the regression test for the stale `ci` entry); the self-check knob set by no npm script or workflow.
- No workflow change. CI keeps `trace: retain-on-failure`, and the re-measure adds ≈ 8 s only when a title or shop reading is over ×1.2.

## 9. What remains (watch)

- **Next CI run:** check that shard 2's `[perf-table]` reads the title at ≈ ×0.93–1.09 against the new `ci` entry and shows no LOW.
- **The container baseline moves with the box.** Calib medians on this box over the day: 16 in the morning batches, 19–21 in the noisy phases, 12.6 on c87's day. If the chain's `[perf-table]` sits at ×1.15 or more (or under ×0.85) for several days, re-measure with `npm run perf:baseline -- --runs 9` while a second run keeps one more worker busy, as in the entry's `source`.
- **Not done:** gating level 50 on a second reading (it needs a fresh match), and a calibration workload that looks like a light frame. The title's fixed ≈ 1.8 ms does not scale with a raster calibration. Revisit only if level 50 or the title misses again with the new entry.
