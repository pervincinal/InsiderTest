# QA-35-R stall hunt: the longest main-thread task of the ×10 autoplay replay test (2026-12-08, Day 81, qa-engineer)

## Verdict

**No cause found in game code; the trap stays.** The stall of CI run 184 is not a long task of the ×10 frame loop and not runner load:

- The longest main-thread task of the test, measured 60 times under CI-like load, is **170 ms** (median 86–119 ms per pass), and it is always the **first play frame** (13–42 ms after `autoplay()`); every later task is ≤ 66 ms. Nothing approaches seconds.
- Slowing the renderer 16× (CDP CPU throttle, beside 2 hogs) stretches that task to 1.3–2.2 s and the whole match to 35–41 s — still inside the 75 s poll, and `page.evaluate` still answers in ≤ 2.1 s. A load explanation needs a renderer slowed ≥ 30× for 80 s.
- The CI log shows the opposite of a starved runner: the other worker's nine tests in the same 82 s ran at 1.0–1.25× the durations of this (hogged) host.
- The sim + AI path of this test is deterministic (level 15, seed 1: 43 800 ms of sim in all 82 local runs, 82/82 verified by hash), so a loop in `src/sim` or `src/ai` would hang every run, not 1 in several hundred.

What is left is a renderer that stopped answering after it had answered `'play'` at least once — the QA-35 shape — on chromium-1134, which this host cannot run. No timeout, retry or src/ change is proposed. One instrumentation follow-up is proposed (§6) so the next occurrence says *when* the page stopped and whether its main thread was spinning or blocked.

Not verified here: anything on browser build 1134, and the trace of the failed test (the artifact exists, the download is refused by this environment's proxy).

## 1. What CI run 184 says (job log of attempt 1, shard 2/2, read through the REST API)

Job `e2e (shard 2/2)`, id 146403246328, 04:40:20 → 04:49:30 UTC, 84 passed / 1 failed. The failure block:

```
Expected: "result"
Received: "play"
Timeout 75000ms exceeded while waiting on the predicate
[screen-stall] … "at": "2026-12-07T04:44:42.673Z", "pageClosed": false, "hung": true, "surface": false, "samples": [null, null],
"verdict": "page.evaluate did not answer within 5000 ms: the main thread is not running JS (QA-35 signature — reopen QA-35)"
```

Reading:

- `Received: "play"` — the poll was answered at least once with `'play'` (QA-46: a poll that never resolves prints no Received line). So the page booted, the level chunk loaded and the play screen was current; the page stopped answering *later*. The log does not say when (see §6).
- Timeline: test 28 ended 04:43:25.6 → test 29 (`replay.spec.ts:94`) started; the dump is stamped 04:44:42.7 = 77.0 s later, i.e. ≈ 2 s of boot + the 75 s poll (local boot: 1.7–1.9 s). Boot was normal. The dump's evaluate then got no answer for 5 s; the test was reported at 04:44:48.0, 0.3 s after that — context teardown was immediate, so the browser process was alive (as in QA-35's local catch: teardown 200 ms).
- `surface: false` is only the default of a hung dump, not a finding.
- After the failure the same worker slot (a fresh worker process and browser) ran `replay.spec.ts:125` (daily, ×10 autoplay) in 12.2 s and `:182` (lose bot ×20, continue) in 10.2 s.

## 2. Measurement: the longest main-thread task of that test

**Rig.** Scratch harness outside `e2e/` (so nothing in the tracked tree changed): `<scratchpad>/qa35r/harness.mjs`, plain `playwright-core` from `tower-clash/node_modules`, one browser process per "worker", a fresh context per run with the chromium project's settings (Pixel 5 metrics, `serviceWorkers: 'block'`), scratch `vite build` of the working tree (HEAD `a2158e2`, src/ = run 184's `8ec5e93` — the commits since are docs / qa) served by `vite preview` on port 4190. Each run does what `replay.spec.ts:94` does: boot, `loadLevel(15, 1)` + `setSpeed(10)` + `autoplay()` in one evaluate, poll `getScreen()` every 250 ms for `'result'` (75 s budget, each evaluate raced against 5 s as the dump does), then `verifyReplay(getReplay())`. Installed with `page.addInitScript`:

- `PerformanceObserver({ type: 'longtask', buffered: true })`;
- a frame log — `requestAnimationFrame` wrapped: gap since the previous callback and JS time inside the callback;
- a 20 ms `setInterval` heartbeat: the lateness of a beat is main-thread blockage from any source, JS or native;
- spec side: the round-trip time of every `getScreen()` evaluate.

Numbers below are for the match window (from the `autoplay()` evaluate to the result screen). Host: 4 vCPUs. Browser: the local headless shell, build **1243** (reports `153.0.8010.12`), not CI's 1134.

**Passes.** Hogs are `node -e 'for(;;){}'` ×2, 92 % CPU each for the whole pass, started and killed by the pass script; afterwards `pgrep -f "for(;;)"` was empty (exit 1).

| Pass | Shape | Runs | Reached result / verified | Hung | Page errors | 1-min load |
|---|---|---|---|---|---|---|
| A1 | 2 workers × 10 (two level-15 matches side by side) + 2 hogs | 20 | 20 / 20 | 0 | 0 | 1.8 → 4.7 |
| A2 | same again, with per-task timestamps | 20 | 20 / 20 | 0 | 0 | 2.9 → 4.9 |
| B | run 184's shape: 1 worker × 20 on this test; beside it a real Playwright run (`CI=1`, 1 worker, port 4191) of the specs that ran beside it on CI — review, saveFailing, share, shareLocales (12/12 passed) — + 2 hogs | 20 | 20 / 20 | 0 | 0 | 2.7 → 5.8 |
| C-full | 2 workers × 5 on full Chromium 1243 `--headless=new` + 2 hogs | 10 | 10 / 10 | 0 | 0 | 4.3 → 5.0 |
| C-4× / 8× / 16× | 2 workers × 3 each, `Emulation.setCPUThrottlingRate` + 2 hogs | 6 + 6 + 6 | 18 / 18 | 0 | 0 | 4.1 → 4.9 |

**Longest task and distribution (ms; min / median / p90 / max over the runs of a pass).**

| Metric | A1 (n = 20) | A2 (n = 20) | B (n = 20) | C-full (n = 10) |
|---|---|---|---|---|
| **max long task of the run** | 78 / 118.5 / 133 / **170** | 77 / 86 / 105 / 117 | 71 / 91.5 / 123 / 141 | 76 / 86.5 / 118 / 118 |
| long tasks per run (≥ 50 ms) | 1 / 4 / 7 / 14 | 1 / 1 / 4 / 8 | 1 / 1 / 4 / 5 | 1 / 2 / 3 / 3 |
| max frame gap | 80 / 120 / 133 / 172 | 78 / 87 / 106 / 121 | 72 / 94 / 126 / 142 | 78 / 89 / 121 / 121 |
| JS per frame, max | 50 / 77 / 89 / 112 | 49 / 55 / 74 / 80 | 48 / 60 / 87 / 94 | 49 / 58 / 81 / 81 |
| JS per frame, p99 | 11.5 / 16.8 / 34.8 / 46.7 | 9.3 / 12.6 / 15.9 / 19.3 | 10.5 / 12.9 / 17.5 / 19.1 | 9.4 / 12.1 / 15.0 / 15.0 |
| JS per frame, median | 2.7 / 3.1 / 4.0 / 4.8 | 2.3 / 2.7 / 2.9 / 3.2 | 2.3 / 2.8 / 3.7 / 3.7 | 2.5 / 2.8 / 3.2 / 3.2 |
| heartbeat lateness, max | 82 / 140 / 181 / 192 | 64 / 101 / 131 / 142 | 73 / 102 / 149 / 178 | 73 / 95 / 131 / 131 |
| `getScreen()` round trip, max | 30 / 44 / 61 / 67 | 28 / 39 / 52 / 57 | 18 / 42 / 103 / 110 | 31 / 38 / 52 / 52 |
| wall to result | 5111 / 5202 / 5450 / 5514 | 5073 / 5132 / 5201 / 5237 | 5105 / 5166 / 5307 / 5396 | 5048 / 5170 / 5395 / 5395 |
| `verifyReplay` (whole match re-run, sync) | 16 / 27 / 51 / 66 | 16 / 32 / 50 / 51 | 14 / 27 / 45 / 47 | 18 / 32 / 57 / 57 |

Pooled long tasks (passes with timestamps):

| Pass | Tasks | 50–75 ms | 75–100 | 100–150 | ≥ 150 |
|---|---|---|---|---|---|
| A2 | 38 | 18 | 17 | 3 | 0 |
| B | 36 | 17 | 11 | 8 | 0 |
| C-full | 17 | 6 | 6 | 4 | 0 |

**Where the longest task is.** In all 50 runs with timestamps the run's longest task starts 13–48 ms after the `autoplay()` evaluate: the first play frame (the one frame per run with > 50 ms of JS in the rAF callback; `workOver50` is 0 or 1 in every run). After the first 400 ms the longest task is ≤ 66 ms (A2), ≤ 65 ms (B), ≤ 56 ms (C-full), and 9 of 20 runs have any at all. Which code the first frame spends its 50–110 ms in was not profiled (it is not near seconds); `perf.spec.ts:531` already gates the ground-image build.

**Scaling (C, 2 hogs + CPU throttle; 6 runs each).**

| Throttle | Max long task (min / median / max) | JS per frame, median | `getScreen()` round trip, max | Wall to result (min–max) | Longest task after the first 400 ms |
|---|---|---|---|---|---|
| 4× | 333 / 506 / 555 | 19 | 353 | 10.8–13.4 s | ≤ 226 |
| 8× | 716 / 955 / 1014 | 40 | 843 | 19.1–23.0 s | ≤ 418 |
| 16× | 1269 / 1570 / **2164** | 70 | 2117 | 35.2–40.5 s | ≤ 852 |

The long task is the same first frame, scaling linearly (≈ 100 ms × rate). At 16× the match still ends in 35–41 s (the 10-ticks-per-frame cap holds the sim near 1.2 sim-s per wall-s), the heartbeat's worst lateness is 2.5 s, and no evaluate takes 5 s. To exhaust 75 s **and** leave an evaluate unanswered for 5 s by slowness alone, this renderer would need ≈ 30–40× for 80 s.

## 3. Can the ×10 frame loop hold the main thread for seconds? (code read)

- `src/ui/loop.ts` `GameLoop.advance`: real dt is clamped to 250 ms, × speed 10 = 2500 ms of accumulator = 50 ticks, then `MAX_TICKS_PER_FRAME = 10` cuts it to 10 and **drops the backlog** (`this.acc = ticks * C.TICK_MS`). One frame therefore runs at most 10 × (`beforeTick` AI hook + `step`) and one `onEvents`; there is no catch-up spiral.
- `src/ui/play.ts` `update`: one `loop.advance`, one `ring.record(snapshot())` (the ring clones at most once per interval), the stalemate checks, then one draw. `runAi` plans only on AI ticks (`isAiTick`) for the enemies and the reference player.
- Replay recorder: `onCommand` is one array push per command (`replayLog.push({ t, c, a })`); `src/sim/replay.ts` serialises on `getReplay()` only. `verifyReplay` re-runs the whole match synchronously, after the result screen — measured 14–66 ms.
- Loops read for termination: `src/sim/step.ts:201` / `:309` (accumulator minus a positive interval per pass), `src/ai/common.ts:472` (`t` advances to `segEnd` or returns), `src/sim/snapshot.ts:101` / `:107` (pop / shift), `src/render/widgets.ts:165` / `:193` and `src/render/hudOverlays.ts:338` (text fit: `textPx` rounds to 0.01 px and clamps at `MIN_TEXT_PX`, so the size reaches the floor and stops at every `TEXT_SCALES` step; the hudOverlays one is the defeat tip, not on a win's path).
- Measured cost of a ×10 frame: median 2.3–4.8 ms, p99 9–47 ms (table above).
- Determinism: this test replays one fixed input (level 15, seed 1, same build). Sim + AI produced 43 800 ms and a verified hash in 82/82 runs here, and CI's own 1134 browser re-ran the node-recorded level-15 fixture to the recorded hash in the same shard run (test 26, passed). A non-terminating sim or AI loop would be every run, on every engine.

No code path found that can take seconds.

## 4. Can this host run chromium-1134?

No. On disk: `/opt/pw-browsers/chromium-1243`, `/opt/pw-browsers/chromium_headless_shell-1243`, `ffmpeg-1011`. `node_modules/playwright-core/browsers.json` names revision 1134 (129.0.6668.29) and the registry knows only the CDN mirrors (`playwright.azureedge.net` and two siblings, or `PLAYWRIGHT_DOWNLOAD_HOST`) — a download, not an offline path; nothing was downloaded and `playwright install` was not run. A `chromium-1134` directory left in the scratchpad by an earlier session (`day57/qa/browsers/`) is a 118-byte shell stub that execs the 1243 headless shell, not a 1134 binary. The Docker CLI is installed but no daemon runs, so the CI image cannot be started either. Every number in §2 is build 1243.

## 5. Did shard 2 have heavier neighbours than the local runs?

Shard split (`playwright.config.ts` comment + the workflow note above job `e2e`): `--shard=2/2` takes whole files in path order from `layers.spec.ts` to `weeklyMilestones.spec.ts`; two workers, `fullyParallel: false`, so each worker walks one file at a time. Run 184's shard 2: 85 tests, 04:41:52 → 04:49:26 (7.6 min).

The other worker during the failing test's 82 s (04:43:25.6 → 04:44:48.0), from the completion stamps and durations in the log:

| Finished (UTC) | Test | CI | Pass B here (1 worker, 2 hogs) |
|---|---|---|---|
| 04:43:30.7 | `lazy.spec.ts:555` (430×932) | 7.6 s | — |
| 04:43:38.3 | `review.spec.ts:107` | 7.6 s | 6.8 s |
| 04:43:45.8 | `review.spec.ts:113` | 7.4 s | 6.6 s |
| 04:43:52.7 | `saveFailing.spec.ts:62` | 7.0 s | 6.1 s |
| 04:43:58.8 | `saveFailing.spec.ts:105` | 6.0 s | 6.0 s |
| 04:44:03.2 | `saveFailing.spec.ts:122` | 4.5 s | 4.0 s |
| 04:44:11.2 | `share.spec.ts:127` | 8.0 s | 7.4 s |
| 04:44:17.7 | `share.spec.ts:154` | 6.5 s | 6.8 s |
| 04:44:27.4 | `share.spec.ts:171` | 9.7 s | 9.1 s |
| 04:44:45.7 | `shareLocales.spec.ts:379` az | 18.2 s | 14.5 s |

Not heavier: these are light menu / result-card tests (the shard's heavy ones — `perf.spec`, `shopLayout`, `smoke` — ran before or after), and each took 1.0–1.25× its duration on this host with two hogs. The neighbouring worker was served normally for the whole stall, as in run 118 (camera.spec at normal speed beside the hung economy test). Pass B replays exactly this pairing 20 times: 20/20, longest task 141 ms.

## 6. Conclusion and proposals

**Conclusion: no cause found, trap stays.** The ×10 autoplay loop cannot produce the stall (max task 170 ms under CI-like load, 2.2 s at 16× throttle), the sim / AI path is deterministic and clean, and the runner was not starved. Evidence points away from game code and toward the renderer of that one page stopping (five occurrences of this shape since 2026-11-05 — CI runs 118, 148, 155 and 184 on build 1134 and one local catch on build 1194 — on a different screen each time); that part is an inference — no stack and no trace were read. QA-35-R should stay open as "not reproducible on 1243" or be closed with the same disposition as QA-35.

**No test-side mitigation proposed.** A longer evaluate timeout or a yield in the test would not have helped: the poll had 75 s for a 5 s match and the page never came back.

**Proposed follow-up (instrumentation only, owner QA, `e2e/helpers/screenPoll.ts`; not done today):**

1. **When did it stop.** `expectScreen` keeps the time and value of the last answered poll and the count of answers, and puts them in the dump (`lastAnswerAt`, `lastAnswer`, `answers`). Run 184 would then say whether the page died on the first play frame (QA-35's local catch), mid-match or at the result beat. Free.
2. **Spinning or blocked.** When the dump's evaluate is `hung`, before giving up: (a) a browser-level CDP session, `SystemInfo.getProcessInfo` twice 1 s apart — the renderer's `cpuTime` rising ≈ 1 s per s means a JS or native busy loop, flat means blocked or descheduled; (b) `Debugger.pause` on the page session, bounded at 3 s — a `Debugger.paused` event gives the JS stack (mappable through the dist's hidden maps, as `e2e/tools/hunt.mjs` does), no event means the main thread is not in JS. Both calls checked today on the 1243 headless shell against a page spinning in `while (Date.now() < end);`: renderer `cpuTime` 520 → 1520 ms over 1 s, pause acknowledged in 2 ms with the frame `spinHere@0:61`. Not checked on 1134. Cost: ≤ 5 s more on a test that has already failed.
3. **The trace.** Someone with artifact access opens `playwright-report-e2e-shard-2` of run 184 attempt 1 (artifact id 16029409194, 26.6 MB, not expired on 2026-12-08): the failed test's `trace.zip` holds the time of the last answered `getScreen()` and the last screencast frame, which answers item 1 for this occurrence.

## Housekeeping

- Nothing under `tower-clash/` or `.github/` was changed; no spec was added to `e2e/` (the harness lived in the scratchpad), nothing built into `tower-clash/dist`, nothing committed. `git status` shows only this file.
- Ports used: 4190 (harness preview, stopped), 4191 (pass B's Playwright preview, ended with the run). Hogs killed; `pgrep -f "for(;;)"` empty.
- Raw data: `<scratchpad>/qa35r/passA-first.jsonl`, `passA.jsonl`, `passB.jsonl`, `passC-t{4,8,16}.jsonl`, `passC-full.jsonl`, `passB-neighbours.log`, `harness.mjs`, `summ.py`, `probe.mjs`; the CI job log `<scratchpad>/ci/shard2-a1.log`.
- `npm run check` / the full e2e were not run today in this session (no tracked code changed; this item was the hunt).
