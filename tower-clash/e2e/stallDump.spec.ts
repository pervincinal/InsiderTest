import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { CPU_SAMPLE_GAP_MS, HUNG_PROBE_MS, armDebugger, expectScreen } from './helpers/screenPoll';
import type { RendererProbe, StackProbe, ThreadsProbe } from './helpers/screenPoll';
import { boot, expectBrowserRead, expectLoopCameBack, expectSpinning, failingDump, r2Line, spinEveryFrame, wait } from './helpers/stallSelftest';
import type { Win } from './helpers/stallSelftest';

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
 *
 * QA-35-R3: the shared pieces (boot, failingDump, r2Line, expectSpinning, the every-frame loop) live in
 * e2e/helpers/stallSelftest.ts, because e2e/stallDumpNoTrace.spec.ts runs the every-frame case with
 * `trace: 'off'` (a worker option: Playwright 1.47 refuses it inside a describe, so it is a file of its own).
 * Both files: `QA35_DUMP_SELFTEST=1 npx playwright test --project=chromium e2e/stallDump` (8 tests).
 *
 * QA-35-R4: every hung case also checks `renderer.others` (the browser process, and in the blocked case the GPU
 * process, over the same window); the blocked case checks `threads` (Linux: the renderer's main thread asleep (S),
 * the GPU process's threads read, `threads.reading`), the spinning cases that `threads` was not read.
 */

const SELFTEST = process.env.QA35_DUMP_SELFTEST === '1';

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
      expect('threads' in dump).toBe(false); // QA-35-R4: nothing new on a page that answers
      expect('hungProbeMs' in dump).toBe(false);
    });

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

    // (QA-35-R3: the same case with tracing off is e2e/stallDumpNoTrace.spec.ts.)
    test('a loop that comes back every frame, un-armed: terminated, paused again, the spinning function on the stack', async ({ page }) => {
      await boot(page);
      await expectScreen(page, 'title');
      await spinEveryFrame(page);
      const { dump, tookMs } = await failingDump(page, 3_000);
      console.log(`[selftest] hung (every frame, un-armed) dump after ${tookMs} ms:\n${JSON.stringify(dump, null, 2)}`);
      r2Line(page, 'every-frame-unarmed', dump, tookMs);
      expectLoopCameBack(expectSpinning(dump));
    });

    test('a main thread blocked outside JS (a sync XHR nobody answers): hung, renderer blocked, not in JS, no stack; browser / GPU cpu and the main thread asleep (QA-35-R4)', async ({ page }) => {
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
      const renderer = dump.renderer as RendererProbe;
      expect(renderer.verdict).toBe('blocked');
      expect(typeof dump.stack, `stack probe: ${JSON.stringify(dump.stack)}`).toBe('object');
      const stack = dump.stack as StackProbe;
      expect(stack.inJs).toBe(false);
      expect(stack.terminations).toBeUndefined();
      expect(stack.frames).toEqual([]);
      // QA-35-R4: the browser and GPU processes over the same window, and (Linux) the renderer's thread states.
      const others = expectBrowserRead(renderer);
      const gpu = others.find((o) => /gpu/i.test(o.type));
      expect(gpu, `a GPU process in others: ${JSON.stringify(others)}`).toBeDefined();
      expect(gpu?.cpuMs.every((c) => typeof c === 'number')).toBe(true);
      expect(typeof gpu?.coreShare).toBe('number');
      if (process.platform === 'linux') {
        expect(typeof dump.threads, `threads probe: ${JSON.stringify(dump.threads)}`).toBe('object');
        const threads = dump.threads as ThreadsProbe;
        expect(threads.gapMs).toBeGreaterThanOrEqual(CPU_SAMPLE_GAP_MS - 50);
        const main = threads.processes.find((p) => p.role === 'renderer' && renderer.processes.some((r) => r.pid === p.pid));
        expect(main?.error).toBeUndefined();
        // The sync XHR's main thread sleeps on an event (S) and burns (almost) nothing — "waiting", not descheduled.
        expect(main?.main?.state).toBe('S');
        expect(main?.main?.cpuMs ?? 9e9).toBeLessThan(threads.gapMs / 10);
        expect(main?.threads[0]).toMatch(new RegExp(`^${main?.pid}\\* \\S+ S `));
        expect(main?.threads.length ?? 0).toBeGreaterThan(1);
        expect(threads.processes.filter((p) => p.role === 'gpu').map((p) => p.pid)).toEqual([gpu?.pid]);
        expect(threads.processes.find((p) => p.role === 'gpu')?.main?.state).toMatch(/^[RSD]$/);
        expect(threads.reading).toContain(`renderer ${main?.pid} main thread: waiting — sleeping (S) in `);
        expect(threads.reading).toMatch(new RegExp(`GPU process ${gpu?.pid}: \\d\\.\\d\\d of a core, main thread `));
        expect(threads.reading).toMatch(/browser \d+: \d\.\d\d of a core/);
      }
    });
  });
}
