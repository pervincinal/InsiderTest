import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/*
 * AUD-Q8: the relative perf gate. e2e/perf.spec.ts divides each frame sample's main-thread work by the
 * worker's calibration (`norm`) and compares it with the committed baseline e2e/perf.baseline.json for
 * the kind of host (`ci` on CI, `container` elsewhere): fail over ×1.35, warn over ×1.2, the absolute
 * 50 ms ceiling kept beside it. `npm run perf:baseline` (scripts/perfBaseline.mjs) rewrites one host's
 * entry with the median of N runs, the head sha and the date. These tests run the script on fake `[perf]`
 * logs (`--from-log`, no browser), pin the spec's gate and check the committed file's shape.
 */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = join(ROOT, 'scripts/perfBaseline.mjs');
const SPEC = readFileSync(join(ROOT, 'e2e/perf.spec.ts'), 'utf8');
const GATE = readFileSync(join(ROOT, 'e2e/tools/perfGate.ts'), 'utf8');
const BASELINE = JSON.parse(readFileSync(join(ROOT, 'e2e/perf.baseline.json'), 'utf8')) as {
  about: string;
  hosts: Record<string, { sha: string; date: string; source: string; runs: number; calibMs: number; scenes: Record<string, { workMs: number; norm: number; samples: number[] }> }>;
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'perf-baseline-test-'));
  dirs.push(d);
  return d;
}
function run(args: string[], env: Record<string, string | undefined> = {}): { status: number | null; out: string } {
  const base: Record<string, string | undefined> = { ...process.env, CI: '' };
  delete base.PERF_SELFTEST_TITLE_EXTRA_MS;
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...base, ...env } as NodeJS.ProcessEnv });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/** `[perf]` lines as perf.spec.ts prints them (shortened between the parts the script reads). */
const LOG = [
  'noise before',
  '[perf] level 50 seed 1 x5 autoplay: main-thread work 14.3 ms / frame (script 2.0, …) over 300 frames in 8000 ms — …; host calib 11.5 ms / frame (median of 11.4 / 11.5 / 11.6) over 99 frames, ref 20 → ratio 0.58, factor 1.00 (CI: forced to 1), ceiling 2.5',
  '[perf] level 40 ground build at 4x CPU: camera 100 ms; host calib 11.5 ms / frame over 99 frames',
  '[perf] title idle: main-thread work 17.6 ms / frame (script 2.0, …); screen after: title; host calib 11.5 ms / frame over 99 frames, ref 20',
  '[perf] shop (screen "shop"): main-thread work 15.5 ms / frame (…); screen after: shop; host calib 11.5 ms / frame over 99 frames, ref 20',
].join('\n');

describe('scripts/perfBaseline.mjs (AUD-Q8)', () => {
  it('--from-log writes the host entry: per scene work, norm = work / calib, the calibration, sha, date, source', () => {
    const d = tmp();
    writeFileSync(join(d, 'ci.log'), LOG);
    const file = join(d, 'baseline.json');
    const r = run(['--host', 'ci', '--from-log', join(d, 'ci.log'), '--baseline', file, '--sha', 'b59785a', '--date', '2026-10-29', '--source', 'CI run 106']);
    expect(r.status, r.out).toBe(0);
    const out = JSON.parse(readFileSync(file, 'utf8'));
    expect(Object.keys(out.hosts)).toEqual(['ci']);
    const ci = out.hosts.ci;
    expect(ci).toMatchObject({ sha: 'b59785a', date: '2026-10-29', source: 'CI run 106', runs: 1, calibMs: 11.5 });
    expect(Object.keys(ci.scenes).sort()).toEqual(['level50', 'shop', 'title']);
    expect(ci.scenes.level50).toEqual({ workMs: 14.3, norm: 1.2435, samples: [1.2435] });
    expect(ci.scenes.title.norm).toBeCloseTo(17.6 / 11.5, 4);
    expect(ci.scenes.shop.norm).toBeCloseTo(15.5 / 11.5, 4);
    expect(r.out).toMatch(/perfBaseline: ci @ b59785a 2026-10-29, calib 11\.5 ms \| level50 1\.244 \| title 1\.530 \| shop 1\.348/);
  });

  it('replaces only its host and prints the change against the previous numbers', () => {
    const d = tmp();
    const file = join(d, 'baseline.json');
    writeFileSync(file, JSON.stringify({ about: 'keep me', hosts: { container: { sha: 'aaa', date: '2026-10-30', source: 'x', runs: 5, calibMs: 22, scenes: { level50: { workMs: 25, norm: 1.1 } } }, ci: { sha: 'old', scenes: { title: { norm: 1.0 } } } } }));
    writeFileSync(join(d, 'ci.log'), LOG);
    const r = run(['--host', 'ci', '--from-log', join(d, 'ci.log'), '--baseline', file, '--sha', 'new']);
    expect(r.status, r.out).toBe(0);
    const out = JSON.parse(readFileSync(file, 'utf8'));
    expect(out.about).toBe('keep me');
    expect(out.hosts.container.sha).toBe('aaa');
    expect(out.hosts.ci.sha).toBe('new');
    expect(r.out).toMatch(/title 1\.530 \(was 1\.000, ×1\.53\)/);
    expect(out.hosts.ci.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('--from-log also reads the one-line [perf-table] (CI prints it as a ::notice check-run annotation)', () => {
    const d = tmp();
    const table = '::notice title=perf table (AUD-Q8)::[perf-table] ci baseline (b59785a), calib 12.0 ms | level50 15.0 ms → 1.250 / 1.244 ×1.01 ok | title 18.0 ms → 1.500 / 1.530 ×0.98 ok | shop 16.2 ms → 1.350 / 1.348 ×1.00 ok';
    writeFileSync(join(d, 'notice.txt'), `${table}\n`);
    const file = join(d, 'baseline.json');
    const r = run(['--host', 'ci', '--from-log', join(d, 'notice.txt'), '--baseline', file, '--sha', 'c0ffee1']);
    expect(r.status, r.out).toBe(0);
    const ci = JSON.parse(readFileSync(file, 'utf8')).hosts.ci;
    expect(ci.calibMs).toBe(12);
    expect(ci.scenes).toEqual({ level50: { workMs: 15, norm: 1.25, samples: [1.25] }, title: { workMs: 18, norm: 1.5, samples: [1.5] }, shop: { workMs: 16.2, norm: 1.35, samples: [1.35] } });
  });

  it('--dry-run writes nothing', () => {
    const d = tmp();
    writeFileSync(join(d, 'ci.log'), LOG);
    const file = join(d, 'baseline.json');
    writeFileSync(file, '{"hosts":{}}');
    const r = run(['--host', 'ci', '--from-log', join(d, 'ci.log'), '--baseline', file, '--dry-run']);
    expect(r.status, r.out).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('{"hosts":{}}');
  });

  it('refuses: a log without a scene (1), the ci entry measured off CI (2), a bad --runs / --date / --host (2), no build (2)', () => {
    const d = tmp();
    writeFileSync(join(d, 'short.log'), LOG.split('\n').filter((l) => !l.includes('shop')).join('\n'));
    const file = join(d, 'baseline.json');
    const short = run(['--host', 'ci', '--from-log', join(d, 'short.log'), '--baseline', file]);
    expect(short.status).toBe(1);
    expect(short.out).toContain('no sample for "shop"');
    expect(run(['--host', 'ci', '--baseline', file]).status).toBe(2);
    expect(run(['--runs', '0', '--baseline', file]).status).toBe(2);
    expect(run(['--date', '31.10.2026', '--from-log', join(d, 'short.log'), '--baseline', file]).status).toBe(2);
    expect(run(['--host', 'Bad Host', '--baseline', file]).status).toBe(2);
    const nobuild = run(['--dist', join(d, 'nothing-here'), '--baseline', file]);
    expect(nobuild.status).toBe(2);
    expect(nobuild.out).toContain('build first');
  });

  /*
   * REV-0v (2026-12-16): with PERF_SELFTEST_TITLE_EXTRA_MS set, the title reading (synthetic busy work included) was
   * pushed as a `perf-sample` annotation and printed as `[perf] title idle: …`, both of which this script reads — a
   * baseline measured with the knob set would have taken a ≈ 1.5–2× title as the norm. The script now refuses to
   * run with the knob set, and the spec heads a self-check reading SELFTEST (line, gate row) and records it as
   * `perf-selftest`, so neither the log parser nor the report reader can take it.
   */
  it('refuses to run while the title self-check knob is set, in every mode (REV-0v)', () => {
    const d = tmp();
    writeFileSync(join(d, 'ci.log'), LOG);
    const file = join(d, 'baseline.json');
    for (const v of ['5', '2.5', '0']) {
      const fromLog = run(['--host', 'ci', '--from-log', join(d, 'ci.log'), '--baseline', file], { PERF_SELFTEST_TITLE_EXTRA_MS: v });
      expect(fromLog.status, fromLog.out).toBe(2);
      expect(fromLog.out).toContain('PERF_SELFTEST_TITLE_EXTRA_MS is set');
      // the measuring mode stops before it looks for a build or starts Playwright
      const measure = run(['--dist', join(d, 'nothing-here'), '--baseline', file], { PERF_SELFTEST_TITLE_EXTRA_MS: v });
      expect(measure.status, measure.out).toBe(2);
      expect(measure.out).toContain('PERF_SELFTEST_TITLE_EXTRA_MS is set');
      expect(measure.out).not.toContain('build first');
    }
    expect(() => readFileSync(file, 'utf8')).toThrow();
    // unset or empty: the same log is written as usual
    expect(run(['--host', 'ci', '--from-log', join(d, 'ci.log'), '--baseline', file], { PERF_SELFTEST_TITLE_EXTRA_MS: '' }).status).toBe(0);
  });

  it('never reads a self-check reading as a title sample: neither its [perf] line nor its [perf-table] cell (REV-0v)', () => {
    const d = tmp();
    // the lines the spec prints for a self-check run (shortened as LOG is): the first reading, the re-measure, the table
    const selftest = [
      LOG.split('\n').filter((l) => !l.includes('title idle')).join('\n'),
      '[perf] SELFTEST +5 ms busy work per frame (PERF_SELFTEST_TITLE_EXTRA_MS) — title idle: main-thread work 9.6 ms / frame (script 5.2, …); screen after: title; host calib 11.5 ms / frame over 99 frames, ref 20',
      '[perf] again: SELFTEST +5 ms busy work per frame (PERF_SELFTEST_TITLE_EXTRA_MS) — title idle: main-thread work 9.7 ms / frame (…); host calib 11.6 ms / frame over 99 frames, ref 20',
      '[perf-table] container baseline (30e84b1), calib 11.5 ms | level50 14.3 ms → 1.243 / 1.261 ×0.99 ok | SELFTEST +5 ms busy work per frame (PERF_SELFTEST_TITLE_EXTRA_MS) title 9.6 ms → 0.835 / 0.283 ×2.95 FAIL | shop 15.5 ms → 1.348 / 1.104 ×1.22 WARN',
    ].join('\n');
    writeFileSync(join(d, 'selftest.log'), selftest);
    const file = join(d, 'baseline.json');
    const r = run(['--host', 'ci', '--from-log', join(d, 'selftest.log'), '--baseline', file]);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain('no sample for "title"');
    // the same log with an ordinary title line is a full entry, and its title is that line's
    writeFileSync(join(d, 'mixed.log'), `${selftest}\n${LOG.split('\n').find((l) => l.includes('title idle'))!}`);
    const ok = run(['--host', 'ci', '--from-log', join(d, 'mixed.log'), '--baseline', file]);
    expect(ok.status, ok.out).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8')).hosts.ci.scenes.title.workMs).toBe(17.6);
  });

  it('is `npm run perf:baseline`', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['perf:baseline']).toBe('node scripts/perfBaseline.mjs');
  });
});

describe('e2e/perf.spec.ts relative gate (AUD-Q8)', () => {
  it('fails over ×1.35 and warns over ×1.2 of the baseline norm, per kind of host, next to the absolute 50 ms', () => {
    // REV-0v: the thresholds and the rule live in e2e/tools/perfGate.ts (unit-tested in tests/scripts/perfGate.test.ts)
    expect(GATE).toMatch(/\nexport const REGRESSION_FAIL_RATIO = 1\.35;/);
    expect(GATE).toMatch(/\nexport const REGRESSION_WARN_RATIO = 1\.2;/);
    expect(SPEC).toContain("from './tools/perfGate';");
    expect(SPEC).not.toMatch(/\nconst REGRESSION_\w+ =|function regressionVerdict/);
    expect(SPEC).toMatch(/\nconst FRAME_WORK_BUDGET_MS = 50;/);
    expect(SPEC).toContain("const BASELINE_HOST = process.env.PERF_BASELINE_HOST || (process.env.CI ? 'ci' : 'container');");
    expect(SPEC).toContain("new URL('./perf.baseline.json', import.meta.url)");
    // QA-58: under ×1 / 1.35 the baseline is stale (a ×1.35 regression would pass): LOW, a warning, never a failure
    expect(GATE).toMatch(/\nexport const BASELINE_STALE_RATIO = 1 \/ REGRESSION_FAIL_RATIO;/);
    expect(GATE).toMatch(/export function regressionVerdict\(ratio: number\): Verdict \{\s*return ratio > REGRESSION_FAIL_RATIO \? 'FAIL' : ratio > REGRESSION_WARN_RATIO \? 'WARN' : ratio < BASELINE_STALE_RATIO \? 'LOW' : 'ok';\s*\}/);
    expect(SPEC).toContain('const norm = f.work / h.calibMs;');
    expect(SPEC).toContain('expect(ratio, `AUD-Q8 relative gate — ${line}`).toBeLessThanOrEqual(REGRESSION_FAIL_RATIO);');
    // every frame sample: the absolute gate, then the relative one, on the scene names the baseline uses
    expect(
      [...SPEC.matchAll(/expectFrameWork\(f, MIN_FRAMES\.(?:play|screen), summary, host\);\n(?:\s*\/\/[^\n]*\n)?\s*await expectNoRegression\((`level\$\{HIGHEST\}`|'title'|'shop'), f, host(, sampleScreenAgain\(page, )?/g)].map((m) => `${m[1]}${m[2] ? ' again' : ''}`),
    ).toEqual(['`level${HIGHEST}`', "'title' again", "'shop' again"]);
    // the sample annotation the script reads is pushed before the gate can fail
    const sampleAt = SPEC.indexOf("type: selftest ? 'perf-selftest' : 'perf-sample'");
    expect(sampleAt).toBeGreaterThan(0);
    expect(sampleAt).toBeLessThan(SPEC.indexOf('expect(ratio, `AUD-Q8 relative gate'));
    // the one-line table, and on GitHub Actions the table / a WARN or FAIL as check-run annotations
    expect(SPEC).toContain('const table = `[perf-table] ${BASELINE_HOST} baseline');
    expect(SPEC).toContain('if (process.env.GITHUB_ACTIONS) console.log(`::notice title=perf table (AUD-Q8)::${table}`);');
    expect(SPEC).toContain("if (verdict !== 'ok' && process.env.GITHUB_ACTIONS) console.log(`::warning title=perf ${verdict} (AUD-Q8)::${line}`);");
    // the calibration is a median of 1 s windows
    expect(SPEC).toMatch(/\nconst CALIBRATION_WINDOWS = 5;/);
    expect(SPEC).toContain('const calibMs = median(windows.map((w) => w.work));');
  });

  /*
   * QA-58 (2026-12-13): c87's title read ×1.39 on one unlucky calibration (12.6 ms), and a lone run read a
   * synthetic 2× title (+5 ms busy work per frame) as ×1.28 at calib 28.8 ms: one reading's norm carries the
   * calibration's noise both ways. A title / shop reading over the warn line is measured again — a fresh,
   * uncached calibration on a page of its own and a fresh sample of the same screen — and the gate takes the
   * geometric mean; the first reading alone stays the `perf-sample` the baseline script reads.
   */
  it('re-measures a title / shop reading over the warn line with a fresh calibration and gates the geometric mean (QA-58)', () => {
    expect(SPEC).toMatch(/if \(again && wantsSecondReading\(first\)\) \{/);
    expect(SPEC).toContain('const { ratio, verdict, rule } = gateDecision(first, second);');
    expect(GATE).toContain('const mean = Math.sqrt(first * second);');
    // the second calibration is not the worker's cached one, and runs on its own page
    expect(SPEC).toMatch(/async function calibrateAgain\(page: Page\): Promise<HostCalibration> \{\s*const own = await page\.context\(\)\.newPage\(\);\s*try \{\s*return await measureCalibration\(own\);/);
    // the perf-sample annotation is the first reading's (pushed before any re-measure), and the second [perf] line is not a baseline sample
    expect(SPEC.indexOf("type: selftest ? 'perf-selftest' : 'perf-sample'")).toBeLessThan(SPEC.indexOf('const r2 = await again();'));
    expect(SPEC).toContain('describeSample(`again: ${label}`, f, h)');
  });

  /*
   * REV-0v (2026-12-16): the second calibration ran on a new page while the sampled screen kept drawing (and, in the
   * self-check, kept its busy loop), where the first one runs before any game page is up. Measured on the container
   * (2 workers, 38 pairs): the second page read 1–4.5 % slower beside a live title than beside an about:blank one.
   * Calibrating on the sampled page itself without a real navigation is worse: setContent keeps the window, so the
   * old document's rAF loops run on (a calibration after the self-check's title read ×1.16–1.54).
   */
  it('takes the second calibration with the sampled screen gone (about:blank), then boots the screen again for the second sample (REV-0v)', () => {
    expect(SPEC).toMatch(
      /function sampleScreenAgain\(page: Page, label: string, open: OpenScreen\): Remeasure \{\s*return async \(\) => \{\s*await page\.goto\('about:blank'\);\s*const h = await calibrateAgain\(page\);\s*const \{ screen, pageErrors \} = await open\(\);\s*const f = await sampleFrames\(page, SCREEN_SAMPLE_MS, MIN_FRAMES\.screen, \{ stayOn: screen \}\);/,
    );
    // the title is re-opened exactly as the first time (self-check included), the shop from a fresh title
    expect(SPEC).toContain("await expectNoRegression('title', f, host, sampleScreenAgain(page, label, () => openTitle(page)), SELFTEST_TAG);");
    expect(SPEC).toMatch(/const \{ pageErrors \} = await openTitle\(page\);\s*const f = await sampleFrames\(page, SCREEN_SAMPLE_MS, MIN_FRAMES\.screen, \{ stayOn: 'title' \}\);/);
    expect(SPEC).toMatch(/sampleScreenAgain\(page, `shop \(screen "\$\{shopScreen\}"\)`, async \(\) => \{\s*const again = await gotoTitle\(page\);\s*return \{ screen: await openShopFromTitle\(page\), pageErrors: again \};/);
  });

  it('a self-check reading is headed SELFTEST and is never a perf-sample (REV-0v)', () => {
    expect(SPEC).toContain("const label = SELFTEST_TAG ? `${SELFTEST_TAG} — title idle` : 'title idle';");
    expect(SPEC).toContain('const label = selftest ? `${selftest} ${scene}` : scene;');
    expect(SPEC).toContain('gateRows.push({ scene: label,');
    // what the script makes of those lines: 'never reads a self-check reading as a title sample' above
  });
});

describe('e2e/perf.baseline.json (AUD-Q8)', () => {
  it('holds this container\'s and CI\'s numbers for the three scenes, each with its sha and date', () => {
    expect(Object.keys(BASELINE.hosts).sort()).toEqual(['ci', 'container']);
    for (const [name, host] of Object.entries(BASELINE.hosts)) {
      expect(host.sha, name).toMatch(/^[0-9a-f]{7,}$/);
      expect(host.date, name).toMatch(/^2026-\d{2}-\d{2}$/);
      expect(host.calibMs, name).toBeGreaterThan(0);
      expect(Object.keys(host.scenes).sort(), name).toEqual(['level50', 'shop', 'title']);
      for (const [scene, s] of Object.entries(host.scenes)) {
        expect(s.norm, `${name} ${scene}`).toBeCloseTo(s.workMs / host.calibMs, 1);
        expect(s.norm, `${name} ${scene}`).toBeGreaterThan(0.1); // AUD-Q11: the layered idle title reads ≈ 0.24 on the container
        expect(s.norm, `${name} ${scene}`).toBeLessThan(3);
      }
    }
  });

  it('the ci entry is CI run 47476919403 (QA-58: 878a976, calib 19.1, level 50 22.9, title 4.2, shop 22.3 ms) until a CI log re-measures it', () => {
    const ci = BASELINE.hosts.ci!;
    if (ci.sha !== '878a976') return; // re-measured from a CI log since: the shape test above and the QA-58 pins below still hold
    expect(ci.calibMs).toBe(19.1);
    expect(ci.scenes.level50!.workMs).toBe(22.9);
    expect(ci.scenes.title!.workMs).toBe(4.2);
    expect(ci.scenes.shop!.workMs).toBe(22.3);
  });

  /*
   * QA-58 (2026-12-13): the ci entry was CI run 106 (2026-10-29), measured before AUD-Q11's layered idle title:
   * title norm 1.530 — more than level 50's 1.244 — while every CI run since read the title at 0.19–0.24, ×0.13 of
   * it, so CI's title gate would have passed a 7× regression. Since AUD-Q11 an idle title frame costs about a fifth
   * of a level-50 frame on every host (container 0.22–0.29 vs 1.2–1.3, CI 0.19–0.24 vs 1.05–1.25): an entry whose
   * title is not well under half its level 50 predates the title the game ships.
   */
  it('every host entry measures the title the game ships: the idle title well under half of level 50 (QA-58)', () => {
    for (const [name, host] of Object.entries(BASELINE.hosts)) {
      expect(host.scenes.title!.norm, `${name}: title vs level 50 — re-measure the entry (npm run perf:baseline)`).toBeLessThan(host.scenes.level50!.norm / 2);
    }
  });

  it('the title detection self-check (PERF_SELFTEST_TITLE_EXTRA_MS) is never set by CI or an npm script (QA-58)', () => {
    expect(SPEC).toContain('const SELFTEST_TITLE_EXTRA_MS = Number(process.env.PERF_SELFTEST_TITLE_EXTRA_MS || 0);');
    // the synthetic work is only installed when the knob is set, and the [perf] line then says so
    expect(SPEC).toMatch(/if \(SELFTEST_TITLE_EXTRA_MS > 0\) \{\s*await page\.evaluate\(/);
    expect(SPEC).toContain('SELFTEST +${SELFTEST_TITLE_EXTRA_MS} ms busy work per frame');
    const pkg = readFileSync(join(ROOT, 'package.json'), 'utf8');
    expect(pkg).not.toContain('PERF_SELFTEST');
    const wf = join(ROOT, '../.github/workflows');
    for (const f of readdirSync(wf)) expect(readFileSync(join(wf, f), 'utf8'), f).not.toContain('PERF_SELFTEST');
  });

  it('the level scene is the highest authored level, the one the spec samples', () => {
    const dir = join(ROOT, 'src/levels');
    const ids = readdirSync(dir)
      .filter((f) => /^\d{3}-.*\.json$/.test(f))
      .map((f) => (JSON.parse(readFileSync(join(dir, f), 'utf8')) as { id: number }).id);
    const scene = `level${Math.max(...ids)}`;
    for (const [name, host] of Object.entries(BASELINE.hosts)) expect(Object.keys(host.scenes), `${name}: re-measure with npm run perf:baseline when the highest level changes`).toContain(scene);
  });
});
