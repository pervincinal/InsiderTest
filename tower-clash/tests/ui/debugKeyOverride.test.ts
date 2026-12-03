import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TowerClashApp } from '../../src/main';
import { installDebug } from '../../src/debug';

/*
 * REV-116 (2026-12-03): `__towerclash.setDayKey` / `setWeekKey` stored any string, and a malformed override made
 * `previousDayKey` throw RangeError on the booking path (`shownStreak`, `restartLevel`). The surface now takes only
 * a key that round-trips as a UTC calendar day — the save's `dayString` rule (src/ui/save.ts) — and ignores the
 * rest with a console.warn. A week override still rounds any valid day to its Monday (e2e/weekly.spec.ts passes a
 * Wednesday). No DOM: the app is a bare holder of the two override fields.
 */

type Overrides = { dayKeyOverride: string | null; weekKeyOverride: string | null };

function fakeApp(): TowerClashApp & Overrides {
  return { dayKeyOverride: null, weekKeyOverride: null } as unknown as TowerClashApp & Overrides;
}

const BAD = ['garbage', '', '2026-9-1', '2026-02-30', '2026-13-45', '9999-99-99', '2026-09-18T00:00:00Z'];

/** A silenced `console.warn` the assertions read; restored after each test. */
function spyWarn() {
  return vi.spyOn(console, 'warn').mockImplementation(() => {});
}

describe('debug day / week key overrides (REV-116)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('setDayKey stores a calendar day and null; a malformed key is ignored with a warning and the previous override stays', () => {
    const warn = spyWarn();
    const app = fakeApp();
    const dbg = installDebug(app);
    dbg.setDayKey('2026-09-18');
    expect(app.dayKeyOverride).toBe('2026-09-18');
    for (const bad of BAD) {
      dbg.setDayKey(bad);
      expect(app.dayKeyOverride).toBe('2026-09-18');
    }
    expect(warn).toHaveBeenCalledTimes(BAD.length);
    expect(String(warn.mock.calls[0]![0])).toContain('setDayKey');
    dbg.setDayKey('2028-02-29'); // leap day: a real date
    expect(app.dayKeyOverride).toBe('2028-02-29');
    dbg.setDayKey(null);
    expect(app.dayKeyOverride).toBeNull();
    expect(warn).toHaveBeenCalledTimes(BAD.length);
  });

  it('setWeekKey rounds a valid day to its Monday, clears on null, and ignores a malformed key without throwing', () => {
    const warn = spyWarn();
    const app = fakeApp();
    const dbg = installDebug(app);
    dbg.setWeekKey('2026-09-23'); // a Wednesday
    expect(app.weekKeyOverride).toBe('2026-09-21');
    dbg.setWeekKey('2026-09-21'); // already a Monday
    expect(app.weekKeyOverride).toBe('2026-09-21');
    for (const bad of BAD) {
      expect(() => dbg.setWeekKey(bad)).not.toThrow();
      expect(app.weekKeyOverride).toBe('2026-09-21');
    }
    expect(warn).toHaveBeenCalledTimes(BAD.length);
    expect(String(warn.mock.calls[0]![0])).toContain('setWeekKey');
    dbg.setWeekKey(null);
    expect(app.weekKeyOverride).toBeNull();
  });
});
