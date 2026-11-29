# Flake sweep 3: lazy / pwa / challenge / economy / smoke / share e2e (QA-50, 2026-11-29, qa-engineer)

## Scope
This sweep covers the e2e surface added or rerouted in the last ten days, before build 27:
- `e2e/lazy.spec.ts`: 14 tests. These are the three QA-49 tests (QA-49-2 result chunk, QA-49-2 challenge chunk, QA-49-1 automatic reload after a failed static dependency), the PERF-10 tutorialSteps cases, the PERF-5 / PERF-6 / PERF-8 chunk cases and AUD-U22 on both viewports.
- `e2e/pwa.spec.ts`: 6 tests, including REV-34 (support / privacy pages) and REV-38 (503 / 404 shell navigation).
- `e2e/daily.spec.ts` and `e2e/weekly.spec.ts`: challenge booking now runs behind the lazy chunk (PERF-16).
- `e2e/economy.spec.ts`, `e2e/smoke.spec.ts`, `e2e/share.spec.ts` (QA-45's test).
- Both chromium shards.

## Method
The method follows QA-38, QA-40 and QA-44.

**Build.** A scratch `npx vite build --outDir <scratchpad>/qa50-dist --emptyOutDir` of HEAD `1eba053`, built when the working tree was clean (`npm run build` is `tsc --noEmit && vite build`, so this is the complete build, including `sw.js`).

**Run settings.** `CI=1`, `--workers 2`, `--trace retain-on-failure`, `--reporter=list`, `PW_DIST=<dist>`. Chromium runs used `PW_PORT=4192` and `PW_OUTPUT=<scratchpad>/pw-qa50`. The pwa project used `PW_PORT=4193` and `PW_OUTPUT=<scratchpad>/pw-qa50-pwa`.

**CPU hogs.** Two `node -e 'for(;;){}'` hogs ran beside every run. They were started directly with `&` (no subshell), so `$!` is the hog itself. A `trap … EXIT INT TERM` killed them, together with the 10 s `/proc/loadavg` sampler. After every run, `pgrep -f "for(;;)"` was empty.

**Host.** 4 vCPUs, with other agents active. The load figures below include their work.

**Retries.** `playwright.config.ts` sets `retries: 0` globally and `retries: 1` on the `pwa` project only (BUG-16). In the pwa run, a retry would show up as `retry #1` / flaky. None did.

**Harness.** `<scratchpad>/qa50/run.sh`. Evidence is in `<scratchpad>/qa50/` (`out-*.log`, `load-*.log`, `hogs-*.txt`).

## Runs

| Run | What | Tests | Passed | Failed | Flaky | Load 1-min before → peak | Wall |
|---|---|---|---|---|---|---|---|
| lazy | chromium `--repeat-each 10` lazy.spec | 140 | 140 | 0 | 0 | 2.83 → 12.67 | 479 s |
| pwa | `--project=pwa --repeat-each 10` | 60 | 60 | 0 | 0 (no retry used) | 6.15 → 8.33 | 274 s |
| dws | chromium `--repeat-each 10` daily + weekly + share | 130 | 130 | 0 | 0 | 6.69 → 8.59 | 758 s |
| es | chromium `--repeat-each 3` economy + smoke (**cut from 5**, see below) | 39 | 39 | 0 | 0 | 6.47 → 12.94 | 275 s |
| sh1 | chromium `--shard=1/2` | 114 | 114 | 0 | 0 | 9.86 → 17.54 | 545 s |
| sh2 | chromium `--shard=2/2` | 85 | 83 run, 83 passed | 0 | 0 | 8.96 → 19.59 | 590 s (killed by the harness timeout) |
| sh2b | the 2 sh2 tests the cut left unrun (tutorial.spec:427, :462) | 2 | 2 | 0 | 0 | 10.04 → 10.04 | 19 s |
| smoketr | smoke main test ×2 with `--trace on` (budget study) | 2 | 2 | 0 | 0 | → 5.80 | 59 s |

**Total:** 570 test runs, 570 passed, 0 failed, 0 flaky. No `screen-stall.json` (QA-46 dump) was attached anywhere, and no `RENDERER HUNG` appeared.

## Slowest tests per run
- **lazy:** `lazy.spec.ts:457` QA-49-2 challenge chunk: 13.8 / 13.5 / 12.2 s.
- **pwa:** `pwa.spec.ts:323` first launch / offline: 13.0 / 12.9 / 12.5 s.
- **dws:**
  - `daily.spec.ts:232` streak milestone: 33.0 s (`test.slow()`, budget 270 s).
  - `weekly.spec.ts:134` unlocked: 31.3 / 30.8 s (`test.slow()`).
- **es:** `smoke.spec.ts:145` main smoke: 60.0 / 59.4 / 57.8 s (budget 90 s).
- **sh1:**
  - `camera.spec.ts:317` 430x932 dprcap=2: 59.1 / 53.2 s.
  - `camera.spec.ts:317` 360x640: 40.2 s (budget 120 s).
- **sh2:**
  - `smoke.spec.ts:145`: **78.0 s** (budget 90 s, load about 17–19 at the time).
  - `shareLocales.spec.ts:379` ru: 42.9 s and en: 38.0 s (budget 60 s).

## Findings
1. **No failures and no flakes on the swept surface.** The QA-49 route-abort / reload tests, PERF-10, both service-worker tests (REV-34, REV-38), PERF-16 challenge booking and QA-45's share test were each stable ×10 beside the hogs.
2. **Timing-budget watch item (no failure): `smoke.spec.ts:145` "pwa → title → … → pause menu" runs on the 90 s config default and took 78.0 s in shard 2.**
   - That is 87 % of its budget, at host load 17–19 on 4 vCPUs. It took 51–60 s at load 6–13.
   - The `--trace on` study puts about 20 s of a 51 s run in one step: line 364 onward, the reference player's level-1 win at ×10 (`expectScreen(page, 'result', { timeout: 60_000 })`). The rest is about 60 short steps (screenshots, settle waits, the unlock / pause flow).
   - The win is frame-rate bound when the page is starved, because `loop.ts` caps a frame at 10 ticks. That explains why it stretches with load.
   - **Classification: timing budget under host starvation, not a race.** CI's dedicated 2-worker runner sits far below this load.
   - No change made. Raising the timeout without a CI-side measurement would be the forbidden kind of fix.
   - Next step if CI ever reports it above about 70 s: split the test at the result screen (the unlock / pause-menu tail as its own test), rather than lifting the budget.
3. `shareLocales.spec.ts:379` peaked at 72 % of its 60 s budget under the same load. Same classification, watch only.

## What changed
- Nothing in `e2e/`. No bug filed.

## Deviations
- **Budget.** The sweep ran 04:04–04:56, about 52 min including the budget study, against the ~40 min bound. Economy + smoke was cut from `--repeat-each 5` to 3 to stay near the bound. Shard 2 still overran the harness's 590 s cap at host load about 19 and was killed after 83/85 tests. The 2 unrun tests (both tutorial.spec, outside the swept surface) were then run on their own beside the hogs and passed.
- **Orphaned preview server.** The killed run left its `vite preview` on port 4192 behind. It was killed by pid. `run.sh` now runs Playwright in the background under the trap, so a timeout kills Playwright too.
