import { afterEach, describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/ui/screens';
import { defaultSave } from '../../src/ui/save';
import { AchievementsScreen } from '../../src/ui/achievements';
import { achievementName } from '../../src/ui/catalogText';
import { achievementProgress } from '../../src/economy/achievementProgress';
import { ACHIEVEMENTS } from '../../src/economy/catalog';
import { registerDictionary, setLanguage } from '../../src/ui/i18n';
import { ru } from '../../src/ui/locales/ru';

/*
 * REV-123: the achievements screen builds its rows (`achievementProgress` + one `t()` label per row)
 * once per visit, not on every draw frame, and again when the language or its dictionary changes.
 */

vi.mock('../../src/economy/achievementProgress', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/economy/achievementProgress')>();
  return { ...actual, achievementProgress: vi.fn(actual.achievementProgress) };
});

const progress = vi.mocked(achievementProgress);
const labels = (s: AchievementsScreen): string[] => s.rows().map((r) => r.label);
const expected = (): string[] => ACHIEVEMENTS.map((a) => achievementName(a));

afterEach(async () => {
  await setLanguage('en');
});

describe('AchievementsScreen rows cache (REV-123)', () => {
  it('rows are built once per visit and reused frame after frame', () => {
    const screen = new AchievementsScreen({ save: defaultSave() } as unknown as App, () => {});
    screen.enter();
    progress.mockClear();
    const first = screen.rows();
    for (let i = 0; i < 5; i++) expect(screen.rows()).toBe(first);
    expect(progress).toHaveBeenCalledTimes(1);
    expect(first.map((r) => r.label)).toEqual(expected());
  });

  it('a language switch rebuilds the labels, and so does the dictionary arriving after the switch', async () => {
    const screen = new AchievementsScreen({ save: defaultSave() } as unknown as App, () => {});
    screen.enter();
    const english = labels(screen);
    registerDictionary('ru', ru);
    await setLanguage('ru');
    expect(labels(screen)).toEqual(expected());
    expect(labels(screen)).not.toEqual(english);
    expect(labels(screen)[0]).toBe(ru['achievement.first_win']);

    const tr = setLanguage('tr'); // English until the Turkish chunk is in
    expect(labels(screen)).toEqual(expected());
    await tr;
    expect(labels(screen)).toEqual(expected());
    expect(labels(screen)).not.toEqual(english);
  });
});
