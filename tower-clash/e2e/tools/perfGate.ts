/*
 * AUD-Q8 / QA-58 / REV-0v: the relative perf gate's decision rule (e2e/perf.spec.ts), pure so tests/ can pin it
 * (tests/scripts/perfGate.test.ts). A reading is a ratio: the scene's norm (main-thread work per frame / the
 * worker's calibration) over the committed baseline's norm for the scene (e2e/perf.baseline.json).
 *
 * - One reading (level 50, or a title / shop reading at or under the warn line): FAIL over ×REGRESSION_FAIL_RATIO,
 *   WARN over ×REGRESSION_WARN_RATIO, LOW under ×BASELINE_STALE_RATIO (the baseline sits so far above the scene
 *   that a ×1.35 regression would pass: a warning, never a failure), else ok.
 * - QA-58: a title / shop reading over the warn line is measured once more and the gate takes the geometric mean
 *   of the two readings, so one unlucky calibration neither fails a healthy screen nor hides a real 2×.
 * - REV-0v (2026-12-16, docs/reviews/2026-12-16-rev0v-perf-gate.md): a first reading over ×REGRESSION_HARD_RATIO
 *   fails whatever the second reads. The mean alone let ×1.60 pass after one ordinary second reading
 *   (√(1.60 × 1.12) = 1.34); before QA-58 ×1.60 failed. The line: the highest first reading of an unchanged build so
 *   far is QA-59's ×1.50, 1.27 × that batch's median ×1.18 (QA-58's 110 and REV-0v's 35 readings stayed under it);
 *   1.55 clears that excursion even on an entry ×1.15 off-centre (QA-58's re-measure trigger: 1.15 × 1.27 = 1.46).
 *   Modelled cost (lognormal fits of those batches): +0.0–0.4 points of false FAIL on a centred entry (+1.7 on QA-59's
 *   noisy batch ×1.16 off-centre); the other fix idea, FAIL when both readings are over the warn line, would add
 *   2–4 points there and 7–13 in today's full-file runs, and was not taken.
 *
 * Invariant: verdict is FAIL exactly when `ratio` > REGRESSION_FAIL_RATIO (the spec asserts on `ratio`).
 */

export const REGRESSION_FAIL_RATIO = 1.35;
export const REGRESSION_WARN_RATIO = 1.2;
/** REV-0v: a first reading over this fails on its own; the second reading cannot clear it. */
export const REGRESSION_HARD_RATIO = 1.55;
/** QA-58: a ratio below this reads LOW — a × REGRESSION_FAIL_RATIO regression would pass. */
export const BASELINE_STALE_RATIO = 1 / REGRESSION_FAIL_RATIO;

export type Verdict = 'ok' | 'WARN' | 'FAIL' | 'LOW';

/** One ratio's verdict. */
export function regressionVerdict(ratio: number): Verdict {
  return ratio > REGRESSION_FAIL_RATIO ? 'FAIL' : ratio > REGRESSION_WARN_RATIO ? 'WARN' : ratio < BASELINE_STALE_RATIO ? 'LOW' : 'ok';
}

/** QA-58: a title / shop reading over the warn line is measured again. */
export function wantsSecondReading(first: number): boolean {
  return first > REGRESSION_WARN_RATIO;
}

export interface GateDecision {
  /** The gated ratio: the first reading alone, or the geometric mean of the two. */
  ratio: number;
  verdict: Verdict;
  /** Which rule decided: one reading, the REV-0v hard line on the first reading, or QA-58's geometric mean. */
  rule: 'single' | 'hard' | 'mean';
}

/**
 * The gate over one or two readings (ratios to the baseline). `second` is the re-measure of a first reading over
 * the warn line; given for a first reading over the hard line it is reported by the caller but cannot clear it.
 */
export function gateDecision(first: number, second?: number): GateDecision {
  if (!(first > 0) || (second !== undefined && !(second > 0))) throw new Error(`perf gate: readings must be positive ratios, got ${first} / ${second}`);
  if (first > REGRESSION_HARD_RATIO) return { ratio: first, verdict: 'FAIL', rule: 'hard' };
  if (second === undefined) return { ratio: first, verdict: regressionVerdict(first), rule: 'single' };
  const mean = Math.sqrt(first * second);
  return { ratio: mean, verdict: regressionVerdict(mean), rule: 'mean' };
}
