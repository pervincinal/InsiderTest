/**
 * Daily Challenge progress (GDD §7) over `SaveData`: the unlock gate, the win streak, the best
 * result per day and the once-per-day reward. Pure over the save plus an explicit day key — no
 * Date here (the app resolves "today" once, `App.dayKey()`), so the rules unit-test without a clock
 * and the debug override (`setDayKey`) makes the e2e deterministic.
 *
 * The challenge is a separate path from `recordResult`: a challenge win never awards level stars,
 * first-clear gold, replay gold, level milestones or achievements — the reward is `goldReward(stars)` +
 * `REWARD.crystals`, paid through the wallet on the first win of the day only, plus a one-time
 * streak-milestone bonus (`STREAK_MILESTONES`, ECONOMY.md §6.2) when that first win brings the streak
 * to day 3 / 7 / 30. A broken streak forgets the paid milestones, so a rebuilt run earns them again.
 */
import type { LevelDef } from '../sim/types';
import type { DailyChallenge, WeeklyChallenge } from '../daily/challenge';
import { REWARD, STREAK_MILESTONES, UNLOCK_AFTER_LEVEL, goldReward } from '../daily/core';
import { earnCrystals, earnGold } from '../economy/wallet';
import type { ChallengeBest, SaveData } from './save';
import { CHALLENGE_BEST_KEEP, pruneChallengeBest, starsFor, writeSave } from './save';
import type { App } from './screens';
import { t } from './i18n';

/**
 * RETRY (result screen) / restart (pause menu): the same level and seed again. A Daily Challenge
 * whose UTC day has passed is not replayed (its win would book against yesterday, BUG-9): the
 * level map opens with a notice and the player starts today's from the card. A Weekly Challenge
 * (GDD §8) does the same after the Monday 00:00 UTC rollover. Yesterday's map (`practice`, DAILY-6)
 * replays while its day is still yesterday; one more rollover sends it to the map the same way.
 */
export function restartLevel(app: App, levelId: number, challenge: DailyChallenge | null | undefined, weekly?: WeeklyChallenge | null, practice = false): void {
  if (challenge && challenge.dayKey !== (practice ? previousDayKey(app.dayKey()) : app.dayKey())) {
    app.goLevels(t('daily.newReady'));
    return;
  }
  if (weekly && weekly.weekKey !== app.weekKey()) {
    app.goLevels(t('weekly.newReady'));
    return;
  }
  void app.startLevel(levelId, challenge?.seed ?? weekly?.seed, challenge ? (practice ? { challenge, practice } : { challenge }) : weekly ? { weekly } : undefined);
}

/** Streak shown on the card / result is capped here (the save keeps the real count). */
export const STREAK_SHOWN_MAX = 99;

const DAY_MS = 86_400_000;

/**
 * The UTC day key one day before `dayKey` (`2026-03-01` → `2026-02-29`). A key that is not a date comes
 * back as itself (REV-116): `new Date(NaN).toISOString()` would throw on the booking path (`shownStreak`,
 * `restartLevel`) and leave the player on the beat frame — degrade, never throw.
 */
export function previousDayKey(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map(Number) as [number, number, number];
  const ms = Date.UTC(y, m - 1, d) - DAY_MS;
  return Number.isNaN(ms) ? dayKey : new Date(ms).toISOString().slice(0, 10);
}

/**
 * Prune `best` to its newest `keep` keys without evicting `key`, the one being booked (REV-117). A win
 * booked against a key older than every kept one (the debug override, a device clock set back 30+ days)
 * was paid but lost its entry on the same call: the result then read this attempt as the day's best and
 * the weekly's `target` flag was forgotten, so its crystals could be paid again. The other keys are
 * pruned to `keep - 1`, so the save holds `keep` entries either way (`challengeBestMap`, src/ui/save.ts).
 */
export function pruneBestKeeping<T>(best: Record<string, T>, key: string, keep: number): Record<string, T> {
  const booked = best[key];
  if (booked === undefined || Object.keys(best).length <= keep) return pruneChallengeBest(best, keep);
  const out = pruneChallengeBest(Object.fromEntries(Object.entries(best).filter(([k]) => k !== key)), keep - 1);
  out[key] = booked;
  return out;
}

/** Milliseconds from `nowMs` (epoch) to the next UTC midnight (1..DAY_MS). */
export function msToUtcMidnight(nowMs: number): number {
  const into = ((nowMs % DAY_MS) + DAY_MS) % DAY_MS;
  return DAY_MS - into;
}

/** The challenge opens once level `UNLOCK_AFTER_LEVEL` has at least one star. */
export function challengeUnlocked(save: SaveData): boolean {
  return (save.stars[String(UNLOCK_AFTER_LEVEL)] ?? 0) >= 1;
}

/** Already won on `dayKey` (the reward for that day is spent). */
export function challengeDone(save: SaveData, dayKey: string): boolean {
  return save.challenge.lastWinDay === dayKey || dayKey in save.challenge.best;
}

/**
 * Yesterday's map (DAILY-6, GDD §7.3): the second card row is offered while the daily is unlocked
 * and yesterday's key has no win. It replays `challengeFor(previousDayKey(today))` as practice.
 */
export function yesterdayOffered(save: SaveData, dayKey: string): boolean {
  return challengeUnlocked(save) && !challengeDone(save, previousDayKey(dayKey));
}

/** Streak as shown (capped), or 0 when the streak is broken (the last win is older than yesterday). */
export function shownStreak(save: SaveData, dayKey: string): number {
  const last = save.challenge.lastWinDay;
  if (last !== dayKey && last !== previousDayKey(dayKey)) return 0;
  return Math.min(STREAK_SHOWN_MAX, save.challenge.streak);
}

/** What a challenge result did to the save (the result screen renders it). */
export interface DailyOutcome {
  dayKey: string;
  won: boolean;
  stars: number;
  /** First win of the day: the reward below was paid. */
  firstWin: boolean;
  gold: number;
  /** Crystals paid: `REWARD.crystals` + `milestone`. */
  crystals: number;
  /** Streak-milestone bonus included in `crystals` (0 unless this win brought the streak to 3 / 7 / 30). */
  milestone: number;
  /** Streak after this result (0 on a loss when no streak is live). */
  streak: number;
  /** Best result of the day after this result, or null (never won today). */
  best: ChallengeBest | null;
  /** Yesterday's map (DAILY-6): a practice run that wrote nothing (`practiceResult`). */
  practice?: true;
}

/**
 * Result of a Yesterday's-map run (DAILY-6, ECONOMY.md §6.1): no gold, no crystals, no streak, no
 * milestone, no `best` write — the save is not touched at all. Stars / time are this attempt's.
 */
export function practiceResult(challenge: DailyChallenge, level: Pick<LevelDef, 'star3' | 'star2'>, outcome: 'won' | 'lost', timeMs: number): DailyOutcome {
  const won = outcome === 'won';
  const stars = won ? starsFor(level, timeMs) : 0;
  return { dayKey: challenge.dayKey, won, stars, firstWin: false, gold: 0, crystals: 0, milestone: 0, streak: 0, best: won ? { stars, timeMs } : null, practice: true };
}

/** `a` beats `b` when it has more stars, or the same stars in less time. */
function better(a: ChallengeBest, b: ChallengeBest | undefined): boolean {
  if (!b) return true;
  return a.stars > b.stars || (a.stars === b.stars && a.timeMs < b.timeMs);
}

/**
 * Record a finished challenge match. A loss changes nothing (no defeat counters: the challenge
 * has no continue or skip). A win updates the day's best; the first win of the day advances the
 * streak (+1 when yesterday was won, else back to 1 and the paid milestones are forgotten) and pays
 * the reward once, plus the milestone bonus when the new streak is a milestone day not yet paid.
 */
export function recordChallengeResult(save: SaveData, challenge: DailyChallenge, level: Pick<LevelDef, 'star3' | 'star2'>, outcome: 'won' | 'lost', timeMs: number): DailyOutcome {
  const { dayKey } = challenge;
  const c = save.challenge;
  const out: DailyOutcome = { dayKey, won: outcome === 'won', stars: 0, firstWin: false, gold: 0, crystals: 0, milestone: 0, streak: shownStreak(save, dayKey), best: c.best[dayKey] ?? null };
  if (outcome !== 'won') return out;
  const stars = starsFor(level, timeMs);
  out.stars = stars;
  const result: ChallengeBest = { stars, timeMs };
  if (better(result, c.best[dayKey])) c.best[dayKey] = result;
  c.best = pruneBestKeeping(c.best, dayKey, CHALLENGE_BEST_KEEP);
  out.best = c.best[dayKey] ?? result; // the kept entry: this attempt only when it is the day's best
  if (c.lastWinDay !== dayKey) {
    out.firstWin = true;
    c.streak = c.lastWinDay === previousDayKey(dayKey) ? c.streak + 1 : 1;
    if (c.streak === 1) c.milestones = []; // a new run: the milestones are on offer again
    c.lastWinDay = dayKey;
    const m = STREAK_MILESTONES.find(([day]) => day === c.streak && !c.milestones.includes(day));
    if (m) {
      c.milestones.push(m[0]);
      out.milestone = m[1];
    }
    out.gold = goldReward(stars);
    out.crystals = REWARD.crystals + out.milestone;
    earnGold(save, out.gold);
    earnCrystals(save, out.crystals);
  }
  out.streak = Math.min(STREAK_SHOWN_MAX, c.streak);
  writeSave(save);
  return out;
}
