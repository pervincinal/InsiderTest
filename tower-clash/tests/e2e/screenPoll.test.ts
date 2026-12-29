import { describe, expect, it } from 'vitest';
import {
  CPU_SAMPLE_GAP_MS,
  HUNG_PROBE_MS,
  PAUSE_WAIT_MS,
  PROC_READ_MS,
  RECOVERY_CONFIRM_GAP_MS,
  RECOVERY_CONFIRM_WAIT_MS,
  SPINNING_CORE_SHARE,
  STACK_FRAMES,
  TERMINATE_ROUNDS,
  THREAD_RENDERERS,
  confirmRecovery,
  confirmedAlive,
  formatFrames,
  lastAnswerOf,
  mainThreadReading,
  otherProcesses,
  processThreads,
  rendererReading,
  threadSample,
  threadsVerdict,
} from '../../e2e/helpers/screenPoll';
import type { MainThread, OtherRead, PausedFrame, ProcessCpuDelta, ProcessThreads, ThreadSample } from '../../e2e/helpers/screenPoll';

/*
 * QA-35-R1: the pure parts of the stall dump (e2e/helpers/screenPoll.ts). The CDP side is exercised by
 * e2e/stallDump.spec.ts under QA35_DUMP_SELFTEST=1 (a real hung page); these pin the arithmetic.
 */

describe('stall dump: lastAnswer (QA-35-R1)', () => {
  it('a page that answered once, 73.2 s before the poll gave up', () => {
    const at = Date.UTC(2026, 11, 7, 4, 43, 29, 500);
    expect(lastAnswerOf({ asked: 2, answers: 1, lastValue: 'play', lastAtMs: at }, at + 73_200)).toEqual({
      answers: 1,
      asked: 2,
      value: 'play',
      at: '2026-12-07T04:43:29.500Z',
      msBeforeTimeout: 73_200,
    });
  });

  it('a page that never answered has nulls, not zeros', () => {
    expect(lastAnswerOf({ asked: 1, answers: 0, lastValue: null, lastAtMs: null }, 1_000)).toEqual({ answers: 0, asked: 1, value: null, at: null, msBeforeTimeout: null });
  });

  it('an answer that lands after the timeout stamp is clamped to 0, never negative', () => {
    expect(lastAnswerOf({ asked: 3, answers: 3, lastValue: 'title', lastAtMs: 5_005 }, 5_000).msBeforeTimeout).toBe(0);
  });
});

describe('stall dump: renderer CPU reading (QA-35-R1)', () => {
  it('cpuTime rising with the wall clock is spinning (520 → 1520 ms over 1 s, the 2026-12-08 probe)', () => {
    const r = rendererReading(new Map([[4242, 520]]), new Map([[4242, 1520]]), 1000);
    expect(r.verdict).toBe('spinning');
    expect(r.matched).toBe('sole renderer');
    expect(r.gapMs).toBe(1000);
    expect(r.processes).toEqual([{ pid: 4242, cpuMs: [520, 1520], deltaMs: 1000, coreShare: 1 }]);
  });

  it('flat cpuTime is blocked', () => {
    const r = rendererReading(new Map([[7, 1940]]), new Map([[7, 1940]]), 1002);
    expect(r.verdict).toBe('blocked');
    expect(r.processes[0]).toEqual({ pid: 7, cpuMs: [1940, 1940], deltaMs: 0, coreShare: 0 });
    expect(r.note).toContain('flat');
  });

  it('the threshold is SPINNING_CORE_SHARE of one core; between 10 % and it the note says partly busy', () => {
    expect(SPINNING_CORE_SHARE).toBe(0.5);
    expect(rendererReading(new Map([[1, 0]]), new Map([[1, 500]]), 1000).verdict).toBe('spinning');
    const partly = rendererReading(new Map([[1, 0]]), new Map([[1, 490]]), 1000);
    expect(partly.verdict).toBe('blocked');
    expect(partly.note).toContain('partly busy: 49 %');
    expect(rendererReading(new Map([[1, 0]]), new Map([[1, 90]]), 1000).note).toContain('flat');
  });

  it('several renderers: all listed by pid, unmatched, the busiest one decides', () => {
    const r = rendererReading(
      new Map([
        [30, 100],
        [20, 800],
      ]),
      new Map([
        [30, 110],
        [20, 1790],
      ]),
      1000,
    );
    expect(r.matched).toBe('unmatched: 2 renderer processes, all listed');
    expect(r.processes.map((p) => [p.pid, p.deltaMs])).toEqual([
      [20, 990],
      [30, 10],
    ]);
    expect(r.verdict).toBe('spinning');
  });

  it('a process seen in one read only has a null delta; no renderer at all is blocked with a note', () => {
    const r = rendererReading(new Map([[5, 300]]), new Map([[6, 20]]), 1000);
    expect(r.processes).toEqual([
      { pid: 5, cpuMs: [300, null], deltaMs: null, coreShare: null },
      { pid: 6, cpuMs: [null, 20], deltaMs: null, coreShare: null },
    ]);
    expect(r.verdict).toBe('blocked');
    const none = rendererReading(new Map(), new Map(), 1000);
    expect(none.verdict).toBe('blocked');
    expect(none.processes).toEqual([]);
    expect(none.note).toContain('no renderer process listed');
  });
});

describe('stall dump: paused frames (QA-35-R1)', () => {
  const frame = (functionName: string, url: string | undefined, scriptId: string, lineNumber: number, columnNumber?: number): PausedFrame => ({ functionName, url, location: { scriptId, lineNumber, columnNumber } });

  it('fn@basename:line:col, 1-based, query and hash dropped', () => {
    expect(formatFrames([frame('advance', 'http://localhost:4173/assets/index-BDn3fb3b.js?r=2#x', '9', 1, 139_675)])).toEqual(['advance@index-BDn3fb3b.js:2:139676']);
  });

  it('a frame without a url takes it from the scriptParsed map, else names the script id; no name is (anonymous)', () => {
    const scripts = new Map([['9', 'http://localhost:4173/assets/ai-C0ffee.js']]);
    expect(formatFrames([frame('plan', '', '9', 0, 30), frame('', undefined, '65', 6), frame('tick', '', '60', 8, 10)], scripts)).toEqual(['plan@ai-C0ffee.js:1:31', '(anonymous)@<script 65>:7:1', 'tick@<script 60>:9:11']);
  });

  it(`keeps the top ${STACK_FRAMES} frames`, () => {
    const deep = Array.from({ length: 40 }, (_, i) => frame(`f${i}`, 'http://h/a.js', '1', i, 0));
    const out = formatFrames(deep);
    expect(STACK_FRAMES).toBe(15);
    expect(out).toHaveLength(15);
    expect(out[0]).toBe('f0@a.js:1:1');
    expect(out[14]).toBe('f14@a.js:15:1');
  });
});

/*
 * QA-35-R3: one answered evaluate after Runtime.terminateExecution is not a recovery (without tracing it is
 * served between two frames of a loop that is back on the next one). `confirmedAlive` is the rule; the real
 * page is e2e/stallDumpNoTrace.spec.ts under QA35_DUMP_SELFTEST=1.
 */
describe('stall dump: recovery is confirmed by a second answer (QA-35-R3)', () => {
  const never = (): Promise<never> => new Promise<never>(() => undefined);

  it('the defaults: ask again 100 ms (several frames) later, wait at most 400 ms — inside the terminate budget of the 5 s probe', () => {
    expect(RECOVERY_CONFIRM_GAP_MS).toBe(100);
    expect(RECOVERY_CONFIRM_GAP_MS).toBeGreaterThanOrEqual(5 * 17); // ≥ 5 frames at 60 Hz
    expect(RECOVERY_CONFIRM_WAIT_MS).toBe(400);
    expect(TERMINATE_ROUNDS).toBe(3);
    // worst case of the un-armed path: every round waits, answers once and fails its confirmation
    expect(TERMINATE_ROUNDS * (300 + RECOVERY_CONFIRM_GAP_MS + RECOVERY_CONFIRM_WAIT_MS) + 2_000).toBeLessThan(HUNG_PROBE_MS);
  });

  it('a second ask that answers confirms the recovery', async () => {
    expect(await confirmedAlive(() => Promise.resolve('alive'), 5, 200)).toBe(true);
  });

  it('a second ask that stays silent is NOT a recovery (the every-frame loop without tracing), and the wait is bounded', async () => {
    const t = Date.now();
    expect(await confirmedAlive(never, 5, 40)).toBe(false);
    expect(Date.now() - t).toBeGreaterThanOrEqual(40);
    expect(Date.now() - t).toBeLessThan(1_000);
  });

  it('the second ask is sent only after the gap, exactly once', async () => {
    const t = Date.now();
    const askedAfterMs: number[] = [];
    const ok = await confirmedAlive(
      () => {
        askedAfterMs.push(Date.now() - t);
        return Promise.resolve(null);
      },
      60,
      200,
    );
    expect(ok).toBe(true);
    expect(askedAfterMs).toHaveLength(1);
    expect(askedAfterMs[0]).toBeGreaterThanOrEqual(55); // timers may fire a hair early
  });

  it('an answer that comes after the wait is too late', async () => {
    const late = (): Promise<string> => new Promise((resolve) => setTimeout(() => resolve('alive'), 150));
    expect(await confirmedAlive(late, 5, 30)).toBe(false);
    expect(await confirmedAlive(late, 5, 600)).toBe(true);
  });

  it('a second ask that rejects or throws (page closed, context gone) is not a recovery and does not throw', async () => {
    expect(await confirmedAlive(() => Promise.reject(new Error('Target closed')), 5, 200)).toBe(false);
    expect(
      await confirmedAlive(
        () => {
          throw new Error('page is gone');
        },
        5,
        200,
      ),
    ).toBe(false);
  });
});

/*
 * REV-0u (2026-12-13): the confirm step's budget. The probe read its remaining budget BEFORE the 100 ms gap, so
 * near the deadline the second ask got a few ms and a recovered page was booked as "the loop came back" (and
 * then paused or terminated). `confirmRecovery` reads the budget after the gap and tells a wait that the budget
 * cut short (`unknown`) from a full one that stayed silent (`silent`); `lost` is a rejected ask, which the probe
 * asks afresh instead of waiting on for ever.
 */
describe('stall dump: the confirm step inside the probe budget (REV-0u)', () => {
  const never = (): Promise<never> => new Promise<never>(() => undefined);
  const after = (ms: number) => (): Promise<string> => new Promise((resolve) => setTimeout(() => resolve('alive'), ms));

  it('reads the budget once, AFTER the gap, and before the second ask is sent', async () => {
    const t = Date.now();
    const order: string[] = [];
    let budgetReadAfterMs = -1;
    const verdict = await confirmRecovery(
      () => {
        order.push('ask');
        return Promise.resolve('alive');
      },
      60,
      () => {
        order.push('budget');
        budgetReadAfterMs = Date.now() - t;
        return 200;
      },
      200,
    );
    expect(verdict).toBe('confirmed');
    expect(order).toEqual(['budget', 'ask']);
    expect(budgetReadAfterMs).toBeGreaterThanOrEqual(55); // timers may fire a hair early
  });

  it('a full wait that stays silent is `silent`: the loop came back', async () => {
    expect(await confirmRecovery(never, 5, () => 9_999, 40)).toBe('silent');
    expect(await confirmRecovery(never, 5, () => 40, 40)).toBe('silent'); // exactly the full wait is a full wait
  });

  it('a wait the budget cut short is `unknown`, not `silent` — and never longer than the budget', async () => {
    const t = Date.now();
    expect(await confirmRecovery(never, 5, () => 30, 400)).toBe('unknown');
    expect(Date.now() - t).toBeLessThan(300); // 5 + 30 ms, not the 400 ms full wait
  });

  it('no budget left after the gap: `unknown` without sending the second ask', async () => {
    for (const budget of [0, -250, Number.NaN]) {
      let asked = 0;
      const verdict = await confirmRecovery(
        () => {
          asked++;
          return Promise.resolve('alive');
        },
        5,
        () => budget,
        400,
      );
      expect(verdict, String(budget)).toBe('unknown');
      expect(asked, String(budget)).toBe(0);
    }
  });

  it('an answer inside a clipped wait still confirms (a recovered page answers in a few ms)', async () => {
    expect(await confirmRecovery(after(10), 5, () => 150, 400)).toBe('confirmed');
  });

  it('a recovered page that answers after 150 ms is confirmed by the full wait, and unknown — not "came back" — when the budget is 30 ms', async () => {
    expect(await confirmRecovery(after(150), 5, () => 9_999, 400)).toBe('confirmed');
    expect(await confirmRecovery(after(150), 5, () => 30, 400)).toBe('unknown');
  });

  it('a rejected or throwing second ask is `lost` at once (the probe asks afresh), whatever the budget', async () => {
    const t = Date.now();
    expect(await confirmRecovery(() => Promise.reject(new Error('Execution was terminated')), 5, () => 9_999, 400)).toBe('lost');
    expect(await confirmRecovery(() => Promise.reject(new Error('Target closed')), 5, () => 30, 400)).toBe('lost');
    expect(
      await confirmRecovery(
        () => {
          throw new Error('page is gone');
        },
        5,
        () => 9_999,
        400,
      ),
    ).toBe('lost');
    expect(Date.now() - t).toBeLessThan(300); // none of them waited the 400 ms out
  });

  it('the defaults are the probe\'s: 100 ms gap, the full 400 ms wait', async () => {
    const t = Date.now();
    expect(await confirmRecovery(() => Promise.resolve('alive'))).toBe('confirmed');
    expect(Date.now() - t).toBeGreaterThanOrEqual(RECOVERY_CONFIRM_GAP_MS - 5);
  });

  it('confirmedAlive is the yes / no of it: only `confirmed` is true', async () => {
    expect(await confirmedAlive(after(10), 5, 200)).toBe(true);
    expect(await confirmedAlive(never, 5, 30)).toBe(false);
    expect(await confirmedAlive(() => Promise.reject(new Error('x')), 5, 200)).toBe(false);
  });

  it('the terminate / confirm loop fits the probe: worst case under the cap with the second pause and the tidy-up', () => {
    // sampleRenderer on a healthy browser (session + two reads ≈ 50 ms, the 1 s gap) + first pause answered at once,
    // then TERMINATE_ROUNDS rounds of (300 wait + 100 gap + 400 confirm + a 100 ms termination), the 700 ms second
    // pause and the 250 ms the probe keeps back (PROBE_TAIL_MS) — every wait is clamped to the deadline on top.
    const round = 300 + RECOVERY_CONFIRM_GAP_MS + RECOVERY_CONFIRM_WAIT_MS + 100;
    expect(1_050 + 100 + TERMINATE_ROUNDS * round + 700 + 250).toBeLessThanOrEqual(HUNG_PROBE_MS);
  });
});

/*
 * QA-35-R4: CI run 52266543685 read `blocked` and no more. The dump now keeps the browser / GPU / utility processes of
 * the same two getProcessInfo reads (`renderer.others`) and, on a blocked verdict on Linux, `/proc` thread states of
 * the renderer and GPU process (`threads`). The /proc texts below are the formats of the 2026-12-29 self-test run
 * (chromium 158 on the agents' host, blocked-sync-xhr: renderer and GPU main threads both `S` in `__futex_wait`).
 */
describe('stall dump: the other processes over the same window (QA-35-R4)', () => {
  const read = (entries: [number, string, number][]): Map<number, OtherRead> => new Map(entries.map(([pid, type, cpuMs]) => [pid, { type, cpuMs }]));

  it('browser first, then GPU, then the rest by pid; each with the delta and the core share of the gap', () => {
    const before = read([
      [20392, 'network.mojom.NetworkService', 30],
      [20390, 'GPU', 470],
      [20348, 'browser', 190],
      [20391, 'storage.mojom.StorageService', 10],
    ]);
    const after = read([
      [20392, 'network.mojom.NetworkService', 30],
      [20390, 'GPU', 490],
      [20348, 'browser', 190],
      [20391, 'storage.mojom.StorageService', 10],
    ]);
    expect(otherProcesses(before, after, 1006)).toEqual([
      { type: 'browser', pid: 20348, cpuMs: [190, 190], deltaMs: 0, coreShare: 0 },
      { type: 'GPU', pid: 20390, cpuMs: [470, 490], deltaMs: 20, coreShare: 0.02 },
      { type: 'storage.mojom.StorageService', pid: 20391, cpuMs: [10, 10], deltaMs: 0, coreShare: 0 },
      { type: 'network.mojom.NetworkService', pid: 20392, cpuMs: [30, 30], deltaMs: 0, coreShare: 0 },
    ]);
  });

  it('a process in one read only keeps its type and a null delta; an empty answer is an empty list', () => {
    expect(otherProcesses(read([[9, 'GPU', 100]]), read([[10, 'utility', 5]]), 1000)).toEqual([
      { type: 'GPU', pid: 9, cpuMs: [100, null], deltaMs: null, coreShare: null },
      { type: 'utility', pid: 10, cpuMs: [null, 5], deltaMs: null, coreShare: null },
    ]);
    expect(otherProcesses(new Map(), new Map(), 1000)).toEqual([]);
  });
});

describe('stall dump: /proc thread states (QA-35-R4)', () => {
  /** A /proc/<pid>/task/<tid>/stat line with `utime` / `stime` ticks (fields 14 / 15). */
  const stat = (tid: number, comm: string, state: string, utime: number, stime: number): string =>
    `${tid} (${comm}) ${state} 20350 20348 20348 0 -1 4194560 3210 0 1 0 ${utime} ${stime} 0 0 20 0 13 0 81405 2928640 364 18446744073709551615 1 1 0 0 0 0 0 0 0 0 0 0 17 2 0 0 0 0 0`;
  const sample = (tid: number, comm: string, state: string, ticks: number, runMs: number, waitMs: number, wchan = '__futex_wait', sys = '202 0x1 0x80 0x0'): ThreadSample =>
    threadSample(tid, stat(tid, comm, state, ticks, 0), `${wchan}`, sys, `${runMs * 1e6} ${waitMs * 1e6} 42\n`, 'x64');

  it('parses stat after the LAST `)` (a comm with spaces and parentheses), ticks are 10 ms', () => {
    expect(threadSample(7, stat(7, 'Web (Content) 2', 'S', 12, 3), '__futex_wait', '202 0x7f 0x80', '150000000 2000000 9\n', 'x64')).toEqual({
      tid: 7,
      comm: 'Web (Content) 2',
      state: 'S',
      cpuMs: 150,
      runNs: 150_000_000,
      waitNs: 2_000_000,
      wchan: '__futex_wait',
      syscall: 'futex',
    });
  });

  it('wchan `0` is none; syscall `running` / `-1 …` / an unnamed or non-x64 number; unreadable files are nulls', () => {
    const t = (wchan: string | null, sys: string | null, arch = 'x64'): Pick<ThreadSample, 'wchan' | 'syscall'> => {
      const s = threadSample(1, stat(1, 'x', 'R', 0, 0), wchan, sys, null, arch);
      return { wchan: s.wchan, syscall: s.syscall };
    };
    expect(t('0', 'running')).toEqual({ wchan: null, syscall: 'running' });
    expect(t('do_epoll_wait\n', '232 0x3 0x7f 0x10')).toEqual({ wchan: 'do_epoll_wait', syscall: 'epoll_wait' });
    expect(t(null, '-1 0x7ffd5dbdd530 0x7fca5df10897')).toEqual({ wchan: null, syscall: 'none' });
    expect(t('', '999 0x0')).toEqual({ wchan: null, syscall: '#999' });
    expect(t('futex_wait_queue', '98 0x0', 'arm64')).toEqual({ wchan: 'futex_wait_queue', syscall: '#98' });
    expect(t(null, null)).toEqual({ wchan: null, syscall: null });
    expect(threadSample(3, null, null, null, null, 'x64')).toEqual({ tid: 3, comm: '?', state: '?', cpuMs: null, runNs: null, waitNs: null, wchan: null, syscall: null });
  });

  it('one process over the window: main (`*`) first, then by CPU used; schedstat deltas in ms, stat ticks without it', () => {
    const before = [sample(20415, 'chrome-headless', 'S', 170, 1740, 30), sample(20424, 'Compositor', 'S', 10, 100, 5), sample(20416, 'PerfettoTrace', 'S', 1, 10, 0, 'do_epoll_wait', '232 0x0')];
    const after = [
      sample(20416, 'PerfettoTrace', 'S', 1, 10, 0, 'do_epoll_wait', '232 0x0'),
      threadSample(20424, stat(20424, 'Compositor', 'R', 11, 0), '0', 'running', '105000000 8000000 50', 'x64'),
      sample(20415, 'chrome-headless', 'S', 170, 1740, 30),
      threadSample(20999, stat(20999, 'ThreadPoolSingl', 'S', 0, 0), '__futex_wait', '202 0x0', null, 'x64'),
    ];
    const p = processThreads(20415, 'renderer', before, after);
    expect(p.main).toEqual({ state: 'S', wchan: '__futex_wait', syscall: 'futex', cpuMs: 0, runqMs: 0 });
    expect(p.threads).toEqual([
      '20415* chrome-headless S wchan=__futex_wait sys=futex cpu+0ms runq+0ms',
      '20424 Compositor R sys=running cpu+5ms runq+3ms',
      '20416 PerfettoTrace S wchan=do_epoll_wait sys=epoll_wait cpu+0ms runq+0ms',
      '20999 ThreadPoolSingl S wchan=__futex_wait sys=futex new',
    ]);
    expect(p.error).toBeUndefined();
    // no schedstat on either side: the stat ticks (10 ms) and no runq
    const noSched = (ticks: number): ThreadSample => threadSample(5, stat(5, 'gpu-main', 'R', ticks, 0), null, 'running', null, 'x64');
    expect(processThreads(5, 'gpu', [noSched(10)], [noSched(60)]).main).toEqual({ state: 'R', wchan: null, syscall: 'running', cpuMs: 500, runqMs: null });
  });

  it('an unreadable snapshot is an error, not a throw; without the second one there is no main thread', () => {
    const one = [sample(8, 'm', 'S', 0, 0, 0)];
    expect(processThreads(8, 'renderer', 'unreadable: ENOENT', one)).toEqual({ pid: 8, role: 'renderer', main: { state: 'S', wchan: '__futex_wait', syscall: 'futex', cpuMs: null, runqMs: null }, threads: ['8* m S wchan=__futex_wait sys=futex new'], error: 'first snapshot unreadable: ENOENT' });
    expect(processThreads(8, 'renderer', one, 'unreadable: /proc/8/task: no answer in 250 ms')).toEqual({ pid: 8, role: 'renderer', main: null, threads: [], error: 'second snapshot unreadable: /proc/8/task: no answer in 250 ms' });
  });

  it('a main thread in words: waiting (S) by what it sleeps in, descheduled (R + run queue), busy, the kernel (D), stopped', () => {
    const m = (state: string, cpuMs: number | null, runqMs: number | null, wchan: string | null = null, syscall: string | null = null): MainThread => ({ state, wchan, syscall, cpuMs, runqMs });
    expect(mainThreadReading(m('S', 0, 0, '__futex_wait', 'futex'), 1007)).toBe(
      'waiting — sleeping (S) in __futex_wait / futex (0 ms of CPU, 0 ms on the run queue in 1007 ms): a lock or an event (a synchronous IPC to the GPU or browser process is awaited this way too)',
    );
    expect(mainThreadReading(m('S', 0, 0, 'do_epoll_wait', 'epoll_wait'), 1000)).toContain('an idle message loop');
    expect(mainThreadReading(m('S', 0, null, 'unix_stream_read_generic', 'recvmsg'), 1000)).toContain('a read on a pipe or socket (IPC)');
    expect(mainThreadReading(m('S', 0, null), 1000)).toBe('waiting — sleeping (S) in no wait channel shown (0 ms of CPU in 1000 ms): unclassified wait');
    expect(mainThreadReading(m('R', 20, 900), 1000)).toMatch(/^descheduled — runnable \(R\) but waiting for a CPU \(20 ms of CPU, 900 ms on the run queue in 1000 ms\)/);
    expect(mainThreadReading(m('R', 990, 5), 1000)).toMatch(/^running \(R, /);
    expect(mainThreadReading(m('R', 3, null), 1000)).toMatch(/^runnable \(R, 3 ms of CPU in 1000 ms\): just woken, or descheduled$/);
    expect(mainThreadReading(m('D', 0, 0, 'folio_wait_bit_common'), 1000)).toMatch(/^in the kernel — uninterruptible \(D\) in folio_wait_bit_common /);
    expect(mainThreadReading(m('T', 0, 0), 1000)).toMatch(/^stopped \(T\) by a signal or a tracer/);
    expect(mainThreadReading(m('Z', null, null), 1000)).toBe('exited (Z)');
    expect(mainThreadReading(null, 1000)).toBe('main thread not readable');
  });

  it('threads.reading: the renderer next to what the GPU and browser processes did (idle / busy / absent)', () => {
    const main: MainThread = { state: 'S', wchan: '__futex_wait', syscall: 'futex', cpuMs: 0, runqMs: 0 };
    const procs: ProcessThreads[] = [
      { pid: 20415, role: 'renderer', main, threads: [] },
      { pid: 20390, role: 'gpu', main, threads: [] },
    ];
    const others = (gpuShare: number): ProcessCpuDelta[] => [
      { type: 'browser', pid: 20348, cpuMs: [190, 190], deltaMs: 0, coreShare: 0 },
      { type: 'GPU', pid: 20390, cpuMs: [470, 470 + gpuShare * 1000], deltaMs: gpuShare * 1000, coreShare: gpuShare },
      { type: 'network.mojom.NetworkService', pid: 20392, cpuMs: [30, 230], deltaMs: 200, coreShare: 0.2 },
    ];
    expect(threadsVerdict(procs, others(0.02), 1007)).toBe(
      'renderer 20415 main thread: waiting — sleeping (S) in __futex_wait / futex (0 ms of CPU, 0 ms on the run queue in 1007 ms): a lock or an event (a synchronous IPC to the GPU or browser process is awaited this way too); ' +
        'GPU process 20390: 0.02 of a core, main thread S in __futex_wait / futex — idle: the renderer is not waiting on GPU work in progress; ' +
        'browser 20348: 0.00 of a core — idle; also busy: network.mojom.NetworkService 20392 0.20 of a core',
    );
    expect(threadsVerdict(procs, others(0.97), 1000)).toContain('GPU process 20390: 0.97 of a core, main thread S in __futex_wait / futex — busy: a renderer waiting on a busy GPU process fits');
    expect(threadsVerdict(procs, others(0.3), 1000)).toContain('— partly busy: GPU work in progress, not a full core');
    expect(threadsVerdict([procs[0]!], [others(0)[0]!], 1000)).toContain('; no GPU process listed (GPU work runs in another process, or not at all); browser 20348');
    expect(threadsVerdict([], undefined, 1000)).toBe('renderer: no thread snapshot; no reading of the other processes');
  });

  it('the blocked path fits the probe: two reads, the gap, the second /proc snapshot and the 2 s pause wait (the first snapshot runs inside the gap)', () => {
    expect(PROC_READ_MS).toBeLessThan(CPU_SAMPLE_GAP_MS);
    expect(THREAD_RENDERERS).toBe(2);
    // session + two reads on a healthy browser ≈ 50 ms; PROBE_TAIL_MS 250 kept back
    expect(50 + CPU_SAMPLE_GAP_MS + PROC_READ_MS + PAUSE_WAIT_MS + 250).toBeLessThanOrEqual(HUNG_PROBE_MS);
  });
});
