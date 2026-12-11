import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { CPU_SAMPLE_GAP_MS, HUNG_PROBE_MS, armDebugger, expectScreen } from './helpers/screenPoll';
import type { RendererProbe, ScreenStallDump, StackProbe } from './helpers/screenPoll';

/*
 * QA-35-R1 self-test of the stall dump (e2e/helpers/screenPoll.ts), opt-in: the seven tests are DEFINED only
 * under `QA35_DUMP_SELFTEST=1`, which no CI job and no npm script sets, so a normal run lists nothing from
 * this file (no skipped test, the shard split by test count is unchanged). It is here, not in a scratchpad,
 * so the probe can be re-checked on another browser build (CI's chromium 1134) with one command:
 *
 *   QA35_DUMP_SELFTEST=1 npx playwright test --project=chromium e2e/stallDump.spec.ts
 *
 * The hung tests deliberately leave their page stuck (a `while (true) {}`, once or every frame, and a sync
 * XHR that is never answered); the context teardown kills the renderer. Each costs the 3 s poll + the 5 s
 * dump evaluate + the probe (1–3 s). Chromium only: the probe is CDP (other engines get `skipped: …`).
 *
 * QA-35-R2: every test also prints one `[qa35-r2]` line (browser version, case, renderer verdict, stack path)
 * BEFORE its assertions, so a CI log read through grep settles which half of the probe works on that build even
 * when a test fails. `.github/workflows/tower-clash-qa35-selftest.yml` runs this file in CI's Playwright image.
 */

const SELFTEST = process.env.QA35_DUMP_SELFTEST === '1';

type Win = Window & { __towerclash?: { getScreen(): string; stallDump?: () => unknown } };

/** Spec-side sleep: `page.waitForTimeout` never returns on a page whose main thread is stuck. */
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => typeof (window as unknown as Win).__towerclash?.stallDump === 'function');
}

/** Runs a poll that must time out and returns the dump its failure message carries. */
async function failingDump(page: Page, timeout: number): Promise<{ dump: ScreenStallDump; message: string; tookMs: number }> {
  const t = Date.now();
  let message = '';
  try {
    await expectScreen(page, 'result', { timeout });
  } catch (e) {
    message = (e instanceof Error ? e.message : String(e)).replace(/\u001b\[\d+m/g, '');
  }
  const tookMs = Date.now() - t;
  expect(message, 'the poll timed out').toContain('[screen-stall]');
  const json = message.slice(message.indexOf('{', message.indexOf('one-shot dump')));
  return { dump: JSON.parse(json) as ScreenStallDump, message, tookMs };
}

/** QA-35-R2: the dump as one grep-able line (the JSON printed above it is the full record). Never throws. */
function r2Line(page: Page, label: string, dump: ScreenStallDump, tookMs: number): void {
  const browser = page.context().browser();
  const r = dump.renderer;
  const renderer =
    r === undefined
      ? 'absent'
      : typeof r === 'string'
        ? `UNREAD(${r})`
        : `${r.verdict} maxCoreShare=${Math.max(...r.processes.map((p) => p.coreShare ?? 0), 0).toFixed(2)} gapMs=${r.gapMs} processes=${r.processes.length} matched=${JSON.stringify(r.matched)}`;
  const s = dump.stack;
  const stack =
    s === undefined
      ? 'absent'
      : typeof s === 'string'
        ? `UNREAD(${s})`
        : `inJs=${s.inJs} armed=${s.armed} answeredAfterMs=${s.answeredAfterMs} terminations=${s.terminations ?? '-'} recovered=${s.recovered ?? '-'} afterTerminate=${s.afterTerminate ? 'sampled' : '-'} frames=${s.frames.length}/${s.totalFrames} top=${s.frames[0] ?? '-'}`;
  console.log(
    `[qa35-r2] ${browser?.browserType().name() ?? '?'}=${browser?.version() ?? '?'} case=${label} tookMs=${tookMs} hung=${dump.hung} hungProbeMs=${dump.hungProbeMs ?? '-'} answers=${dump.lastAnswer?.answers ?? '-'}/${dump.lastAnswer?.asked ?? '-'} | renderer: ${renderer} | stack: ${stack}`,
  );
}

if (SELFTEST) {
  test.describe('stall dump self-test (QA-35-R1, QA35_DUMP_SELFTEST=1)', () => {
    test('a live page on the wrong screen: lastAnswer, no renderer / stack fields', async ({ page }) => {
      await boot(page);
      const { dump, message, tookMs } = await failingDump(page, 2_000);
      console.log(`[selftest] alive dump after ${tookMs} ms:\n${JSON.stringify(dump, null, 2)}`);
      r2Line(page, 'alive', dump, tookMs);
      expect(message).toContain('Received: "title"');
      expect(dump.hung).toBe(false);
      expect(dump.surface).toBe(true);
      expect(dump.lastAnswer?.value).toBe('title');
      expect(dump.lastAnswer?.answers ?? 0).toBeGreaterThanOrEqual(2);
      expect(dump.lastAnswer?.asked ?? 0).toBeGreaterThanOrEqual(dump.lastAnswer?.answers ?? 0);
      expect(Date.parse(dump.lastAnswer?.at ?? '')).toBeLessThanOrEqual(Date.parse(dump.at));
      // The page answered until the end: the last answer is at most one poll interval (1 s ladder top) old.
      expect(dump.lastAnswer?.msBeforeTimeout ?? -1).toBeGreaterThanOrEqual(0);
      expect(dump.lastAnswer?.msBeforeTimeout ?? 9e9).toBeLessThan(1_500);
      expect('renderer' in dump).toBe(false);
      expect('stack' in dump).toBe(false);
      expect('hungProbeMs' in dump).toBe(false);
    });

    /** The shared reading of a page whose main thread spins in JS. */
    function expectSpinning(dump: ScreenStallDump): StackProbe {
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
      expect(typeof dump.stack, `stack probe: ${JSON.stringify(dump.stack)}`).toBe('object');
      const stack = dump.stack as StackProbe;
      expect(stack.inJs).toBe(true);
      expect(stack.frames.length).toBeLessThanOrEqual(15);
      return stack;
    }

    /** `while (true) {}` in one evaluate that is never awaited: a one-off loop. */
    function spinOnce(page: Page): void {
      void page
        .evaluate(() => {
          function qa35SelftestSpin(): void {
            while (true) {
              /* the hung main thread under test */
            }
          }
          qa35SelftestSpin();
        })
        .catch(() => undefined);
    }

    test('a one-off JS loop, debugger armed before it: hung, renderer spinning, the spinning function on top of the stack', async ({ page }) => {
      await boot(page);
      await expectScreen(page, 'title');
      expect(await armDebugger(page), 'Debugger.enable on a healthy page').toBe(true);
      spinOnce(page);
      await wait(200);
      const { dump, tookMs } = await failingDump(page, 3_000);
      console.log(`[selftest] hung (armed) dump after ${tookMs} ms:\n${JSON.stringify(dump, null, 2)}`);
      r2Line(page, 'one-off-armed', dump, tookMs);
      const stack = expectSpinning(dump);
      expect(stack.armed).toBe(true);
      expect(stack.terminations).toBeUndefined();
      expect(stack.frames.length).toBeGreaterThan(0);
      expect(stack.frames[0]).toMatch(/^qa35SelftestSpin@.+:\d+:\d+$/);
    });

    test('a one-off JS loop, un-armed (the default): in JS, terminated, the page recovers and is sampled', async ({ page }) => {
      await boot(page);
      await expectScreen(page, 'title');
      spinOnce(page);
      await wait(200);
      const { dump, tookMs } = await failingDump(page, 3_000);
      console.log(`[selftest] hung (one-off, un-armed) dump after ${tookMs} ms:\n${JSON.stringify(dump, null, 2)}`);
      r2Line(page, 'one-off-unarmed', dump, tookMs);
      const stack = expectSpinning(dump);
      expect(stack.armed).toBe(false);
      expect(stack.terminations ?? 0).toBeGreaterThanOrEqual(1);
      expect(stack.recovered).toBe(true);
      expect(stack.afterTerminate?.screen).toBe('title');
      expect(stack.frames).toEqual([]);
      // The termination really freed the page.
      expect(await page.evaluate(() => (window as unknown as Win).__towerclash?.getScreen())).toBe('title');
    });

    /** Every 2D drawing call the title screen can make spins: the game's own frame loop runs into it. */
    async function spinInTheFrameLoop(page: Page): Promise<void> {
      await page.evaluate(() => {
        function qa35SelftestDrawSpin(): void {
          while (true) {
            /* the hung main thread under test */
          }
        }
        const proto = CanvasRenderingContext2D.prototype as unknown as Record<string, unknown>;
        // Set 100 ms later: this evaluate (and the trace snapshot Playwright takes after it) must still return.
        setTimeout(() => {
          for (const name of ['save', 'clearRect', 'fillRect', 'drawImage', 'beginPath', 'setTransform']) proto[name] = qa35SelftestDrawSpin;
        }, 100);
      });
      await wait(400);
    }

    test('a loop inside the game frame, armed: the stack names the spinning function and its callers by dist chunk', async ({ page }) => {
      await boot(page);
      await expectScreen(page, 'title');
      expect(await armDebugger(page)).toBe(true);
      await spinInTheFrameLoop(page);
      const { dump, tookMs } = await failingDump(page, 3_000);
      console.log(`[selftest] hung (game frame, armed) dump after ${tookMs} ms:\n${JSON.stringify(dump, null, 2)}`);
      r2Line(page, 'game-frame-armed', dump, tookMs);
      const stack = expectSpinning(dump);
      expect(stack.armed).toBe(true);
      expect(stack.frames[0]).toMatch(/^qa35SelftestDrawSpin@/);
      // The callers are game code; their url comes from Debugger.scriptParsed.
      expect(stack.frames.slice(1).some((f) => /@[\w.-]+\.js:\d+:\d+$/.test(f)), stack.frames.join(' | ')).toBe(true);
    });

    test('a loop inside the game frame, un-armed (the default): terminated, the page answers, the dead frame loop dates the hang', async ({ page }) => {
      await boot(page);
      await expectScreen(page, 'title');
      await spinInTheFrameLoop(page);
      const { dump, tookMs } = await failingDump(page, 3_000);
      console.log(`[selftest] hung (game frame, un-armed) dump after ${tookMs} ms:\n${JSON.stringify(dump, null, 2)}`);
      r2Line(page, 'game-frame-unarmed', dump, tookMs);
      const stack = expectSpinning(dump);
      expect(stack.armed).toBe(false);
      expect(stack.terminations ?? 0).toBeGreaterThanOrEqual(1);
      // src/main.ts re-arms requestAnimationFrame at the end of a frame, so the terminated frame was the last one.
      expect(stack.recovered).toBe(true);
      expect(stack.frames).toEqual([]);
      const frame = stack.afterTerminate?.frame as { sinceLastFrameMs: number | null } | undefined;
      // The hang began before the 3 s poll and the 5 s dump evaluate: the last frame is at least that old.
      expect(frame?.sinceLastFrameMs ?? 0).toBeGreaterThanOrEqual(8_000);
    });

    test('a loop that comes back every frame, un-armed: terminated, paused again, the spinning function on the stack', async ({ page }) => {
      await boot(page);
      await expectScreen(page, 'title');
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
      const { dump, tookMs } = await failingDump(page, 3_000);
      console.log(`[selftest] hung (every frame, un-armed) dump after ${tookMs} ms:\n${JSON.stringify(dump, null, 2)}`);
      r2Line(page, 'every-frame-unarmed', dump, tookMs);
      const stack = expectSpinning(dump);
      expect(stack.armed).toBe(false);
      expect(stack.terminations ?? 0).toBeGreaterThanOrEqual(1);
      expect(stack.recovered).toBe(false);
      expect(stack.frames.length).toBeGreaterThan(0);
      expect(stack.frames[0]).toMatch(/^qa35SelftestFrameSpin@/);
    });

    test('a main thread blocked outside JS (a sync XHR nobody answers): hung, renderer blocked, not in JS, no stack', async ({ page }) => {
      await boot(page);
      await expectScreen(page, 'title');
      await page.route('**/qa35-never-answered', () => undefined); // held: neither fulfilled nor aborted
      void page
        .evaluate(() => {
          const xhr = new XMLHttpRequest();
          xhr.open('GET', '/qa35-never-answered', false);
          xhr.send();
        })
        .catch(() => undefined);
      await wait(200);
      const { dump, tookMs } = await failingDump(page, 3_000);
      console.log(`[selftest] hung (blocked) dump after ${tookMs} ms:\n${JSON.stringify(dump, null, 2)}`);
      r2Line(page, 'blocked-sync-xhr', dump, tookMs);
      expect(dump.hung).toBe(true);
      expect(dump.hungProbeMs ?? 9e9).toBeLessThanOrEqual(HUNG_PROBE_MS + 100);
      expect(typeof dump.renderer, `renderer probe: ${JSON.stringify(dump.renderer)}`).toBe('object');
      expect((dump.renderer as RendererProbe).verdict).toBe('blocked');
      expect(typeof dump.stack, `stack probe: ${JSON.stringify(dump.stack)}`).toBe('object');
      const stack = dump.stack as StackProbe;
      expect(stack.inJs).toBe(false);
      expect(stack.terminations).toBeUndefined();
      expect(stack.frames).toEqual([]);
    });
  });
}
