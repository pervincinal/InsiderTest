#!/usr/bin/env node
/**
 * The web build for the Capacitor shells (iOS / Android, store and simulator lanes alike):
 *   1. `vite build` with `VITE_DEBUG_SURFACE=0` (AUD-Q18) — `__DEBUG_SURFACE__` is false, so
 *      src/main.ts never imports src/debug.ts and no `assets/debug-*.js` chunk is emitted
 *      (`window.__towerclash`, `economy.grant()` etc. do not exist in a store build);
 *   2. scripts/stripSourcemaps.mjs (AUD-Q17) — the `.map` files move to sourcemaps/, so
 *      `cap sync` copies a map-free dist/ into the apps;
 *   3. a check that the build really has neither (exit 1 otherwise): no `debug-*.js`, no `.map`, no
 *      `sourceMappingURL`, and no `__towerclash` in any shipped .js / .html (MM-16).
 * Same mode (`production`) as `npm run build`, so `.env.production` / `.env.local` still apply.
 *
 * Usage:  node scripts/buildNative.mjs [--outDir <dir>] [--maps <dir>]   (npm run build:native)
 *   --outDir  build here instead of dist/ (scratch builds)
 *   --maps    move the maps here instead of sourcemaps/
 * Exit 2 before building (nothing deleted) on a flag without a value (REV-144) or when either
 * folder is unsafe to empty (REV-141: unsafeBuildDir / unsafeMapsDir in stripSourcemaps.mjs).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flagValue, stripSourcemaps, unsafeBuildDir, unsafeMapsDir } from './stripSourcemaps.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const usage = (message) => {
  console.error(`buildNative: ${message}\nUsage: node scripts/buildNative.mjs [--outDir <dir>] [--maps <dir>]`);
  process.exit(2);
};
const arg = (name, fallback) => {
  try {
    const value = flagValue(args, name);
    return value === undefined ? resolve(root, fallback) : resolve(process.cwd(), value);
  } catch (err) {
    return usage(err instanceof Error ? err.message : String(err));
  }
};
const outDir = arg('--outDir', 'dist');
const maps = arg('--maps', 'sourcemaps');
const unsafeOut = unsafeBuildDir(outDir);
if (unsafeOut) usage(`refusing --outDir ${outDir} (vite empties it first): ${unsafeOut}`);
const unsafeMaps = unsafeMapsDir(outDir, maps);
if (unsafeMaps) usage(`refusing --maps ${maps} (it is emptied first): ${unsafeMaps}`);

// REV-143: no shell — the paths reach vite byte for byte ($, backticks, ! and spaces are not
// expanded), and the same call works on Windows (no npx / npx.cmd lookup: node runs vite's bin).
const vitePkg = join(root, 'node_modules/vite/package.json');
const viteBin = join(dirname(vitePkg), JSON.parse(readFileSync(vitePkg, 'utf8')).bin.vite);
const vite = spawnSync(process.execPath, [viteBin, 'build', '--outDir', outDir, '--emptyOutDir'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, VITE_DEBUG_SURFACE: '0' },
});
if (vite.error) console.error(`buildNative: could not start vite: ${vite.error.message}`);
if (vite.status !== 0) process.exit(vite.status ?? 1);

const { count, bytes, referencing } = stripSourcemaps(outDir, maps);
console.log(`buildNative: moved ${count} source map(s) (${(bytes / 1024).toFixed(0)} kB) to ${maps}`);

const problems = [...referencing.map((f) => `${f} references a source map`)];
const assets = join(outDir, 'assets');
for (const f of existsSync(assets) ? readdirSync(assets) : []) {
  if (/^debug-.*\.js$/.test(f)) problems.push(`assets/${f}: the debug surface chunk is in a native build`);
}
for (const f of readdirSync(outDir, { recursive: true }).map(String)) {
  if (f.endsWith('.map')) problems.push(`${f} left in the build`);
  // MM-16: a static import of src/debug.ts would inline it into another chunk (no debug-*.js to catch);
  // the window global it is published under must not appear in any shipped file either
  else if (/\.(?:js|html)$/.test(f) && readFileSync(join(outDir, f), 'utf8').includes('__towerclash')) problems.push(`${f} mentions window.__towerclash (debug surface)`);
}
if (problems.length > 0) {
  console.error(`buildNative: FAIL\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('buildNative: OK — no debug surface chunk, no source maps; ready for `npx cap sync`');
