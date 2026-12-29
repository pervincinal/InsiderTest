import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { CPU_SAMPLE_GAP_MS, HUNG_PROBE_MS, TERMINATE_ROUNDS, expectScreen } from './screenPoll';
import type { ProcessCpuDelta, RendererProbe, ScreenStallDump, StackProbe } from './screenPoll';

/*
 * What the two stall-dump self-test files share (QA-35-R1 / R2 / R3): e2e/stallDump.spec.ts (the config's
 * tracing) and e2e/stallDumpNoTrace.spec.ts (`trace: 'off'`); CI's self-test workflow runs both (REV-0u). Both
 * define tests only under `QA35_DUMP_SELFTEST=1`; nothing here runs in a normal suite.
 */

export type Win = Window & { __towerclash?: { getScreen(): string; stallDump?: () => unknown } };

/** Spec-side sleep: `page.waitForTimeout` never returns on a page whose main thread is stuck. */
export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => typeof (window as unknown as Win).__towerclash?.stallDump === 'function');
}

/** Runs a poll that must time out and returns the dump its failure message carries. */
export async function failingDump(page: Page, timeout: number): Promise<{ dump: ScreenStallDump; message: string; tookMs: number }> {
  const t = Date.now();
  let message = '';
  try {
    await expectScreen(page, 'result', { timeout });
  } catch (e) {
    message = (e instanceof Error ? e.message : String(e)).replace(/\u001b\[[0-9;]*[A-Za-z]/g, ''); // every CSI sequence, as the workflow's sed (REV-0u)
  }
  const tookMs = Date.now() - t;
  expect(message, 'the poll timed out').toContain('[screen-stall]');
  const json = message.slice(message.indexOf('{', message.indexOf('one-shot dump')));
  return { dump: JSON.parse(json) as ScreenStallDump, message, tookMs };
}

/** QA-35-R2: the dump as one grep-able line (the JSON printed above it is the full record). Never throws. */
export function r2Line(page: Page, label: string, dump: ScreenStallDump, tookMs: number): void {
  const browser = page.context().browser();
  const r = dump.renderer;
  const renderer =
    r === undefined
      ? 'absent'
      : typeof r === 'string'
        ? `UNREAD(${r})`
        : `${r.verdict} maxCoreShare=${Math.max(...r.processes.map((p) => p.coreShare ?? 0), 0).toFixed(2)} gapMs=${r.gapMs} processes=${r.processes.length} matched=${JSON.stringify(r.matched)} others=${
            r.others ? r.others.map((o) => `${o.type.replace(/\s+/g, '_')}:${o.pid}=${o.coreShare === null ? '?' : o.coreShare.toFixed(2)}`).join(',') || 'none' : '-'
          }`;
  // QA-35-R4: each read process's main thread (state / wait channel / syscall, CPU and run-queue wait over the window).
  const th = dump.threads;
  const threads =
    th === undefined
      ? 'absent'
      : typeof th === 'string'
        ? `none(${th})`
        : `gapMs=${th.gapMs} ${th.processes
            .map((p) => {
              const m = p.main;
              const main = m ? `${[m.state, m.wchan, m.syscall].filter(Boolean).join('/')} cpu+${m.cpuMs ?? '?'}ms runq+${m.runqMs ?? '?'}ms` : '?';
              return `${p.role}:${p.pid} main=${main} threads=${p.threads.length}${p.error ? ` error=${JSON.stringify(p.error)}` : ''}`;
            })
            .join(' ')}`;
  const s = dump.stack;
  const stack =
    s === undefined
      ? 'absent'
      : typeof s === 'string'
        ? `UNREAD(${s})`
        : `inJs=${s.inJs} armed=${s.armed} answeredAfterMs=${s.answeredAfterMs} terminations=${s.terminations ?? '-'} recovered=${s.recovered ?? '-'} afterTerminate=${s.afterTerminate ? 'sampled' : '-'} frames=${s.frames.length}/${s.totalFrames} top=${s.frames[0] ?? '-'}`;
  console.log(
    `[qa35-r2] ${browser?.browserType().name() ?? '?'}=${browser?.version() ?? '?'} case=${label} tookMs=${tookMs} hung=${dump.hung} hungProbeMs=${dump.hungProbeMs ?? '-'} answers=${dump.lastAnswer?.answers ?? '-'}/${dump.lastAnswer?.asked ?? '-'} | renderer: ${renderer} | threads: ${threads} | stack: ${stack}`,
  );
}

/** The shared reading of a page whose main thread spins in JS. */
export function expectSpinning(dump: ScreenStallDump): StackProbe {
  expect(dump.hung).toBe(true);
  expect(dump.lastAnswer?.answers).toBe(0); // this poll's own evaluates never returned
  expect(dump.lastAnswer?.asked ?? 0).toBeGreaterThanOrEqual(1);
  expect(dump.lastAnswer?.value).toBeNull();
  expect(dump.hungProbeMs ?? 9e9).toBeLessThanOrEqual(HUNG_PROBE_MS + 100);
  expect(typeof dump.renderer, `renderer probe: ${JSON.stringify(dump.renderer)}`).toBe('object');
  const renderer = dump.renderer as RendererProbe;
  expect(renderer.verdict).toBe('spinning');
  expect(renderer.gapMs).toBeGreaterThanOrEqual(CPU_SAMPLE_GAP_MS - 50);
  expect(renderer.processes.length).toBeGreaterThanOrEqual(1);
  expect(Math.max(...renderer.processes.map((p) => p.coreShare ?? 0))).toBeGreaterThanOrEqual(0.5);
  // QA-35-R4: the other processes come with every reading; thread states only on a blocked one.
  expectBrowserRead(renderer);
  if (process.platform === 'linux') expect(dump.threads).toMatch(/^not read: renderer spinning /);
  expect(typeof dump.stack, `stack probe: ${JSON.stringify(dump.stack)}`).toBe('object');
  const stack = dump.stack as StackProbe;
  expect(stack.inJs).toBe(true);
  expect(stack.frames.length).toBeLessThanOrEqual(15);
  return stack;
}

/** QA-35-R4: the browser process is in `renderer.others`, read at both ends of the window; returns `others`. */
export function expectBrowserRead(renderer: RendererProbe): ProcessCpuDelta[] {
  const others = renderer.others ?? [];
  expect(others[0]?.type, `others: ${JSON.stringify(others)}`).toBe('browser');
  expect(others[0]?.cpuMs.every((c) => typeof c === 'number')).toBe(true);
  expect(typeof others[0]?.coreShare).toBe('number');
  return others;
}

/** A rAF callback that re-arms itself BEFORE it spins (unlike the game's frame): the hang is back on every frame. */
export async function spinEveryFrame(page: Page): Promise<void> {
  await page.evaluate(() => {
    function qa35SelftestFrameSpin(): void {
      while (true) {
        /* the hung main thread under test */
      }
    }
    const tick = (): void => {
      requestAnimationFrame(tick); // re-armed BEFORE the spin, unlike the game's frame
      qa35SelftestFrameSpin();
    };
    setTimeout(tick, 100); // after this evaluate and its trace snapshot have returned
  });
  await wait(400);
}

/** The un-armed reading of `spinEveryFrame`: terminated (≤ `TERMINATE_ROUNDS` times), NOT recovered, paused in the loop. */
export function expectLoopCameBack(stack: StackProbe): void {
  expect(stack.armed).toBe(false);
  expect(stack.terminations ?? 0).toBeGreaterThanOrEqual(1);
  expect(stack.terminations ?? 0).toBeLessThanOrEqual(TERMINATE_ROUNDS);
  expect(stack.recovered).toBe(false);
  expect(stack.afterTerminate).toBeUndefined();
  expect(stack.frames.length).toBeGreaterThan(0);
  expect(stack.frames[0]).toMatch(/^qa35SelftestFrameSpin@/);
}
