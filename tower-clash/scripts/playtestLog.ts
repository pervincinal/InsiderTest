/**
 * `npx tsx scripts/playtestLog.ts <log.txt> --tester <name> [--out sheet.csv] [--levels <json>] [--seeds K]
 * [--since YYYY-MM-DDTHH:MMZ] [--verify [--verify-timeout <s>]]` (`npm run playtest:log -- …`, QA-39) — the human playtest sheet's §D step
 * 2a: turn a tester's Diagnostics COPY LOG text into the CSV `npm run playtest:decide` reads (one row per try).
 * Mapping and exclusions: `scripts/lib/playtestLog.ts`. The free-text columns (`named`, `log`, `iv`, `note`) stay
 * empty for the Producer; `speed` comes from the log's `speed` column (QA-39-1; empty for a log from an older build,
 * which decide reads as ×1).
 *
 * `bot` (the §B.1 "Bot" column): the reference player's median win time over seeds 1..K (`--seeds`, default 20)
 * on this tree's `src/levels/*.json` — the number `npm run playtest -- --seeds 20` prints and `playtestDecide`
 * measures for unsampled levels, so it follows the levels instead of a table that goes stale when a level
 * changes. `--levels <json>` (decide's `{ "<id>": { s3, s2, bot } }` file) takes `bot` from that file instead;
 * hand decide the same file then (QA-54-1: the file must list the levels of the rows that are written, not of a
 * row `--since` drops or of a daily / weekly row — the 15 sample levels of §B are enough). The cell is the exact value to the millisecond (REV-139: `27.8`, `37.0`,
 * `27.84`, `28.425` — one to three decimals), so decide's comparison with the same `--levels` file agrees.
 *
 * `--verify` also runs `scripts/replay.ts --from-log <log> --text T --row N` for every `#replay` line and fails when
 * one does not print MATCH (§D 3a). REV-2: a file with several pasted COPY LOG texts restarts the row numbers in
 * each text, so a record is addressed as (text T, row N) — each one is re-run exactly once and the output names
 * `text T row N`. Each re-run is killed (SIGKILL) after `--verify-timeout` seconds (default 120) and reported as
 * TIMEOUT, which fails the run like a mismatch. REV-147: so does a log without any `#replay` record — nothing was
 * re-run, so §D 3a is not verified (the CSV is written all the same, as on a mismatch). REV-138: the log path may
 * be relative to the directory the command is run from. QA-54-3: a row whose record the game dropped for its size
 * (`#replay N {"dropped":"size","bytes":…}`, over `DIAG_REPLAY_MAX`) is listed as `row N: NO RECORD — dropped for
 * size: … B, over the 32 kB cap` and named in the closing line; the age-cap wording is for rows without a line.
 *
 * Exit codes: 0 written; 1 the log was rejected (the message names the line), a level has no bot median, a
 * `--verify` replay did not match or timed out, or `--verify` found no record to re-run; 2 usage.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LevelDef } from '../src/sim/types';
import { referencePlayerCommands } from '../src/ai/referencePlayer';
import { runHeadless } from '../src/ai/headless';
import { SheetError, median, parseLevelsFile } from './lib/playtestDecideRule';
import type { ParsedLog } from './lib/playtestLog';
import { LogError, VERIFY_TIMEOUT_S, convertLog, parseLog, spawnVerify, verifyArgs, verifyReplays } from './lib/playtestLog';
import { DIAG_REPLAY_KEEP, DIAG_REPLAY_MAX } from '../src/ui/diagnostics';

const ROOT = join(import.meta.dirname, '..');
const DIR = join(ROOT, 'src', 'levels');
const USAGE = 'usage: npx tsx scripts/playtestLog.ts <log.txt> --tester <name> [--out sheet.csv] [--levels <json>] [--seeds K] [--since YYYY-MM-DDTHH:MMZ] [--verify [--verify-timeout <s>]]';

function usage(msg: string): never {
  console.error(`playtestLog: ${msg}\n${USAGE}`);
  process.exit(2);
}
function fail(msg: string): never {
  console.error(`playtestLog: ${msg}`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}
const VALUED = new Set(['--tester', '--out', '--levels', '--seeds', '--since', '--verify-timeout']);
const FLAGS = new Set(['--verify']);
const positional: string[] = [];
const values: Record<string, string> = {};
const flags = new Set<string>();
for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  if (VALUED.has(a)) {
    const v = args[i + 1];
    if (v === undefined || v.startsWith('--')) usage(`${a} needs a value`);
    values[a] = v;
    i++;
  } else if (FLAGS.has(a)) flags.add(a);
  else if (a.startsWith('--')) usage(`unknown flag ${a}`);
  else positional.push(a);
}
if (positional.length !== 1) usage(positional.length ? `one log expected, got ${positional.length}` : 'missing <log.txt>');
if (values['--tester'] === undefined) usage('missing --tester <name>');
const seeds = Number(values['--seeds'] ?? '20');
if (!Number.isInteger(seeds) || seeds < 1) usage(`--seeds must be a positive integer, got ${values['--seeds']}`);
const since = values['--since'];
if (since !== undefined && !/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/.test(since)) usage(`--since must be YYYY-MM-DDTHH:MMZ (the log's t), got ${since}`);
const verifyTimeoutS = Number(values['--verify-timeout'] ?? String(VERIFY_TIMEOUT_S));
if (!(verifyTimeoutS > 0) || !Number.isFinite(verifyTimeoutS)) usage(`--verify-timeout must be a number of seconds > 0, got ${values['--verify-timeout']}`);
if (values['--verify-timeout'] !== undefined && !flags.has('--verify')) usage('--verify-timeout needs --verify');
const logPath = positional[0]!;

const read = (path: string, what: string): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    return fail(`cannot read ${what} ${path}: ${(e as Error).message}`);
  }
};

const levelDefs = new Map<number, LevelDef>();
for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()) {
  const level = JSON.parse(readFileSync(join(DIR, file), 'utf8')) as LevelDef;
  levelDefs.set(level.id, level);
}
let fromFile: Map<number, { botMs?: number }> | undefined;
if (values['--levels'] !== undefined) {
  try {
    fromFile = parseLevelsFile(read(values['--levels'], 'levels file'));
  } catch (e) {
    if (e instanceof SheetError) fail(e.message);
    throw e;
  }
}

const botMs = (id: number): number | undefined => {
  if (fromFile) {
    const ms = fromFile.get(id)?.botMs;
    if (ms === undefined) fail(`--levels ${values['--levels']}: level ${id} has no "bot"`);
    return ms;
  }
  const def = levelDefs.get(id)!;
  const wins: number[] = [];
  for (let s = 1; s <= seeds; s++) {
    const r = runHeadless(def, s, referencePlayerCommands);
    if (r.outcome === 'won') wins.push(r.timeMs);
  }
  return wins.length ? median(wins) : undefined;
};

let text: string;
let converted: ReturnType<typeof convertLog>;
let log: ParsedLog;
try {
  text = read(logPath, 'log');
  // QA-54-1: every row must be on a level of the tree; the --levels file is asked only about the rows that are
  // written (a warm-up row before --since or the weekly's level need not be in a 15-row §B file)
  const file = fromFile;
  log = parseLog(text, (id) => levelDefs.has(id) || (file?.has(id) ?? false));
  converted = convertLog(log, { tester: values['--tester'], botMs, ...(since !== undefined ? { since } : {}), ...(file ? { isLevel: (id: number) => file.has(id) } : {}) });
} catch (e) {
  if (e instanceof LogError) fail(`${logPath}: ${e.message}`);
  throw e;
}

const { csv, rows, excluded, warnings } = converted;
const out = values['--out'];
if (out) writeFileSync(out, csv);
else process.stdout.write(csv);

const levels = [...new Set(rows.map((r) => r.level))];
console.error(
  `playtestLog: ${rows.length} attempt row(s) on ${levels.length} level(s) for tester ${rows[0]!.tester}` +
    ` (bot ${fromFile ? `from --levels ${values['--levels']}` : `= reference player median, seeds 1..${seeds}, src/levels`})` +
    `${out ? ` → ${out}` : ''}`,
);
for (const x of excluded) console.error(`playtestLog: excluded ${x}`);
for (const w of warnings) console.error(`playtestLog: WARNING ${w}`);
console.error('playtestLog: fill named / log (17, 33, 49), iv (50) and note by hand from the chat lines and recordings');

if (flags.has('--verify')) {
  const tsx = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const replayTs = join(ROOT, 'scripts', 'replay.ts');
  const v = verifyReplays(
    log,
    // REV-138: the re-run's cwd is ROOT (tsx, the level files), so the log goes as an absolute path — a path typed
    // relative to the caller's directory would not be found there and every record would read NOT MATCHED
    (r) => spawnVerify(process.execPath, verifyArgs(tsx, replayTs, logPath, r), ROOT, verifyTimeoutS * 1000),
    { timeoutS: verifyTimeoutS, keep: DIAG_REPLAY_KEEP, maxBytes: DIAG_REPLAY_MAX },
  );
  for (const l of v.lines) console.error(`playtestLog: --verify ${l}`);
  console.error(`playtestLog: --verify: ${v.summary}`);
  if (!v.ok) process.exit(1);
}
