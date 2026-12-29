import { readFile, readdir } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Browser, CDPSession, Page } from '@playwright/test';

/*
 * Diagnosable screen polls (QA-46). Two one-off CI stalls in three days (run 155 daily.spec.ts:99 —
 * PLAY tap → `expect.poll(screen) → 'levelSelect'` timed out at 15 s with no received value in the log;
 * run 148 share.spec.ts:126 — `winLevel1` never reached 'result' in 75 s) left nothing to read but the
 * timeout: no page error, no `RENDERER HUNG`, not reproducible. `expectScreen` is `expect.poll(screen)`
 * with the same timeout / intervals, plus a one-shot dump when the poll times out:
 *   - page side, `window.__towerclash.stallDump()` (src/debug.ts, read-only): the current screen,
 *     `chunkFailures` of the lazy chunks (lazyScreens / enMenus / ai / result / hudOverlays / level:N),
 *     whether a LoadingScreen is current and for how long, `transitionDone()`, the rAF loop's last frame
 *     time against `performance.now()`, `document.visibilityState` / `hasFocus()` / `navigator.onLine`,
 *     and the running match's tick / timeMs / held / paused / outcome — read TWICE, `SAMPLE_GAP_MS` apart
 *     in one `evaluate`, so a frame time or sim time that moved between the reads says "alive but slow"
 *     and one that did not says "stopped";
 *   - spec side: the expected screen, the poll's timeout, the wall clock, the page URL.
 * The `evaluate` is raced against `DUMP_EVALUATE_MS`: a main thread that never answers is itself the
 * finding (`hung: true`, the QA-35 signature — reopen QA-35), and the dump never eats the test budget.
 * The dump is attached to the test as `screen-stall.json` (in the HTML report / trace artefact a human
 * downloads) AND appended to the failure message, so the plain `list` reporter log carries it too.
 *
 * How to read one: `chunkFailures.lazyScreens > 0` / `toast: "Load failed"` → chunk-failed;
 * `frame.sinceLastFrameMs` growing across the two samples, or `hung: true` → the renderer's main thread
 * stopped (page-starved / hung); `match.timeMs` equal in both samples while `frame` moves → sim-stalled
 * (held / paused / resultPending tell which); screen still the one before the tap with frames and
 * `transitionDone: true` → the tap was lost (hit region / slide hold).
 *
 * QA-35-R1 (2026-12-08): CI run 184's dump said only `hung: true` — not when the page stopped, nor what its
 * main thread was doing — and the trace artefact cannot be read from our sessions, so the job log has to
 * carry the diagnosis. Three more readings, all spec side:
 *   - `lastAnswer` (every dump): `expectScreen` wraps its poll function and keeps the time and value of the
 *     last answered `getScreen()` plus how many polls were asked / answered. `msBeforeTimeout` ≈ the poll's
 *     whole timeout with `answers: 1` → the page died right after its first answer (the first play frame);
 *     a few hundred ms → it was answering until the end (slow or wrong screen, not dead).
 *   - `renderer` (`hung` only): a browser-level CDP session reads `SystemInfo.getProcessInfo` twice,
 *     `CPU_SAMPLE_GAP_MS` apart. The renderer's cpuTime rising about as fast as the wall clock → `spinning`
 *     (a JS or native busy loop); flat → `blocked` (waiting on something, or descheduled). CDP has no
 *     target → pid mapping, so every renderer process of the browser is listed; one test's context has one
 *     page, so there is normally one (`matched: 'sole renderer'`).
 *   - `stack` (`hung` only): where the main thread is, through the CDP session Playwright itself already
 *     holds on the page (reached through the in-process server object — private API of the pinned
 *     @playwright/test 1.47.2, guarded: if it is not there the field says so). It has to be that session:
 *     measured on build 1243, a session attached AFTER the hang (`context.newCDPSession`) is never serviced —
 *     the renderer binds a new session on its main thread — and `Debugger.enable` is not serviced on a busy
 *     main thread either, only the commands Chromium dispatches as a V8 interrupt (`Debugger.pause`,
 *     `Runtime.terminateExecution`, …). So:
 *       1. `Debugger.pause`, at most `PAUSE_WAIT_MS`. No answer → `inJs: false`: the main thread is not
 *          executing JS (native code / a blocked call — a sync XHR that is never answered reads like this).
 *       2. Answered `Debugger agent is not enabled` → `inJs: true`: V8 serviced the interrupt, so JS is
 *          running, but an un-armed debugger cannot pause it. `Runtime.terminateExecution` then kills the
 *          running JS task (the test has already failed; the page is of no further use to it), which lets
 *          the queued `Debugger.enable` through. If the page answers `evaluate` again — TWICE,
 *          `RECOVERY_CONFIRM_GAP_MS` apart (QA-35-R3: without tracing a single evaluate is answered between
 *          two frames of a loop that is back on the next one; an answer the second ask does not confirm counts
 *          as "the loop came back", and the note says so) → `recovered: true`
 *          with one page-side `stallDump()` in `afterTerminate`. That is also what a loop inside a game
 *          frame gives: src/main.ts re-arms `requestAnimationFrame` at the END of a frame, so the frame loop
 *          dies with the terminated task — `afterTerminate.frame.sinceLastFrameMs` is then how long ago the
 *          hang began and `match.tick` / `timeMs` where the sim stopped, but there is no stack. If the page
 *          does not answer → the loop came back (one re-armed before it spins): `Debugger.pause` again, and
 *          the top `STACK_FRAMES` call frames are it.
 *       3. Answered with `Debugger.paused` → the debugger was armed before the hang (`armDebugger(page)`,
 *          which `expectScreen` calls under `QA35_DEBUGGER=1` — off by default, no CI job sets it: an
 *          enabled debugger is a different V8 configuration and the suite must test the shipped one):
 *          the frames are the exact stack of the hang, no termination needed.
 *     Frames are `fn@file:line:col` (1-based, as in a V8 stack; the file is the dist chunk — map it through
 *     the build's hidden source maps as e2e/tools/hunt.mjs does). The CPU samples are taken BEFORE any of
 *     this (a paused or terminated renderer burns no CPU); the debugger is resumed and disabled after.
 * Every step is in its own try / catch behind its own timeout and a failure is a string in the dump; the
 * whole hung probe is capped at `HUNG_PROBE_MS` (measured on 1243: ≈ 1.0–1.1 s for a JS loop,
 * ≈ 1.7 s for one that comes back after the termination, ≈ 3.0 s for a blocked page; since QA-35-R3's second
 * ask ≈ 1.2 s for a recovered loop and ≈ 1.9 s for one that comes back untraced). REV-0u (2026-12-13): every wait
 * of the terminate / confirm loop is clamped to the probe's deadline when it STARTS (the confirm wait after its
 * gap), a confirmation the budget cut short reads `recovered` absent ("unknown") instead of "the loop came back",
 * a rejected evaluate is asked afresh instead of waited on for ever, and no termination is started with less
 * than `AFTER_TERMINATE_MS` left. Only CDP that Chromium 129 (CI's build 1134)
 * has; any other browser (the webkit-iphone project) gets `skipped: …` strings. On `hung` the base dump is
 * also printed to stdout before the probe starts: a 75 s poll + 5 s evaluate + up to 5 s of probe is close
 * to the 90 s test budget, and a test timeout would otherwise take the whole failure message with it.
 *
 * QA-35-R4 (2026-12-29): CI run 52266543685 read `blocked` (renderer cpuTime 3030 → 3040 ms in 1002 ms, no answer to
 * `Debugger.pause`) and could say no more: what does a main thread that is not in JS wait on? Two more readings,
 * both inside the same `hung`-only probe, read-only, nothing on a healthy test:
 *   - `renderer.others` (`hung` only): the browser, GPU and every other non-renderer process over the SAME two
 *     `SystemInfo.getProcessInfo` reads (the answers always carried them; R1 kept only `renderer`) — a GPU process
 *     at a full core while the renderer is flat says "waiting on a busy GPU process"; everything flat says nothing
 *     is working for it.
 *   - `threads` (`hung` + `blocked` + Linux only): `/proc/<pid>/task/<tid>/{stat,wchan,syscall,schedstat}` of the
 *     renderer(s) and the GPU process, snapshotted right after each of the two CPU reads (the second only once the
 *     verdict is `blocked`). Per thread: state letter (R running / S sleeping / D uninterruptible / T stopped),
 *     the kernel wait channel and the syscall it sits in (where readable), and over the window its CPU and its
 *     run-queue wait (schedstat). The main thread (tid = pid, marked `*`) is the one that matters: S in a futex →
 *     waiting on a lock / an event (a sync IPC reply is awaited that way); S in poll / epoll → its message loop
 *     is idle; R with run-queue wait ≈ the window → descheduled (starved runner); D → stuck in the kernel.
 *     `threads.reading` puts that next to the GPU / browser numbers. Each snapshot is capped at `PROC_READ_MS`; a
 *     file the kernel will not show (wchan / syscall need ptrace access) is left out of its line, not an error.
 */

/** Longest the dump's `page.evaluate` may take before the dump reports a hung main thread instead. */
export const DUMP_EVALUATE_MS = 5_000;
/** What `expect.poll` waits without `timeout`: playwright.config.ts `expect: { timeout: 15_000 }` (reported in the dump only; the poll itself keeps Playwright's own default). */
export const DEFAULT_EXPECT_TIMEOUT_MS = 15_000;
/** Gap between the two page-side samples (one frame at 60 Hz is 16 ms; 5 sim ticks at ×1 are 250 ms). */
export const SAMPLE_GAP_MS = 300;
/** QA-35-R1 hard cap on the whole `hung`-only probe (renderer CPU samples + debugger pause). */
export const HUNG_PROBE_MS = 5_000;
/** Gap between the two `SystemInfo.getProcessInfo` reads. */
export const CPU_SAMPLE_GAP_MS = 1_000;
/** Longest wait for the answer to the first `Debugger.pause` (an error, or `Debugger.paused` when armed). */
export const PAUSE_WAIT_MS = 2_000;
/** Call frames kept from the paused stack. */
export const STACK_FRAMES = 15;
/** A renderer using at least this share of one core between the CPU samples is `spinning`. */
export const SPINNING_CORE_SHARE = 0.5;
/** Step budgets inside the probe: the browser CDP session, one `getProcessInfo` read, `Debugger.resume`. */
const BROWSER_SESSION_MS = 800;
const CPU_READ_MS = 400;
const RESUME_MS = 150;
const TERMINATE_MS = 500;
/** After a `Runtime.terminateExecution`: the wait for the page to answer `evaluate` or let `Debugger.enable` through. */
const AFTER_TERMINATE_MS = 300;
/** Terminations tried while the loop keeps coming back ahead of the queued `Debugger.enable`. */
export const TERMINATE_ROUNDS = 3;
const SECOND_PAUSE_MS = 700;
/** REV-0u: after the terminate loop gave up, a last short wait for a `Debugger.enable` that is just getting through. */
const ENABLE_GRACE_MS = 50;
/**
 * REV-0u: what `pauseForStack` leaves of `HUNG_PROBE_MS` — its `finally` may still spend `RESUME_MS` on
 * `Debugger.resume` after its deadline, and the cap must not land on a probe that is only tidying up.
 */
const PROBE_TAIL_MS = 100 + RESUME_MS;
/**
 * QA-35-R3: after one answered `evaluate`, the wait before the second one that confirms the recovery — six
 * frames at 60 Hz, so a loop that re-arms itself per frame (or on a short timer) is spinning again by then.
 */
export const RECOVERY_CONFIRM_GAP_MS = 100;
/** Longest wait for that second answer (a page that really recovered answers in a few ms; the first got `AFTER_TERMINATE_MS`). */
export const RECOVERY_CONFIRM_WAIT_MS = 400;
/** `armDebugger`: longest wait for `Debugger.enable` on a healthy page. */
const ARM_MS = 1_000;
/** QA-35-R4: longest one `/proc/<pid>/task` snapshot of one process may take (a readdir + four small files per thread). */
export const PROC_READ_MS = 250;
/** QA-35-R4: renderer processes whose threads are read (a one-page context has one; the rest are listed by cpuTime only). */
export const THREAD_RENDERERS = 2;
/** QA-35-R4: USER_HZ — `/proc/…/stat` utime / stime are in 1/100 s on every Linux ABI. */
const MS_PER_TICK = 10;

export interface ExpectScreenOptions {
  /** Poll timeout in ms (Playwright's `expect.timeout`, 15 s, when omitted — exactly as `expect.poll`). */
  timeout?: number;
  /** Poll intervals in ms (`expect.poll`'s default ladder when omitted). */
  intervals?: number[];
  /** Custom failure message, as `expect.poll`'s. */
  message?: string;
}

/** Page-side sample (`StallDump` in src/debug.ts); typed loosely here — the spec files import nothing from src/. */
type PageSample = Record<string, unknown> & { nowMs?: number; screen?: string };

/** What `expectScreen`'s wrapped poll function keeps (QA-35-R1). */
export interface PollTracker {
  /** Poll function calls started. */
  asked: number;
  /** Calls that resolved with a screen name. */
  answers: number;
  lastValue: string | null;
  /** `Date.now()` of the last resolved call. */
  lastAtMs: number | null;
}

export interface LastAnswer {
  /** Polls that got a screen name back / polls started (`asked - answers` > 1 → several evaluates never returned). */
  answers: number;
  asked: number;
  /** The last screen name the page answered with (null: it never answered). */
  value: string | null;
  /** Wall clock of that answer. */
  at: string | null;
  /** How long before the poll gave up that answer came. */
  msBeforeTimeout: number | null;
}

export interface RendererProcessDelta {
  pid: number;
  /** Cumulative cpuTime (ms) at the two reads; null where the process was not listed. */
  cpuMs: [number | null, number | null];
  deltaMs: number | null;
  /** `deltaMs / gapMs`: 1 = one core busy for the whole gap. */
  coreShare: number | null;
}

export interface RendererProbe {
  /** `spinning`: a renderer's cpuTime advanced ≥ `SPINNING_CORE_SHARE` of the gap; `blocked`: none did. */
  verdict: 'spinning' | 'blocked';
  gapMs: number;
  /** CDP gives no target → pid mapping: `sole renderer`, or all renderer processes of this browser listed. */
  matched: string;
  processes: RendererProcessDelta[];
  note?: string;
  /**
   * QA-35-R4: every non-renderer process of the browser over the same two reads — `browser`, the GPU process,
   * utilities (network service, storage, …) — browser first, then GPU, then by pid.
   */
  others?: ProcessCpuDelta[];
}

/** QA-35-R4: a non-renderer process over the two `getProcessInfo` reads (`type` as Chromium names it). */
export interface ProcessCpuDelta extends RendererProcessDelta {
  type: string;
}

/** QA-35-R4: one thread as `/proc/<pid>/task/<tid>/…` shows it at one snapshot. */
export interface ThreadSample {
  tid: number;
  comm: string;
  /** stat's state letter: R running / S sleeping / D uninterruptible / T, t stopped / Z, X dead (`?` unreadable). */
  state: string;
  /** utime + stime in ms (10 ms resolution); null when stat was unreadable. */
  cpuMs: number | null;
  /** schedstat: ns on a CPU / ns runnable but waiting on the run queue (null without schedstat). */
  runNs: number | null;
  waitNs: number | null;
  /** The kernel function it sleeps in (null: running, or not shown without ptrace access). */
  wchan: string | null;
  /** The syscall it is in (`futex`, `#n` unnamed, `running`, `none`); null when not shown. */
  syscall: string | null;
}

/** QA-35-R4: the main thread (tid = pid) of one process over the window. */
export interface MainThread {
  state: string;
  wchan: string | null;
  syscall: string | null;
  /** CPU used in the window (schedstat when there, else stat's ticks); null when not in both snapshots. */
  cpuMs: number | null;
  /** Run-queue wait in the window (schedstat only): runnable but not given a CPU. */
  runqMs: number | null;
}

/** QA-35-R4: one process's threads over the window. */
export interface ProcessThreads {
  pid: number;
  role: 'renderer' | 'gpu';
  /** null: tid = pid was not readable (the process is gone, or /proc refused). */
  main: MainThread | null;
  /** `tid[*] comm state [wchan=…] [sys=…] cpu+Nms [runq+Nms]` at the second snapshot, main (`*`) first, then by CPU used. */
  threads: string[];
  /** Why a snapshot is missing (unreadable /proc, timeout). */
  error?: string;
}

/** QA-35-R4: the `threads` block of a `blocked` hung dump (Linux). */
export interface ThreadsProbe {
  /** ms between the two snapshots. */
  gapMs: number;
  processes: ProcessThreads[];
  /** Waiting / descheduled / in the kernel, next to what the GPU and browser processes did meanwhile. */
  reading: string;
}

export interface StackProbe {
  /** The first `Debugger.pause` was answered: V8 serviced the interrupt, i.e. the main thread is executing JS. */
  inJs: boolean;
  /** ms until that answer (or the wait that ran out). */
  answeredAfterMs: number;
  /** The debugger was enabled before the hang (`armDebugger`), so `frames` is the hang itself. */
  armed: boolean;
  /** How many times `Runtime.terminateExecution` was sent (un-armed, in JS). */
  terminations?: number;
  /**
   * After the termination the page answered `evaluate` again, twice `RECOVERY_CONFIRM_GAP_MS` apart (QA-35-R3): a
   * one-off loop, nothing left to pause. `false`: it did not (the loop came back, or nothing answered). Absent
   * after a termination (REV-0u): unknown — one answer, and the probe's budget ran out before the second ask
   * could confirm or refute it (the note says so).
   */
  recovered?: boolean;
  /** One page-side `stallDump()` from the recovered page (the first of the two answers) — or, with `recovered` absent, the one unconfirmed answer. */
  afterTerminate?: PageSample | null;
  /** Depth of the paused stack; `frames` holds its top `STACK_FRAMES`. */
  totalFrames: number;
  /** `fn@file:line:col`, innermost first (1-based line and column). */
  frames: string[];
  /** How to read this block. */
  note: string;
}

export interface ScreenStallDump {
  expected: string;
  timeoutMs: number;
  at: string;
  /** QA-35-R1: the last answered poll (absent only when `collectStallDump` is called without a tracker). */
  lastAnswer?: LastAnswer;
  url: string;
  pageClosed: boolean;
  /** The dump's own `evaluate` did not answer within `DUMP_EVALUATE_MS`: the main thread is not running JS. */
  hung: boolean;
  /** `window.__towerclash` present with `stallDump` (false on a page that never finished booting the debug chunk). */
  surface: boolean;
  /** First page-side sample, then one `SAMPLE_GAP_MS` later (null when hung / no surface). */
  samples: [PageSample | null, PageSample | null];
  /** Spec-side verdict from the two samples (a hint for the reader, not a judgement). */
  verdict: string;
  error?: string;
  /** QA-35-R1, `hung` only: the renderer's CPU between two reads, or why it could not be read. */
  renderer?: RendererProbe | string;
  /** QA-35-R1, `hung` only: the main thread's JS stack from a bounded `Debugger.pause`, or why there is none. */
  stack?: StackProbe | string;
  /**
   * QA-35-R4, `hung` only: thread states of the renderer and GPU process (`/proc`, Linux) on a `blocked` verdict;
   * a string when not read (`spinning` — `stack` says where —, not Linux, no renderer reading) or unreadable.
   */
  threads?: ThreadsProbe | string;
  /** QA-35-R1, `hung` only: what the probes above cost (ms). */
  hungProbeMs?: number;
}

/** The current screen's name, as every spec's `screen(page)` reads it. */
export function screenName(page: Page): Promise<string> {
  return page.evaluate(() => window.__towerclash.getScreen());
}

/**
 * `await expect.poll(() => screen(page), opts).toBe(name)` with the stall dump on timeout. Same defaults
 * as `expect.poll` (15 s, Playwright's interval ladder); pass `{ timeout, intervals }` exactly as before.
 */
export async function expectScreen(page: Page, name: string, opts: ExpectScreenOptions = {}): Promise<void> {
  const tracker: PollTracker = { asked: 0, answers: 0, lastValue: null, lastAtMs: null };
  const poll = async (): Promise<string> => {
    tracker.asked++;
    const value = await screenName(page);
    tracker.answers++;
    tracker.lastValue = value;
    tracker.lastAtMs = Date.now();
    return value;
  };
  if (process.env.QA35_DEBUGGER === '1') await armDebugger(page);
  try {
    await expect.poll(poll, opts).toBe(name);
  } catch (err) {
    const lastAnswer = lastAnswerOf(tracker, Date.now()); // a copy: a late answer after this point is not the poll's
    const dump = await collectStallDump(page, name, opts.timeout ?? DEFAULT_EXPECT_TIMEOUT_MS, lastAnswer);
    const json = JSON.stringify(dump, null, 2);
    try {
      await test.info().attach('screen-stall.json', { body: json, contentType: 'application/json' });
    } catch {
      /* outside a test (a fixture after teardown): the message below still carries it */
    }
    const note = `\n\n[screen-stall] expected '${name}' within ${dump.timeoutMs} ms — one-shot dump (QA-46, e2e/helpers/screenPoll.ts):\n${json}\n`;
    if (err instanceof Error) {
      err.message += note;
      throw err;
    }
    throw new Error(`${String(err)}${note}`);
  }
}

/** The dump's `lastAnswer` from the poll tracker, as of `timedOutAtMs` (`Date.now()` when the poll gave up). */
export function lastAnswerOf(tracker: PollTracker, timedOutAtMs: number): LastAnswer {
  return {
    answers: tracker.answers,
    asked: tracker.asked,
    value: tracker.lastValue,
    at: tracker.lastAtMs === null ? null : new Date(tracker.lastAtMs).toISOString(),
    msBeforeTimeout: tracker.lastAtMs === null ? null : Math.max(0, timedOutAtMs - tracker.lastAtMs),
  };
}

/**
 * Two page-side samples `SAMPLE_GAP_MS` apart, bounded by `DUMP_EVALUATE_MS`; on `hung`, the QA-35-R1 probe
 * (`renderer`, `stack`), bounded by `HUNG_PROBE_MS`. Never throws.
 */
export async function collectStallDump(page: Page, expected: string, timeoutMs: number, lastAnswer?: LastAnswer): Promise<ScreenStallDump> {
  const dump: ScreenStallDump = {
    expected,
    timeoutMs,
    at: new Date().toISOString(),
    ...(lastAnswer ? { lastAnswer } : {}),
    url: page.url(),
    pageClosed: page.isClosed(),
    hung: false,
    surface: false,
    samples: [null, null],
    verdict: '',
  };
  if (dump.pageClosed) {
    dump.verdict = 'page closed before the dump';
    return dump;
  }
  try {
    const result = await Promise.race([
      page.evaluate(async (gapMs) => {
        const w = window as unknown as { __towerclash?: { stallDump?: () => Record<string, unknown> } };
        const read = w.__towerclash?.stallDump;
        if (typeof read !== 'function') return { surface: false, samples: [null, null] as [null, null] };
        const a = read();
        await new Promise<void>((resolve) => setTimeout(resolve, gapMs));
        const b = read();
        return { surface: true, samples: [a, b] as [Record<string, unknown>, Record<string, unknown>] };
      }, SAMPLE_GAP_MS),
      new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), DUMP_EVALUATE_MS)),
    ]);
    if (result === 'hung') {
      dump.hung = true;
      dump.verdict = `page.evaluate did not answer within ${DUMP_EVALUATE_MS} ms: the main thread is not running JS (QA-35 signature — reopen QA-35)`;
      await probeHung(page, dump);
      return dump;
    }
    dump.surface = result.surface;
    dump.samples = result.samples;
    dump.verdict = result.surface ? verdictOf(result.samples[0], result.samples[1], expected) : 'window.__towerclash.stallDump missing: the debug chunk never installed (boot did not reach idle?)';
  } catch (e) {
    dump.error = String(e);
    dump.verdict = 'the dump evaluate threw (see error)';
  }
  return dump;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0] ?? '';

/** `p`, or a rejection naming `what` after `ms`; a late settle of `p` is swallowed. */
function bounded<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what}: no answer in ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/**
 * QA-35-R1: on a hung page, read the renderer's CPU twice and try to pause its main thread for a JS stack.
 * Writes `dump.renderer`, `dump.stack` and `dump.hungProbeMs`; capped at `HUNG_PROBE_MS`; never throws.
 */
async function probeHung(page: Page, dump: ScreenStallDump): Promise<void> {
  const t0 = Date.now();
  let open = true; // closed by the cap: a step that finishes later must not rewrite a dump already reported
  const run = async (): Promise<void> => {
    let browser: Browser | null = null;
    let engine = 'unknown';
    try {
      browser = page.context().browser();
      engine = browser?.browserType().name() ?? 'no browser handle (persistent context)';
    } catch (e) {
      engine = `unknown (${errText(e)})`;
    }
    if (!browser || engine !== 'chromium') {
      const note = `skipped: browser is ${engine} (the probe is Chromium CDP only)`;
      dump.renderer = note;
      dump.threads = note;
      dump.stack = note;
      return;
    }
    try {
      // The base dump first, on stdout: if the test's own timeout lands during the probe, the log still has it.
      console.log(`[screen-stall] hung — probing renderer CPU and JS stack (≤ ${HUNG_PROBE_MS} ms); base dump: ${JSON.stringify(dump)}`);
    } catch {
      /* a dump that cannot be printed is still returned */
    }
    const { renderer, threads } = await sampleRenderer(browser);
    if (open) {
      dump.renderer = renderer;
      dump.threads = threads;
    }
    const stack = await pauseForStack(page, t0 + HUNG_PROBE_MS - PROBE_TAIL_MS);
    if (open) dump.stack = stack;
  };
  try {
    await Promise.race([run(), sleep(HUNG_PROBE_MS)]);
  } catch (e) {
    dump.renderer ??= `failed: ${errText(e)}`;
  }
  open = false;
  dump.renderer ??= `not finished within ${HUNG_PROBE_MS} ms`;
  dump.threads ??= `not finished within ${HUNG_PROBE_MS} ms`;
  dump.stack ??= `not finished within ${HUNG_PROBE_MS} ms`;
  dump.hungProbeMs = Date.now() - t0;
}

interface RendererRead {
  atMs: number;
  /** pid → cumulative cpuTime in ms, renderer processes only. */
  cpuMs: Map<number, number>;
  /** QA-35-R4: pid → type and cumulative cpuTime (ms) of every other process in the same answer. */
  others: Map<number, OtherRead>;
}

/** QA-35-R4: a non-renderer process in one `getProcessInfo` answer. */
export interface OtherRead {
  type: string;
  cpuMs: number;
}

/** QA-35-R4: one `/proc` snapshot of the processes whose threads are read. */
interface ThreadSnapshot {
  atMs: number;
  byPid: Map<number, ThreadSample[] | string>;
}

/**
 * Two `SystemInfo.getProcessInfo` reads `CPU_SAMPLE_GAP_MS` apart through a browser-level CDP session; on Linux a
 * `/proc` snapshot of the renderer(s) and GPU process right after each (the second only on a `blocked` verdict,
 * QA-35-R4). Never throws.
 */
async function sampleRenderer(browser: Browser): Promise<{ renderer: RendererProbe | string; threads: ThreadsProbe | string }> {
  let session: CDPSession | null = null;
  let threads: ThreadsProbe | string = 'not read: no renderer reading';
  try {
    session = await bounded(browser.newBrowserCDPSession(), BROWSER_SESSION_MS, 'browser.newBrowserCDPSession');
    const s = session;
    const read = async (): Promise<RendererRead> => {
      const asked = Date.now();
      const { processInfo } = await bounded(s.send('SystemInfo.getProcessInfo'), CPU_READ_MS, 'SystemInfo.getProcessInfo');
      const cpuMs = new Map<number, number>();
      const others = new Map<number, OtherRead>();
      for (const p of processInfo) {
        const ms = Math.round(p.cpuTime * 1000);
        if (p.type === 'renderer') cpuMs.set(p.id, ms);
        else others.set(p.id, { type: p.type, cpuMs: ms });
      }
      return { atMs: (asked + Date.now()) / 2, cpuMs, others };
    };
    const a = await read();
    const linux = process.platform === 'linux';
    const roles = linux ? threadRoles(a) : [];
    // In parallel with the gap, so the CPU window is the one R1 measured (a snapshot takes a few ms, ≤ PROC_READ_MS).
    const snapshot = linux ? snapshotThreads(roles.map(([pid]) => pid)) : null;
    await sleep(CPU_SAMPLE_GAP_MS);
    const before = await snapshot;
    const b = await read();
    const gapMs = Math.round(b.atMs - a.atMs);
    const renderer = rendererReading(a.cpuMs, b.cpuMs, gapMs);
    renderer.others = otherProcesses(a.others, b.others, gapMs);
    try {
      if (!linux || !before) threads = `skipped: /proc thread states are Linux only (platform ${process.platform})`;
      else if (renderer.verdict !== 'blocked') threads = `not read: renderer ${renderer.verdict} (thread states are read on a blocked verdict only; stack says where a busy main thread is)`;
      else if (!roles.length) threads = 'not read: no renderer or GPU process listed at the first read';
      else {
        const after = await snapshotThreads(roles.map(([pid]) => pid));
        const threadGapMs = Math.round(after.atMs - before.atMs);
        const processes = roles.map(([pid, role]) => processThreads(pid, role, before.byPid.get(pid) ?? 'not snapshotted', after.byPid.get(pid) ?? 'not snapshotted'));
        threads = { gapMs: threadGapMs, processes, reading: threadsVerdict(processes, renderer.others, threadGapMs) };
      }
    } catch (e) {
      threads = `failed: ${errText(e)}`;
    }
    return { renderer, threads };
  } catch (e) {
    return { renderer: `failed: ${errText(e)}`, threads };
  } finally {
    session?.detach().catch(() => undefined);
  }
}

/** QA-35-R4: whose threads to read — the first `THREAD_RENDERERS` renderers by pid, then every GPU process. */
function threadRoles(read: RendererRead): [number, ProcessThreads['role']][] {
  const renderers = [...read.cpuMs.keys()].sort((x, y) => x - y).slice(0, THREAD_RENDERERS);
  const gpus = [...read.others].filter(([, o]) => isGpu(o.type)).map(([pid]) => pid);
  return [...renderers.map((pid): [number, 'renderer'] => [pid, 'renderer']), ...gpus.map((pid): [number, 'gpu'] => [pid, 'gpu'])];
}

const isGpu = (type: string): boolean => /gpu/i.test(type);

/** QA-35-R4: the `others` list from two pid → {type, cpuMs} reads `gapMs` apart: browser first, then GPU, then by pid. */
export function otherProcesses(before: ReadonlyMap<number, OtherRead>, after: ReadonlyMap<number, OtherRead>, gapMs: number): ProcessCpuDelta[] {
  const rank = (type: string): number => (type === 'browser' ? 0 : isGpu(type) ? 1 : 2);
  const pids = [...new Set([...before.keys(), ...after.keys()])];
  return pids
    .map((pid): ProcessCpuDelta => {
      const c0 = before.get(pid)?.cpuMs ?? null;
      const c1 = after.get(pid)?.cpuMs ?? null;
      const deltaMs = c0 === null || c1 === null ? null : c1 - c0;
      const type = after.get(pid)?.type ?? before.get(pid)?.type ?? '?';
      return { type, pid, cpuMs: [c0, c1], deltaMs, coreShare: deltaMs === null || gapMs <= 0 ? null : Math.round((deltaMs / gapMs) * 100) / 100 };
    })
    .sort((x, y) => rank(x.type) - rank(y.type) || x.pid - y.pid);
}

/** QA-35-R4: `/proc` thread snapshots of `pids` now, each process capped at `PROC_READ_MS`. Never throws. */
async function snapshotThreads(pids: readonly number[]): Promise<ThreadSnapshot> {
  const atMs = Date.now();
  const byPid = new Map<number, ThreadSample[] | string>();
  await Promise.all(
    pids.map(async (pid) => {
      byPid.set(pid, await bounded(readThreads(pid), PROC_READ_MS, `/proc/${pid}/task`).catch((e: unknown) => `unreadable: ${errText(e)}`));
    }),
  );
  return { atMs, byPid };
}

/** Every thread of `pid` from `/proc/<pid>/task/<tid>/{stat,wchan,syscall,schedstat}`; a string when the task dir is unreadable. */
async function readThreads(pid: number): Promise<ThreadSample[] | string> {
  const dir = `/proc/${pid}/task`;
  let tids: string[];
  try {
    tids = await readdir(dir);
  } catch (e) {
    return `unreadable: ${errText(e)}`;
  }
  const text = (file: string): Promise<string | null> => readFile(file, 'utf8').catch(() => null);
  return Promise.all(
    tids.map(async (tid) => {
      const base = `${dir}/${tid}`;
      const [stat, wchan, syscall, schedstat] = await Promise.all([text(`${base}/stat`), text(`${base}/wchan`), text(`${base}/syscall`), text(`${base}/schedstat`)]);
      return threadSample(Number(tid), stat, wchan, syscall, schedstat);
    }),
  );
}

/** x86-64 numbers of the syscalls a waiting Chromium thread is normally found in (`#n` for the rest, and on any other arch). */
const X64_SYSCALLS: Readonly<Record<number, string>> = {
  0: 'read',
  1: 'write',
  7: 'poll',
  16: 'ioctl',
  23: 'select',
  24: 'sched_yield',
  35: 'nanosleep',
  44: 'sendto',
  45: 'recvfrom',
  46: 'sendmsg',
  47: 'recvmsg',
  61: 'wait4',
  202: 'futex',
  230: 'clock_nanosleep',
  232: 'epoll_wait',
  270: 'pselect6',
  271: 'ppoll',
  281: 'epoll_pwait',
  441: 'epoll_pwait2',
  449: 'futex_waitv',
};

/**
 * QA-35-R4: one thread from its `/proc/<pid>/task/<tid>/` files (null = unreadable). `stat`'s comm may hold spaces and
 * parentheses, so the fields are read after its LAST `)`; `wchan` `0` means none shown; `syscall` is `running`, `-1 …`
 * (blocked, not in a syscall) or `<nr> <args…>`.
 */
export function threadSample(tid: number, stat: string | null, wchan: string | null, syscall: string | null, schedstat: string | null, arch: string = process.arch): ThreadSample {
  let comm = '?';
  let state = '?';
  let cpuMs: number | null = null;
  if (stat) {
    const open = stat.indexOf('(');
    const close = stat.lastIndexOf(')');
    if (open >= 0 && close > open) {
      comm = stat.slice(open + 1, close);
      const f = stat.slice(close + 2).trim().split(/\s+/);
      state = f[0] || '?';
      const utime = Number(f[11]);
      const stime = Number(f[12]);
      if (Number.isFinite(utime) && Number.isFinite(stime) && f.length > 12) cpuMs = (utime + stime) * MS_PER_TICK;
    }
  }
  const w = wchan?.trim() ?? '';
  let sys: string | null = null;
  const first = syscall?.trim().split(/\s+/)[0] ?? '';
  if (first === 'running') sys = 'running';
  else if (first === '-1') sys = 'none';
  else if (/^\d+$/.test(first)) sys = (arch === 'x64' ? X64_SYSCALLS[Number(first)] : undefined) ?? `#${first}`;
  const sched = schedstat?.trim().split(/\s+/).map(Number) ?? [];
  const runNs = sched.length >= 2 && Number.isFinite(sched[0]) ? sched[0]! : null;
  const waitNs = sched.length >= 2 && Number.isFinite(sched[1]) ? sched[1]! : null;
  return { tid, comm, state, cpuMs, runNs, waitNs, wchan: w && w !== '0' ? w : null, syscall: sys };
}

/** QA-35-R4: one process's threads from its two snapshots (a string = that snapshot was unreadable). */
export function processThreads(pid: number, role: ProcessThreads['role'], before: readonly ThreadSample[] | string, after: readonly ThreadSample[] | string): ProcessThreads {
  const out: ProcessThreads = { pid, role, main: null, threads: [] };
  const errors = [typeof before === 'string' ? `first snapshot ${before}` : '', typeof after === 'string' ? `second snapshot ${after}` : ''].filter(Boolean);
  if (errors.length) out.error = errors.join('; ');
  if (typeof after === 'string') return out;
  const prior = new Map(typeof before === 'string' ? [] : before.map((t) => [t.tid, t]));
  const rows = after.map((t) => {
    const p = prior.get(t.tid);
    const cpu = p && p.runNs !== null && t.runNs !== null ? Math.round((t.runNs - p.runNs) / 1e6) : p && p.cpuMs !== null && t.cpuMs !== null ? t.cpuMs - p.cpuMs : null;
    const runq = p && p.waitNs !== null && t.waitNs !== null ? Math.round((t.waitNs - p.waitNs) / 1e6) : null;
    const line = [
      `${t.tid}${t.tid === pid ? '*' : ''}`,
      t.comm,
      t.state,
      ...(t.wchan ? [`wchan=${t.wchan}`] : []),
      ...(t.syscall ? [`sys=${t.syscall}`] : []),
      cpu === null ? (p ? 'cpu+?' : 'new') : `cpu+${cpu}ms`,
      ...(runq === null ? [] : [`runq+${runq}ms`]),
    ].join(' ');
    return { t, cpu, runq, line };
  });
  const main = rows.find((r) => r.t.tid === pid);
  if (main) out.main = { state: main.t.state, wchan: main.t.wchan, syscall: main.t.syscall, cpuMs: main.cpu, runqMs: main.runq };
  rows.sort((x, y) => Number(y.t.tid === pid) - Number(x.t.tid === pid) || (y.cpu ?? -1) - (x.cpu ?? -1) || x.t.tid - y.t.tid);
  out.threads = rows.map((r) => r.line);
  return out;
}

/** What a sleeping thread's wait channel / syscall says it waits on. */
function sleepMeaning(where: string): string {
  if (/futex/.test(where)) return 'a lock or an event (a synchronous IPC to the GPU or browser process is awaited this way too)';
  if (/poll|select/.test(where)) return 'an idle message loop, waiting for its next task';
  if (/recv|read|pipe|unix/.test(where)) return 'a read on a pipe or socket (IPC)';
  if (/nanosleep/.test(where)) return 'a timed sleep';
  return 'unclassified wait';
}

/** QA-35-R4: one main thread over the window, in words. */
export function mainThreadReading(main: MainThread | null, gapMs: number): string {
  if (!main) return 'main thread not readable';
  const where = [main.wchan, main.syscall].filter(Boolean).join(' / ') || 'no wait channel shown';
  const used = `${main.cpuMs === null ? '? ms' : `${main.cpuMs} ms`} of CPU${main.runqMs === null ? '' : `, ${main.runqMs} ms on the run queue`} in ${gapMs} ms`;
  switch (main.state) {
    case 'R':
      if (main.runqMs !== null && main.runqMs >= gapMs / 2) return `descheduled — runnable (R) but waiting for a CPU (${used}): a starved runner, not a wait`;
      if (main.cpuMs !== null && main.cpuMs >= gapMs / 2) return `running (R, ${used}): busy`;
      return `runnable (R, ${used}): just woken, or descheduled`;
    case 'S':
      return `waiting — sleeping (S) in ${where} (${used}): ${sleepMeaning(where)}`;
    case 'D':
      return `in the kernel — uninterruptible (D) in ${where} (${used}): I/O, memory pressure or a kernel lock, not a JS or IPC wait`;
    case 'T':
    case 't':
      return `stopped (${main.state}) by a signal or a tracer (${used})`;
    case 'Z':
    case 'X':
      return `exited (${main.state})`;
    default:
      return `state ${main.state} in ${where} (${used})`;
  }
}

/** QA-35-R4: the `threads.reading` line — each renderer's main thread, then what the GPU and browser processes did meanwhile. */
export function threadsVerdict(processes: readonly ProcessThreads[], others: readonly ProcessCpuDelta[] | undefined, gapMs: number): string {
  const parts: string[] = [];
  const renderers = processes.filter((p) => p.role === 'renderer');
  if (!renderers.length) parts.push('renderer: no thread snapshot');
  for (const r of renderers) parts.push(`renderer ${r.pid} main thread: ${mainThreadReading(r.main, gapMs)}${r.error ? ` (${r.error})` : ''}`);
  const share = (p: ProcessCpuDelta): string => (p.coreShare === null ? 'cpu ?' : `${p.coreShare.toFixed(2)} of a core`);
  const busy = (p: ProcessCpuDelta): string =>
    p.coreShare === null ? 'unknown' : p.coreShare >= SPINNING_CORE_SHARE ? 'busy' : p.coreShare >= 0.1 ? 'partly busy' : 'idle';
  const gpus = (others ?? []).filter((o) => isGpu(o.type));
  if (!others) parts.push('no reading of the other processes');
  else if (!gpus.length) parts.push('no GPU process listed (GPU work runs in another process, or not at all)');
  for (const g of gpus) {
    const t = processes.find((p) => p.pid === g.pid);
    const main = t?.main ? `, main thread ${t.main.state}${t.main.wchan || t.main.syscall ? ` in ${[t.main.wchan, t.main.syscall].filter(Boolean).join(' / ')}` : ''}` : '';
    const what = busy(g);
    const fit = what === 'busy' ? 'a renderer waiting on a busy GPU process fits' : what === 'idle' ? 'the renderer is not waiting on GPU work in progress' : 'GPU work in progress, not a full core';
    parts.push(`GPU process ${g.pid}: ${share(g)}${main} — ${what}: ${fit}`);
  }
  for (const b of (others ?? []).filter((o) => o.type === 'browser')) parts.push(`browser ${b.pid}: ${share(b)} — ${busy(b)}`);
  const restBusy = (others ?? []).filter((o) => o.type !== 'browser' && !isGpu(o.type) && (o.coreShare ?? 0) >= 0.1);
  if (restBusy.length) parts.push(`also busy: ${restBusy.map((o) => `${o.type} ${o.pid} ${share(o)}`).join(', ')}`);
  return parts.join('; ');
}

/** The `renderer` block from two pid → cpuTime (ms) reads `gapMs` apart. */
export function rendererReading(before: ReadonlyMap<number, number>, after: ReadonlyMap<number, number>, gapMs: number): RendererProbe {
  const pids = [...new Set([...before.keys(), ...after.keys()])].sort((x, y) => x - y);
  const processes = pids.map((pid): RendererProcessDelta => {
    const c0 = before.get(pid) ?? null;
    const c1 = after.get(pid) ?? null;
    const deltaMs = c0 === null || c1 === null ? null : c1 - c0;
    return { pid, cpuMs: [c0, c1], deltaMs, coreShare: deltaMs === null || gapMs <= 0 ? null : Math.round((deltaMs / gapMs) * 100) / 100 };
  });
  const top = processes.reduce((m, p) => Math.max(m, p.coreShare ?? 0), 0);
  const probe: RendererProbe = {
    verdict: top >= SPINNING_CORE_SHARE ? 'spinning' : 'blocked',
    gapMs,
    matched: processes.length === 1 ? 'sole renderer' : `unmatched: ${processes.length} renderer processes, all listed`,
    processes,
  };
  if (!processes.length) probe.note = 'no renderer process listed: the page\'s process is gone (crashed / killed?)';
  else if (top >= 0.1 && top < SPINNING_CORE_SHARE) probe.note = `partly busy: ${Math.round(top * 100)} % of a core — neither a tight loop nor idle (starved runner, or work off the main thread)`;
  else if (top >= SPINNING_CORE_SHARE) probe.note = 'cpuTime rises with the wall clock: a busy loop (JS if `stack` paused, native if it did not)';
  else probe.note = 'cpuTime flat: the process is waiting (a blocked call, a lock, a stopped process) or not scheduled';
  return probe;
}

/** One paused call frame as CDP's `Debugger.CallFrame` has it (the fields read here). */
export interface PausedFrame {
  functionName: string;
  url?: string;
  location: { scriptId: string; lineNumber: number; columnNumber?: number };
}

/** `fn@file:line:col` for the top `STACK_FRAMES` frames; CDP's 0-based positions become 1-based, the url (the frame's own, else `scripts`' by scriptId) its basename. */
export function formatFrames(frames: readonly PausedFrame[], scripts?: ReadonlyMap<string, string>): string[] {
  return frames.slice(0, STACK_FRAMES).map((f) => {
    const path = (f.url || scripts?.get(f.location.scriptId) || '').split(/[?#]/)[0] ?? '';
    const file = path.slice(path.lastIndexOf('/') + 1) || `<script ${f.location.scriptId}>`;
    return `${f.functionName || '(anonymous)'}@${file}:${f.location.lineNumber + 1}:${(f.location.columnNumber ?? 0) + 1}`;
  });
}

/** The part of a CDP session used here (Playwright's server-side `CRSession` and the public `CDPSession` both fit). */
interface RawSession {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: string, listener: (payload: never) => void): unknown;
}

interface PageDebugger {
  session: RawSession;
  /** scriptId → url from `Debugger.scriptParsed` (a paused frame of a script parsed before `enable` has no url of its own). */
  scripts: Map<string, string>;
  /** The last `Debugger.paused`, cleared by the reader. */
  paused: { callFrames: PausedFrame[] } | null;
  onPaused: (() => void) | null;
  /** Settles when `Debugger.enable` is answered — never, on a main thread that is already busy. */
  enabled: Promise<boolean>;
  isEnabled: boolean;
}

const debuggers = new WeakMap<Page, PageDebugger | string>();

/**
 * The debugger state for `page` on Playwright's own CDP session, `Debugger.enable` sent once (queued behind
 * whatever the main thread is doing). A string when that session cannot be reached. Never throws.
 */
function debuggerFor(page: Page): PageDebugger | string {
  const known = debuggers.get(page);
  if (known) return known;
  let made: PageDebugger | string;
  try {
    const client = page as unknown as { _connection?: { toImpl?: (o: unknown) => unknown } };
    const impl = client._connection?.toImpl?.(page) as { _delegate?: { _mainFrameSession?: { _client?: RawSession } } } | undefined;
    const session = impl?._delegate?._mainFrameSession?._client;
    if (!session || typeof session.send !== 'function' || typeof session.on !== 'function') {
      made = "no page CDP session: Playwright's own session is not reachable from the test (not the in-process server, or its private shape changed with the Playwright version)";
    } else {
      const state: PageDebugger = { session, scripts: new Map(), paused: null, onPaused: null, enabled: Promise.resolve(false), isEnabled: false };
      session.on('Debugger.scriptParsed', (e: { scriptId: string; url: string }) => {
        if (e.url) state.scripts.set(e.scriptId, e.url);
      });
      session.on('Debugger.paused', (e: { callFrames: PausedFrame[] }) => {
        state.paused = e;
        state.onPaused?.();
      });
      state.enabled = session.send('Debugger.enable').then(
        () => (state.isEnabled = true),
        () => false,
      );
      made = state;
    }
  } catch (e) {
    made = `no page CDP session: ${errText(e)}`;
  }
  debuggers.set(page, made);
  return made;
}

/**
 * Opt-in (QA-35-R1): enable the debugger on `page` BEFORE a possible hang, so the stall dump's `stack` is
 * the hang's own stack (`armed: true`). `expectScreen` calls it under `QA35_DEBUGGER=1`. Not the default:
 * the suite tests the game on a V8 without an attached debugger. Returns whether it is armed; never throws.
 */
export async function armDebugger(page: Page): Promise<boolean> {
  try {
    if (page.context().browser()?.browserType().name() !== 'chromium') return false;
    const dbg = debuggerFor(page);
    if (typeof dbg === 'string') return false;
    return dbg.isEnabled || (await Promise.race([dbg.enabled, sleep(ARM_MS).then(() => false)]));
  } catch {
    return false;
  }
}

/** Resolves true on the next `Debugger.paused` of `dbg` (or one already held), false after `ms`. */
function waitPaused(dbg: PageDebugger, ms: number): Promise<boolean> {
  if (dbg.paused) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      dbg.onPaused = null;
      resolve(false);
    }, ms);
    dbg.onPaused = () => {
      clearTimeout(timer);
      dbg.onPaused = null;
      resolve(true);
    };
  });
}

/** What the second ask said (`confirmRecovery`). */
export type Confirmation = 'confirmed' | 'silent' | 'lost' | 'unknown';

/**
 * QA-35-R3, the confirm-twice rule: one answered `evaluate` after a `Runtime.terminateExecution` is not a
 * recovery — it can be served between two frames of a loop that spins again on the next one (seen without
 * tracing on build 1243: the every-frame self-test read `recovered: true`, no stack). Call this once the first
 * answer is in: it waits `gapMs`, then calls `askAgain` (a fresh evaluate) and waits for its answer.
 *
 * REV-0u: the wait is `min(fullWaitMs, budgetAfterGap())`, read AFTER the gap (read before it, a caller near its
 * deadline handed the second ask the gap's share of the budget too, or a few ms), and a wait cut short by the
 * budget proves nothing by running out:
 *   - `confirmed` — the second ask answered within the wait;
 *   - `silent`    — it had the full `fullWaitMs` and did not answer: the loop is back;
 *   - `unknown`   — the budget gave it less than `fullWaitMs` and it did not answer in that (with no budget left
 *                   at all `askAgain` is not even called): neither a recovery nor a loop that came back;
 *   - `lost`      — `askAgain` rejected or threw (page closed, or the evaluate itself was killed).
 * Never throws; `askAgain`'s promise is left pending on `silent` / `unknown`, for the caller to keep waiting on.
 */
export async function confirmRecovery(
  askAgain: () => Promise<unknown>,
  gapMs: number = RECOVERY_CONFIRM_GAP_MS,
  budgetAfterGap: () => number = () => RECOVERY_CONFIRM_WAIT_MS,
  fullWaitMs: number = RECOVERY_CONFIRM_WAIT_MS,
): Promise<Confirmation> {
  await sleep(gapMs);
  const waitMs = Math.min(fullWaitMs, budgetAfterGap());
  if (!(waitMs > 0)) return 'unknown';
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const second = Promise.resolve()
      .then(askAgain)
      .then(
        (): Confirmation => 'confirmed',
        (): Confirmation => 'lost',
      );
    const ranOut: Confirmation = waitMs < fullWaitMs ? 'unknown' : 'silent';
    return await Promise.race([second, new Promise<Confirmation>((resolve) => (timer = setTimeout(() => resolve(ranOut), waitMs)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** `confirmRecovery` with a fixed wait, as a yes / no: true only if the second ask answers within `waitMs` (rejected or silent is false). */
export async function confirmedAlive(
  askAgain: () => Promise<unknown>,
  gapMs: number = RECOVERY_CONFIRM_GAP_MS,
  waitMs: number = RECOVERY_CONFIRM_WAIT_MS,
): Promise<boolean> {
  return (await confirmRecovery(askAgain, gapMs, () => waitMs, waitMs)) === 'confirmed';
}

/**
 * Where the hung main thread is (see the file comment, `stack`): pause; if un-armed and in JS, terminate the
 * running task and pause again. Every wait ends by `deadlineMs` (`Date.now()` scale). Never throws.
 */
async function pauseForStack(page: Page, deadlineMs: number): Promise<StackProbe | string> {
  const dbg = debuggerFor(page);
  if (typeof dbg === 'string') return dbg;
  const left = (budget: number): number => Math.max(1, Math.min(budget, deadlineMs - Date.now()));
  const probe: StackProbe = { inJs: false, answeredAfterMs: 0, armed: dbg.isEnabled, totalFrames: 0, frames: [], note: '' };
  const takeFrames = (): void => {
    const frames = dbg.paused?.callFrames ?? [];
    probe.totalFrames = frames.length;
    probe.frames = formatFrames(frames, dbg.scripts);
  };
  try {
    dbg.paused = null;
    const t = Date.now();
    const answer = dbg.session.send('Debugger.pause').then(
      () => 'ok',
      (e: unknown) => errText(e),
    );
    const hit = waitPaused(dbg, left(PAUSE_WAIT_MS)).then((paused) => (paused ? 'paused' : null));
    const first = await Promise.race([hit, answer.then((a) => (a === 'ok' ? hit : a))]);
    probe.answeredAfterMs = Date.now() - t;
    if (first === null) {
      probe.note = `no answer to Debugger.pause in ${PAUSE_WAIT_MS} ms: the main thread is not executing JS (native code or a blocked call), or the renderer does not service CDP at all`;
      return probe;
    }
    probe.inJs = true;
    if (first === 'paused') {
      takeFrames();
      probe.note = probe.armed
        ? 'paused at the hang (debugger armed before it): these frames are where the main thread was'
        : 'paused without a termination: Debugger.enable got through first, so the main thread was taking tasks again (slow, not stuck) — these frames are what it ran then';
      return probe;
    }
    // Un-armed: V8 answered the interrupt (so JS is running) but cannot pause. Kill the running task instead —
    // again if the loop is back before the queued Debugger.enable got its turn (a rAF can run ahead of it).
    const terminate = async (): Promise<string | null> => {
      try {
        await bounded(dbg.session.send('Runtime.terminateExecution'), left(TERMINATE_MS), 'Runtime.terminateExecution');
        probe.terminations = (probe.terminations ?? 0) + 1;
        return null;
      } catch (e) {
        return errText(e);
      }
    };
    const failed = await terminate();
    if (failed !== null) {
      probe.note = `in JS (Debugger.pause answered "${first}"), but ${failed}`;
      return probe;
    }
    // An evaluate answers as soon as the main thread takes tasks again. One answer is not a recovery (QA-35-R3):
    // `confirmRecovery` asks again a few frames later; an ask that stays unanswered is the next thing waited on.
    // REV-0u: a REJECTED evaluate settles as 'lost' (it used to become a promise that never settles): a
    // termination that lands on an idle page kills the next JS task, which can be the probe's own evaluate, and
    // waiting on that dead ask made the probe spend every remaining termination on a page that was fine.
    type Asked = 'alive' | 'lost';
    let answered: PageSample | null | undefined; // the first answer of the pair that confirmed the recovery
    let last: PageSample | null | undefined;
    const ask = (): Promise<Asked> =>
      page.evaluate(() => (window as unknown as { __towerclash?: { stallDump?: () => Record<string, unknown> } }).__towerclash?.stallDump?.() ?? null).then(
        (sample): Asked => {
          last = sample;
          return 'alive';
        },
        (): Asked => 'lost',
      );
    const recovered = (): StackProbe => {
      probe.recovered = true;
      probe.afterTerminate = answered ?? null;
      probe.note = `in JS; after Runtime.terminateExecution the page answers again — twice, ${RECOVERY_CONFIRM_GAP_MS} ms apart — so the loop did not come back and there is nothing to pause (its stack needs the debugger armed before the hang: QA35_DEBUGGER=1). afterTerminate is the page right after: a large frame.sinceLastFrameMs means the loop was inside a game frame (the frame re-arms rAF at its end, so it died with the terminated task) and dates the start of the hang; match.tick / timeMs is where the sim stopped`;
      return probe;
    };
    const enabled = dbg.enabled.then((ok) => (ok ? ('enabled' as const) : new Promise<never>(() => undefined)));
    const orNull = (ms: number): Promise<null> => sleep(left(ms)).then(() => null);
    let pending = ask();
    let unconfirmed = 0; // answers that the second ask did not confirm
    let lost = 0; // asks that were rejected and asked afresh
    let gaveUp = ''; // why the loop ended without the debugger on
    let state: Asked | 'enabled' | null = null;
    // Every pass ends the probe, leaves for the second pause, or spends one of the TERMINATE_ROUNDS terminations
    // or one of the TERMINATE_ROUNDS fresh asks after a rejected one.
    for (;;) {
      state = dbg.isEnabled ? 'enabled' : await Promise.race([pending, enabled, orNull(AFTER_TERMINATE_MS)]);
      // The debugger is on: give a page that is alive the chance to say so before pausing whatever it runs next.
      if (state === 'enabled') state = (await Promise.race([pending, orNull(AFTER_TERMINATE_MS)])) ?? 'enabled';
      if (state === 'alive') {
        answered = last;
        const second: { asked: Promise<Asked> | null } = { asked: null };
        const askAgain = (): Promise<Asked> => (second.asked = ask()).then((a) => (a === 'alive' ? a : Promise.reject(new Error('evaluate rejected'))));
        // The wait is read after the gap and never passes the deadline (REV-0u).
        const verdict = await confirmRecovery(askAgain, left(RECOVERY_CONFIRM_GAP_MS), () => deadlineMs - Date.now());
        if (verdict === 'confirmed') return recovered();
        if (verdict === 'unknown') {
          // Out of budget, not out of answers: do not call it "the loop came back", and do not pause (or kill) a
          // page that may be healthy for frames of whatever unrelated code it runs next.
          probe.afterTerminate = answered ?? null;
          probe.note = `in JS; after ${probe.terminations ?? 0} × Runtime.terminateExecution the page answered one evaluate, and the probe's budget ran out before a second one, ${RECOVERY_CONFIRM_GAP_MS} ms later, had its full ${RECOVERY_CONFIRM_WAIT_MS} ms to confirm it: recovered or a loop that is back — unknown (recovered is left unset; afterTerminate is that one answer)`;
          return probe;
        }
        if (verdict === 'lost') state = 'lost';
        else {
          // Answered once, then silent for the full wait: that evaluate was served between two rounds of a loop that is back.
          unconfirmed++;
          pending = second.asked ?? ask(); // never the first, already answered, ask
          state = dbg.isEnabled ? 'enabled' : null;
        }
      }
      if (state === 'lost') {
        // The ask died (killed with the task a termination landed on, or the page is gone): ask afresh and wait
        // for THAT one — no termination, which would only kill it again on a page that takes tasks.
        if (++lost > TERMINATE_ROUNDS) {
          probe.recovered = false;
          probe.note = `in JS; after ${probe.terminations ?? 0} × Runtime.terminateExecution ${lost} evaluates were rejected, none answered: the page is closed or navigating, nothing to read`;
          return probe;
        }
        pending = ask();
        continue;
      }
      if (state === 'enabled') break;
      if ((probe.terminations ?? 0) >= TERMINATE_ROUNDS) {
        gaveUp = 'the loop comes back faster than any other task gets a turn';
        break;
      }
      if (deadlineMs - Date.now() < AFTER_TERMINATE_MS) {
        gaveUp = `the probe's budget ran out before another termination could be waited on (${Math.max(0, deadlineMs - Date.now())} ms left)`;
        break;
      }
      const again = await terminate();
      if (again !== null) {
        gaveUp = `another termination failed (${again})`;
        break;
      }
    }
    // REV-0u: Debugger.enable may have got through while the loop was on its way out (a termination that timed
    // out, the last wait): the debugger is on then, and the second pause below is the stack there is to have.
    if (state === null && (dbg.isEnabled || (await Promise.race([enabled, orNull(ENABLE_GRACE_MS)])) === 'enabled')) state = 'enabled';
    probe.recovered = false;
    const once = unconfirmed
      ? `; ${unconfirmed} × the page answered one evaluate and not the next ${RECOVERY_CONFIRM_GAP_MS} ms later (served between two rounds of the loop: not a recovery)`
      : '';
    if (state === null) {
      probe.note = `in JS; after ${probe.terminations ?? 0} × Runtime.terminateExecution the page neither kept answering evaluate nor let Debugger.enable through: ${gaveUp}${once}`;
      return probe;
    }
    dbg.paused = null;
    dbg.session.send('Debugger.pause').catch(() => undefined);
    if (await waitPaused(dbg, left(SECOND_PAUSE_MS))) {
      takeFrames();
      probe.note = `in JS; the page hung again right after Runtime.terminateExecution and was paused there: these frames are the loop coming back (a loop re-armed before it spins)${once}`;
    } else {
      probe.note = `in JS; Debugger.enable got through after Runtime.terminateExecution, but no confirmed evaluate answer and no Debugger.paused in ${SECOND_PAUSE_MS} ms${once}`;
    }
    return probe;
  } catch (e) {
    probe.note = `failed: ${errText(e)}`;
    return probe;
  } finally {
    if (dbg.paused) {
      try {
        await bounded(dbg.session.send('Debugger.resume'), RESUME_MS, 'Debugger.resume');
      } catch {
        /* the renderer is not answering: disabling drops the pause either way */
      }
    }
    dbg.session.send('Debugger.disable').catch(() => undefined);
    debuggers.delete(page);
  }
}

interface SampleView {
  screen?: string;
  transitionDone?: boolean;
  lazyScreensIn?: boolean;
  pendingStart?: boolean;
  chunkFailures?: Record<string, number>;
  loading?: { from: string; shownForMs: number | null } | null;
  frame?: { lastFrameMs: number | null; sinceLastFrameMs: number | null };
  page?: { visibilityState: string; hidden: boolean; hasFocus: boolean; onLine: boolean };
  match?: { current: boolean; timeMs: number; held: boolean; paused: boolean; over: boolean; outcome: string; resultPending: boolean } | null;
  toast?: string | null;
}

/** A one-line reading of the two samples (sim-stalled / page-starved / chunk-failed / tap-lost / …). */
export function verdictOf(a: Record<string, unknown> | null, b: Record<string, unknown> | null, expected: string): string {
  const s0 = (a ?? {}) as SampleView;
  const s1 = (b ?? {}) as SampleView;
  const notes: string[] = [];
  const failed = Object.entries(s1.chunkFailures ?? {}).filter(([, n]) => n > 0);
  if (failed.length) notes.push(`chunk-failed: ${failed.map(([k, n]) => `${k}×${n}`).join(', ')}`);
  if (s1.toast) notes.push(`toast "${s1.toast}"`);
  const f0 = s0.frame?.lastFrameMs ?? null;
  const f1 = s1.frame?.lastFrameMs ?? null;
  if (f0 !== null && f1 !== null && f1 === f0) notes.push(`page-starved: no frame between the samples (last frame ${s1.frame?.sinceLastFrameMs} ms ago)`);
  else if (f1 === null) notes.push('no frame yet (lastFrameMs null)');
  if (s1.page && (s1.page.hidden || !s1.page.onLine)) notes.push(`page hidden=${s1.page.hidden} onLine=${s1.page.onLine}`);
  if (s1.loading) notes.push(`spinner up for ${s1.loading.shownForMs ?? '<1 frame'} ms (from ${s1.loading.from})${s1.pendingStart ? ', level start pending' : ''}`);
  if (s0.match && s1.match) {
    if (s1.match.timeMs === s0.match.timeMs && f1 !== f0) {
      const why = s1.match.held ? 'lesson card holds it' : s1.match.paused ? 'paused' : s1.match.over ? `over (${s1.match.outcome})${s1.match.resultPending ? ', result pending' : ''}` : 'no tick ran';
      notes.push(`sim-stalled: timeMs ${s1.match.timeMs} in both samples (${why})`);
    } else if (s1.match.timeMs !== s0.match.timeMs) notes.push(`sim alive: +${s1.match.timeMs - s0.match.timeMs} ms sim in the gap`);
  }
  if (!notes.length && s1.screen && s1.screen !== expected) notes.push(`tap-lost? screen stayed '${s1.screen}' with frames running, transitionDone=${String(s1.transitionDone)}, lazyScreensIn=${String(s1.lazyScreensIn)}`);
  if (s1.screen === expected) notes.push(`screen is '${expected}' now: it flipped after the poll gave up (slow, not stuck)`);
  return notes.join('; ') || 'no reading';
}
