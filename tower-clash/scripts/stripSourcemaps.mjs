#!/usr/bin/env node
/**
 * AUD-Q17: moves every `*.map` file out of a Vite build so the maps never ship — not inside the
 * iOS / Android bundles (`cap sync` copies all of `webDir: 'dist'`) and not on GitHub Pages. The
 * build uses `sourcemap: 'hidden'` (vite.config.ts), so no shipped file points at a map; CI uploads
 * the moved maps as the `sourcemaps-<sha>` artifact (30 days) to symbolicate crash stacks.
 *
 * Usage:  node scripts/stripSourcemaps.mjs [--dist <dir>] [--out <dir>]
 *   --dist  the build to strip (default dist/)
 *   --out   where the maps go, same relative paths (default sourcemaps/, git-ignored; emptied first)
 * Exit 1 when a shipped .js / .css file still carries a `sourceMappingURL` comment.
 * Exit 2 (nothing deleted) on a flag without a value, or when `--out` is a folder that must not be
 * emptied (REV-141, see unsafeMapsDir).
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * REV-144: the value after `name` in `args` (undefined when the flag is absent). Throws when the
 * flag is the last argument or is followed by another flag, so `--out` alone never becomes a
 * folder named `undefined` (or `--dist`).
 */
export function flagValue(args, name) {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (value === undefined || value === '' || value.startsWith('--')) throw new Error(`${name} needs a folder, e.g. ${name} /tmp/x`);
  return value;
}

/** True when `child` is `parent` or anywhere below it (paths already resolved). */
function within(child, parent) {
  const rel = relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** The first file (relative path) under `dir` for which `keep` is false, or null. Stops early. */
function firstOther(dir, keep, base = dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = firstOther(path, keep, base);
      if (found !== null) return found;
    } else if (!keep(entry)) {
      return relative(base, path);
    }
  }
  return null;
}

/** Why emptying `dir` could destroy something outside the build pipeline, or null. */
function dangerousFolder(dir, projectRoot, home) {
  if (parse(dir).root === dir) return 'it is the root of the file system';
  if (within(projectRoot, dir)) return `it is or contains the project (${projectRoot})`;
  if (within(home, dir)) return `it is or contains your home folder (${home})`;
  return null;
}

/**
 * REV-141: why `out` must not be emptied and filled with the maps of the build `dist`, or null
 * when it is safe. Refused: the file-system root, the home folder or a folder containing it, the
 * project folder (tower-clash/) or a folder containing it (the repository root, …), the build
 * itself, a folder containing the build or inside it, a path that exists but is not a folder,
 * and — except for the default `<project>/sourcemaps` — an existing folder holding anything other
 * than `.map` files (e.g. `--out src`).
 */
export function unsafeMapsDir(dist, out, { projectRoot = root, home = homedir() } = {}) {
  const [d, o, p, h] = [dist, out, projectRoot, home].map((x) => resolve(x));
  const danger = dangerousFolder(o, p, h);
  if (danger) return danger;
  if (within(d, o)) return `it is or contains the build (${d})`;
  if (within(o, d)) return `it is inside the build (${d}), so the maps would ship`;
  if (!existsSync(o)) return null;
  if (!lstatSync(o).isDirectory()) return 'it exists and is not a folder';
  if (o === resolve(p, 'sourcemaps')) return null;
  const other = firstOther(o, (e) => e.isFile() && e.name.endsWith('.map'));
  return other === null ? null : `it is not a source-map folder (it holds ${other}); use a new or empty folder`;
}

/**
 * Why `vite build --emptyOutDir` must not build into `outDir`, or null. Vite itself refuses the
 * project folder and its parents; this adds the file-system root, the home folder (and any folder
 * containing it) and — except for the default `<project>/dist` — an existing non-empty folder
 * that is not a previous build (no index.html at its top, e.g. `--outDir src`).
 */
export function unsafeBuildDir(outDir, { projectRoot = root, home = homedir() } = {}) {
  const [o, p, h] = [outDir, projectRoot, home].map((x) => resolve(x));
  const danger = dangerousFolder(o, p, h);
  if (danger) return danger;
  if (!existsSync(o)) return null;
  if (!lstatSync(o).isDirectory()) return 'it exists and is not a folder';
  if (o === resolve(p, 'dist') || readdirSync(o).length === 0 || existsSync(join(o, 'index.html'))) return null;
  return 'it is not empty and holds no index.html (not a previous build); use a new or empty folder';
}

/** Every file under `dir`, as absolute paths. */
function filesUnder(dir) {
  return readdirSync(dir, { recursive: true })
    .map((f) => join(dir, String(f)))
    .filter((f) => statSync(f).isFile());
}

/**
 * Moves `dist/**\/*.map` to `out/` (same relative paths). Returns the count and bytes moved and the
 * shipped files that still reference a map (empty when the build is clean). Throws, deleting
 * nothing, when `out` is unsafe to empty (unsafeMapsDir).
 */
export function stripSourcemaps(dist, out) {
  if (!existsSync(join(dist, 'index.html'))) throw new Error(`stripSourcemaps: no build at ${dist} (dist/index.html missing)`);
  const unsafe = unsafeMapsDir(dist, out);
  if (unsafe) throw new Error(`stripSourcemaps: refusing to empty ${resolve(out)}: ${unsafe}`);
  rmSync(out, { recursive: true, force: true });
  let count = 0;
  let bytes = 0;
  const referencing = [];
  for (const file of filesUnder(dist)) {
    if (file.endsWith('.map')) {
      const dest = join(out, relative(dist, file));
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(file, dest); // copy + unlink, not rename: dist/ and out/ may be on different devices
      unlinkSync(file);
      count++;
      bytes += statSync(dest).size;
    } else if (/\.(?:js|css)$/.test(file) && /[#@] sourceMappingURL=/.test(readFileSync(file, 'utf8'))) {
      referencing.push(relative(dist, file));
    }
  }
  return { count, bytes, referencing };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const usage = (message) => {
    console.error(`stripSourcemaps: ${message}\nUsage: node scripts/stripSourcemaps.mjs [--dist <dir>] [--out <dir>]`);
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
  const dist = arg('--dist', 'dist');
  const out = arg('--out', 'sourcemaps');
  const unsafe = unsafeMapsDir(dist, out);
  if (unsafe) usage(`refusing --out ${out} (it would be emptied first): ${unsafe}`);
  const { count, bytes, referencing } = stripSourcemaps(dist, out);
  console.log(`stripSourcemaps: moved ${count} map(s), ${(bytes / 1024).toFixed(0)} kB, ${relative(process.cwd(), dist) || '.'} → ${relative(process.cwd(), out) || '.'}`);
  if (referencing.length > 0) {
    console.error(`stripSourcemaps: FAIL ${referencing.length} shipped file(s) still reference a source map (expected sourcemap: 'hidden'): ${referencing.join(', ')}`);
    process.exit(1);
  }
}
