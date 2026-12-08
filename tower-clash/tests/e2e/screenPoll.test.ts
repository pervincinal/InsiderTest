import { describe, expect, it } from 'vitest';
import { SPINNING_CORE_SHARE, STACK_FRAMES, formatFrames, lastAnswerOf, rendererReading } from '../../e2e/helpers/screenPoll';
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
