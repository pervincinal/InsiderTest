import { chunkBackoff, chunkFailures, loadChunk } from '../lazyChunk';
import type { DiagMatch } from './diagnostics';
import type { ResultInfo, ResultScreen } from './result';
import type { SaveData } from './save';
import type { App } from './screens';

/*
 * PERF-11: the result screen (./result.ts — the offers, the share / review hooks, the defeat tip
 * bookkeeping) is a lazy chunk. It is reached only after an outcome, so the title's idle preload
 * (src/main.ts `preloadLazy`, once the lazy screens are in — REV-88 — which also makes the worker cache
 * it for an offline first play) and the play screen's start warm it; the AUD-F4 result beat
 * (`RESULT_BEAT_MS`) then covers any download still in flight. When the beat is over and the chunk is
 * not in, the play screen keeps the undimmed last frame until it lands (`PlayScreen.update` retries
 * under the src/lazyChunk.ts back-off) — the result is already booked, the card only waits. Not a
 * static import of ./result.ts on purpose (tests/repo/hygiene.test.ts).
 */

export const RESULT_CHUNK = 'result';

type ResultChunk = typeof import('./result');

let chunk: ResultChunk | null = null;
let chunkPromise: Promise<ResultChunk> | null = null;

/**
 * REV-86: AUD-B6 diagnostics rows whose result was booked while the chunk was missing and whose play screen the
 * player then left (platform back after a failed download): booked the moment a later download lands. Bounded —
 * each entry holds its play screen; past `DIAG_QUEUE_CAP` the oldest row is dropped.
 */
const DIAG_QUEUE_CAP = 8;
const diagQueue: { save: SaveData; info: ResultInfo; play: DiagMatch }[] = [];

/** Load the result screen chunk (idempotent; a failed download is forgotten so the next call retries). */
export function loadResultChunk(): Promise<ResultChunk> {
  if (chunk) return Promise.resolve(chunk);
  chunkPromise ??= loadChunk(RESULT_CHUNK, () => import('./result'), 'ResultScreen')
    .then((m) => {
      chunk = m;
      for (const row of diagQueue.splice(0)) m.logLevelEnd(row.save, row.info, row.play);
      return m;
    })
    .catch((err: unknown) => {
      chunkPromise = null;
      throw err;
    });
  return chunkPromise;
}

/** Start the download unless the chunk is in or failed a moment ago (frame-time back-off). Never rejects. */
export function warmResultChunk(): void {
  if (!chunk && !chunkBackoff(RESULT_CHUNK)) void loadResultChunk().catch(() => undefined);
}

/** True once the chunk is in. */
export function resultChunkLoaded(): boolean {
  return chunk !== null;
}

/** Consecutive failed downloads of the chunk on this page (0 once it is in). */
export function resultChunkFailures(): number {
  return chunkFailures(RESULT_CHUNK);
}

/** The result screen for `info`, or null while the chunk is not in (warm it and try again next frame). */
export function makeResultScreen(app: App, info: ResultInfo): ResultScreen | null {
  return chunk ? new chunk.ResultScreen(app, info) : null;
}

/**
 * AUD-B6: the opt-in diagnostics row for `info` through the chunk's `logLevelEnd` (src/ui/diagnostics.ts);
 * false while the chunk is not in — the play screen books it with the result it shows (QA-49-2: a one-shot
 * `loadResultChunk().then(log)` at the outcome lost the row when that download failed, even once a retry landed).
 */
export function logResultDiag(save: SaveData, info: ResultInfo, play: DiagMatch): boolean {
  if (!chunk) return false;
  chunk.logLevelEnd(save, info, play);
  return true;
}

/**
 * REV-86: book the row now when the chunk is in, else when a later download lands (`loadResultChunk`) — for a play
 * screen the player leaves while the chunk is still missing (`PlayScreen.back` after a failed download), so the row
 * is not lost with the screen. The next warm (the next match's start, a later idle preload) brings the chunk.
 */
export function queueResultDiag(save: SaveData, info: ResultInfo, play: DiagMatch): void {
  if (logResultDiag(save, info, play)) return;
  if (diagQueue.length >= DIAG_QUEUE_CAP) diagQueue.shift();
  diagQueue.push({ save, info, play });
}

/** Rows waiting for the chunk (REV-86); tests. */
export function queuedResultDiagCount(): number {
  return diagQueue.length;
}

/** Test hook (tests/registerResult.ts): the chunk's module, imported directly — tests build result screens synchronously; null starts from "not in". */
export function registerResultChunk(m: ResultChunk | null): void {
  chunk = m;
  chunkPromise = null;
}
