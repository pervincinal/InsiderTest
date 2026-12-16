# REV-0v: review of the QA-58 perf-gate change (2026-12-16, qa-engineer)

Scope: `tower-clash/e2e/perf.spec.ts`, new `tower-clash/e2e/tools/perfGate.ts`, `tower-clash/scripts/perfBaseline.mjs`, `tower-clash/e2e/perf.baseline.json` (`container` entry), `tower-clash/tests/scripts/perfBaseline.test.ts`, new `tower-clash/tests/scripts/perfGate.test.ts`. No game code changed and no rebuild (dist/ of 2026-12-15 04:58). HEAD `d03403c`.

Setup: 4-vCPU container (Intel Xeon @ 2.30GHz), chromium_headless_shell-1243, 2 workers, `PW_PORT=4193`. No other run was on the box. Raw logs are in `/tmp/claude-0/s/656810002810/scratchpad/logs/` (`probe*.log`, `full10-a.log`, `head5.log`, `baseline.log`, `self-*.log`, `full10-b.log`). The Monte Carlo is `/tmp/claude-0/s/656810002810/scratchpad/mc.py`.

## Verdicts

| # | finding | verdict |
|--|--|--|
| 1 | The second calibration runs on a new page while the sampled page keeps drawing. | **CONFIRMED, but small.** |
| 2 | A self-check reading is recorded as a baseline sample. | **CONFIRMED.** |
| 3 | With the geometric mean, a first reading far over the fail line can pass. | **CONFIRMED.** |

**1. Second calibration beside a live page (CONFIRMED, small).** I compared the old method with a calibration taken after the title page had gone to about:blank, with the order rotated between runs.
- Old method vs the title page on about:blank: the old method read **+1.4 %** (n = 9) and **+2.5 %** (n = 10) higher.
- With the self-check's +5 ms busy loop on the title page: **+1.0 % / +2.6 % / +4.5 %** (n = 9, 10, 9).
- The spread between the two methods is 5–7 % per pair.
- Two fresh calibrations taken back to back agree within 0.1 % on the median (sd 8 %).
- So the old second reading was biased low by about 2–4 %. That bias alone moves a ×1.40 first reading by ≈ 1–2 %. It does not turn a ×1.40 into a WARN; noise in the second reading does, which is finding 3.
- **Residual, not fixed:** any later calibration reads slower than the worker's first one, which is taken at browser start.
  - In the gated runs the second calibration read **+4.6 %** over the first with the fix (n = 31, ln-sd 13 %, 20 of 31 higher) and +5.6 % on HEAD (n = 5).
  - That leaves the mean ≈ 2 % kinder than the first reading. The margins below include it.
  - Calibrating right before every sampled screen would remove it, but that is a larger change than this review asked for.
- A side finding from the probe: calibrating on the same page via `setContent`, without a real navigation, is worse. The window survives, so the old document's rAF loops keep running. After the self-check title that calibration read **×1.16–1.54** too slow.

**2. The self-check reading is recorded as a sample (CONFIRMED).**
- With `PERF_SELFTEST_TITLE_EXTRA_MS` set, the title line was `[perf] title idle: … ; SELFTEST …`. That matches `samplesFromLog`.
- The reading was also pushed as a `perf-sample` annotation, which `readReport` reads.
- `scripts/perfBaseline.mjs` passes its environment on to Playwright, so `npm run perf:baseline` with the knob set would have stored the self-check's slower title as the baseline.
- Reproduced: the HEAD script with the knob set, given a self-check log, wrote a title norm of 0.835.

**3. The geometric mean lets a high first reading pass (CONFIRMED).** √(1.60 × 1.12) = 1.339 is at or under ×1.35, so it passes.

## Fix

1. **Second calibration.** `sampleScreenAgain` now sends the sampled page to `about:blank`, runs `calibrateAgain` (a fresh page, as before), and then boots the screen again through an `open` callback before taking the second sample.
   - For the title, `openTitle` re-installs the self-check spin.
   - For the shop, the callback is `gotoTitle` + `openShopFromTitle`.
   - So the second reading is taken the same way as the first: the calibration runs with no game page alive, then a freshly booted screen is sampled.
   - The re-boot's page errors are asserted.
2. **Self-check reading kept out of the baseline.**
   - `perfBaseline.mjs` exits 2 in every mode while `PERF_SELFTEST_TITLE_EXTRA_MS` is set to anything non-empty.
   - The spec heads a self-check reading `SELFTEST +N ms busy work per frame (PERF_SELFTEST_TITLE_EXTRA_MS) — title idle`, in the `[perf]` line, the `[perf-gate]` line and the `[perf-table]` cell. It records the reading as a `perf-selftest` annotation, never a `perf-sample`.
   - Unit tests cover three cases. The refusal is checked for `5`, `2.5` and `0`, in both modes. A self-check log gives no title (`no sample for "title"`). A log that mixes a self-check line and a normal title line takes the normal line.
3. **Decision rule.** The rule is now the pure function `gateDecision(first, second?)` in `e2e/tools/perfGate.ts`:
   - **FAIL if the first reading is over ×1.55** (`REGRESSION_HARD_RATIO`), whatever the second reads. The second reading is still taken and printed, for diagnosis.
   - Otherwise QA-58's rule applies: one reading at or under ×1.2; over ×1.2, the geometric mean of two readings. FAIL over ×1.35, WARN over ×1.2, LOW under ×0.74.
   - The invariant is verdict FAIL ⇔ ratio > ×1.35. It is unit-tested over an 18 × 19 grid, so the spec's assertion is unchanged.
   - `tests/scripts/perfGate.test.ts` has 7 tests: the review's 1.60 / 1.12 case, c87, QA-59's FAIL, boundaries, the invariant and input checks.

**Why ×1.55.**
- The highest first reading of an unchanged build so far is QA-59's ×1.50 (6.1 ms / calib 14.3). That is 1.27 × the median of its batch: 13 first readings, median ×1.18, ln-sd 0.164.
- QA-58's 110 readings stayed under it (max ×1.17 against its entry), and so did today's 35 (max ×1.44 against the old entry, ×1.29 against the new one).
- If the entry sits ×1.15 off-centre (QA-58's re-measure trigger), that worst excursion reaches 1.15 × 1.27 = 1.46.
- ×1.55 clears that, and it still fails the review's ×1.60.

**Why not "both readings over the warn line".** Lognormal Monte Carlo, 400 000 draws, the two readings with correlation ρ = 0 / 0.5:

| condition (first-reading fit) | false FAIL: QA-58 rule | + hard 1.55 (chosen) | + both-over-warn |
|--|--|--|--|
| today, title only, 2 workers, new entry (median ×1.04, sd 6.6 %) | 0 / 0 % | 0 / 0 % | 0.02 / 0.23 % |
| today, full perf file, new entry (median ×1.13, sd 10 %) | 0.58 / 1.99 % | 0.63 / 2.00 % | **7.6 / 13.7 %** |
| centred entry, noisy (sd 17 %) | 0.56 / 2.00 % | 0.92 / 2.10 % | 2.4 / 5.6 % |
| QA-59 batch (×1.16 off-centre, sd 17 %) | 9.5 / 14.8 % | 11.2 / 15.1 % | 20.4 / 26.5 % |
| QA-58 lone worker, noisy phase | 0.06 / 0.47 % | 0.16 / 0.50 % | 0.48 / 1.73 % |

- **The hard line costs 0–0.4 points** of false FAIL on a centred entry. On QA-59's off-centre noisy batch it costs 1.7 points (ρ = 0).
- Both-over-warn would cut misses of a ×1.36 regression from 16 % to 1 %, but it would add 2–13 points of false FAIL, which is the opposite of QA-58's goal.
- Detection of a real ×1.5 or ×2 is unchanged or better (miss rate ≤ 0.6 % and 0 % in the two-worker fits).

## Title readings on this container (for QA-59-2)

**The container changed host at its 04:01 restart today.**
- The title's own work rose from 4.3–6.1 ms per frame (QA-59, c89) to **6.6–8.7 ms**, while the calibration rose from 13–18 ms to 18–25 ms.
- Against the old `container` entry (30e84b1, title 0.283), 15 first readings (10 with the fix, 5 with HEAD's spec copied in) read **×1.05–1.44, median ×1.33**, ln-sd 9.4 %. Level 50 read ×0.76–0.99 and the shop ×0.79–1.05.
- The first full ×10 run with the old entry failed **6 / 10 title tests**. HEAD's spec passed 5 / 5, but only on the geometric mean: its first readings were ×1.21–1.35 and its gated values ×1.15–1.32.
- The producer's condition ("clearly above ×1.1") was met, so I **re-derived the `container` entry** with QA-58's method:
  - command: `npm run perf:baseline -- --runs 9` on 4193, while `PW_PORT=4194 … perf.spec.ts --workers 1 --repeat-each 30` kept the other worker busy;
  - result: title **0.3475** (was 0.2832, ×1.23), level 50 1.0819 (×0.86), shop 0.9612 (×0.87), calib 19.81 ms; samples are in the entry.
- Against the new entry:
  - title only, ×10: ×0.96–1.19, median 1.04;
  - full `perf.spec.ts` ×10: title ×0.94–1.29, median 1.13 (sd 10 %), level 50 ×0.86–1.18, shop ×0.79–1.13;
  - 60 / 60 passed.
- **The trade-off for the producer:**
  - If the chain runs on a host like yesterday's (title ≈ 0.30), it reads ≈ ×0.85 against the new entry. That passes, and LOW (a warning) starts under ×0.74.
  - On such a host a real ×1.5 title would read ≈ ×1.3 and pass.
  - Restoring the 30e84b1 entry is one `git checkout` of `e2e/perf.baseline.json`. The new entry is uncommitted, in the working tree.

## Self-check (final gate, title test only, 2 workers, new entry)

On this host the title costs ≈ 6.9 ms, so +2.5 ms is **≈ ×1.36** (not the ×1.5 it was on QA-58's 5 ms title), and +5 is ≈ ×1.72. I added +3.5 ms, which is ≈ ×1.5 here.

| extra per frame | runs | readings (first / second → gated) | result |
|--|--|--|--|
| +5 (≈ ×1.72 here) | ×5 | 1.68 / 1.59 → hard; 1.92 / 1.66 → hard; 2.02 / 1.68 → hard; 1.78 / 1.84 → hard; 1.84 / 2.75 → hard | **5 / 5 FAIL** |
| +3.5 (≈ ×1.5 here) | ×5 | 1.32 / 1.44 → 1.38; 1.47 / 1.36 → 1.41; 1.32 / 2.23 → 1.71; 1.31 / 1.51 → 1.41; 1.58 / 2.14 → hard 1.58 | **5 / 5 FAIL** |
| +2.5 (≈ ×1.36 here) | ×5, batch 1 | 1.72 hard; 1.51 / 1.62 → 1.56; 1.26 / 1.33 → **1.30 WARN**; 1.41 / 1.37 → 1.39; 1.54 / 1.68 → 1.61 | 4 / 5 FAIL |
| +2.5 (≈ ×1.36 here) | ×5, batch 2 | **1.07 ok** (calib 25.1, no re-measure); 1.21 / 1.41 → **1.30 WARN**; 1.22 / 1.63 → 1.41; 1.59 hard; 1.55 / 1.19 → hard 1.55 | 3 / 5 FAIL |
| 0 | ×10 | ×0.96–1.19, no re-measure | **10 / 10 pass** |

- **The literal acceptance "+2.5 FAIL 5/5" is not met on this host, because +2.5 ms is no longer ≈ 1.5× here.** It is a ×1.36 regression, which sits on the ×1.35 fail line by construction.
- The three passes were (1.26, 1.33), (1.07, not re-measured, calib 25.1) and (1.21, 1.41). All of them read at or under the regression's nominal ×1.36, and the 1.07 is out of reach of any rule over the readings.
- For a true 1.5× (+3.5 ms) the gate failed 5 / 5, and for +5 it failed 5 / 5.
- Every failure message was the AUD-Q8 assertion; there was no other error in any self-check run.
- The re-measure path (about:blank → calibration → re-boot → sample) ran 31 times without an error.

## Checks

- `npm run check` exit 0: 257 test files, 3 147 tests; 50 levels valid.
- `tests/scripts/perfBaseline.test.ts`: 17 → 20 tests. The pins moved to `perfGate.ts`. The new pins cover the about:blank re-measure, the SELFTEST label, the refusal, and the log parsing.
- `tests/scripts/perfGate.test.ts`: new, 7 tests.
- An operator slip: a bare `node scripts/perfBaseline.mjs --help` (the script ignores unknown flags) started a real baseline run on 4173. I stopped it after < 2 min, before it wrote anything (`perf.baseline.json` had no diff), and stopped its preview server.
