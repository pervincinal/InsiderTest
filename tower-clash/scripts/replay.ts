/**
 * `npx tsx scripts/replay.ts <file.json> [--max-ms N]` — verify a replay record v1 (SIM-R1, `src/sim/replay.ts`;
 * GDD §5 "Replay record v1"). Prints the level, seed, rules id, command count (player / AI), re-runs the match
 * headlessly from the record alone (no AI involved: every command is in the file), prints the outcome, the time,
 * the final-state hash and whether it matches the recorded one. A closed record re-runs to its recorded
 * `outcome.timeMs`; `--max-ms N` caps it only when given (an open record, without an outcome, runs to N, default
 * 180000 ms — also the recording budget of `--record*`). Exit 1 on a mismatch (or a continued / open
 * record, which cannot be verified), 2 on a bad file, an unknown level or a bad `--max-ms` (REV-140: N must be a
 * finite number > 0; a missing, non-numeric, zero or negative value prints the usage line and nothing runs).
 *
 * `npx tsx scripts/replay.ts --record <level> <seed> [--out file.json] [--max-ms N]` — record the reference player
 * vs the level's enemies headlessly (scripts/lib/recordReplay.ts, the `runHeadless` loop) and write the record
 * (stdout without `--out`). The committed fixture tests/fixtures/replay-l15-s1.json is `--record 15 1`; re-record
 * it when a sim rule changes (the node test and the e2e read its hash).
 *
 * Get a record from the browser with `window.__towerclash.getReplay()` (debug surface; a JSON string).
 *
 * `npx tsx scripts/replay.ts --from-log <log.txt> [--text T] [--row N] [--out file.json]` (DIAG-2, frontend; argument
 * parsing only) — the file is a tester's pasted Diagnostics COPY LOG text: take its last `#replay <row> <json>`
 * line (or row N's), write it with `--out`, and verify it as above. REV-2: a file with several COPY LOG texts pasted
 * one after another restarts the row numbers in each, so it needs `--text T` (the T-th column line starts text T;
 * 1-based) — without it the command exits 2 naming the count (`scripts/lib/playtestLog.ts` `pickReplay`).
 *
 * SIM-R2: a Daily / Weekly record (`challenge: { kind, key, twist }`) is rebuilt through the generator
 * (src/daily/replayLevel.ts `levelForReplay`: `challengeFor(key)` / `weeklyFor(key)` must agree with the record's
 * level, seed, twist and modifiers, else exit 2 with the mismatch) and verified like any record.
 * `--record-daily <YYYY-MM-DD>` / `--record-weekly <Monday key>` [--out f.json] record the reference player on that
 * challenge headlessly, descriptor included; the committed fixture tests/fixtures/replay-daily-2026-11-11.json is
 * `--record-daily 2026-11-11` (level 37, plain) — re-record it when a sim rule changes.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LevelDef } from '../src/sim/types';
import { parseReplay, rulesId, serializeReplay, verifyReplay } from '../src/sim/replay';
import type { Replay } from '../src/sim/replay';
import { referencePlayerCommands } from '../src/ai/index';
import { levelForReplay, rebuildChallenge } from '../src/daily/replayLevel';
import { recordChallengeHeadless, recordHeadless } from './lib/recordReplay';
import { pickReplay } from './lib/playtestLog';

const DIR = join(import.meta.dirname, '..', 'src', 'levels');

const args = process.argv.slice(2);
const VALUED = ['--row', '--text', '--out', '--max-ms', '--record-daily', '--record-weekly'];
const file = args.find((a, i) => !a.startsWith('--') && !VALUED.includes(args[i - 1] ?? ''));
const opt = (name: string, def: string): string => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1]! : def;
};
const USAGE = 'usage: npx tsx scripts/replay.ts <file.json> [--max-ms N] | --from-log <log.txt> [--text T] [--row N] [--out file.json] | --record <level> <seed> [--out file.json] | --record-daily <day> | --record-weekly <Monday> [--out file.json]';
// REV-140: `--max-ms` is checked before anything runs. NaN never ended the re-run of an open or never-ending record
// (`state.time >= NaN` is false: a hang) and recorded a 0 ms match in `--record*`; the flag without a value fell
// back to the 180 s default silently while still counting as "given" for a closed record.
const maxMsAt = args.indexOf('--max-ms');
const maxMs = maxMsAt >= 0 ? Number(args[maxMsAt + 1] ?? NaN) : 180_000;
if (maxMsAt >= 0 && (args[maxMsAt + 1]?.trim() === '' || !Number.isFinite(maxMs) || maxMs <= 0)) {
  console.error(`replay: --max-ms needs a number of milliseconds > 0, got ${args[maxMsAt + 1] === undefined ? 'no value' : `"${args[maxMsAt + 1]}"`}`);
  console.error(USAGE);
  process.exit(2);
}
const recordAt = args.indexOf('--record');
const fromLog = args.includes('--from-log');

/** DIAG-2 / REV-2: the record JSON of a COPY LOG text — text `--text T`'s row `--row N` (each optional). */
function replayFromLog(text: string, textNo: string, row: string): string {
  const num = (name: string, v: string): number | undefined => {
    if (v === '') return undefined;
    if (!/^\d+$/.test(v)) throw new Error(`${name} must be a positive integer, got ${v}`);
    return Number(v);
  };
  const t = num('--text', textNo);
  const r = num('--row', row);
  return pickReplay(text, { ...(t !== undefined ? { text: t } : {}), ...(r !== undefined ? { row: r } : {}) });
}

/** The shipped level with `id` (the JSON files of src/levels, like scripts/reclock.ts reads them). */
function loadLevelSync(id: number): LevelDef | undefined {
  for (const f of readdirSync(DIR).filter((n) => n.endsWith('.json')).sort()) {
    const level = JSON.parse(readFileSync(join(DIR, f), 'utf8')) as LevelDef;
    if (level.id === id) return level;
  }
  return undefined;
}

if (recordAt >= 0) {
  const id = Number(args[recordAt + 1]);
  const seed = Number(args[recordAt + 2]);
  const level = loadLevelSync(id);
  if (!level || !Number.isInteger(seed)) {
    console.error('usage: npx tsx scripts/replay.ts --record <level> <seed> [--out file.json] [--max-ms N]');
    process.exit(2);
  }
  const { replay } = recordHeadless(level, seed, referencePlayerCommands, maxMs);
  const json = serializeReplay(replay);
  const out = opt('--out', '');
  if (out) {
    writeFileSync(out, json + '\n');
    console.log(`replay: level ${level.id} "${level.name}" seed ${seed}: ${replay.commands.length} command(s), ${replay.outcome!.result} at ${(replay.outcome!.timeMs / 1000).toFixed(2)} s, hash ${replay.outcome!.hash}, ${json.length} B → ${out}`);
  } else {
    console.log(json);
  }
  process.exit(0);
}

// SIM-R2: record the reference player on a Daily / Weekly Challenge, descriptor included
const recordChallengeAt = args.findIndex((a) => a === '--record-daily' || a === '--record-weekly');
if (recordChallengeAt >= 0) {
  const kind = args[recordChallengeAt] === '--record-daily' ? 'daily' : 'weekly';
  const key = args[recordChallengeAt + 1] ?? '';
  let built;
  try {
    built = rebuildChallenge({ kind, key, twist: '' });
  } catch (err) {
    console.error(`replay: ${err instanceof Error ? err.message : String(err)}`);
    console.error('usage: npx tsx scripts/replay.ts --record-daily <YYYY-MM-DD> | --record-weekly <Monday YYYY-MM-DD> [--out file.json] [--max-ms N]');
    process.exit(2);
  }
  const level = loadLevelSync(built.levelId)!;
  const { replay } = recordChallengeHeadless(level, built, referencePlayerCommands, maxMs);
  const json = serializeReplay(replay);
  const out = opt('--out', '');
  if (out) {
    writeFileSync(out, json + '\n');
    console.log(
      `replay: ${kind} ${key} = level ${level.id} "${level.name}" seed ${built.seed} twist ${built.twist.id}: ${replay.commands.length} command(s), ${replay.outcome!.result} at ${(replay.outcome!.timeMs / 1000).toFixed(2)} s, hash ${replay.outcome!.hash}, ${json.length} B → ${out}`,
    );
  } else {
    console.log(json);
  }
  process.exit(0);
}

if (!file) {
  console.error(USAGE);
  process.exit(2);
}

let replay: Replay;
try {
  const text = readFileSync(file, 'utf8');
  const json = fromLog ? replayFromLog(text, opt('--text', ''), opt('--row', '')) : text;
  replay = parseReplay(json);
  if (fromLog && opt('--out', '')) writeFileSync(opt('--out', ''), json + '\n');
} catch (err) {
  console.error(`replay: cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}
// SIM-R2: a challenge record is rebuilt through the generator and checked against the record first
let level: LevelDef;
try {
  level = await levelForReplay(replay, loadLevelSync);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
}

const ai = replay.commands.filter((e) => e.a === 1).length;
console.log(`replay: level ${level.id} "${level.name}"  seed ${replay.seed}  rules ${replay.rules}${replay.rules === rulesId() ? '' : ` (this build: ${rulesId()})`}`);
if (replay.challenge) console.log(`replay: ${replay.challenge.kind} challenge ${replay.challenge.key}, twist ${replay.challenge.twist} — rebuilt from the key: level, seed, twist and modifiers agree`);
console.log(`replay: ${replay.commands.length} command(s) — ${replay.commands.length - ai} player, ${ai} AI${replay.ai ? `; level ai ${JSON.stringify(replay.ai)}` : ''}${replay.continued ? '; CONTINUED (not verifiable)' : ''}`);
console.log(
  `replay: modifiers production ×${replay.modifiers.productionMul} capacity ×${replay.modifiers.capacityMul} garrison +${replay.modifiers.startGarrisonBonus} speed ×${replay.modifiers.unitSpeedMul}`,
);
if (replay.outcome) console.log(`replay: recorded ${replay.outcome.result} at ${(replay.outcome.timeMs / 1000).toFixed(2)} s, hash ${replay.outcome.hash}`);
else console.log(`replay: open record (no outcome) — re-running to ${maxMs / 1000} s`);

// REV-1 follow-up: runReplay caps a closed record at `maxMs`, so the 180 s default would cut a genuine longer record
// (a Continue rewind) — a closed record runs to its own outcome.timeMs unless --max-ms was given on the command line
const v = verifyReplay(level, replay, replay.outcome && !args.includes('--max-ms') ? {} : { maxMs });
console.log(`replay: re-run ${v.outcome} at ${(v.timeMs / 1000).toFixed(2)} s, hash ${v.hash}`);
if (v.matches) {
  console.log(`replay: MATCH${v.rulesMatch ? '' : ' (rules id differs from this build — same result nonetheless)'}`);
} else {
  const why =
    v.reason === 'open' ? 'the record has no outcome to compare with'
    : v.reason === 'continued' ? 'the match used the Continue rewind (v1 records do not replay it)'
    : v.reason === 'time' ? `ended at ${v.timeMs} ms, recorded ${replay.outcome!.timeMs} ms`
    : v.reason === 'outcome' ? `outcome ${v.outcome}, recorded ${replay.outcome!.result}`
    : `hash ${v.hash}, recorded ${v.expected}`;
  console.log(`replay: MISMATCH — ${why}${v.rulesMatch ? '' : ' (rules id differs from this build: a sim constant changed since the record)'}`);
  process.exit(1);
}
