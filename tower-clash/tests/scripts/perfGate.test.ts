import { describe, expect, it } from 'vitest';
import {
  BASELINE_STALE_RATIO,
  REGRESSION_FAIL_RATIO,
  REGRESSION_HARD_RATIO,
  REGRESSION_WARN_RATIO,
  gateDecision,
  regressionVerdict,
  wantsSecondReading,
} from '../../e2e/tools/perfGate';

/*
 * AUD-Q8 / QA-58 / REV-0v: the relative perf gate's decision (e2e/tools/perfGate.ts, used by e2e/perf.spec.ts).
 * Readings are ratios to the committed baseline. One reading: FAIL over ×1.35, WARN over ×1.2, LOW under ×1/1.35.
 * A title / shop reading over ×1.2 is measured again and gated on the geometric mean (QA-58), except that a first
 * reading over ×REGRESSION_HARD_RATIO fails whatever the second reads (REV-0v: √(1.60 × 1.12) = 1.34 passed).
 */
describe('perf gate decision (e2e/tools/perfGate.ts)', () => {
  it('keeps the QA-58 lines and puts the REV-0v hard line between the fail line and the ×1.6 the review named', () => {
    expect(REGRESSION_WARN_RATIO).toBe(1.2);
    expect(REGRESSION_FAIL_RATIO).toBe(1.35);
    expect(BASELINE_STALE_RATIO).toBeCloseTo(1 / 1.35, 12);
    // REV-0v: over every first reading of an unchanged build seen so far (max ×1.50, QA-59), under the ×1.6 that
    // failed before QA-58 and passed after it
    expect(REGRESSION_HARD_RATIO).toBeGreaterThan(1.5);
    expect(REGRESSION_HARD_RATIO).toBeLessThan(1.6);
  });

  it('one reading: FAIL over ×1.35, WARN over ×1.2, LOW under ×0.74, else ok (boundaries belong to the milder verdict)', () => {
    expect(regressionVerdict(1.36)).toBe('FAIL');
    expect(regressionVerdict(1.35)).toBe('WARN');
    expect(regressionVerdict(1.21)).toBe('WARN');
    expect(regressionVerdict(1.2)).toBe('ok');
    expect(regressionVerdict(1)).toBe('ok');
    expect(regressionVerdict(BASELINE_STALE_RATIO)).toBe('ok');
    expect(regressionVerdict(0.7)).toBe('LOW');
    expect(gateDecision(1.3)).toEqual({ ratio: 1.3, verdict: 'WARN', rule: 'single' });
    expect(gateDecision(1.4)).toEqual({ ratio: 1.4, verdict: 'FAIL', rule: 'single' });
    expect(gateDecision(0.7)).toEqual({ ratio: 0.7, verdict: 'LOW', rule: 'single' });
  });

  it('measures again only over the warn line', () => {
    expect(wantsSecondReading(1.2)).toBe(false);
    expect(wantsSecondReading(1.21)).toBe(true);
    expect(wantsSecondReading(2)).toBe(true);
  });

  it('QA-58: two readings are gated on their geometric mean — one unlucky reading neither fails nor clears the gate', () => {
    // c87's ×1.39 with an ordinary second reading: passes
    const c87 = gateDecision(1.39, 1.05);
    expect(c87.rule).toBe('mean');
    expect(c87.ratio).toBeCloseTo(Math.sqrt(1.39 * 1.05), 12);
    expect(c87.verdict).toBe('WARN');
    // QA-59's FAIL (title 0.425 then 0.345 against 0.283): both readings high
    const qa59 = gateDecision(0.425 / 0.283, 0.345 / 0.283);
    expect(qa59.rule).toBe('mean');
    expect(qa59.verdict).toBe('FAIL');
    expect(qa59.ratio).toBeCloseTo(1.352, 2); // the log printed rounded norms: received 1.3523
    // QA-58's self-check: a 2× title read twice
    expect(gateDecision(2.06, 2.02).verdict).toBe('FAIL');
    expect(gateDecision(1.3, 1.1).verdict).toBe('ok');
    expect(gateDecision(1.25, 0.4).verdict).toBe('LOW');
  });

  it('REV-0v: a first reading over the hard line fails whatever the second reads (√(1.60 × 1.12) = 1.34 passed before)', () => {
    expect(Math.sqrt(1.6 * 1.12)).toBeLessThan(REGRESSION_FAIL_RATIO); // the review's case under the mean alone
    expect(gateDecision(1.6, 1.12)).toEqual({ ratio: 1.6, verdict: 'FAIL', rule: 'hard' });
    expect(gateDecision(1.6, 0.9)).toEqual({ ratio: 1.6, verdict: 'FAIL', rule: 'hard' });
    expect(gateDecision(1.6)).toEqual({ ratio: 1.6, verdict: 'FAIL', rule: 'hard' });
    expect(gateDecision(REGRESSION_HARD_RATIO + 0.001, 1).verdict).toBe('FAIL');
    // at the line itself the mean still decides
    expect(gateDecision(REGRESSION_HARD_RATIO, 1.12)).toMatchObject({ rule: 'mean', verdict: 'WARN' });
    expect(gateDecision(REGRESSION_HARD_RATIO, 1.2)).toMatchObject({ rule: 'mean', verdict: 'FAIL' });
  });

  it('the spec asserts on the ratio: verdict FAIL exactly when ratio > ×1.35, for every rule', () => {
    const rs = [0.5, 0.7, 0.74, 0.9, 1, 1.1, 1.2, 1.21, 1.3, 1.35, 1.36, 1.45, 1.5, REGRESSION_HARD_RATIO, 1.56, 1.6, 2, 3];
    for (const a of rs) {
      for (const b of [undefined, ...rs]) {
        const d = gateDecision(a, b);
        expect(d.verdict === 'FAIL', `${a} / ${b}: ${JSON.stringify(d)}`).toBe(d.ratio > REGRESSION_FAIL_RATIO);
        // a second reading never makes the gate harsher than the worse of the two readings alone
        if (b !== undefined && d.rule === 'mean') expect(d.ratio).toBeLessThanOrEqual(Math.max(a, b));
      }
    }
  });

  it('refuses a non-positive or non-numeric reading', () => {
    expect(() => gateDecision(0)).toThrow(/positive/);
    expect(() => gateDecision(Number.NaN)).toThrow(/positive/);
    expect(() => gateDecision(1.3, -1)).toThrow(/positive/);
  });
});
