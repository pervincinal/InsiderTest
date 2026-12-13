import { describe, expect, it } from 'vitest';
import {
  HUNG_PROBE_MS,
  RECOVERY_CONFIRM_GAP_MS,
  RECOVERY_CONFIRM_WAIT_MS,
  SPINNING_CORE_SHARE,
  STACK_FRAMES,
  TERMINATE_ROUNDS,
  confirmRecovery,
  confirmedAlive,
  formatFrames,
  lastAnswerOf,
  rendererReading,
} from '../../e2e/helpers/screenPoll';
import type { PausedFrame } from '../../e2e/helpers/screenPoll';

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
