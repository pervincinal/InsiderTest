import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error — plain ESM script without types
import { parseRequest } from '../../scripts/releaseRequest.mjs';

/*
 * REV-141…146 (20th code review, 2026-12-06): the release scripts behind MOBILE.md §4.2.
 *   REV-141 stripSourcemaps / buildNative empty the maps folder (and vite the build folder) first:
 *           `--maps .` deleted tower-clash/, `--maps dist` the build — such folders are refused (exit 2).
 *   REV-143 buildNative ran vite through a shell: `$`, backticks in --outDir expanded.
 *   REV-144 a flag without a value became a folder named `undefined`.
 *   REV-145 syncVersion replaced only the first Android versionCode / versionName.
 *   REV-146 releaseRequest accepted requested=2026-02-31T10:00Z.
 * Every CLI run here uses COPIES of the scripts inside a temporary fake project (its own
 * package.json, dist/, fake vite), so the scripts' project root is the temp folder and even a
 * regression can only delete inside it. Paths handed to the CLIs never leave that folder (a fake
 * HOME stands in for the home folder); `/` and the real home are only checked through the pure
 * unsafe*Dir functions, which delete nothing.
 */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPTS = join(ROOT, 'scripts');

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

interface Fake {
  /** the temp folder holding everything (parent of proj) */
  box: string;
  /** the fake project root (proj/scripts/*.mjs copied from the repo) */
  proj: string;
  /** a fake home folder, passed as HOME */
  home: string;
  /** where the fake vite logs its argv */
  log: string;
}

/**
 * A scratch project: copies of the release scripts, a built dist/ with one map, src/ with a file,
 * a fake vite (node_modules/vite) that logs its argv + VITE_DEBUG_SURFACE and writes a tiny build.
 */
function fakeProject(): Fake {
  const box = mkdtempSync(join(tmpdir(), 'rev141-'));
  tmpDirs.push(box);
  const proj = join(box, 'proj');
  const home = join(box, 'home');
  const log = join(box, 'vite-argv.json');
  for (const f of ['stripSourcemaps.mjs', 'buildNative.mjs', 'syncVersion.mjs']) {
    mkdirSync(join(proj, 'scripts'), { recursive: true });
    copyFileSync(join(SCRIPTS, f), join(proj, 'scripts', f));
  }
  write(join(proj, 'package.json'), '{"name":"fake","version":"1.0.0","config":{"buildNumber":27}}');
  write(join(proj, 'KEEP'), 'project file');
  write(join(proj, 'src/main.ts'), 'export {};\n');
  write(join(proj, 'dist/index.html'), '<script src="./assets/index-a.js"></script>');
  write(join(proj, 'dist/assets/index-a.js'), 'console.log(1);\n');
  write(join(proj, 'dist/assets/index-a.js.map'), '{"version":3}');
  write(join(home, 'notes.txt'), 'home file');
  const vite = join(proj, 'node_modules/vite');
  write(join(vite, 'package.json'), '{"name":"vite","bin":{"vite":"bin/vite.js"}}');
  write(
    join(vite, 'bin/vite.js'),
    [
      '#!/usr/bin/env node',
      "const fs = require('node:fs'); const path = require('node:path');",
      'const args = process.argv.slice(2);',
      'fs.writeFileSync(process.env.FAKE_VITE_LOG, JSON.stringify({ args, debug: process.env.VITE_DEBUG_SURFACE }));',
      "const out = args[args.indexOf('--outDir') + 1];",
      "fs.mkdirSync(path.join(out, 'assets'), { recursive: true });",
      "fs.writeFileSync(path.join(out, 'index.html'), '<script src=\"./assets/index-b.js\"></script>');",
      "fs.writeFileSync(path.join(out, 'assets/index-b.js'), 'console.log(2);\\n');",
      "fs.writeFileSync(path.join(out, 'assets/index-b.js.map'), '{\"version\":3}');",
      '',
    ].join('\n'),
  );
  // the version before REV-143 ran `npx vite`, which finds node_modules/.bin/vite
  if (process.platform !== 'win32') {
    chmodSync(join(vite, 'bin/vite.js'), 0o755);
    mkdirSync(join(proj, 'node_modules/.bin'), { recursive: true });
    symlinkSync('../vite/bin/vite.js', join(proj, 'node_modules/.bin/vite'));
  }
  return { box, proj, home, log };
}

function run(fake: Fake, script: string, args: string[], extraEnv: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [join(fake.proj, 'scripts', script), ...args], {
    cwd: fake.proj,
    encoding: 'utf8',
    env: { ...process.env, HOME: fake.home, USERPROFILE: fake.home, FAKE_VITE_LOG: fake.log, npm_config_offline: 'true', ...extraEnv },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** The project, its build and the fake home are all still there. */
function expectIntact(fake: Fake): void {
  expect(readFileSync(join(fake.proj, 'KEEP'), 'utf8')).toBe('project file');
  expect(existsSync(join(fake.proj, 'src/main.ts'))).toBe(true);
  expect(existsSync(join(fake.proj, 'dist/index.html'))).toBe(true);
  expect(readFileSync(join(fake.home, 'notes.txt'), 'utf8')).toBe('home file');
}

describe('REV-141 stripSourcemaps refuses to empty a folder that is not a maps folder', () => {
  it.each([
    ['. (the project)', '.', 'contains the project'],
    ['.. (contains the project)', '..', 'contains the project'],
    ['dist (the build)', 'dist', 'contains the build'],
    ['dist/maps (inside the build)', 'dist/maps', 'inside the build'],
    ['src (a source folder)', 'src', 'not a source-map folder'],
    ['KEEP (a file)', 'KEEP', 'not a folder'],
  ])('--out %s: exit 2, nothing deleted', (_label, out, reason) => {
    const fake = fakeProject();
    const r = run(fake, 'stripSourcemaps.mjs', ['--out', out]);
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain('refusing --out');
    expect(r.stderr).toContain(reason);
    expectIntact(fake);
    expect(existsSync(join(fake.proj, 'dist/assets/index-a.js.map'))).toBe(true);
  });

  it('--out <home> (HOME): exit 2, the home folder is kept', () => {
    const fake = fakeProject();
    const r = run(fake, 'stripSourcemaps.mjs', ['--out', fake.home]);
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain('home folder');
    expectIntact(fake);
  });

  it('the default sourcemaps/ and a new or maps-only folder still work (re-runs empty them)', () => {
    const fake = fakeProject();
    const first = run(fake, 'stripSourcemaps.mjs', []);
    expect(first.status, first.stderr).toBe(0);
    expect(readFileSync(join(fake.proj, 'sourcemaps/assets/index-a.js.map'), 'utf8')).toBe('{"version":3}');
    write(join(fake.proj, 'dist/assets/index-a.js.map'), '{"version":3}');
    write(join(fake.proj, 'sourcemaps/stale.txt'), 'left over'); // the default folder is always ours
    expect(run(fake, 'stripSourcemaps.mjs', []).status).toBe(0);
    expect(existsSync(join(fake.proj, 'sourcemaps/stale.txt'))).toBe(false);

    const maps = join(fake.box, 'maps');
    write(join(maps, 'old/x.js.map'), '{}');
    write(join(fake.proj, 'dist/assets/index-a.js.map'), '{"version":3}');
    const again = run(fake, 'stripSourcemaps.mjs', ['--out', maps]);
    expect(again.status, again.stderr).toBe(0);
    expect(readdirSync(maps, { recursive: true }).map(String).sort()).toEqual(['assets', 'assets/index-a.js.map']);
  });

  it('unsafeMapsDir / unsafeBuildDir refuse /, the real home and the real project (pure check, deletes nothing)', async () => {
    // @ts-expect-error — plain ESM script without types
    const mod = (await import('../../scripts/stripSourcemaps.mjs')) as {
      unsafeMapsDir?: (dist: string, out: string) => string | null;
      unsafeBuildDir?: (outDir: string) => string | null;
    };
    expect(typeof mod.unsafeMapsDir).toBe('function');
    expect(typeof mod.unsafeBuildDir).toBe('function');
    const unsafeMapsDir = mod.unsafeMapsDir as (dist: string, out: string) => string | null;
    const unsafeBuildDir = mod.unsafeBuildDir as (outDir: string) => string | null;
    const dist = join(ROOT, 'dist');
    const fsRoot = parse(ROOT).root;
    expect(unsafeMapsDir(dist, fsRoot)).toContain('root of the file system');
    expect(unsafeMapsDir(dist, homedir())).toMatch(/home folder|contains the project/);
    expect(unsafeMapsDir(dist, ROOT)).toContain('contains the project');
    expect(unsafeMapsDir(dist, join(ROOT, '..'))).toContain('contains the project');
    expect(unsafeMapsDir(dist, dist)).toContain('contains the build');
    expect(unsafeMapsDir(dist, join(ROOT, 'src'))).toContain('not a source-map folder');
    expect(unsafeMapsDir(dist, join(ROOT, 'sourcemaps'))).toBeNull();
    expect(unsafeBuildDir(fsRoot)).toContain('root of the file system');
    expect(unsafeBuildDir(homedir())).toMatch(/home folder|contains the project/);
    expect(unsafeBuildDir(join(ROOT, 'src'))).toContain('holds no index.html');
    expect(unsafeBuildDir(dist)).toBeNull();
  });
});

describe('REV-141 buildNative refuses unsafe --maps / --outDir before building', () => {
  it.each([
    ['--maps .', ['--maps', '.'], 'contains the project'],
    ['--maps dist', ['--maps', 'dist'], 'contains the build'],
    ['--outDir src', ['--outDir', 'src'], 'holds no index.html'],
  ])('%s: exit 2, vite never runs, nothing deleted', (_label, args, reason) => {
    const fake = fakeProject();
    const r = run(fake, 'buildNative.mjs', args);
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain('refusing');
    expect(r.stderr).toContain(reason);
    expect(existsSync(fake.log), 'vite must not run').toBe(false);
    expectIntact(fake);
  });

  it('--outDir <home>: exit 2, vite never runs', () => {
    const fake = fakeProject();
    const r = run(fake, 'buildNative.mjs', ['--outDir', fake.home]);
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain('home folder');
    expect(existsSync(fake.log)).toBe(false);
    expectIntact(fake);
  });
});

describe('REV-143 buildNative runs vite without a shell', () => {
  it('an --outDir with $VAR and a space reaches vite unchanged; the build is stripped and passes', () => {
    const fake = fakeProject();
    const outDir = join(fake.box, 'out $TC_PROBE');
    const maps = join(fake.box, 'maps');
    const r = run(fake, 'buildNative.mjs', ['--outDir', outDir, '--maps', maps], { TC_PROBE: 'EXPANDED' });
    const logged = JSON.parse(readFileSync(fake.log, 'utf8')) as { args: string[]; debug: string };
    expect(logged.args).toEqual(['build', '--outDir', outDir, '--emptyOutDir']);
    expect(logged.debug).toBe('0');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('buildNative: OK');
    expect(readFileSync(join(maps, 'assets/index-b.js.map'), 'utf8')).toBe('{"version":3}');
    expect(readdirSync(outDir, { recursive: true }).map(String).filter((f) => f.endsWith('.map'))).toEqual([]);
    expect(existsSync(join(fake.box, 'out EXPANDED'))).toBe(false);
  });

  it('the script has no shell option and no npx', () => {
    const script = readFileSync(join(SCRIPTS, 'buildNative.mjs'), 'utf8');
    expect(script).not.toMatch(/shell:\s*true/);
    expect(script).not.toMatch(/spawnSync\(\s*['"]npx/);
    expect(script).toContain('spawnSync(process.execPath, [viteBin,');
  });
});

describe('REV-144 a flag without a value is a usage error (exit 2), not a folder named "undefined"', () => {
  it.each([
    ['stripSourcemaps.mjs', ['--out']],
    ['stripSourcemaps.mjs', ['--dist']],
    ['stripSourcemaps.mjs', ['--out', '--dist', 'dist']],
    ['buildNative.mjs', ['--outDir']],
    ['buildNative.mjs', ['--maps']],
    ['buildNative.mjs', ['--outDir', '--maps', 'x']],
  ])('%s %s', (script, args) => {
    const fake = fakeProject();
    const r = run(fake, script, args);
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toMatch(/needs a folder/);
    expect(r.stderr).toContain('Usage:');
    expect(existsSync(join(fake.proj, 'undefined'))).toBe(false);
    expect(existsSync(join(fake.proj, '--dist'))).toBe(false);
    expect(existsSync(join(fake.proj, '--maps'))).toBe(false);
    expect(existsSync(fake.log), 'vite must not run').toBe(false);
    expectIntact(fake);
  });
});

describe('REV-145 syncVersion updates and checks every Android versionCode / versionName', () => {
  const GRADLE = [
    'android {',
    '    defaultConfig {',
    '        versionCode 27',
    '        versionName "1.0.0"',
    '    }',
    '    productFlavors {',
    '        full {',
    '            versionCode 26',
    '            versionName "0.9.0"',
    '            versionNameSuffix "-full"',
    '        }',
    '        lite {',
    '            versionCode = 25',
    "            versionName = \"0.8.0\"",
    '        }',
    '    }',
    '}',
    '',
  ].join('\n');

  function versionProject(): Fake {
    const fake = fakeProject();
    write(join(fake.proj, 'android/app/build.gradle'), GRADLE);
    write(join(fake.proj, 'ios/App/App.xcodeproj/project.pbxproj'), 'CURRENT_PROJECT_VERSION = 27;\nMARKETING_VERSION = 1.0.0;\n');
    return fake;
  }

  it('--check fails when a product flavor carries an old number', () => {
    const fake = versionProject();
    const r = run(fake, 'syncVersion.mjs', ['--check']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('android/app/build.gradle is out of date');
    expect(readFileSync(join(fake.proj, 'android/app/build.gradle'), 'utf8')).toBe(GRADLE); // --check changes nothing
  });

  it('a sync rewrites every occurrence (both Groovy spellings), keeps versionNameSuffix, then --check passes', () => {
    const fake = versionProject();
    expect(run(fake, 'syncVersion.mjs', []).status).toBe(0);
    const gradle = readFileSync(join(fake.proj, 'android/app/build.gradle'), 'utf8');
    expect(gradle.match(/versionCode.*$/gm)).toEqual(['versionCode 27', 'versionCode 27', 'versionCode = 27']);
    expect(gradle.match(/versionName\b.*$/gm)).toEqual(['versionName "1.0.0"', 'versionName "1.0.0"', 'versionName = "1.0.0"']);
    expect(gradle).toContain('versionNameSuffix "-full"');
    const check = run(fake, 'syncVersion.mjs', ['--check']);
    expect(check.status, check.stderr).toBe(0);
  });

  it('the real android/app/build.gradle has exactly one versionCode and one versionName', () => {
    const gradle = readFileSync(join(ROOT, 'android/app/build.gradle'), 'utf8');
    expect(gradle.match(/\bversionCode\b/g)).toHaveLength(1);
    expect(gradle.match(/\bversionName\b/g)).toHaveLength(1);
  });
});

describe('REV-146 releaseRequest rejects impossible dates in requested=', () => {
  const parse = parseRequest as (kind: string, text: string) => { requested: string };

  it.each(['2026-02-31T10:00Z', '2026-02-29T10:00:00Z', '2026-04-31T08:00:00Z', '2026-11-31T23:59Z'])('requested=%s is refused', (when) => {
    expect(() => parse('ios-release', `lane=testflight\nrequested=${when}\n`)).toThrow(/not a real date/);
  });

  it.each(['2028-02-29T10:00:00Z', '2026-12-31T23:59:59Z', '2026-01-01T00:00Z', '2026-10-30T05:40:00Z'])('requested=%s still parses', (when) => {
    expect(parse('ios-release', `lane=testflight\nrequested=${when}\n`).requested).toBe(when);
  });

  it.each([
    ['ios-release', 'release/ios-release.request'],
    ['ios-store', 'release/ios-store.request'],
    ['android-release', 'release/android-release.request'],
    ['android-keystore', 'release/android-keystore.request'],
  ])('the committed %s request still parses', (kind, file) => {
    expect(() => parse(kind, readFileSync(join(ROOT, file), 'utf8'))).not.toThrow();
  });
});
