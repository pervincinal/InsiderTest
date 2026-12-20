import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { onBlock, readWorkflow, runBlocks, stepText } from '../workflowYaml';
import { NAIVE_TIE_EXEMPT } from '../../scripts/lib/naivePlayer';
import { DEFAULT_PW_OUTPUT, TRACKED_SHOTS_DIR, shotsDirFor } from '../../e2e/tools/shots';

/**
 * REV-0x: a Playwright browser install in any spelling a workflow could use — `npx playwright install`,
 * `npx playwright@1.47.2 install --with-deps webkit`, `npx @playwright/test install`, `playwright-core install`,
 * `playwright install-deps`. The QA-61-1 pins matched the bare substring `playwright install`, which the
 * version-pinned form (apt half included) passed.
 */
const BROWSER_INSTALL = /\bplaywright(?:-core|\/test)?(?:@\S+)?\s+install\b/;

/*
 * Repository hygiene guards (QA). Regression test for BUG-2: the Android/iOS workflows write
 * `tower-clash/.env.production` from repository secrets (store keys, ad unit ids); Vite also
 * reads that file locally, so it must stay ignored or a developer can commit live keys.
 */
const GITIGNORE = readFileSync(new URL('../../.gitignore', import.meta.url), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'));

describe('tower-clash/.gitignore (BUG-2)', () => {
  it('ignores the env files CI writes from secrets', () => {
    expect(GITIGNORE).toContain('.env.production');
    expect(GITIGNORE).toContain('.env*.local');
  });

  it('ignores build and test artefacts', () => {
    for (const entry of ['node_modules', 'dist', 'test-results', 'playwright-report']) expect(GITIGNORE).toContain(entry);
  });
});

/*
 * Regression test for BUG-6: a screenshot scratch file (`e2e/look2.tmp.spec.ts`, no assertions,
 * absolute output path) sat in Playwright's testDir and would have run in CI on the first
 * `git add -A`. Scratch specs belong in the session scratchpad; everything under e2e/ is a test.
 */
const E2E_DIR = new URL('../../e2e/', import.meta.url);
// Recursive (QA-26: the level content suite lives in e2e/integrity/), as paths relative to e2e/.
const E2E_SPECS = readdirSync(E2E_DIR, { recursive: true })
  .map(String)
  .filter((f) => f.endsWith('.spec.ts'))
  .sort();
/** QA-35-R1 / R3: the opt-in stall-dump self-tests (tests defined only under QA35_DUMP_SELFTEST=1; in no shard). */
const SELFTEST_SPECS = ['stallDump.spec.ts', 'stallDumpNoTrace.spec.ts'];

describe('tower-clash/e2e (BUG-6)', () => {
  it('holds no scratch / temporary specs', () => {
    expect(E2E_SPECS.filter((f) => /\.(tmp|scratch|wip|local)\.spec\.ts$/.test(f))).toEqual([]);
    expect(E2E_SPECS.length).toBeGreaterThanOrEqual(6); // smoke, content, economy, perf, webview, tutorial
  });

  it('every spec asserts something', () => {
    for (const f of E2E_SPECS) {
      const src = readFileSync(new URL(f, E2E_DIR), 'utf8');
      expect(src, `${f} has no expect()`).toMatch(/\bexpect(\.poll|\.soft)?\(/);
      expect(src, `${f} hard-codes an absolute output path`).not.toMatch(/['"`]\/(tmp|home|Users)\//);
    }
  });
});

/*
 * QA-32: the lesson card rule (≤ 3 lines at 20 px, wrap width 620 px) is e2e/lessonFit.spec.ts. Until
 * then the GD-5…GD-11 reviews measured the cards by hand with scratch tools that re-implemented the
 * wrap. The spec must lay the cards out with the game's own code — hud.ts `lessonCardLayout` (and
 * widgets.ts `font`, i18n.ts `levelLesson`) bundled from src/ — not with a wrap of its own, and must
 * cover all four lesson fields.
 */
describe('tower-clash/e2e/lessonFit.spec.ts (QA-32)', () => {
  const src = readFileSync(new URL('lessonFit.spec.ts', E2E_DIR), 'utf8');

  it('reuses the game card layout instead of re-implementing the wrap', () => {
    expect(src).toContain("export { lessonCardLayout } from './src/render/hud';");
    expect(src).toContain("export { font, wrapText } from './src/render/widgets';"); // wrapText: QA-33's re-wrap at 608 px
    expect(src).toContain("export { levelLesson, setLanguage } from './src/ui/i18n';");
    expect(src).toMatch(/L\.lessonCardLayout\(ctx, state, ui\)/);
    expect(src).not.toMatch(/function wrap|const wrap\b|\.split\(\/\\s\+\/\)[\s\S]{0,80}measureText/);
  });

  it('sweeps every level in the four languages at the full card size', () => {
    expect(src).toContain("const LANGS = ['en', 'az', 'ru', 'tr'] as const;");
    expect(src).toContain('expect(rows).toHaveLength(LEVELS.length * LANGS.length);');
    expect(src).toMatch(/const CARD_PX = 20;\nconst CARD_MAX_LINES = 3;\nconst CARD_TEXT_W = 620;\n/);
    expect(src).toContain("test.use({ viewport: { width: 360, height: 640 } });");
  });

  // QA-33 (2026-10-29): run 107 — CI's Chromium 129 measured 47 / 49 RU 2–4 px wider than the container's build, past 620,
  // so the cards wrapped to 4 lines at 18 px on CI while the guard was green here. Every 20 px card must still fit 3 lines
  // when the game's own wrapText re-wraps it at 620 − 12 = 608 px; the widest-line check stays at 620.
  it('re-wraps every 20 px card at 620 - 12 px with the game wrapText and still needs <= 3 lines (QA-33)', () => {
    // QA-34 (2026-11-04): the margin is `LESSON_FIT_MARGIN` when set (the level designer's 20 px probe), 12 otherwise
    expect(src).toContain('const DEFAULT_CARD_WRAP_MARGIN = 12;');
    expect(src).toContain('const CARD_WRAP_MARGIN = cardMarginFromEnv(process.env.LESSON_FIT_MARGIN);');
    expect(src).toContain("if (raw === undefined || raw.trim() === '') return DEFAULT_CARD_WRAP_MARGIN;");
    expect(src).not.toMatch(/const CARD_WRAP_MARGIN = \d/);
    expect(src).toContain("export { font, wrapText } from './src/render/widgets';");
    expect(src).toContain('L.wrapText(ctx, text, marginW, Number.MAX_SAFE_INTEGER).length');
    expect(src).toContain('marginW: CARD_TEXT_W - CARD_WRAP_MARGIN');
    expect(src).toContain('if (r.px === CARD_PX && r.marginLines > CARD_MAX_LINES)');
    // the 620 widest-line check and the slack column against 620 are unchanged
    expect(src).toContain('if (widest > textW) failures.push(');
    expect(src).toContain('(CARD_TEXT_W - widest).toFixed(0)');
    expect(src).not.toContain('widest > CARD_TEXT_W - CARD_WRAP_MARGIN');
  });

  it('QA-34: no workflow sets LESSON_FIT_MARGIN, so CI gates the cards at the default 12 px margin', () => {
    const dir = fileURLToPath(new URL('../../../.github/workflows/', import.meta.url));
    const yml = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
    expect(yml.length).toBeGreaterThan(0);
    for (const f of yml) expect(readWorkflow(f), f).not.toContain('LESSON_FIT_MARGIN');
  });
});

/*
 * AUD-Q15 (2026-10-30): the smoke / content / look / WebView specs wrote the tracked e2e/__screenshots__/ whatever
 * PW_OUTPUT said, so every agent run dirtied 13–40+ committed PNGs and parallel runs raced on them. Every milestone
 * screenshot now goes through e2e/tools/shots.ts `shotPath`: the default run keeps the tracked folder, any other
 * PW_OUTPUT writes <PW_OUTPUT>/__screenshots__/. No spec or e2e helper may name the folder itself.
 */
describe('tower-clash/e2e screenshot destination (AUD-Q15)', () => {
  const root = '/r/tower-clash';
  const tracked = path.join(root, 'e2e', '__screenshots__');

  it('the default run writes the tracked folder, any other PW_OUTPUT writes <PW_OUTPUT>/__screenshots__', () => {
    expect(DEFAULT_PW_OUTPUT).toBe('test-results');
    expect(TRACKED_SHOTS_DIR).toBe(fileURLToPath(new URL('../../e2e/__screenshots__', import.meta.url)));
    for (const unset of [undefined, '', 'test-results', './test-results', 'test-results/', path.join(root, 'test-results')]) expect(shotsDirFor(unset, root), String(unset)).toBe(tracked);
    expect(shotsDirFor('/scratch/pw-qa', root)).toBe('/scratch/pw-qa/__screenshots__');
    expect(shotsDirFor('test-results/shard-1', root)).toBe(path.join(root, 'test-results', 'shard-1', '__screenshots__'));
    expect(shotsDirFor('../out', root)).toBe('/r/out/__screenshots__');
  });

  it('playwright.config.ts takes its default output dir from the same helper', () => {
    expect(PW_CONFIG).toContain("import { DEFAULT_PW_OUTPUT } from './e2e/tools/shots';");
    expect(PW_CONFIG).toContain('const OUTPUT_DIR = process.env.PW_OUTPUT || DEFAULT_PW_OUTPUT;');
  });

  it('no spec or e2e helper references the tracked screenshot folder directly', () => {
    const files = readdirSync(E2E_DIR, { recursive: true })
      .map(String)
      .filter((f) => /\.(ts|mjs|js)$/.test(f) && !f.startsWith('__screenshots__') && f !== path.join('tools', 'shots.ts'));
    expect(files.length).toBeGreaterThan(E2E_SPECS.length);
    const offenders = files.filter((f) => {
      const code = readFileSync(new URL(f, E2E_DIR), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      return code.includes('__screenshots__');
    });
    expect(offenders, 'write milestone screenshots with shotPath() from e2e/tools/shots.ts').toEqual([]);
  });

  it('every page.screenshot / PNG write with a path goes to shotPath() or the test output dir', () => {
    for (const f of E2E_SPECS) {
      const src = readFileSync(new URL(f, E2E_DIR), 'utf8');
      for (const m of src.matchAll(/screenshot\(\{\s*path:\s*([^,}]+)/g)) expect(m[1]!.trim(), f).toMatch(/^(shotPath\(|(test\.info\(\)|info|testInfo)\.outputPath\()/);
      for (const m of src.matchAll(/writeFileSync\(([^,]+),/g)) expect(m[1]!.trim(), f).toMatch(/^(shotPath\(|path\.join\(out\b|(test\.info\(\)|info|testInfo)\.outputPath\()/);
    }
  });
});

/*
 * Regression test for BUG-16: `e2e/weekly.spec.ts` "RETRY / restart after the Monday rollover" sat on
 * `keyboard.press('r')` until the 90 s test timeout — the renderer's main thread stopped answering
 * input, `evaluate` and its own network events on a level-chunk `import()` routed through
 * public/sw.js (the worker claims every e2e page ~150 ms after boot and serves the lazy chunks from
 * its cache-first handler). Two guards in playwright.config.ts: no service worker in the e2e
 * suite (nothing tests it; the lazy specs already blocked it), and bounded per-step budgets so a
 * stall fails in seconds naming its step instead of eating the test budget.
 */
const PW_CONFIG = readFileSync(new URL('../../playwright.config.ts', import.meta.url), 'utf8');
/**
 * Output dir for the `playwright test --list` runs below: the config takes QA-28's run lock on its output dir, and
 * a `--list` on the default test-results/ would fail fast while someone's default `npm run e2e` is live.
 */
const LIST_OUTPUT = path.join(tmpdir(), `tower-clash-hygiene-list-${process.pid}`);
const pwNumber = (key: string): number => {
  const m = new RegExp(`${key}:\\s*([\\d_]+)`).exec(PW_CONFIG);
  return m ? Number(m[1]!.replace(/_/g, '')) : NaN;
};

describe('tower-clash/playwright.config.ts (BUG-16)', () => {
  it('blocks service workers by default', () => {
    const use = /\n  use: \{([\s\S]*?)\n  \},/.exec(PW_CONFIG)?.[1] ?? '';
    expect(use).toMatch(/serviceWorkers:\s*'block'/);
    expect(pwNumber('retries'), 'no retries outside the pwa project').toBe(0);
  });

  /*
   * QA-8: the PWA offline path is the one thing that needs the worker, so exactly one project
   * (`pwa`, e2e/pwa.spec.ts only) allows it — with the worker network-emulation flag the spec's
   * `setOffline` depends on, one retry for the BUG-16 stall, and its own output folder — and the
   * default project must not pick that spec up.
   */
  it('allows service workers in the pwa project only (QA-8)', () => {
    const projects = /\n  projects: \[([\s\S]*?)\n  \],/.exec(PW_CONFIG)?.[1] ?? '';
    const blocks = projects.split(/\n    \{\n/).filter((p) => p.trim());
    const allowing = blocks.filter((p) => /serviceWorkers:\s*'allow'/.test(p));
    expect(allowing).toHaveLength(1);
    const pwa = allowing[0]!;
    expect(pwa).toMatch(/name:\s*'pwa'/);
    expect(pwa).toMatch(/testMatch:\s*\/pwa\\\.spec\\\.ts\$\//);
    expect(pwa).toMatch(/retries:\s*1\b/);
    expect(pwa).toMatch(/outputDir:\s*path\.join\(OUTPUT_DIR,\s*'pwa'\)/);
    expect(blocks.filter((p) => /retries:/.test(p))).toHaveLength(1);
    const chromium = blocks.find((p) => /name:\s*'chromium'/.test(p)) ?? '';
    expect(chromium).toMatch(/testIgnore:\s*\/\(webview\|pwa\|webkit\|soak\)\\\.spec\\\.ts\$\//); // AUD-Q5: + webkit.spec.ts; AUD-Q12: + soak.spec.ts
    expect(PW_CONFIG).toMatch(/process\.env\.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS \?\?= '1'/);
    expect(E2E_SPECS).toContain('pwa.spec.ts');
    expect(readFileSync(new URL('pwa.spec.ts', E2E_DIR), 'utf8')).toMatch(/test\.use\(\{ serviceWorkers: 'allow' \}\)/);
  });

  it('bounds actions, navigations and expect polls well under the test timeout', () => {
    const testTimeout = pwNumber('timeout');
    expect(testTimeout).toBeGreaterThanOrEqual(60_000);
    for (const key of ['actionTimeout', 'navigationTimeout']) {
      const v = pwNumber(key);
      expect(v, key).toBeGreaterThanOrEqual(10_000);
      expect(v, key).toBeLessThanOrEqual(30_000);
    }
    const expectTimeout = Number(/expect:\s*\{\s*timeout:\s*([\d_]+)/.exec(PW_CONFIG)?.[1]?.replace(/_/g, ''));
    expect(expectTimeout).toBeGreaterThanOrEqual(10_000);
    expect(expectTimeout).toBeLessThanOrEqual(20_000);
  });
});

/*
 * Regression test for BUG-25: the share toasts ("Shared" / "Saved") live 2.4 s of page wall clock,
 * and a one-shot `getToast()` read several protocol round-trips after the share resolved (each
 * carrying the ~1 MB base64 PNG) found the toast already gone under load. share.spec.ts must keep
 * recording toasts page-side and poll only a boolean for the captured payload.
 */
describe('tower-clash/e2e/share.spec.ts (BUG-25)', () => {
  const SHARE_SPEC = readFileSync(new URL('share.spec.ts', E2E_DIR), 'utf8');

  it('asserts the share toasts from the page-side recorder, never a one-shot getToast() read', () => {
    expect(SHARE_SPEC).toMatch(/await recordToasts\(page\);\n\s*await page\.goto\('\/'\)/);
    expect(SHARE_SPEC).not.toMatch(/expect\(await page\.evaluate\(\(\) => window\.__towerclash\.getToast\(\)\)\)/);
    for (const text of ['Shared', 'Saved']) expect(SHARE_SPEC).toContain(`expect.poll(() => toastsSeen(page), { message: 'the "${text}" toast went up (BUG-25)' }).toContain('${text}')`);
  });

  it('polls a boolean for the captured share payload, not the PNG itself', () => {
    expect(SHARE_SPEC).not.toMatch(/expect\.poll\(\(\) => page\.evaluate\(\(\) => window\.__shareCaptured \?\? null\)/);
  });
});

/*
 * QA-20: the e2e suite stays green under load without retries. Three guards:
 * - Toasts are read from the page-side recorder (e2e/helpers/toasts.ts, BUG-25 generalised): a
 *   one-shot `getToast()` read races the toast's 2.4–3.5 s wall-clock life. The only other
 *   `getToast()` call allowed is stalemate.spec.ts's `probe`, which samples the toast together with
 *   the sim time inside one evaluate and is polled for the whole match (a negative check).
 * - Taps go through e2e/helpers/tap.ts, which reads the client point inside a requestAnimationFrame
 *   callback: the shop builds its hit regions while drawing, and a tap before its first frame was
 *   dropped (economy.spec.ts "booster crate", 2026-10-10: 15 s poll timeout → 17.1 s failure).
 * - No fixed sleep above 1000 ms without a same-line `// ok:` reason (a wall-clock animation before a
 *   screenshot, a Date.now() back-off) — anything else must poll the state it waits for.
 */
const E2E_HELPERS_DIR = new URL('helpers/', E2E_DIR);
const E2E_FILES: { name: string; src: string }[] = [
  ...E2E_SPECS.map((f) => ({ name: f, src: readFileSync(new URL(f, E2E_DIR), 'utf8') })),
  ...readdirSync(E2E_HELPERS_DIR)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => ({ name: `helpers/${f}`, src: readFileSync(new URL(f, E2E_HELPERS_DIR), 'utf8') })),
];
/** Source lines without comment-only lines (`//`, `/*`, ` *`), with their 1-based numbers. */
const codeLines = (src: string): { n: number; line: string }[] =>
  src
    .split('\n')
    .map((line, i) => ({ n: i + 1, line }))
    .filter(({ line }) => !/^\s*(\/\/|\/\*|\*)/.test(line));

describe('tower-clash/e2e load tolerance (QA-20)', () => {
  it('no one-shot getToast() read outside e2e/helpers/toasts.ts', () => {
    const oneShot = /evaluate\(\s*\(\)\s*=>\s*window\.__towerclash\.getToast\(\)\s*\)/;
    const offenders: string[] = [];
    for (const { name, src } of E2E_FILES) {
      if (name === 'helpers/toasts.ts') continue;
      for (const { n, line } of codeLines(src)) {
        if (oneShot.test(line)) offenders.push(`${name}:${n}`);
        else if (/\.getToast\(\)/.test(line) && name !== 'stalemate.spec.ts') offenders.push(`${name}:${n} (getToast() call)`);
      }
    }
    expect(offenders, 'read toasts with expectToast / toastsSeen from e2e/helpers/toasts.ts').toEqual([]);
    expect(E2E_FILES.find((f) => f.name === 'helpers/toasts.ts')?.src).toMatch(/setInterval\(/);
  });

  it('every spec that reads the toast recorder installs it (toastsSeen throws at run time when it was not installed before boot)', () => {
    for (const { name, src } of E2E_FILES.filter((f) => /from '\.\/helpers\/toasts'/.test(f.src))) {
      expect(src, `${name} imports the recorder but never installs it`).toContain('await recordToasts(page);');
    }
    expect(E2E_FILES.find((f) => f.name === 'helpers/toasts.ts')?.src).toMatch(/throw new Error\('toastsSeen: recordToasts\(page\) was not installed/);
  });

  it('the specs the BUG-25 row listed assert toasts from the recorder', () => {
    for (const f of ['daily.spec.ts', 'weekly.spec.ts', 'lazy.spec.ts', 'weeklyMilestones.spec.ts', 'share.spec.ts', 'pwa.spec.ts']) {
      expect(E2E_FILES.find((x) => x.name === f)?.src, f).toMatch(/import \{[^}]*\brecordToasts\b[^}]*\} from '\.\/helpers\/toasts'/);
    }
  });

  it('no waitForTimeout above 1000 ms (or with a computed duration) without a same-line `// ok:` reason', () => {
    const offenders: string[] = [];
    for (const { name, src } of E2E_FILES) {
      for (const { n, line } of codeLines(src)) {
        for (const m of line.matchAll(/waitForTimeout\(([^)]*)\)/g)) {
          const arg = m[1]!.trim();
          const ms = /^[\d_]+$/.test(arg) ? Number(arg.replace(/_/g, '')) : NaN;
          if ((Number.isNaN(ms) || ms > 1000) && !/\/\/ ok: \S/.test(line)) offenders.push(`${name}:${n} waitForTimeout(${arg})`);
        }
      }
    }
    expect(offenders, 'poll the state instead, or justify the sleep with `// ok: <reason>` on the same line').toEqual([]);
  });

  it('taps are frame-synced: no spec defines its own tapRect / tapAt, the tapping specs import e2e/helpers/tap.ts', () => {
    const local = E2E_FILES.filter((f) => f.name.endsWith('.spec.ts') && /(async )?function (tapRect|tapAt)\(/.test(f.src)).map((f) => f.name);
    expect(local).toEqual([]);
    for (const f of ['economy.spec.ts', 'shopNoStore.spec.ts', 'smoke.spec.ts', 'tapSync.spec.ts']) {
      expect(E2E_FILES.find((x) => x.name === f)?.src, f).toMatch(/from '\.\/helpers\/tap'/);
    }
    const tap = E2E_FILES.find((f) => f.name === 'helpers/tap.ts')?.src ?? '';
    // FE-11: the frame-synced conversion goes through the current screen's band mapping (layoutToClient = toClient off the menus)
    expect(tap).toMatch(/requestAnimationFrame\(\(\) => resolve\(window\.__towerclash\.layoutToClient\(x, y\)\)\)/);
  });

  it('the preview serves a dist snapshot checked for completeness, never a bare cp of dist/', () => {
    // QA-28: the source build is `PW_DIST` (default dist/), so an agent can test its own scratch build
    expect(PW_CONFIG).toMatch(/\nconst DIST_DIR = process\.env\.PW_DIST \|\| 'dist';\n/);
    expect(PW_CONFIG).toMatch(/node e2e\/tools\/snapshotDist\.mjs "\$\{DIST_DIR\}" "\$\{DIST_SNAPSHOT\}" --attempts \d+ --delay-ms \d+/);
    expect(PW_CONFIG).not.toMatch(/cp -R dist\//);
  });
});

/*
 * QA-28 (2026-10-18): Day 32's chromium, pwa and WebView runs started in parallel without PW_OUTPUT all
 * wrote to test-results/; each run's "clear output" step deleted the others' artefacts and three tests died
 * with `ENOENT … .playwright-artifacts-N/….zip`. The config takes e2e/tools/runLock.ts's lock on the
 * resolved output directory in the runner process (workers carry TEST_WORKER_INDEX) at load time — before
 * "clear output", which a globalSetup would only run after — and a second live run on the same directory
 * fails fast naming PW_OUTPUT. The lock sits outside the output dir (the clear would delete it), is taken
 * with an exclusive create, released on exit, and a stale one is taken over (tests/scripts/runLock.test.ts).
 */
describe('tower-clash/playwright.config.ts run lock (QA-28)', () => {
  it('the runner takes the output-dir lock before defineConfig, and only the runner', () => {
    expect(PW_CONFIG).toMatch(/\nimport \{ acquireRunLock, releaseRunLock \} from '\.\/e2e\/tools\/runLock';\n/);
    const guard = /\nif \(process\.env\.TEST_WORKER_INDEX === undefined\) \{\n([\s\S]*?)\n\}\n/.exec(PW_CONFIG)?.[1] ?? '';
    expect(guard).toMatch(/const outputDir = path\.resolve\(fileURLToPath\(new URL\('\.', import\.meta\.url\)\), OUTPUT_DIR\);/);
    expect(guard).toMatch(/\n {2}acquireRunLock\(outputDir\);/);
    expect(guard).toMatch(/process\.once\('exit', \(\) => releaseRunLock\(outputDir\)\);/);
    expect(PW_CONFIG.indexOf('acquireRunLock(outputDir)')).toBeGreaterThan(PW_CONFIG.indexOf("const OUTPUT_DIR = process.env.PW_OUTPUT || 'test-results';"));
    expect(PW_CONFIG.indexOf('acquireRunLock(outputDir)')).toBeLessThan(PW_CONFIG.indexOf('export default defineConfig('));
    // no globalSetup / globalTeardown marker: it would run after "clear output" and live inside the cleared dir
    expect(PW_CONFIG).not.toMatch(/\bglobal(Setup|Teardown):/);
  });

  it('the lock lives outside the output dir, is exclusive, names PW_OUTPUT, and ignores dead or recycled pids', () => {
    const src = readFileSync(new URL('../../e2e/tools/runLock.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/export const DEFAULT_LOCK_DIR = path\.join\(os\.tmpdir\(\), 'tower-clash-e2e', 'locks'\);/);
    expect(src).toContain("openSync(file, 'wx')");
    expect(src).toMatch(/PW_OUTPUT=<scratch>\/pw-<name> PW_PORT=<free port>/);
    expect(src).toMatch(/if \(owner && isLive\(owner\.pid\)\) throw new Error\(lockedMessage\(outputDir, owner, file\)\);/);
    expect(src).toMatch(/\/playwright\/i\.test\(readFileSync\(cmdline, 'utf8'\)\)/);
  });

  it('the daily sprint verification step gives every Playwright invocation its own PW_PORT and PW_OUTPUT', () => {
    const skill = readFileSync(new URL('../../../.claude/skills/daily-sprint/SKILL.md', import.meta.url), 'utf8');
    expect(skill).toMatch(/every Playwright invocation gets its own `PW_PORT` and `PW_OUTPUT`, parallel ones included/);
  });
});

/*
 * BUG-47 / BUG-48 (2026-10-16): two e2e failure modes that only showed on a loaded host.
 * - BUG-47: perf.spec.ts gated rAF wall-clock intervals (level-50 median 66.6 ms, title 50.05 ms at host
 *   load 9–15, never idle). The frame gates now read the page's own main-thread work per frame from CDP
 *   `Performance.getMetrics` on the thread-CPU clock (`timeDomain: 'threadTicks'`), over the frames whose
 *   rAF timestamps fall inside the metrics window; the wall-clock interval is only reported.
 * - BUG-48: shopLayout.spec.ts's 412×915 helmet-card tests booted twice under their own 45 s budget
 *   (24–26 s idle → over 45 s at load 12–15). Split per palette; a per-test budget below the suite's
 *   must say on its line what it was measured at, so the next one is sized against a number.
 */
describe('tower-clash/e2e host-load independence (BUG-47, BUG-48)', () => {
  it('perf.spec.ts gates main-thread work per frame (CDP thread-CPU metrics), never the wall-clock frame interval', () => {
    const src = E2E_FILES.find((f) => f.name === 'perf.spec.ts')?.src ?? '';
    expect(src).toContain("cdp.send('Performance.enable', { timeDomain: 'threadTicks' })");
    expect(src).toContain("work: per('TaskDuration')");
    // frames are matched to the metrics window by timestamp, not counted by a sampler that starts after it
    expect(src).toMatch(/const lo = m0\.Timestamp! \* 1000 - nav;/);
    expect(src).toMatch(/expect\(f\.work, summary\)\.toBeLessThanOrEqual\(budget\)/);
    // the three frame samples (level 50 x10, title, shop) all go through the work gate
    expect([...src.matchAll(/expectFrameWork\(f, MIN_FRAMES\.(play|screen), summary, host\)/g)]).toHaveLength(3);
    const code = codeLines(src).map((l) => l.line).join('\n');
    expect(code, 'a wall-clock interval (rAF deltas) feeds an assertion').not.toMatch(/expect\([^;]*\b(deltas|med|p95)\b[^;]*\)\.toBeLessThan/);
  });

  /*
   * QA-27 (2026-10-17): the level-50 "worst case" sample ran at x10 on an unseeded match the bot wins in
   * 40–89 s sim (4–9 s wall), so its tail was the result screen. It now replays a fixed seed at x5 (seed 1:
   * won at 88.6 s sim; the window covers ≤ 60 s of it), every frame is checked to be on `play`, and the
   * screen after the sample must still be `play`.
   */
  it('perf.spec.ts samples level 50 on play frames only (fixed seed, x5, stayOn play, still play after)', () => {
    const src = E2E_FILES.find((f) => f.name === 'perf.spec.ts')?.src ?? '';
    expect(src).toMatch(/\nconst PLAY_SEED = \d+;/);
    const speed = Number(/\nconst PLAY_SPEED = (\d+);/.exec(src)?.[1] ?? NaN);
    // 8 s x speed of sim must stay well inside the seed's 88.6 s win (and 120 frames x the 10-tick cap = 60 s)
    expect(speed).toBeGreaterThan(0);
    expect(speed).toBeLessThanOrEqual(5);
    expect(src).toMatch(/tc\.setSpeed\(speed\);\s*const started = tc\.loadLevel\(id, seed\);\s*tc\.autoplay\(\);/);
    expect(src).toContain("const f = await sampleFrames(page, SAMPLE_MS, MIN_FRAMES.play, { stayOn: 'play' });");
    // the sampler ends at the first frame off the screen it guards
    expect(src).toMatch(/if \(stayOn && screen !== stayOn\) return resolve\(\{ left: screen, units \}\);/);
    expect(src).toContain('expect(f.left, `every sampled frame is on the play screen — ${summary}`).toBeNull();');
    expect(src).toContain("expect(screenAfter, `the match is still running after the sample — ${summary}`).toBe('play');");
  });

  /*
   * BUG-55 (2026-10-23): the thread-CPU work per frame scales with the host's raster speed (title idle, same
   * code: CI 26.0 ms, Day 37's container 47–52, Day 38's 37–39). Each worker measures a fixed calibration
   * page with the same CDP measure and scales the 50 ms budget by max(1, calib / CALIBRATION_REF_MS) —
   * forced to 1 on CI, where the absolute 50 ms stays authoritative — and a factor above 2.5 skips the
   * sample with an annotation instead of passing it.
   */
  it('perf.spec.ts scales the frame budget by a host calibration: 50 ms floor, 2.5x ceiling (skip), factor 1 on CI (BUG-55)', () => {
    const src = E2E_FILES.find((f) => f.name === 'perf.spec.ts')?.src ?? '';
    expect(src).toMatch(/\nconst FRAME_WORK_BUDGET_MS = 50;/);
    expect(src).toMatch(/\nconst HOST_FACTOR_CEILING = 2\.5;/);
    const ref = Number(/\nconst CALIBRATION_REF_MS = ([\d.]+);/.exec(src)?.[1] ?? NaN);
    expect(ref, 'a measured, positive calibration reference').toBeGreaterThan(0);
    // CI: the factor is forced to 1; elsewhere it never lowers the budget
    expect(src).toContain('const ci = !!process.env.CI;');
    expect(src).toMatch(/function hostFactor\(ratio: number, ci: boolean\): number \{\s*return ci \? 1 : Math\.max\(1, ratio\);\s*\}/);
    expect(src).toMatch(/function frameBudget\(h: HostCalibration\): number \{\s*return FRAME_WORK_BUDGET_MS \* h\.factor;\s*\}/);
    // over the ceiling: skip with an annotation (never a pass), and the gate double-checks the budget's range
    expect(src).toMatch(/if \(h\.factor <= HOST_FACTOR_CEILING\) return;[\s\S]{0,400}?annotations\.push\(\{ type: 'skipped-reason'[\s\S]{0,120}?test\.skip\(true, why\);/);
    expect(src).toContain('.toBeLessThanOrEqual(FRAME_WORK_BUDGET_MS * HOST_FACTOR_CEILING);');
    // every frame test calibrates first and checks the ceiling before it samples; every [perf] line carries the calibration
    expect([...src.matchAll(/const host = await calibrateHost\(page\);\n\s*skipIfHostTooSlow\(host\);/g)]).toHaveLength(3);
    expect(src).toMatch(/const line = `\$\{summary\}; \$\{describeHost\(h\)\}`;\s*console\.log\(`\[perf\] \$\{line\}`\);/);
    expect([...src.matchAll(/report\(summary, host\);/g)]).toHaveLength(4);
    // the calibration workload is code-independent: the spec imports nothing from src/
    expect(src).not.toMatch(/from '\.\.\/src\//);
  });

  it('a test.setTimeout below the suite timeout carries a measured `// ok:` reason on its line', () => {
    const suite = Number(/\n {2}timeout: ([\d_]+),\n/.exec(PW_CONFIG)?.[1]?.replace(/_/g, '') ?? NaN);
    expect(suite).toBe(90_000);
    const offenders: string[] = [];
    let short = 0;
    for (const { name, src } of E2E_FILES) {
      for (const { n, line } of codeLines(src)) {
        for (const m of line.matchAll(/\b(?:test|testInfo|info)\.setTimeout\(([^)]*)\)/g)) {
          const arg = m[1]!.trim();
          const ms = /^[\d_]+$/.test(arg) ? Number(arg.replace(/_/g, '')) : NaN;
          if (!Number.isNaN(ms) && ms >= suite) continue;
          short++;
          // e.g. `// ok: 6.7–10.1 s idle per palette (BUG-48, 2026-10-16)`: a duration in seconds
          if (!/\/\/ ok: .*\d s\b/.test(line)) offenders.push(`${name}:${n} setTimeout(${arg})`);
        }
      }
    }
    expect(short, 'the scan sees the short budgets (shopLayout, shopNoStore, review, perf, ...)').toBeGreaterThanOrEqual(8);
    expect(offenders, 'size a short budget against its measured run time: `// ok: <N s idle ...>` on the same line').toEqual([]);
  });

  it('shopLayout.spec.ts walks one palette per helmet-card test (BUG-48: no second boot inside a test)', () => {
    const src = E2E_FILES.find((f) => f.name === 'shopLayout.spec.ts')?.src ?? '';
    expect(src).toMatch(/for \(const palette of PALETTES\) \{/);
    // the only extra browser context is the language sweep's, one per language
    expect([...src.matchAll(/browser\.newContext\(/g)]).toHaveLength(1);
  });
});

/*
 * QA-17: the chromium e2e step runs on two Playwright workers to stay well inside its 15-minute CI
 * timeout. Parallelism stays at the file level (`fullyParallel: false`: a spec's tests run in
 * order in one worker), with at most 2 workers for the 4-vCPU runner and perf.spec.ts's frame
 * budget, and no retries, so a flaky test fails instead of being hidden.
 */
describe('tower-clash/playwright.config.ts (QA-17)', () => {
  it('parallelises whole spec files on at most two workers, never retrying chromium', () => {
    expect(PW_CONFIG).toMatch(/\n  fullyParallel: false,\n/);
    const workers = pwNumber('workers');
    expect(workers).toBeGreaterThanOrEqual(1);
    expect(workers).toBeLessThanOrEqual(2);
    expect(pwNumber('retries')).toBe(0);
  });
});

/*
 * QA-26: the chromium project (151 tests, 8.5–9.7 min as one step) runs in CI as a two-shard
 * matrix beside the check job. Guards: every test runs exactly once (both shards, chromium nowhere
 * else, the small projects still in `verify`), each shard builds its own dist/ before Playwright
 * starts (the preview serves the snapshotDist.mjs copy of it), gets its own port / output dir,
 * a red shard never cancels the other, and the check-run names the matrix produces are exactly
 * the group scripts/ciStatus.mjs requires together (a renamed or dropped shard would otherwise
 * vanish from the CI line instead of turning it red).
 */
describe('.github/workflows/tower-clash-ci.yml e2e shards (QA-26)', () => {
  const CI = readWorkflow('tower-clash-ci.yml');
  const job = (id: string): string => new RegExp(`\\n  ${id}:\\n([\\s\\S]*?)(?=\\n  [a-z][\\w-]*:\\n|$)`).exec(CI)?.[1] ?? '';
  const runs = (text: string): string[] => runBlocks(text).map((b) => b.run.trim());

  it('the e2e job is a fail-slow 2-shard matrix, parallel to verify, one port and output dir per shard', () => {
    const e2e = job('e2e');
    expect(e2e).toContain('    name: e2e (shard ${{ matrix.shard }}/2)\n');
    expect(e2e).not.toMatch(/\n    needs:/);
    expect(e2e).toContain('      fail-fast: false\n');
    expect(e2e).toContain('          - shard: 1\n            port: 4191\n          - shard: 2\n            port: 4192\n');
    expect(e2e).toContain('      PW_PORT: ${{ matrix.port }}\n');
    expect(e2e).toContain('      PW_OUTPUT: test-results/shard-${{ matrix.shard }}\n');
    const r = runs(e2e);
    const shard = r.indexOf('npx playwright test --project=chromium --shard=${{ matrix.shard }}/2');
    expect(shard).toBeGreaterThan(r.indexOf('npm run build'));
    expect(r.indexOf('npm run build')).toBeGreaterThan(r.indexOf('npm ci'));
    expect(r.indexOf('npm ci')).toBeGreaterThanOrEqual(0);
    expect(e2e).toContain('name: playwright-report-e2e-shard-${{ matrix.shard }}');
  });

  it('chromium runs only in the shards; verify keeps the webview and pwa projects on its own build', () => {
    const verify = job('verify');
    expect(verify).toContain('    name: check + playtest + build + e2e\n');
    const r = runs(verify);
    expect(r.filter((x) => /playwright test|npm run e2e\b/.test(x))).toEqual([
      'npx playwright test --project=android-webview',
      'npx playwright test --project=pwa',
    ]);
    expect(r.indexOf('npx playwright test --project=android-webview')).toBeGreaterThan(r.indexOf('npm run build'));
    expect(runs(CI).filter((x) => x.includes('--project=chromium'))).toHaveLength(1);
  });

  it('--shard=N/2 splits the chromium files with the heavy ones on both sides (content suite in e2e/integrity/)', () => {
    // Playwright 1.47 shards whole files (fullyParallel: false) by test count in path order. Measured
    // serial time per file on 2026-10-15 (mean of two runs, s): camera 232, shopLayout 215, content 157,
    // gestures430 126, shareLocales 112, economy 108, smoke 92, daily 89 — the split below holds
    // ≈ 770 / 780 s; with content.spec.ts at the top of e2e/ (second in path order) it was ≈ 590 / 950.
    // 2026-10-16 (BUG-48): shopLayout 7 → 13 tests (101 / 56, same files per shard), ≈ 100 s serial
    // (one boot per test instead of two), so shard 2 lost ≈ 1.5 min; re-measure before moving files.
    // 2026-10-21 (QA-30, 169 tests: + howto in shard 1, + tones / tutorial / lazy cases in shard 2):
    // 105 / 64 tests, wall 372 / 375 s locally (2 workers per shard), CI 297 / 338 s — no move needed.
    // 2026-10-29 (QA-32): + lessonFit.spec.ts (1 test, ≈ 3 s: 200 lesson cards on one page) in shard 2.
    // A failure here means new tests moved the count boundary: re-measure and rebalance (QA-26).
    const cli = fileURLToPath(new URL('../../node_modules/@playwright/test/cli.js', import.meta.url));
    const list = (shard: string): string[] => {
      const r = spawnSync(process.execPath, [cli, 'test', '--project=chromium', '--list', `--shard=${shard}`], {
        cwd: fileURLToPath(new URL('../../', import.meta.url)),
        encoding: 'utf8',
        env: { ...process.env, CI: '', PW_OUTPUT: LIST_OUTPUT },
      });
      expect(r.status, r.stderr).toBe(0);
      return [...new Set([...r.stdout.matchAll(/\[chromium\] › (\S+\.spec\.ts):\d+/g)].map((m) => m[1]!))].sort();
    };
    const [one, two] = [list('1/2'), list('2/2')];
    expect(one).toEqual(expect.arrayContaining(['camera.spec.ts', 'gestures430.spec.ts', 'integrity/content.spec.ts', 'economy.spec.ts', 'daily.spec.ts']));
    expect(two).toEqual(expect.arrayContaining(['shopLayout.spec.ts', 'shareLocales.spec.ts', 'smoke.spec.ts', 'lazy.spec.ts', 'weekly.spec.ts', 'lessonFit.spec.ts']));
    // every chromium spec in exactly one shard
    // (stallDump.spec.ts and stallDumpNoTrace.spec.ts define their tests only under QA35_DUMP_SELFTEST=1 — QA-35-R1 / R3,
    // pinned below — so they list none)
    const chromium = E2E_SPECS.filter((f) => !/(webview|pwa|webkit|soak)\.spec\.ts$/.test(f) && !SELFTEST_SPECS.includes(f));
    expect([...one, ...two].sort()).toEqual(chromium);
  }, 30_000);

  // (QA-35-R2: the one workflow that sets QA35_DUMP_SELFTEST is tower-clash-qa35-selftest.yml — its own block below
  // checks every other workflow file.)
  it('QA-35-R1: the stall-dump self-test and the armed debugger are opt-in — nothing in CI or package.json sets their switches', () => {
    // e2e/stallDump.spec.ts hangs its own pages on purpose (6 × ≈ 11 s) and QA35_DEBUGGER=1 runs every page with
    // the V8 debugger enabled: neither belongs in a normal run. The spec must define tests only behind its switch.
    // QA-35-R3: stallDumpNoTrace.spec.ts is the every-frame case with `trace: 'off'` (a worker option, so a file of
    // its own with `test.use` at the top level of the guard); same switch, same rule.
    expect(E2E_SPECS.filter((f) => /stallDump/i.test(f))).toEqual(SELFTEST_SPECS);
    for (const f of SELFTEST_SPECS) {
      const spec = readFileSync(new URL(f, E2E_DIR), 'utf8');
      expect(spec, f).toContain("const SELFTEST = process.env.QA35_DUMP_SELFTEST === '1';");
      expect(spec, f).toMatch(/\nif \(SELFTEST\) \{\n(?: {2}test\.use\(\{ trace: 'off' \}\);\n\n)? {2}test\.describe\(/);
      expect(spec.slice(0, spec.indexOf('\nif (SELFTEST) {')), `${f}: no test outside the guard`).not.toMatch(/\btest(\.describe|\.use)?\(/);
    }
    const untraced = readFileSync(new URL('stallDumpNoTrace.spec.ts', E2E_DIR), 'utf8');
    expect(untraced).toContain("\nif (SELFTEST) {\n  test.use({ trace: 'off' });\n");
    expect(untraced).toContain("r2Line(page, 'every-frame-unarmed-notrace', dump, tookMs);\n      expectLoopCameBack(expectSpinning(dump));");
    expect(readFileSync(new URL('stallDump.spec.ts', E2E_DIR), 'utf8')).not.toContain('test.use(');
    const helper = readFileSync(new URL('helpers/screenPoll.ts', E2E_DIR), 'utf8');
    expect(helper).toContain("if (process.env.QA35_DEBUGGER === '1') await armDebugger(page);");
    const pkg = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
    for (const [name, text] of [['tower-clash-ci.yml', CI], ['package.json', pkg], ['playwright.config.ts', PW_CONFIG]] as const) {
      expect(text, `${name} sets a QA35_* switch`).not.toMatch(/QA35_(DUMP_SELFTEST|DEBUGGER)/);
    }
  });

  it('the job names the workflow produces are the group ciStatus.mjs requires together', () => {
    const help = spawnSync(process.execPath, [new URL('../../scripts/ciStatus.mjs', import.meta.url).pathname, '--help'], { encoding: 'utf8' });
    expect(help.status).toBe(0);
    const group = /Required together:\n {2}(.*)\n/.exec(help.stdout)?.[1]?.split(' | ');
    const shards = [...job('e2e').matchAll(/\n {10}- shard: (\d+)\n/g)].map((m) => `e2e (shard ${m[1]}/2)`);
    expect(shards).toEqual(['e2e (shard 1/2)', 'e2e (shard 2/2)']);
    // AUD-Q5: the WebKit job is required with them
    const webkit = /^ {4}name: (.*)\n/.exec(job('e2e-webkit'))?.[1];
    expect(webkit).toBe('e2e (webkit)');
    // AUD-Q12: and the soak job
    const soak = /^ {4}name: (.*)\n/.exec(job('e2e-soak'))?.[1];
    expect(soak).toBe('e2e (soak)');
    expect(group).toEqual(['check + playtest + build + e2e', ...shards, webkit, soak]);
  });
});

/*
 * AUD-Q5 (2026-10-31): zero WebKit in automation — every Playwright project was Chromium and the iOS
 * simulator workflow built App.app without ever launching it. Guards:
 * - playwright.config.ts has a `webkit-iphone` project: Playwright WebKit on the gestures430 phone (430 × 932,
 *   DPR 3, touch, the same iPhone UA), e2e/webkit.spec.ts only, and `launchOptions: {}` so WebKit never gets
 *   the local Chromium headless-shell `executablePath`; chromium ignores the spec;
 * - the gate (e2e/tools/webkit.ts): the tests run when `PW_WEBKIT=1` or WebKit is installed, else they are
 *   skipped — and `--list --project=webkit-iphone` lists them in this container, where WebKit is absent;
 * - CI: job `e2e (webkit)` builds its own dist/, runs the project with `PW_WEBKIT=1` on its own port / output
 *   dir, uploads artefacts on failure, parallel to `verify`; it is the only job that runs the project. Since
 *   QA-61-1 (2026-12-19) WebKit comes with the job's Playwright image (QA-53 block below), no install step;
 *   until then the job ran the workflow's only `npx playwright install --with-deps webkit`;
 * - tower-clash-ios.yml boots the built app once (boot, install, launch, 8 s, screenshot, terminate) after
 *   the build and keeps the screenshot; only the screenshot may fail quietly.
 */
describe('WebKit project and iOS simulator boot (AUD-Q5)', () => {
  const CI = readWorkflow('tower-clash-ci.yml');
  const job = (yaml: string, id: string): string => new RegExp(`\\n  ${id}:\\n([\\s\\S]*?)(?=\\n  [a-z][\\w-]*:\\n|$)`).exec(yaml)?.[1] ?? '';
  const WEBKIT_TOOL = readFileSync(new URL('../../e2e/tools/webkit.ts', import.meta.url), 'utf8');
  const WEBKIT_SPEC = readFileSync(new URL('webkit.spec.ts', E2E_DIR), 'utf8');

  it('the webkit-iphone project: Playwright WebKit on the 430×932 DPR-3 touch phone, webkit.spec.ts only, no Chromium executablePath', () => {
    const projects = /\n  projects: \[([\s\S]*?)\n  \],/.exec(PW_CONFIG)?.[1] ?? '';
    const block = projects.split(/\n    \{\n/).find((p) => /name:\s*'webkit-iphone'/.test(p)) ?? '';
    expect(block).toMatch(/browserName: 'webkit'/);
    expect(block).toMatch(/viewport: \{ width: 430, height: 932 \}/);
    expect(block).toMatch(/deviceScaleFactor: 3,/);
    expect(block).toMatch(/isMobile: true,\s*hasTouch: true,/);
    expect(block).toMatch(/userAgent: IPHONE_UA,/);
    expect(block).toMatch(/launchOptions: \{\},/);
    expect(block).toMatch(/testMatch: \/webkit\\\.spec\\\.ts\$\//);
    expect(PW_CONFIG).toMatch(/\nimport \{ IPHONE_UA \} from '\.\/e2e\/tools\/webkit';\n/);
    // the UA is the one gestures430.spec.ts models the stakeholder's phone with
    const ua = (src: string) => /const IPHONE_UA =\s*'([^']+)'/.exec(src)?.[1];
    expect(ua(WEBKIT_TOOL)).toBeTruthy();
    expect(ua(WEBKIT_TOOL)).toBe(ua(readFileSync(new URL('gestures430.spec.ts', E2E_DIR), 'utf8')));
  });

  it('the gate: PW_WEBKIT=1 or an installed WebKit runs the tests; the spec skips on nothing else', () => {
    expect(WEBKIT_TOOL).toContain("export const WEBKIT_REQUIRED = process.env.PW_WEBKIT === '1';");
    expect(WEBKIT_TOOL).toContain('export const WEBKIT_RUNS = WEBKIT_REQUIRED || webkitInstalled();');
    expect(WEBKIT_TOOL).toMatch(/return exe !== '' && existsSync\(exe\);/);
    const skips = codeLines(WEBKIT_SPEC).filter(({ line }) => /\b(test|testInfo|info)\.(skip|fixme)\(/.test(line));
    expect(skips.map(({ line }) => line.trim())).toEqual(['test.skip(!WEBKIT_RUNS, WEBKIT_SKIP_REASON);']);
  });

  it('`--list --project=webkit-iphone` works without the browser and lists the 4–6 WebKit tests, all from webkit.spec.ts', () => {
    const cli = fileURLToPath(new URL('../../node_modules/@playwright/test/cli.js', import.meta.url));
    const r = spawnSync(process.execPath, [cli, 'test', '--project=webkit-iphone', '--list'], {
      cwd: fileURLToPath(new URL('../../', import.meta.url)),
      encoding: 'utf8',
      env: { ...process.env, CI: '', PW_WEBKIT: '', PW_OUTPUT: LIST_OUTPUT },
    });
    expect(r.status, r.stderr).toBe(0);
    const listed = [...r.stdout.matchAll(/\[webkit-iphone\] › (\S+\.spec\.ts):\d+/g)].map((m) => m[1]);
    expect(listed.length).toBeGreaterThanOrEqual(4);
    expect(listed.length).toBeLessThanOrEqual(6);
    expect(new Set(listed)).toEqual(new Set(['webkit.spec.ts']));
  }, 30_000);

  it('CI job `e2e (webkit)`: own build, WebKit from the image (no install), runs the project with PW_WEBKIT=1 on port 4194, artefacts on failure', () => {
    const wk = job(CI, 'e2e-webkit');
    expect(wk).toContain('    name: e2e (webkit)\n');
    expect(wk).not.toMatch(/\n    needs:/);
    // every command but the job's `defaults: run:` key, which reads as an empty run block. REV-0x: not "named steps
    // only" — runBlocks gives an unnamed `- run:` before the first `- name:` the step '', so that filter dropped e.g.
    // a `- run: npx playwright@1.47.2 install --with-deps webkit` after setup-node and the list stayed exact
    const r = runBlocks(wk)
      .map((b) => b.run.trim())
      .filter((cmd) => cmd !== '');
    const RUN = 'PW_WEBKIT=1 PW_PORT=4194 PW_OUTPUT=test-results/webkit npx playwright test --project=webkit-iphone';
    // QA-61-1: exactly these commands, in this order — WebKit comes with the Playwright image, nothing installs it
    expect(r).toEqual(['npm ci', 'npm run build', RUN]);
    const e2e = stepText(wk, 'Browser e2e (WebKit, iPhone-class screen)');
    expect(e2e).not.toMatch(/continue-on-error/);
    expect(e2e).toMatch(/\n {8}timeout-minutes: 10\n/);
    expect(stepText(wk, 'Upload Playwright report, traces and screenshots')).toMatch(/\n {8}if: failure\(\)\n[\s\S]*name: playwright-report-e2e-webkit\n/);
    // the project runs in this job only, and no step of the workflow installs WebKit (or any browser)
    const all = runBlocks(CI).map((b) => b.run.trim());
    expect(all.filter((x) => x.includes('webkit-iphone'))).toEqual([RUN]);
    expect(all.filter((x) => BROWSER_INSTALL.test(x))).toEqual([]);
  });

  it('tower-clash-ios.yml boots the built app once: boot, install, launch, 8 s, screenshot, terminate — only the screenshot may fail quietly', () => {
    const IOS = readWorkflow('tower-clash-ios.yml');
    const NAME = 'Boot the app in an iPhone simulator (install, launch, screenshot)';
    const steps = runBlocks(IOS).map((b) => b.step);
    expect(steps.indexOf(NAME)).toBeGreaterThan(steps.indexOf('Build for iOS Simulator'));
    const run = runBlocks(IOS).find((b) => b.step === NAME)?.run ?? '';
    expect(run.startsWith('set -euo pipefail\n')).toBe(true);
    const order = ['xcrun simctl list --json devices available', 'xcrun simctl boot "$UDID"', 'xcrun simctl bootstatus "$UDID"', 'xcrun simctl install "$UDID" "$APP"', 'xcrun simctl launch "$UDID" "$BUNDLE_ID"', 'sleep 8', 'xcrun simctl io "$UDID" screenshot', 'xcrun simctl terminate "$UDID" "$BUNDLE_ID"'];
    const idx = order.map((s) => run.indexOf(s));
    expect(idx.every((i) => i >= 0), order.filter((_, k) => idx[k]! < 0).join(', ')).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    // `|| true` only on the screenshot; a dead app at terminate fails the step
    expect(run.split('\n').filter((l) => l.includes('|| true')).map((l) => l.trim())).toEqual(['xcrun simctl io "$UDID" screenshot "$OUT/launch-8s.png" || true']);
    expect(run).toMatch(/if ! xcrun simctl terminate "\$UDID" "\$BUNDLE_ID"; then\n[\s\S]*?\n {2}exit 1\n/);
    expect(stepText(IOS, NAME)).not.toMatch(/continue-on-error/);
    const upload = stepText(IOS, 'Upload simulator launch screenshot');
    expect(upload).toMatch(/\n {8}if: always\(\)\n/);
    expect(upload).toContain('name: tower-clash-ios-simulator-launch');
    expect(upload).toContain('path: ${{ runner.temp }}/simulator');
  });
});

/*
 * AUD-Q12 (2026-11-02): nothing measured memory over a long session. Guards:
 * - playwright.config.ts has a `soak` project: Chromium (no browserName, the local headless shell's
 *   launchOptions spread in) on the 430 × 932 DPR-3 phone with `--enable-precise-memory-info`, e2e/soak.spec.ts
 *   only; `chromium` ignores the spec (the testIgnore pin above), so the shards never run it;
 * - the spec soaks every level on one page (no reload, no `page.goto` inside the level loop), forces GC through
 *   CDP and gates heap (× 1.25 + 4 MB over level 10, after level 50 and after a second lap of levels 1–10), Nodes / Documents (± 20) and page errors;
 * - `npm run e2e:soak` builds and runs the project on one worker;
 * - CI job `e2e (soak)`: own build, Chromium, the project on one worker on port 4195 / test-results/soak,
 *   no `continue-on-error`, artefacts on failure, parallel to `verify` (the group pin above requires it).
 */
describe('soak project and CI job (AUD-Q12)', () => {
  const CI = readWorkflow('tower-clash-ci.yml');
  const job = (yaml: string, id: string): string => new RegExp(`\\n  ${id}:\\n([\\s\\S]*?)(?=\\n  [a-z][\\w-]*:\\n|$)`).exec(yaml)?.[1] ?? '';
  const SOAK_SPEC = readFileSync(new URL('soak.spec.ts', E2E_DIR), 'utf8');
  const PKG = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };

  it('the soak project: Chromium on the 430×932 DPR-3 phone with precise memory info, soak.spec.ts only', () => {
    const projects = /\n  projects: \[([\s\S]*?)\n  \],/.exec(PW_CONFIG)?.[1] ?? '';
    const block = projects.split(/\n    \{\n/).find((p) => /name:\s*'soak'/.test(p)) ?? '';
    expect(block).not.toMatch(/browserName/);
    expect(block).toMatch(/viewport: \{ width: 430, height: 932 \},/);
    expect(block).toMatch(/deviceScaleFactor: 3,/);
    expect(block).toMatch(/launchOptions: \{ \.\.\.launchOptions, args: \['--enable-precise-memory-info'\] \},/);
    expect(block).toMatch(/testMatch: \/soak\\\.spec\\\.ts\$\//);
    expect(block).not.toMatch(/retries:/);
  });

  it('the spec: every level on one page, CDP GC before each sample, the heap / DOM / page-error gates', () => {
    const code = codeLines(SOAK_SPEC).map(({ line }) => line).join('\n');
    expect(code).toContain("await cdp.send('HeapProfiler.collectGarbage');");
    expect(code).toContain("await cdp.send('Performance.getMetrics')");
    expect(code).toMatch(/const HEAP_GROWTH_RATIO = 1\.25;\nconst HEAP_SLACK_MB = 4;/);
    expect(code).toMatch(/const DOM_SLACK = 20;/);
    expect(code).toMatch(/const SOAK_SPEED = 10;/);
    expect(code).toContain("expect(pageErrors, 'no uncaught page error over the whole session').toEqual([]);");
    expect(code).toContain("expect(runs.map((r) => r.id), 'every authored level was played, then lap 2').toEqual(PLAY_ORDER);");
    expect(code).toContain('const PLAY_ORDER = [...LEVEL_IDS, ...LEVEL_IDS.slice(0, LAP2_LEVELS)];');
    // one boot for the whole soak: the level loop never navigates
    const loop = /for \(const \[i, id\] of PLAY_ORDER\.entries\(\)\) \{([\s\S]*?)\n {4}\}\n/.exec(code)?.[1] ?? '';
    expect(loop).toContain('tc.loadLevel(lid, seed)');
    expect(loop).not.toMatch(/\.goto\(|\.reload\(|boot\(/);
    expect(SOAK_SPEC).not.toMatch(/\btest\.(skip|fixme|only)\(/);
  });

  it('`npm run e2e:soak` builds, then runs the soak project on one worker', () => {
    expect(PKG.scripts['e2e:soak']).toBe('npm run build && playwright test --project=soak --workers=1');
  });

  it('`--list --project=soak` lists the soak spec only, and chromium does not list it', () => {
    const cli = fileURLToPath(new URL('../../node_modules/@playwright/test/cli.js', import.meta.url));
    const list = (project: string): string[] => {
      const r = spawnSync(process.execPath, [cli, 'test', `--project=${project}`, '--list'], {
        cwd: fileURLToPath(new URL('../../', import.meta.url)),
        encoding: 'utf8',
        env: { ...process.env, CI: '', PW_OUTPUT: LIST_OUTPUT },
      });
      expect(r.status, r.stderr).toBe(0);
      return [...r.stdout.matchAll(new RegExp(`\\[${project}\\] › (\\S+\\.spec\\.ts):\\d+`, 'g'))].map((m) => m[1]!);
    };
    const soak = list('soak');
    expect(soak.length).toBeGreaterThanOrEqual(1);
    expect(new Set(soak)).toEqual(new Set(['soak.spec.ts']));
    expect(list('chromium')).not.toContain('soak.spec.ts');
  }, 30_000);

  it('CI job `e2e (soak)`: own build, Chromium, the project on one worker on port 4195, artefacts on failure', () => {
    const sk = job(CI, 'e2e-soak');
    expect(sk).toContain('    name: e2e (soak)\n');
    expect(sk).not.toMatch(/\n    needs:/);
    const r = runBlocks(sk).map((b) => b.run.trim());
    const at = (cmd: string) => r.indexOf(cmd);
    const RUN = 'PW_PORT=4195 PW_OUTPUT=test-results/soak npx playwright test --project=soak --workers=1';
    expect(at('npm ci')).toBeGreaterThanOrEqual(0);
    expect(at('npm run build')).toBeGreaterThan(at('npm ci'));
    // QA-53: Chromium comes with the job's Playwright container; the job installs no browser
    expect(sk).toMatch(/\n {4}container:\n {6}image: mcr\.microsoft\.com\/playwright:v[\d.]+-jammy\n/);
    expect(r.filter((x) => BROWSER_INSTALL.test(x))).toEqual([]);
    expect(at(RUN)).toBeGreaterThan(at('npm run build'));
    expect(stepText(sk, 'Browser e2e (soak, levels 1-50 at x10 + MM-4 canvases)')).not.toMatch(/continue-on-error/);
    expect(stepText(sk, 'Upload Playwright report, traces and screenshots')).toMatch(/\n {8}if: failure\(\)\n[\s\S]*name: playwright-report-e2e-soak\n/);
    // the soak project runs in this job only
    expect(runBlocks(CI).map((b) => b.run.trim()).filter((x) => x.includes('--project=soak'))).toEqual([RUN]);
  });
});

/*
 * QA-30: "Naive human gate" gates both GD-7f tie orders on levels 1–16 (`--tie both`; LV-22 fixed
 * level 5's west start on 2026-10-21, AUD-B9 level 3's on 2026-10-30 — both by layout, so the GD-7h
 * `--tie-exempt 3` is gone and no level is exempt). The exempt ids in the step must be exactly
 * NAIVE_TIE_EXEMPT (scripts/lib/naivePlayer.ts, each with its item id; empty today) — a future level
 * cured by a tutorial goes into that registry with its item id and onto the step in one change.
 */
describe('.github/workflows/tower-clash-ci.yml naive human gate (QA-3, QA-30)', () => {
  const CI = readWorkflow('tower-clash-ci.yml');
  const NAME = 'Naive human gate (levels 1-16 x 5 seeds)';
  const GATE = 'npm run playtest -- --naive --seeds 5 --gate 1-16 --tie both';

  it('gates 1-16 in both tie orders, exempting exactly the NAIVE_TIE_EXEMPT levels from tie desc', () => {
    expect(runBlocks(CI).filter((b) => b.step === NAME).map((b) => b.run)).toEqual([`${GATE}\n`]);
    const step = stepText(CI, NAME);
    expect(step).not.toMatch(/continue-on-error|\n\s+shell:/);
    const listed = /--tie-exempt (\S+)/.exec(GATE)?.[1];
    const exempt = listed ? listed.split(',').map(Number) : [];
    expect(exempt).toEqual(Object.keys(NAIVE_TIE_EXEMPT).map(Number));
    expect(exempt).toEqual([]); // AUD-B9: level 3 left the registry
    for (const id of exempt) expect(NAIVE_TIE_EXEMPT[id]).toMatch(/^[A-Z]+-\d+[a-z]?: /); // the item id that cured it
  });

  it('the runner wires the both-order gate: level 3 seed 1 passes it (AUD-B9), --tie-exempt 3 is refused', () => {
    const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
    const run = (...extra: string[]) =>
      spawnSync(process.execPath, [tsx, 'scripts/playtest.ts', '--naive', '--level', '3', '--seeds', '1', '--gate', '3-3', '--tie', 'both', ...extra], {
        cwd: fileURLToPath(new URL('../../', import.meta.url)),
        encoding: 'utf8',
      });
    const plain = run();
    expect(plain.status, plain.stdout + plain.stderr).toBe(0);
    expect(plain.stdout).toContain('naive gate lvl 3-3: 0 failed level(s) (asc 0, tie desc 0)');
    // level 3 is no longer in NAIVE_TIE_EXEMPT: the runner refuses to exempt it
    const exempt = run('--tie-exempt', '3');
    expect(exempt.status).toBe(1);
    expect(exempt.stderr).toContain('--tie-exempt 3: not in NAIVE_TIE_EXEMPT');
  }, 30_000);
});

/*
 * AUD-B1 / AUD-B17 (QA 2026-10-30): the capacity commander track broke the tutorial for the naive line
 * (level 4 0/5, level 6 0/5 at one tier) and no gate caught it — `--upgrades max` only bounds stars from
 * above and `--naive` ignored `--upgrades`. "Commander tier gate" runs every single tier on levels 1–16
 * (naive line in both tie orders + reference player, K = 5) right after the naive gate, blocking.
 */
describe('.github/workflows/tower-clash-ci.yml commander tier gate (AUD-B1, AUD-B17)', () => {
  const CI = readWorkflow('tower-clash-ci.yml');
  const NAME = 'Commander tier gate (naive + reference, levels 1–16)';
  const GATE = 'npm run playtest -- --tier-gate --seeds 5';

  it('runs the tier gate at K = 5, blocking, right after the naive human gate', () => {
    expect(runBlocks(CI).filter((b) => b.step === NAME).map((b) => b.run)).toEqual([`${GATE}\n`]);
    expect(stepText(CI, NAME)).not.toMatch(/continue-on-error|\n\s+shell:/);
    const steps = runBlocks(CI).map((b) => b.step);
    expect(steps.indexOf(NAME)).toBe(steps.indexOf('Naive human gate (levels 1-16 x 5 seeds)') + 1);
  });
});

/*
 * Regression test for BUG-26: the `deploy to GitHub Pages` job failed on every push from
 * 2026-09-28 to 2026-10-09 (first "Ensure GitHub Pages has been enabled", then "Branch … is not
 * allowed to deploy to github-pages due to environment protection rules") while the workflow
 * stayed green behind job-level `continue-on-error`. The job may stay continue-on-error (the
 * fix is a stakeholder setting), but its failure must be visible in the run: a separate job — the
 * environment rejection ends `deploy` before any of its steps run — that always runs after a good
 * build, detects "no deployment" from the deploy job's `page_url` output, and writes a
 * `::warning::` annotation plus a step-summary line naming the setting and the privacy URL.
 */
describe('.github/workflows/tower-clash-pages.yml (BUG-26)', () => {
  const PAGES = readFileSync(new URL('../../../.github/workflows/tower-clash-pages.yml', import.meta.url), 'utf8');
  const job = (id: string): string => new RegExp(`\\n  ${id}:\\n([\\s\\S]*?)(?=\\n  [a-z][\\w-]*:\\n|$)`).exec(PAGES)?.[1] ?? '';

  it('the deploy job exposes page_url so a later job can tell whether it deployed', () => {
    const deploy = job('deploy');
    expect(deploy).toContain('name: deploy to GitHub Pages');
    expect(deploy).toMatch(/\n    outputs:\n      page_url: \$\{\{ steps\.deployment\.outputs\.page_url \}\}/);
  });

  it('a status job always runs after the build and flags a failed deploy as a warning and in the summary', () => {
    const status = job('pages-status');
    expect(status).toMatch(/needs: \[build, deploy\]/);
    expect(status).toMatch(/if: \$\{\{ always\(\) && needs\.build\.result == 'success' \}\}/);
    expect(status).not.toContain('continue-on-error');
    expect(status).toContain('PAGE_URL: ${{ needs.deploy.outputs.page_url }}');
    expect(status).toContain('echo "::warning title=GitHub Pages deploy failed (BUG-26)::$msg"');
    expect(status).toContain('echo "$msg" >> "$GITHUB_STEP_SUMMARY"');
    expect(status).toContain(
      'GitHub Pages is NOT enabled — enable it at Settings → Pages (Source: GitHub Actions); the privacy policy URL required by Apple and Google is not live',
    );
    expect(status).toContain('Settings → Environments → github-pages → Deployment branches');
  });
});

/*
 * QA-19: the MM-14 release-lane changes must not regress silently — the team reads only check-run
 * annotations, never job logs, so an xcodebuild / altool call outside `surface`, a logs artifact
 * that is skipped on failure or a lost device hint would hide the next failed build. The helper
 * itself is executed by tests/release/surfaceHelper.test.ts. MM-12 / MM-13 rule: a release
 * workflow starts from its request file, never from a push of its own file (once the secrets
 * exist, editing a workflow must not upload anything).
 */
describe('.github/workflows/tower-clash-ios-release.yml (QA-19, MM-14)', () => {
  const IOS = readWorkflow('tower-clash-ios-release.yml');
  const HELPER = 'Define the log-surfacing helper';

  it('every xcodebuild / xcrun altool call goes through surface (BUG-27), except `xcodebuild -version`', () => {
    const blocks = runBlocks(IOS).filter((b) => b.step !== HELPER);
    expect(blocks.length).toBeGreaterThanOrEqual(20);
    const bare: string[] = [];
    const surfaced: string[] = [];
    for (const { step, run } of blocks) {
      for (const raw of run.split('\n')) {
        // Quoted text is a message, not a call ("retrying with xcodebuild …", "xcodebuild (fallback)"),
        // unless it holds a command substitution: "$(xcodebuild archive …)" is still a call.
        const line = raw
          .trim()
          .replace(/'[^']*'/g, "''")
          .replace(/"(?:[^"\\]|\\.)*"/g, (q) => (q.includes('$(') ? q : '""'));
        if (line.startsWith('#')) continue;
        for (const m of line.matchAll(/\b(xcodebuild|xcrun\s+altool)\b/g)) {
          if (/^xcodebuild -version\b/.test(line.slice(m.index))) continue; // informational, cannot fail on signing
          const before = line.slice(0, m.index);
          if (/(^|\s)surface [\w-]+ $/.test(before)) surfaced.push(`${step}: ${before.trim().split(' ').pop()}`);
          else bare.push(`${step}: ${line}`);
        }
      }
    }
    expect(bare).toEqual([]);
    expect(surfaced.sort()).toEqual(
      [
        'Archive (Release, generic iOS device): archive',
        'Archive (Release, generic iOS device): archive',
        'Export signed .ipa: export',
        'Upload to App Store Connect (altool): upload',
        'Upload to App Store Connect (xcodebuild fallback): upload-fallback',
        'Validate with altool: validate',
      ].sort(),
    );
    for (const { run } of blocks.filter((b) => /\bsurface [\w-]+ (xcodebuild|xcrun)/.test(b.run))) {
      expect(run.startsWith('source "$RUNNER_TEMP/surface.sh"\n')).toBe(true);
    }
    // No line starts with a bare call anywhere in a run block (the plain grep of the backlog item).
    for (const { run } of blocks) expect(run).not.toMatch(/^\s*(xcodebuild (?!-version)|xcrun altool)/m);
  });

  it('the helper step is defined before the first step that sources it', () => {
    const at = (s: string): number => IOS.indexOf(s);
    expect(at(`- name: ${HELPER}`)).toBeGreaterThan(0);
    expect(at(`- name: ${HELPER}`)).toBeLessThan(at('source "$RUNNER_TEMP/surface.sh"'));
  });

  it('the ios-build-logs artifact is uploaded even when a step failed', () => {
    const logs = stepText(IOS, 'Upload build logs artifact');
    expect(logs).toMatch(/\n {8}if: always\(\)\n/);
    expect(logs).toContain('uses: actions/upload-artifact@v4');
    expect(logs).toContain('name: ios-build-logs');
    expect(logs).toContain('path: ${{ runner.temp }}/*.log');
  });

  it('the archive step turns "has no devices" into the "Register one device" annotation and keeps exit 65', () => {
    const archive = stepText(IOS, 'Archive (Release, generic iOS device)');
    expect(archive).toContain('if grep -q "has no devices" "$RUNNER_TEMP/archive.log"; then');
    expect(archive).toMatch(/echo "::error title=Register one device::[^"\n]*Devices -> \+ -> Platform iOS[^"\n]*UDID[^"\n]*ios-release\.request[^"\n]*LAUNCH_CHECKLIST\.md §0b step 5b\."/);
    expect(archive).toMatch(/\n {14}exit 65\n/);
  });
});

describe('release workflows start from their request file, never from their own path (QA-19, MM-12, MM-13)', () => {
  it.each([
    ['tower-clash-ios-release.yml', 'tower-clash/release/ios-release.request'],
    ['tower-clash-ios-store.yml', 'tower-clash/release/ios-store.request'],
    ['tower-clash-android-release.yml', 'tower-clash/release/android-release.request'],
  ])('%s', (file, request) => {
    const on = onBlock(readWorkflow(file));
    expect(on).toContain(`      - '${request}'`);
    expect(on).toContain('      - claude/tower-war-game-plan-weqwpb');
    expect(on).not.toContain(file);
    expect(on).not.toContain('.github/workflows');
    expect(on).not.toMatch(/pull_request|schedule|paths-ignore/);
  });
});

/*
 * PERF-11 (eager bundle back under 82 kB): the result screen (src/ui/result.ts + the review hook it
 * alone calls) and the store provider (src/economy/store.ts + the web fake) are lazy chunks. A static
 * import from anything src/main.ts reaches would silently fold them back into the entry chunk, so pin
 * the graph, the loaders and the budget (scripts/checkBundle.mjs).
 */
describe('PERF-11 lazy chunks: result screen and store boot', () => {
  const SRC = path.resolve(fileURLToPath(new URL('../../src/', import.meta.url)));
  const readTs = (f: string): string | null => {
    try {
      return readFileSync(f, 'utf8');
    } catch {
      return null;
    }
  };
  const resolveTs = (from: string, spec: string): string | null => {
    if (!spec.startsWith('.')) return null;
    const base = path.resolve(path.dirname(from), spec);
    for (const c of [`${base}.ts`, path.join(base, 'index.ts')]) if (readTs(c) !== null) return c;
    return null;
  };
  /** Files reachable from `entry` through value imports / re-exports (not `import type`, not `import()`). */
  const eagerGraph = (entry: string): Set<string> => {
    const seen = new Set<string>();
    const stack = [entry];
    while (stack.length) {
      const f = stack.pop()!;
      if (seen.has(f)) continue;
      seen.add(f);
      for (const m of (readTs(f) ?? '').matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^;'"]*?\s+from\s+)?'([^']+)'/gm)) {
        const t = resolveTs(f, m[1]!);
        if (t) stack.push(t);
      }
    }
    return seen;
  };
  const eager = eagerGraph(path.join(SRC, 'main.ts'));
  const src = (f: string): string => readTs(path.join(SRC, f)) ?? '';

  it('src/main.ts reaches none of the moved modules statically', () => {
    expect(eager.size).toBeGreaterThan(50);
    expect(eager.has(path.join(SRC, 'ui/resultChunk.ts'))).toBe(true);
    for (const f of ['ui/result.ts', 'native/review.ts', 'economy/store.ts', 'economy/providers/fakeStore.ts']) expect(eager.has(path.join(SRC, f)), f).toBe(false);
  });

  // PERF-12: code only the debug surface or a lazy screen uses moved into modules of their chunks
  it('PERF-12: the moved helpers stay out of the eager graph, and their old homes do not define them again', () => {
    for (const f of ['economy/fakeAds.ts', 'economy/interstitial.ts', 'economy/achievementProgress.ts', 'economy/shopListing.ts', 'render/menuFrame.ts', 'render/tutorialBubble.ts', 'render/spritesShop.ts', 'render/hudOverlays.ts', 'debug.ts']) {
      expect(eager.has(path.join(SRC, f)), f).toBe(false);
    }
    const defines = (f: string, name: string): boolean => new RegExp(`\\n(?:export )?(?:async )?function ${name}\\(`).test(src(f));
    expect(defines('debug.ts', 'withPlay')).toBe(true);
    expect(src('main.ts')).not.toMatch(/\n {2}(?:withPlay|setFakeAds)\(/);
    expect(src('main.ts')).toContain("if (query.get('fakeads') === '1') void loadChunk('fakeAds', () => import('./economy/fakeAds'), 'setFakeAds')");
    for (const [f, name] of [
      ['economy/adsFlow.ts', 'createFakeAds'],
      ['economy/adsFlow.ts', 'maybeShowInterstitial'],
      ['economy/adsFlow.ts', 'interstitialBlockedBy'],
      ['economy/achievements.ts', 'achievementProgress'],
      ['economy/entitlements.ts', 'visibleProducts'],
      ['render/menus.ts', 'drawWater'],
      ['render/menus.ts', 'beginFrame'],
      ['render/menus.ts', 'headerBand'],
      ['render/widgets.ts', 'drawCooldownRing'],
      ['render/sprites.ts', 'clayDisc'],
      ['ui/tutorial.ts', 'streamMidpoint'],
    ] as const) {
      expect(defines(f, name), `${f} ${name}`).toBe(false);
    }
  });

  it('the result chunk has one loader (src/ui/resultChunk.ts), warmed by the title idle preload once the lazy screens are in (REV-88) and by the play screen start', () => {
    const loaders = readdirSync(SRC, { recursive: true })
      .map(String)
      .filter((f) => f.endsWith('.ts') && /\bimport\(\s*'\.\/result'\s*\)/.test(src(f)));
    expect(loaders.map((f) => f.split(path.sep).join('/'))).toEqual(['ui/resultChunk.ts']);
    // REV-88: never a standalone idle request — result-*.js shares daily-*.js / diagnostics-*.js with the lazyScreens
    // graph, and one aborted standalone fetch of a shared dependency pinned it against the map (the QA-49-1 hazard the
    // challenge chunk had); the warm runs only after `loadLazy()` resolved, so those are in the module map already
    expect(src('main.ts')).toMatch(/whenIdle\(\(\) => \{[\s\S]*?void this\.loadLazy\(\)\.then\(\(\) => \{\s*warmCosmetics\(\);\s*warmResultChunk\(\);\s*\}, \(\) => undefined\);/);
    expect(src('main.ts').match(/warmResultChunk\(\)/g), 'one call in main.ts, inside that then').toHaveLength(1);
    expect(src('ui/play.ts')).toMatch(/StalemateCardWatch\([^)]*\);\n\s*warmResultChunk\(\);/);
    // the play screen opens the result only through the chunk, after the beat (never a blank: it waits)
    expect(src('ui/play.ts')).not.toMatch(/new ResultScreen\(/);
  });

  it('the store is initialised from an idle import() at boot and on the shop\'s enter, never by a static import', () => {
    expect(src('main.ts')).toMatch(/whenIdle\(\(\) => void loadChunk\('store', \(\) => import\('\.\/economy\/store'\), 'getStore'\)\.then\(\(m\) => m\.getStore\(\)\.init\(\)/);
    expect(src('ui/shop.ts')).toMatch(/enter\(\): void \{[\s\S]{0,400}?void getStore\(\)\.init\(\);/);
  });

  // PERF-16: the Daily / Weekly result rules and the worker cache warm-up left the entry chunk
  it('PERF-16: ui/daily.ts, ui/weekly.ts and swWarm.ts are reached only through import(), each from one loader', () => {
    for (const f of ['ui/daily.ts', 'ui/weekly.ts', 'ui/challengeRecord.ts', 'swWarm.ts']) expect(eager.has(path.join(SRC, f)), f).toBe(false);
    expect(eager.has(path.join(SRC, 'ui/challengeChunk.ts'))).toBe(true);
    const loadersOf = (re: RegExp) =>
      readdirSync(SRC, { recursive: true })
        .map(String)
        .filter((f) => f.endsWith('.ts') && re.test(src(f)))
        .map((f) => f.split(path.sep).join('/'));
    expect(loadersOf(/\bimport\(\s*'\.\/challengeRecord'\s*\)/)).toEqual(['ui/challengeChunk.ts']);
    expect(loadersOf(/\bimport\(\s*'\.\/swWarm'\s*\)/)).toEqual(['main.ts']);
    // warmed at a challenge's start only: the map chunk imports it statically, and QA-49-1 dropped the standalone title idle warm
    expect(src('ui/play.ts')).toMatch(/\n\s*warmResultChunk\(\);[^\n]*\n\s*if \(this\.challenge \|\| this\.weekly\) warmChallengeChunk\(\);/);
    expect(src('main.ts'), 'QA-49-1: no standalone idle warm of the challenge chunk').not.toMatch(/warmChallengeChunk/);
  });

  it('PERF-16: the controllerchange listener is still registered eagerly, before the worker is registered (it cannot claim earlier)', () => {
    const main = src('main.ts');
    const body = /\nfunction registerServiceWorker\(\): void \{\n([\s\S]*?)\n\}\n/.exec(main)?.[1] ?? '';
    const listen = body.indexOf("navigator.serviceWorker.addEventListener('controllerchange', () => void swWarm().then((m) => m.warmWorkerCache()");
    expect(listen).toBeGreaterThan(0);
    expect(body.indexOf("navigator.serviceWorker.register('./sw.js')")).toBeGreaterThan(listen);
    expect(body).toContain("const swWarm = () => loadChunk('swWarm', () => import('./swWarm'), 'warmWorkerCache');");
  });

  it('scripts/checkBundle.mjs keeps the 82 kB budget', () => {
    const script = readFileSync(new URL('../../scripts/checkBundle.mjs', import.meta.url), 'utf8');
    expect(script).toMatch(/\nconst DEFAULT_GZIP_BUDGET = 82 \* 1024;\n/);
  });
});

/*
 * AUD-Q17: source maps are generated hidden and never ship (not in the iOS / Android bundles that
 * `cap sync` copies from dist/, not on Pages) — CI keeps them as the `sourcemaps-<sha>` artifact.
 * AUD-Q18: the debug surface (`economy.grant()`, `configureFakeStore`, `autoplay`, …) is compiled
 * out of the Capacitor builds by `npm run build:native`; the web / Pages / e2e builds keep it.
 */
describe('native store build: no source maps, no debug surface (AUD-Q17, AUD-Q18)', () => {
  const ROOT = new URL('../../', import.meta.url);
  const read = (f: string): string => readFileSync(new URL(f, ROOT), 'utf8');
  const PKG = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  const NATIVE_WORKFLOWS = ['tower-clash-android.yml', 'tower-clash-android-release.yml', 'tower-clash-ios.yml', 'tower-clash-ios-release.yml'];
  const MAPS_ARTIFACT = /name: sourcemaps-\$\{\{ github\.sha \}\}\n\s+path: tower-clash\/sourcemaps\n\s+if-no-files-found: error\n\s+retention-days: 30\n/;

  it('vite.config.ts: hidden source maps, and __DEBUG_SURFACE__ false only under VITE_DEBUG_SURFACE=0', () => {
    const config = read('vite.config.ts');
    expect(config).toMatch(/\n    sourcemap: 'hidden',\n/);
    expect(config).toContain("const debugSurface = process.env.VITE_DEBUG_SURFACE !== '0';");
    expect(config).toContain('__DEBUG_SURFACE__: JSON.stringify(debugSurface),');
    expect(read('src/env.d.ts')).toContain('declare const __DEBUG_SURFACE__: boolean;');
  });

  it('src/main.ts loads the debug chunk from exactly one import(), behind the __DEBUG_SURFACE__ guard', () => {
    const SRC = fileURLToPath(new URL('src/', ROOT));
    const loaders = readdirSync(SRC, { recursive: true })
      .map(String)
      .filter((f) => f.endsWith('.ts') && /\bimport\(\s*'\.{1,2}\/(?:[\w/]*\/)?debug'\s*\)/.test(readFileSync(path.join(SRC, f), 'utf8')));
    expect(loaders).toEqual(['main.ts']);
    expect(read('src/main.ts')).toMatch(/\n  if \(__DEBUG_SURFACE__\) whenIdle\(\(\) => void loadChunk\('debug', \(\) => import\('\.\/debug'\), 'installDebug'\)/);
  });

  it('`npm run build:native` sets VITE_DEBUG_SURFACE=0, strips the maps and fails on a debug chunk or a left map; cap:sync uses it', () => {
    expect(PKG.scripts['build:native']).toBe('tsc --noEmit && node scripts/buildNative.mjs');
    expect(PKG.scripts['sourcemaps:strip']).toBe('node scripts/stripSourcemaps.mjs');
    expect(PKG.scripts['cap:sync']).toBe('npm run build:native && cap sync');
    expect(PKG.scripts.build).toBe('tsc --noEmit && vite build'); // the web / e2e build keeps the surface
    const script = read('scripts/buildNative.mjs');
    expect(script).toContain("env: { ...process.env, VITE_DEBUG_SURFACE: '0' },");
    expect(script).toContain('stripSourcemaps(outDir, maps)');
    expect(script).toContain('/^debug-.*\\.js$/');
    expect(script).toContain("f.endsWith('.map')");
    expect(read('.gitignore').split('\n')).toContain('sourcemaps');
  });

  it('stripSourcemaps moves every .map out of the build (same paths) and fails on a sourceMappingURL comment', () => {
    const script = fileURLToPath(new URL('scripts/stripSourcemaps.mjs', ROOT));
    const dir = path.join(tmpdir(), `tc-strip-${process.pid}-${Date.now()}`);
    const dist = path.join(dir, 'dist');
    const out = path.join(dir, 'maps');
    const write = (f: string, text: string): void => {
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(f, text);
    };
    try {
      write(path.join(dist, 'index.html'), '<script src="./assets/index-a.js"></script>');
      write(path.join(dist, 'assets/index-a.js'), 'console.log(1);\n');
      write(path.join(dist, 'assets/index-a.js.map'), '{"version":3}');
      write(path.join(dist, 'assets/nested/ai-b.js.map'), '{"version":3}');
      const ok = spawnSync(process.execPath, [script, '--dist', dist, '--out', out], { encoding: 'utf8' });
      expect(ok.status, ok.stderr).toBe(0);
      expect(ok.stdout).toContain('moved 2 map(s)');
      const left = readdirSync(dist, { recursive: true }).map(String);
      expect(left.filter((f) => f.endsWith('.map'))).toEqual([]);
      expect(readFileSync(path.join(out, 'assets/nested/ai-b.js.map'), 'utf8')).toBe('{"version":3}');

      write(path.join(dist, 'assets/index-a.js'), 'console.log(1);\n//# sourceMappingURL=index-a.js.map\n');
      const bad = spawnSync(process.execPath, [script, '--dist', dist, '--out', out], { encoding: 'utf8' });
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain('assets/index-a.js');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(NATIVE_WORKFLOWS)('%s builds with build:native and uploads sourcemaps-<sha> before cap sync', (file) => {
    const yaml = readWorkflow(file);
    const runs = runBlocks(yaml);
    expect(runs.filter((b) => b.step === 'Build web app').map((b) => b.run)).toEqual(['npm run build:native\n']);
    expect(runs.some((b) => /\bnpm run build(?!:)|\bvite build\b/.test(b.run)), 'no other web build in a native lane').toBe(false);
    const upload = stepText(yaml, 'Upload source maps');
    expect(upload).toContain('uses: actions/upload-artifact@v4');
    expect(upload).toMatch(MAPS_ARTIFACT);
    const at = (needle: string): number => yaml.indexOf(needle);
    expect(at('- name: Upload source maps')).toBeGreaterThan(at('run: npm run build:native'));
    expect(at('npx cap sync')).toBeGreaterThan(at('- name: Upload source maps'));
  });

  it('tower-clash-pages.yml strips the maps after the build, keeps them as sourcemaps-<sha>, and only then uploads dist/', () => {
    const yaml = readWorkflow('tower-clash-pages.yml');
    expect(runBlocks(yaml).filter((b) => b.step === 'Strip source maps').map((b) => b.run)).toEqual(['npm run sourcemaps:strip\n']);
    expect(stepText(yaml, 'Upload source maps')).toMatch(MAPS_ARTIFACT);
    const at = (needle: string): number => yaml.indexOf(needle);
    expect(at('- name: Strip source maps')).toBeGreaterThan(at('run: npm run build\n'));
    expect(at('uses: actions/upload-pages-artifact')).toBeGreaterThan(at('- name: Upload source maps'));
  });

  it('the bundle check, the service worker and the e2e specs never depend on a .map file', () => {
    const E2E = fileURLToPath(new URL('e2e/', ROOT));
    const files: [string, string][] = [
      ['scripts/checkBundle.mjs', read('scripts/checkBundle.mjs')],
      ['public/sw.js', read('public/sw.js')],
      ...readdirSync(E2E, { recursive: true })
        .map(String)
        .filter((f) => /\.(?:ts|mjs)$/.test(f))
        // QA-44 (2026-11-18): the QA-35 hang hunt rig reads the scratch dist's hidden maps on purpose, to name the
        // paused frame; it is a manual tool, never imported by a spec or run by the config, and nothing ships from it.
        .filter((f) => f !== 'tools/hunt.mjs')
        .map((f): [string, string] => [`e2e/${f}`, readFileSync(path.join(E2E, f), 'utf8')]),
    ];
    for (const [name, text] of files) expect(text, name).not.toMatch(/\.(?:js|css)\.map\b|['"`]\.map['"`]|\*\.map\b|\\\.map\b|sourceMappingURL/);
    expect(readdirSync(path.join(E2E, 'tools'))).toContain('hunt.mjs'); // the exception names a real file
  });
});

// QA-37 (2026-11-08): `npm run lint` covered src/ tests/ scripts/ only, so four dead `type R` aliases in
// e2e/ specs (leftovers of QA-20's move of tapRect into e2e/helpers/tap.ts) were never seen by CI.
/*
 * QA-53 (2026-12-05): CI run 178 (47ccdc6) — shard 1/2 was cancelled at the job's 25-minute timeout inside
 * `npx playwright install --with-deps chromium`: the apt half crawled on the ubuntu-latest runner (a 7.8 MB
 * font package in ≈ 6 min, the whole list 24 min) and no test ran. Since then the chromium shards and the
 * soak job run in the official Playwright image (browser + system packages preinstalled, no install step),
 * and the jobs that still install a browser bound that step. Guards:
 * - the image tag is the exact `@playwright/test` version of package.json (and of the lock file): Playwright
 *   only launches its own browser build, so an image of another version fails every test with "Executable
 *   doesn't exist" — bump the dependency and the image in one commit;
 * - a container job never runs `playwright install`, and states `shell: bash` (a container job's default
 *   shell is `sh`; the bare runner's is bash);
 * - every `playwright install` left in the workflow sits in a step with its own `timeout-minutes` (≤ 12),
 *   under the job's budget, so a crawling mirror fails fast in the step that crawled;
 * - the job names ciStatus.mjs requires are unchanged (QA-26 block above).
 * QA-53-1 (2026-12-06): after two green container runs (179, 180) `verify` moved into the same image and lost
 * its `playwright install --with-deps chromium` step; `e2e-webkit` is the only job left on a bare runner and
 * the only browser install. `verify` runs as root on a workspace owned by the runner's user, where git refuses
 * to work ("dubious ownership"): its first step after checkout registers the workspace as a safe directory,
 * before anything that can spawn git (`npm run check`: scripts/ciStatus.mjs and scripts/perfBaseline.mjs under
 * test). `shell: bash` adds `pipefail` to this job's steps, so they stay free of pipes that rely on its absence.
 * QA-61-1 (2026-12-19): `e2e-webkit` — the last job on a bare runner (ubuntu-24.04, pinned only for its apt
 * packages) and the last `playwright install` (`--with-deps webkit`: 18.2 min of one 19.8-min run on 2026-12-02,
 * job timeout 20) — moved into the same image, which ships WebKit and its system packages for the pinned
 * version. Now every job runs in the image of exactly that version on ubuntu-latest, and no line of the
 * workflow installs a browser or calls apt; the bounded-install-step rule above has nothing left to bound and
 * became "no install at all". Each job's Playwright step keeps its own timeout under the job's.
 */
describe('.github/workflows/tower-clash-ci.yml browser provisioning (QA-53)', () => {
  const CI = readWorkflow('tower-clash-ci.yml');
  const PKG = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { devDependencies: Record<string, string> };
  const LOCK = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8')) as {
    packages: Record<string, { version?: string }>;
  };
  /** Job id → job text, comment lines dropped (the notes quote the commands they explain). */
  const jobs = new Map(
    [...CI.slice(CI.indexOf('\njobs:\n')).matchAll(/\n {2}([a-z][\w-]*):\n([\s\S]*?)(?=\n {2}[a-z][\w-]*:\n|$)/g)].map((m): [string, string] => [
      m[1]!,
      m[2]!
        .split('\n')
        .filter((l) => !/^\s*#/.test(l))
        .join('\n'),
    ]),
  );
  /** A job's steps: the text from each `      - ` item to the next. */
  const steps = (job: string): string[] => job.slice(job.indexOf('\n    steps:\n')).split(/\n(?= {6}- )/).slice(1);
  const image = (job: string): string | undefined => /\n {4}container:\n {6}image: (\S+)\n/.exec(job)?.[1];
  const VERSION = PKG.devDependencies['@playwright/test'] ?? '';
  /** The jobs that run inside the Playwright image (QA-53: e2e, e2e-soak; QA-53-1: verify; QA-61-1: e2e-webkit), in file order — all of them. */
  const CONTAINER_JOBS = ['verify', 'e2e', 'e2e-webkit', 'e2e-soak'];
  /** A step (comment lines dropped) that runs Playwright: one line or a `run: |` block, directly or through `npm run e2e*`. */
  const RUNS_PLAYWRIGHT = /\bplaywright test\b|\bnpm run e2e\b/;

  it('REV-0x: the install and Playwright-step detectors see the spellings the QA-61-1 pins let through', () => {
    for (const cmd of [
      'npx playwright install --with-deps webkit',
      'npx playwright@1.47.2 install --with-deps webkit',
      'npx -y playwright@latest install chromium',
      'npx @playwright/test install webkit',
      'npx playwright-core install',
      'npx playwright install-deps webkit',
    ])
      expect(cmd).toMatch(BROWSER_INSTALL);
    for (const cmd of ['npx playwright test --project=pwa', 'npx playwright --version', 'tower-clash/playwright-report', 'npm ci']) expect(cmd).not.toMatch(BROWSER_INSTALL);
    // a block scalar and an npm script are Playwright steps too (the old detector wanted `run: … npx playwright test ` on one line)
    expect('      - name: e2e\n        run: |\n          npx playwright test --project=pwa\n').toMatch(RUNS_PLAYWRIGHT);
    expect('      - name: e2e\n        run: npm run e2e:soak\n').toMatch(RUNS_PLAYWRIGHT);
    expect(steps(jobs.get('verify')!).filter((s) => RUNS_PLAYWRIGHT.test(s))).toHaveLength(2);
    // an unnamed `- run:` before a job's first `- name:` reads as step '' — what the e2e-webkit list once filtered out
    expect(runBlocks('    steps:\n      - uses: actions/checkout@v4\n      - run: npx playwright@1.47.2 install webkit\n      - name: Build\n        run: npm run build\n')).toEqual([
      { step: '', run: 'npx playwright@1.47.2 install webkit\n' },
      { step: 'Build', run: 'npm run build\n' },
    ]);
  });

  it('the Playwright dependency is one exact version, the one the lock file installs', () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(LOCK.packages['node_modules/@playwright/test']?.version).toBe(VERSION);
    expect(LOCK.packages['node_modules/playwright-core']?.version).toBe(VERSION);
  });

  it('every job (verify, the chromium shards, webkit, soak) runs on ubuntu-latest in the Playwright image of exactly that version', () => {
    expect([...jobs.keys()]).toEqual(CONTAINER_JOBS);
    for (const id of CONTAINER_JOBS) {
      // the same three lines in every job: no runner pin (QA-61-1 dropped webkit's ubuntu-24.04), the pinned image
      expect(jobs.get(id), id).toContain(`\n    runs-on: ubuntu-latest\n    container:\n      image: mcr.microsoft.com/playwright:v${VERSION}-jammy\n`);
      expect(image(jobs.get(id)!), id).toBe(`mcr.microsoft.com/playwright:v${VERSION}-jammy`);
    }
    expect(CI).not.toMatch(/runs-on: ubuntu-\d/);
    // every Playwright image named anywhere in the file (comments included) carries the pinned version
    for (const m of CI.matchAll(/mcr\.microsoft\.com\/playwright:(\S+)/g)) expect(m[1]!.replace(/[`,.;)]+$/, '')).toBe(`v${VERSION}-jammy`);
  });

  it('a container job installs no browser, runs its steps in bash, and keeps Node 22 with the npm cache', () => {
    for (const id of CONTAINER_JOBS) {
      const job = jobs.get(id)!;
      expect(job, id).not.toMatch(BROWSER_INSTALL);
      expect(job, id).toContain('\n    defaults:\n      run:\n        shell: bash\n        working-directory: tower-clash\n');
      expect(job, id).toContain('      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n          cache: npm\n');
      // no step overrides the image's browser directory or HOME, and nothing asks for a non-root user
      expect(job, id).not.toMatch(/PLAYWRIGHT_BROWSERS_PATH|PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD|\n {6}options:/);
    }
  });

  it('QA-61-1: no line of the workflow installs a browser or calls apt; every Playwright step has its own timeout under the job timeout', () => {
    // comment lines aside (the notes quote the old commands they explain)
    const code = CI.split('\n').filter((l) => !/^\s*#/.test(l));
    expect(code.filter((l) => BROWSER_INSTALL.test(l) || /install-deps|\bapt(-get)?\b|\bdpkg\b/.test(l))).toEqual([]);
    const timed: string[] = [];
    for (const [id, job] of jobs) {
      const jobTimeout = Number(/\n {4}timeout-minutes: (\d+)\n/.exec(job)?.[1]);
      expect(jobTimeout, `${id}: job timeout`).toBeGreaterThan(0);
      for (const step of steps(job)) {
        // REV-0x: any step that runs Playwright — not only a one-line `run: … npx playwright test …` (a `run: |` block
        // or `npm run e2e:*` slipped past that, untimed, and the exact list below stayed green)
        if (!RUNS_PLAYWRIGHT.test(step)) continue;
        const stepTimeout = Number(/\n {8}timeout-minutes: (\d+)\n/.exec(`${step}\n`)?.[1]);
        expect(stepTimeout, `${id}: a Playwright step has no timeout-minutes\n${step}`).toBeGreaterThan(0);
        expect(stepTimeout, id).toBeLessThan(jobTimeout);
        timed.push(`${id}: ${stepTimeout}/${jobTimeout}`);
      }
    }
    // the budgets as of QA-61-1: webkit 10 / 15 (was 20 with the 12-min install step)
    expect(timed).toEqual(['verify: 10/30', 'verify: 5/30', 'e2e: 15/25', 'e2e-webkit: 10/15', 'e2e-soak: 15/25']);
  });

  it('QA-53-1: verify marks the workspace as a safe git directory right after checkout, before Node or any npm script', () => {
    const verify = jobs.get('verify')!;
    const list = steps(verify);
    expect(list[0]!.trimEnd()).toBe('      - uses: actions/checkout@v4');
    // guarded: the step must not fail the job if a future image drops git (nothing in the job needs git to pass)
    expect(list[1]).toContain(
      [
        '        run: |',
        '          if command -v git > /dev/null; then',
        '            git config --global --add safe.directory "$GITHUB_WORKSPACE"',
        '          else',
      ].join('\n'),
    );
    expect(list[2]).toMatch(/^ {6}- uses: actions\/setup-node@v4\n/);
    // the only git command of the workflow, and no step disables checkout's own handling
    const code = CI.split('\n').filter((l) => !/^\s*#/.test(l));
    expect(code.filter((l) => /^\s*git\s/.test(l)).map((l) => l.trim())).toEqual(['git config --global --add safe.directory "$GITHUB_WORKSPACE"']);
    expect(code.join('\n')).not.toMatch(/set-safe-directory/);
  });

  it('QA-53-1: verify keeps every gate, in order, and its steps hold no pipe (`shell: bash` adds pipefail)', () => {
    const verify = jobs.get('verify')!;
    const runs = runBlocks(verify).map((b) => b.run.trim());
    const order = [
      'npm ci',
      'npm run check',
      'npm run version:check',
      'npm run playtest',
      'npm run build',
      'node scripts/checkBundle.mjs --no-build',
      'npx playwright test --project=android-webview',
      'npx playwright test --project=pwa',
    ];
    const at = order.map((cmd) => runs.indexOf(cmd));
    expect(at.every((i) => i >= 0), JSON.stringify(at)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // the weekly gate's GNU `date -d` stays as written (the image is Ubuntu: GNU coreutils)
    expect(runs.filter((r) => r.includes('date -u -d'))).toHaveLength(1);
    // `$(( … ))` and `$( … )` aside, no step pipes one command into another
    for (const r of runs) expect(r.replace(/\|\|/g, ''), r).not.toContain('|');
    expect(verify).not.toMatch(/continue-on-error/);
    expect(verify).toContain('\n    timeout-minutes: 30\n');
  });
});

/*
 * QA-35-R2 (2026-12-11): `.github/workflows/tower-clash-qa35-selftest.yml` runs the opt-in stall-dump self-tests
 * (e2e/stallDump.spec.ts, QA35_DUMP_SELFTEST=1) once in the image of the CI shards (chromium-1134), to prove the
 * QA-35-R1 probe on the browser build the next stall will happen on. Guards:
 * - it is not CI: it starts on workflow_dispatch or on a push of its own file to the working branch (the agent
 *   team cannot dispatch, and main carries no workflow), never on a push under tower-clash/**, a pull request or
 *   a schedule; tower-clash-ci.yml neither lists its path nor sets the switch; ciStatus.mjs requires none of it;
 * - no secrets, a read-only token, no artifact (everything to read is in the log);
 * - the same image rules as the shards (QA-53): the tag is the pinned `@playwright/test` version, `shell: bash`,
 *   Node 22, no `playwright install`;
 * - the command is the documented one, with the config's tracing (no `--trace off`: QA-35-R3), and the spec
 *   prints the `[qa35-r2]` line the summary step greps;
 * - REV-0u (2026-12-13): the command names BOTH self-test files, so the untraced every-frame case
 *   (e2e/stallDumpNoTrace.spec.ts, which turns tracing off for itself) runs on chromium-1134 too — 8 cases,
 *   24 lines, and the summary step's expected counts say so.
 */
describe('.github/workflows/tower-clash-qa35-selftest.yml (QA-35-R2)', () => {
  const FILE = 'tower-clash-qa35-selftest.yml';
  const YML = readWorkflow(FILE);
  const CODE = YML.split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
  const PKG = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { devDependencies: Record<string, string> };
  const VERSION = PKG.devDependencies['@playwright/test'] ?? '';
  const WORKFLOWS = readdirSync(fileURLToPath(new URL('../../../.github/workflows/', import.meta.url))).filter((f) => /\.ya?ml$/.test(f));

  it('starts only on workflow_dispatch or a push of its own file to the working branch', () => {
    expect(onBlock(YML)).toBe(
      ['  workflow_dispatch:', '  push:', '    branches:', '      - claude/tower-war-game-plan-weqwpb', '    paths:', `      - '.github/workflows/${FILE}'`, ''].join('\n'),
    );
  });

  it('is the only workflow that sets QA35_DUMP_SELFTEST, on one step; no workflow arms QA35_DEBUGGER or names its path', () => {
    expect(WORKFLOWS).toContain(FILE);
    for (const f of WORKFLOWS) {
      const text = readWorkflow(f);
      expect(text, f).not.toMatch(/QA35_DEBUGGER\s*[=:]/);
      if (f === FILE) continue;
      expect(text, `${f} sets a QA35_* switch`).not.toMatch(/QA35_(DUMP_SELFTEST|DEBUGGER)/);
      expect(text, `${f} names the self-test workflow`).not.toContain(FILE);
      expect(text, `${f} runs the self-test spec`).not.toContain('stallDump.spec');
    }
    expect(runBlocks(YML).filter((b) => b.run.includes('QA35_DUMP_SELFTEST'))).toHaveLength(1);
    expect(CODE).not.toMatch(/\n\s*QA35_\w+:/); // never as a job / step env, which would reach every step
  });

  it('needs no secret, holds a read-only token and uploads nothing', () => {
    expect(YML).not.toMatch(/\bsecrets\.|GITHUB_TOKEN|github\.token/);
    expect(CODE).toContain('\npermissions:\n  contents: read\n');
    expect(CODE).not.toMatch(/upload-artifact|continue-on-error|pull_request|schedule/);
    expect([...CODE.matchAll(/\n {6}- uses: (\S+)/g)].map((m) => m[1])).toEqual(['actions/checkout@v4', 'actions/setup-node@v4']);
  });

  it('runs one job in the Playwright image of exactly the pinned version, by the container rules of the shards (QA-53)', () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect([...CODE.matchAll(/\n {2}([a-z][\w-]*):\n {4}name: (.*)\n/g)].map((m) => [m[1], m[2]])).toEqual([['selftest', 'qa35 stall-dump self-test (chromium-1134)']]);
    expect(CODE).toContain(`\n    runs-on: ubuntu-latest\n    container:\n      image: mcr.microsoft.com/playwright:v${VERSION}-jammy\n`);
    // every Playwright image named anywhere in the file (comments included) carries the pinned version
    const images = [...YML.matchAll(/mcr\.microsoft\.com\/playwright:(\S+)/g)].map((m) => m[1]!.replace(/[`,.;)]+$/, ''));
    expect(images.length).toBeGreaterThan(0);
    for (const tag of images) expect(tag).toBe(`v${VERSION}-jammy`);
    // the same image line as the shards of tower-clash-ci.yml
    expect(readWorkflow('tower-clash-ci.yml')).toContain(`      image: mcr.microsoft.com/playwright:v${VERSION}-jammy\n`);
    expect(CODE).not.toMatch(BROWSER_INSTALL);
    expect(CODE).not.toMatch(/PLAYWRIGHT_BROWSERS_PATH|PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD|\n {6}options:/);
    expect(CODE).toContain('\n    defaults:\n      run:\n        shell: bash\n        working-directory: tower-clash\n');
    expect(CODE).toContain('      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n          cache: npm\n          cache-dependency-path: tower-clash/package-lock.json\n');
    expect(CODE).toContain(
      ['        run: |', '          if command -v git > /dev/null; then', '            git config --global --add safe.directory "$GITHUB_WORKSPACE"', '          else'].join('\n'),
    );
    const jobTimeout = Number(/\n {4}timeout-minutes: (\d+)\n/.exec(CODE)?.[1]);
    const stepTimeout = Number(/\n {8}timeout-minutes: (\d+)\n/.exec(CODE)?.[1]);
    expect(stepTimeout).toBeGreaterThan(0);
    expect(stepTimeout).toBeLessThan(jobTimeout);
  });

  it('installs, builds, runs the self-tests three times each with the config tracing, then always prints the [qa35-r2] lines', () => {
    const runs = runBlocks(YML);
    const selftest =
      'QA35_DUMP_SELFTEST=1 npx playwright test e2e/stallDump.spec.ts e2e/stallDumpNoTrace.spec.ts --project=chromium --reporter=line --repeat-each 3 2>&1 | tee "$RUNNER_TEMP/qa35-selftest.log"';
    // REV-0u: every self-test spec is on the command (a third one must be added here and to the counts below)
    for (const f of SELFTEST_SPECS) expect(selftest).toContain(` e2e/${f} `);
    const at = ['npm ci', 'npm run build', selftest].map((cmd) => runs.findIndex((b) => b.run.trim() === cmd));
    expect(at.every((i) => i >= 0), JSON.stringify(at)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // QA-35-R3: without tracing the every-frame case reads `recovered` on 1243; the shards trace, so does this run
    expect(CODE).not.toContain('--trace');
    // the tee'd pipe must not swallow Playwright's exit code: `shell: bash` is `bash -eo pipefail` (no step sets a shell)
    expect(CODE.split('\n').filter((l) => /^\s*shell:/.test(l))).toEqual(['        shell: bash']);
    const summary = stepText(YML, 'QA-35-R2 summary (the lines to read)');
    expect(summary).toContain('\n        if: always()\n');
    expect(runs.at(-1)!.step).toBe('QA-35-R2 summary (the lines to read)');
    expect(runs.at(-1)!.run).toContain(`grep -F '[qa35-r2]' "$log"`);
    expect(runs.at(-1)!.run).toContain('raw="$RUNNER_TEMP/qa35-selftest.log"');
    // the spec prints that line before a test's assertions, once per test
    // (the line itself is printed by r2Line in e2e/helpers/stallSelftest.ts since QA-35-R3, shared with stallDumpNoTrace.spec.ts,
    // which this workflow's command runs too since REV-0u: 7 + 1 cases, 24 lines)
    const spec = readFileSync(new URL('stallDump.spec.ts', E2E_DIR), 'utf8');
    expect(readFileSync(new URL('helpers/stallSelftest.ts', E2E_DIR), 'utf8')).toContain('`[qa35-r2] ${browser?.browserType().name()');
    expect(spec).toMatch(/import \{[^}]*\br2Line\b[^}]*\} from '\.\/helpers\/stallSelftest';/);
    const logs = [...spec.matchAll(/\n( +)console\.log\(`\[selftest\] [^\n]*\n\1r2Line\(page, '([a-z0-9-]+)', dump, tookMs\);\n/g)].map((m) => m[2]);
    expect(logs).toEqual(['alive', 'one-off-armed', 'one-off-unarmed', 'game-frame-armed', 'game-frame-unarmed', 'every-frame-unarmed', 'blocked-sync-xhr']);
    expect([...spec.matchAll(/\n {4}test\(/g)]).toHaveLength(logs.length);
    const untraced = readFileSync(new URL('stallDumpNoTrace.spec.ts', E2E_DIR), 'utf8');
    expect(untraced).toMatch(/import \{[^}]*\br2Line\b[^}]*\} from '\.\/helpers\/stallSelftest';/);
    const untracedLogs = [...untraced.matchAll(/\n( +)console\.log\(`\[selftest\] [^\n]*\n\1r2Line\(page, '([a-z0-9-]+)', dump, tookMs\);\n/g)].map((m) => m[2]);
    expect(untracedLogs).toEqual(['every-frame-unarmed-notrace']);
    expect([...untraced.matchAll(/\n {4}test\(/g)]).toHaveLength(untracedLogs.length);
    // the counts the summary step and the header promise: cases x `--repeat-each 3`
    const cases = logs.length + untracedLogs.length;
    expect(cases).toBe(8);
    expect(runs.at(-1)!.run).toContain(`one per test run (expected ${cases * 3})`);
    expect(runs.at(-1)!.run).toContain(`lines per case (expected 3 each, ${cases} cases)`);
    expect(runs.at(-1)!.run).toContain(`[qa35-r2] lines (expected ${cases * 3});`);
    expect(YML).toContain(`(${cases} cases x 3 repeats = ${cases * 3} lines`);
    expect(YML).not.toMatch(/\b21\b|\b7 (cases|tests)\b/);
    // the summary's per-case grep must match every label
    for (const label of [...logs, ...untracedLogs]) expect(label).toMatch(/^[a-z0-9-]+$/);
    // a push of this file is what starts the run: the request line is there, dated
    expect(YML).toMatch(/\n# requested: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ \(/);
  });

  it('is outside the CI group: tower-clash-ci.yml does not start on its path and ciStatus.mjs requires none of its jobs', () => {
    expect(onBlock(readWorkflow('tower-clash-ci.yml'))).not.toContain('qa35');
    const help = spawnSync(process.execPath, [new URL('../../scripts/ciStatus.mjs', import.meta.url).pathname, '--help'], { encoding: 'utf8' });
    expect(help.status).toBe(0);
    expect(/Required together:\n([\s\S]*)$/.exec(help.stdout)?.[1]).not.toMatch(/qa35/i);
  });
});

describe('lint covers the e2e specs and runs in CI (QA-37)', () => {
  const PKG = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
  const ESLINT_CONFIG = readFileSync(new URL('../../eslint.config.js', import.meta.url), 'utf8');

  it('the lint script lints src/, tests/, scripts/ and e2e/ (and the root config files)', () => {
    const args = (PKG.scripts.lint ?? '').split(/\s+/);
    expect(args[0]).toBe('eslint');
    for (const dir of ['src', 'tests', 'scripts', 'e2e']) expect(args, dir).toContain(dir);
    for (const f of ['playwright.config.ts', 'vite.config.ts', 'vitest.config.ts', 'capacitor.config.ts']) expect(args, f).toContain(f);
  });

  it('eslint.config.js ignores none of the linted folders', () => {
    const ignores = /ignores:\s*\[([^\]]*)\]/.exec(ESLINT_CONFIG)?.[1] ?? '';
    expect(ignores).not.toBe('');
    for (const dir of ['src', 'tests', 'scripts', 'e2e']) expect(ignores, dir).not.toMatch(new RegExp(`['"]${dir}\\b`));
  });

  it('`npm run check` runs lint, and the CI verify job runs `npm run check`', () => {
    expect(PKG.scripts.check).toMatch(/(?:^|&& )npm run lint(?: &&|$)/);
    const runs = runBlocks(readWorkflow('tower-clash-ci.yml')).map((b) => b.run.trim());
    expect(runs).toContain('npm run check');
  });
});
