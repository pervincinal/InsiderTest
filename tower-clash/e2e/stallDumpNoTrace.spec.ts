import { expect, test } from '@playwright/test';
import { expectScreen } from './helpers/screenPoll';
import { boot, expectLoopCameBack, expectSpinning, failingDump, r2Line, spinEveryFrame } from './helpers/stallSelftest';

/*
 * QA-35-R3 regression test, opt-in exactly as e2e/stallDump.spec.ts (tests DEFINED only under
 * `QA35_DUMP_SELFTEST=1`; a normal run lists nothing from this file): the stall dump's every-frame case with
 * tracing OFF.
 *
 * With the config's tracing (`retain-on-failure`: CI, every npm script) an evaluate is not answered between two
 * frames of a loop that comes back on every frame, so the probe pauses it and reads its stack. Without the
 * tracing instrumentation ONE evaluate is answered in that gap, and until QA-35-R3 the probe took that single
 * answer for a recovery: `recovered: true`, no stack — a per-frame hang read as a one-off loop (3/3 on build
 * 1243 with `--trace off`). The probe now asks twice, `RECOVERY_CONFIRM_GAP_MS` apart, before it says
 * `recovered` (e2e/helpers/screenPoll.ts). `trace` is a worker option and Playwright 1.47 refuses to take it
 * from `test.use` inside a describe, hence a file of its own with the option at the top level.
 *
 *   QA35_DUMP_SELFTEST=1 npx playwright test --project=chromium e2e/stallDumpNoTrace.spec.ts
 *
 * Since REV-0u (2026-12-13) the CI self-test workflow names this file next to e2e/stallDump.spec.ts, so the
 * untraced case runs on chromium-1134 too (8 cases, 24 `[qa35-r2]` lines at `--repeat-each 3`).
 */

const SELFTEST = process.env.QA35_DUMP_SELFTEST === '1';

if (SELFTEST) {
  test.use({ trace: 'off' });

  test.describe('stall dump self-test, tracing off (QA-35-R3, QA35_DUMP_SELFTEST=1)', () => {
    test('a loop that comes back every frame, un-armed, untraced: one evaluate answered between two frames is not a recovery', async ({ page, trace }) => {
      expect(trace, 'this file must run untraced: with tracing the case passed before the fix too').toBe('off');
      await boot(page);
      await expectScreen(page, 'title');
      await spinEveryFrame(page);
      const { dump, tookMs } = await failingDump(page, 3_000);
      console.log(`[selftest] hung (every frame, un-armed, untraced) dump after ${tookMs} ms:\n${JSON.stringify(dump, null, 2)}`);
      r2Line(page, 'every-frame-unarmed-notrace', dump, tookMs);
      expectLoopCameBack(expectSpinning(dump));
    });
  });
}
