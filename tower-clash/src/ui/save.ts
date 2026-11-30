/**
 * Persistence (GDD §4). Schema v3 (ECONOMY.md §8, Phase A) adds the economy: `gold` (the v2
 * `coins`), `crystals`, entitlements, commander upgrades, skins, booster charges, the daily streak,
 * ad counters and the list of granted store transactions. v1 (`towerclash.save.v1`) and v2
 * (`towerclash.save.v2`) saves are read once, migrated and written back under the v3 key; the old
 * entries are left in place so a downgrade still finds them.
 *
 * Hostile saves (AUD-Q2 / AUD-Q3, `loadSaveFrom`): an unreadable v3 entry is copied to
 * `towerclash.save.v3.bad.<ms>` (deduplicated and pruned to the newest 2 by ./saveRecovery.ts) and the game boots with a default
 * that is not written over the entry until the player changes something (`writeSaveAtBoot` waits,
 * `writeSave` does not); a save from a newer schema is played from memory and never written
 * (`isSaveReadOnly`). Every write of the v3 key goes through `putSave`; `onSaveWritten` observes it.
 *
 * Failed writes (AUD-Q10, GDD §4 "Save" 2026-11-02): a `setItem` that throws (QuotaExceededError,
 * SecurityError, no storage) is retried once after `SAVE_RETRY_MS`; when that throws too — or when the
 * next write is refused while the retry is still pending (REV-12) — the session is `isSaveFailing()`:
 * the title and the result screen show "Progress could not be saved" until a later write lands, and
 * the game plays on from memory. A load drops a pending retry (REV-11). A getter that throws at boot (storage
 * disabled) does not boot a writable default over a save that may exist: the session is read-only
 * *and* failing (`saveLoadIssue()` = `blocked`), nothing writes the key and nothing is mirrored.
 */
export const SAVE_KEY = 'towerclash.save.v3';
export const SAVE_KEY_V2 = 'towerclash.save.v2';
export const SAVE_KEY_V1 = 'towerclash.save.v1';
export const SAVE_VERSION = 3;

import type { Language } from './i18n';
import { isLanguage } from './i18n';
import type { ToneSet } from '../render/palette';
import { isToneSet } from '../render/palette';
import { LEVEL_META } from '../levels/index';
import { LEARNING_LEVEL_IDS, isPackSkin } from '../economy/catalog';

/** Reduced-motion preference: `auto` follows the OS (`prefers-reduced-motion`), `on`/`off` override it. */
export type MotionPref = 'auto' | 'on' | 'off';

/** Rules v2 removed the send ratio; a `sendRatio` field in an older save is ignored (schema stays v3). */
export interface Settings {
  colorBlind: boolean;
  /** Settings → Effects (AUD-F6: the SFX + UI buses; the field kept its pre-split name, so no schema bump). */
  sound: boolean;
  /**
   * Settings → Music (AUD-F6). Optional, so no schema bump: absent = `sound` (a save from before the split
   * keeps its choice — Sound off → both off); a non-boolean is dropped on load. The audio facade writes
   * both fields on any change (src/audio/index.ts).
   */
  music?: boolean;
  reducedMotion: MotionPref;
  /** UI language (src/ui/i18n.ts). Absent until the first run detects it from the browser or the player picks one. */
  language?: Language;
  /**
   * Team-colour set (FE-14, ART-25 sets; Settings → "Team colours"). Optional, so no schema bump:
   * absent = `classic` (the shipped palette); an unknown value is dropped on load.
   */
  tones?: ToneSet;
  /**
   * Text size (AUD-U2; Settings → "Text size"): 1, 1.25 or 1.5 × every player-facing text
   * (render/widgets.ts `setTextScale`). Optional, so no schema bump: absent = 100 %; any other value
   * is dropped on load.
   */
  textScale?: 1 | 1.25 | 1.5;
  /**
   * AUD-Q8: the frame-time overlay (src/ui/perfOverlay.ts) for the on-device check TF-13, switched by
   * five taps on Settings → About's version line. Optional, so no schema bump: absent = off; only
   * `true` survives a load.
   */
  perfOverlay?: boolean;
  /**
   * AUD-B6: the on-device diagnostics log (src/ui/diagnostics.ts; Settings → About → Diagnostics). Off by
   * default; optional, so no schema bump: absent = off, only `true` survives a load. The log itself is
   * under its own key (`towerclash.diag.v1`), never in the save.
   */
  diagnostics?: boolean;
  /**
   * AUD-U20: Settings → Vibration (the capture / hit haptics, native only). Optional, so no schema bump:
   * absent = on; a non-boolean is dropped on load.
   */
  haptics?: boolean;
  /** AUD-F18: Settings → Screen shake (the capture shake of the world). Absent = on; reduced motion turns it off regardless. */
  shake?: boolean;
}

/** One-time purchases the player owns (ECONOMY.md §4). */
export interface Entitlements {
  /** `remove_ads` or `premium_bundle`: no interstitials. */
  noAds: boolean;
  /** `premium_bundle` or `premium_upgrade`: exclusive skins + −10 % booster gold price. */
  premium: boolean;
  starterPack: boolean;
}

/** Cosmetic families: one skin of each can be equipped (`SKINS[].category` towerRoof / unitHelmet / terrainTheme). */
export type SkinFamily = 'roof' | 'helmet' | 'theme';

export interface SkinState {
  /** Catalog skin ids (`SKINS[].id`). */
  owned: string[];
  /** Equipped catalog skin id per family, or null for the default look. `theme` is additive to v3 (missing = none). */
  equipped: Record<SkinFamily, string | null>;
}

export interface DailyState {
  /** Local calendar day (`YYYY-MM-DD`) of the last streak claim, or null. */
  lastClaimDay: string | null;
  /** 1..7 day reached by the last claim (0 before the first claim). */
  streak: number;
}

/**
 * Daily Challenge progress (GDD §7): the last UTC day won, the consecutive-day streak and the best
 * result per day key (only the most recent `CHALLENGE_BEST_KEEP` days are kept).
 */
export interface ChallengeState {
  /** UTC day key (`YYYY-MM-DD`) of the last challenge win, or null. */
  lastWinDay: string | null;
  /** Consecutive UTC days with a win (0 before the first). */
  streak: number;
  /** Best result per day key: most stars, then the fastest clock. */
  best: Record<string, ChallengeBest>;
  /** Streak-milestone days (`STREAK_MILESTONES`) already paid in the current run; cleared when the streak restarts. */
  milestones: number[];
}

export interface ChallengeBest {
  stars: number;
  timeMs: number;
}

/** How many day keys `challenge.best` keeps (the most recent ones). */
export const CHALLENGE_BEST_KEEP = 30;

/**
 * Weekly Challenge progress (GDD §8): the last week (Monday UTC key) won, the consecutive-week
 * streak and the best result per week key (the newest `WEEKLY_BEST_KEEP` weeks, src/daily/challenge.ts).
 */
export interface WeeklyState {
  /** Monday UTC day key (`YYYY-MM-DD`) of the last weekly win, or null. */
  lastWinWeek: string | null;
  /** Consecutive weeks with a win (0 before the first). */
  streak: number;
  /** Best result per week key: most stars, then the fastest clock; `target` = the 3★ crystals were paid. */
  best: Record<string, WeeklyBest>;
}

export interface WeeklyBest extends ChallengeBest {
  target: boolean;
}

export interface AdCounters {
  /** Calendar day the rewarded counters belong to; a new day resets them. */
  day: string;
  /** Rewarded videos watched today per placement id. */
  rewardedByPlacement: Record<string, number>;
  /** Levels won (AUD-B7: defeats do not count; saves before 2026-10-30 counted them too) — the interstitial gate (INTERSTITIAL_RULES.minLevelsCompleted). */
  levelsCompleted: number;
}

/** Pre-paid booster uses, consumed before gold (ECONOMY.md §3.1). */
export type BoosterCharges = { overdrive: number; freeze: number; airstrike: number };

/** Achievements (ECONOMY.md §2.1, `catalog.ACHIEVEMENTS`): ids already unlocked and paid. */
export interface AchievementState {
  unlocked: string[];
}

export interface SaveData {
  version: number;
  stars: Record<string, number>; // levelId → 0..3
  /** Soft currency (v2 `coins`). */
  gold: number;
  /** Hard currency. */
  crystals: number;
  entitlements: Entitlements;
  /** Commander upgrade tier per track id (0..5). */
  upgrades: Record<string, number>;
  skins: SkinState;
  charges: BoosterCharges;
  daily: DailyState;
  /** Daily Challenge progress (GDD §7). Added without a schema bump: missing = never played. */
  challenge: ChallengeState;
  /** Weekly Challenge progress (GDD §8). Added without a schema bump: missing = never played. */
  weekly: WeeklyState;
  adCounters: AdCounters;
  /** Store transaction ids (and `owned:<productId>` markers) already granted — never grant twice. */
  purchases: string[];
  /** Crystal milestones already paid (`levels_10`, `band_0` …). */
  milestones: string[];
  /** Replay "drill pay" earned today (daily cap). */
  replayGold: { day: string; earned: number };
  /** AUD-B8: local day of the last gold → crystals trade (`GOLD_TRADE`, once a day); '' = never. No schema bump. */
  goldTradeDay: string;
  /** Consecutive defeats per level id (reset by a win); unlocks the level-skip offer. */
  defeats: Record<string, number>;
  /**
   * Level-skip slots already used (`skipSlotOf`, src/economy/wallet.ts): a band index 0..5 (the six
   * `EARN_RULES.bands`), or 100 + level id for a learning level's own slot (`LEARNING_LEVEL_IDS`).
   */
  skips: number[];
  /** Unlocked achievement ids (crystals are granted once, at unlock). Added without a schema bump. */
  achievements: AchievementState;
  /**
   * The rating prompt (MM-9, `src/native/review.ts`) already asked the OS once on this install.
   * Added without a schema bump: missing = never asked. Survives `resetProgress`.
   */
  reviewAsked: boolean;
  settings: Settings;
}

export function defaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    stars: {},
    gold: 0,
    crystals: 0,
    entitlements: { noAds: false, premium: false, starterPack: false },
    upgrades: {},
    skins: { owned: [], equipped: { roof: null, helmet: null, theme: null } },
    charges: { overdrive: 0, freeze: 0, airstrike: 0 },
    daily: { lastClaimDay: null, streak: 0 },
    challenge: { lastWinDay: null, streak: 0, best: {}, milestones: [] },
    weekly: { lastWinWeek: null, streak: 0, best: {} },
    adCounters: { day: '', rewardedByPlacement: {}, levelsCompleted: 0 },
    purchases: [],
    milestones: [],
    replayGold: { day: '', earned: 0 },
    goldTradeDay: '',
    defeats: {},
    skips: [],
    achievements: { unlocked: [] },
    reviewAsked: false,
    settings: { colorBlind: false, sound: true, reducedMotion: 'auto' },
  };
}

/** A plain object, as JSON.parse makes them (AUD-Q16: an array is not a record — `stars: [3, 3, 3]` is not levels 0, 1, 2). */
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}


/** A finite number floored and clamped at 0; null for anything else (`Number.isFinite` never coerces: a string is not a number). */
function nonNegInt(v: unknown): number | null {
  return Number.isFinite(v) ? Math.max(0, Math.floor(v as number)) : null;
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : [];
}

/** Non-negative integer values clamped to `max`; with `keys`, only those keys survive (the rest are dropped). */
function countMap(v: unknown, max = Infinity, keys?: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isRecord(v)) return out;
  for (const [k, raw] of Object.entries(v)) {
    const n = nonNegInt(raw);
    if (n !== null && (!keys || keys.includes(k))) out[k] = Math.min(max, n);
  }
  return out;
}

/** Distinct non-negative integers, order kept (`skips`, `challenge.milestones`). */
function intList(v: unknown): number[] {
  return Array.isArray(v) ? [...new Set(v.map(nonNegInt).filter((n): n is number => n !== null))] : [];
}

/**
 * A real UTC calendar day in canonical `YYYY-MM-DD` form, optionally on one weekday (`getUTCDay`). The
 * shape alone lets `2026-02-30` / `2026-13-45` / `9999-99-99` through (REV-18): V8 rolls such a key over to
 * another day (`dayNumberOf`, src/daily/challenge.ts, would hand out March 2's challenge twice) and a hostile
 * `challenge.best` key sorting last would evict real days in `pruneChallengeBest` — so a key counts only
 * when it reads back as itself, the same round trip `dayNumberOf` / `isMondayKey` apply.
 */
function dayString(v: unknown, weekday?: number): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return '';
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && (weekday === undefined || d.getUTCDay() === weekday) ? v : '';
}

/** A well-formed day key that is a Monday (UTC) — the only keys `weekly` may carry. */
function mondayString(v: unknown): string {
  return dayString(v, 1);
}

/** Well-formed `challenge.best` entries only (valid day key, stars 0..3, finite time), pruned to the newest keys. */
function challengeBestMap(v: unknown): Record<string, ChallengeBest> {
  const out: Record<string, ChallengeBest> = {};
  if (!isRecord(v)) return out;
  for (const [k, raw] of Object.entries(v)) {
    if (!dayString(k) || !isRecord(raw)) continue;
    const stars = nonNegInt(raw.stars);
    const timeMs = nonNegInt(raw.timeMs);
    if (stars === null || timeMs === null) continue;
    out[k] = { stars: Math.min(3, stars), timeMs };
  }
  return pruneChallengeBest(out);
}

/** `weekly.best`: Monday keys only, `target` a strict boolean, the newest `WEEKLY_BEST_KEEP` (12) kept. */
function weeklyBestMap(v: unknown): Record<string, WeeklyBest> {
  const out: Record<string, WeeklyBest> = {};
  if (!isRecord(v)) return out;
  for (const [k, raw] of Object.entries(v)) {
    if (!mondayString(k) || !isRecord(raw)) continue;
    const stars = nonNegInt(raw.stars);
    const timeMs = nonNegInt(raw.timeMs);
    if (stars === null || timeMs === null) continue;
    out[k] = { stars: Math.min(3, stars), timeMs, target: raw.target === true };
  }
  return pruneChallengeBest(out, WEEKLY_BEST_KEEP_KEYS);
}

/** `WEEKLY_BEST_KEEP` (src/daily/challenge.ts) restated here so the save layer imports nothing above it. */
const WEEKLY_BEST_KEEP_KEYS = 12;

/** Keep only the `keep` most recent day keys (keys sort chronologically as strings); default `CHALLENGE_BEST_KEEP`. */
export function pruneChallengeBest<T>(best: Record<string, T>, keep = CHALLENGE_BEST_KEEP): Record<string, T> {
  const keys = Object.keys(best).sort();
  if (keys.length <= keep) return best;
  const out: Record<string, T> = {};
  for (const k of keys.slice(keys.length - keep)) out[k] = best[k]!;
  return out;
}

/**
 * Parse untrusted JSON (any schema version) into a well-formed v3 SaveData, filling gaps with
 * defaults. v1 had no `version` and no `reducedMotion`; v2 stored gold as `coins`; every economy
 * field simply takes its default when missing.
 */
export function normalizeSave(raw: unknown): SaveData {
  const out = defaultSave();
  if (!isRecord(raw)) return out;
  // AUD-Q16: the only keys `stars` / `defeats` may carry — the campaign's level ids (`String(id)`); a local, so the
  // minifier's top-level names stay as they are (eager bytes)
  const levels = LEVEL_META.map((l) => l.id + '');
  out.stars = countMap(raw.stars, 3, levels);
  out.gold = nonNegInt(raw.gold) ?? nonNegInt(raw.coins) ?? 0;
  out.crystals = nonNegInt(raw.crystals) ?? 0;
  if (isRecord(raw.entitlements)) {
    const e = raw.entitlements;
    out.entitlements = { noAds: e.noAds === true, premium: e.premium === true, starterPack: e.starterPack === true };
  }
  out.upgrades = countMap(raw.upgrades, 5);
  if (isRecord(raw.skins)) {
    out.skins.owned = stringList(raw.skins.owned);
    if (isRecord(raw.skins.equipped)) {
      const eq = raw.skins.equipped;
      for (const family of ['roof', 'helmet', 'theme'] as const) {
        const id = eq[family];
        out.skins.equipped[family] = typeof id === 'string' && out.skins.owned.includes(id) ? id : null;
      }
    }
  }
  if (isRecord(raw.charges)) {
    const c = raw.charges;
    out.charges = { overdrive: nonNegInt(c.overdrive) ?? 0, freeze: nonNegInt(c.freeze) ?? 0, airstrike: nonNegInt(c.airstrike) ?? 0 };
  }
  if (isRecord(raw.daily)) {
    const d = raw.daily;
    const day = dayString(d.lastClaimDay);
    out.daily = { lastClaimDay: day || null, streak: Math.min(7, nonNegInt(d.streak) ?? 0) };
  }
  if (isRecord(raw.challenge)) {
    const c = raw.challenge;
    const day = dayString(c.lastWinDay);
    out.challenge = { lastWinDay: day || null, streak: nonNegInt(c.streak) ?? 0, best: challengeBestMap(c.best), milestones: intList(c.milestones) };
  }
  if (isRecord(raw.weekly)) {
    const w = raw.weekly;
    out.weekly = { lastWinWeek: mondayString(w.lastWinWeek) || null, streak: nonNegInt(w.streak) ?? 0, best: weeklyBestMap(w.best) };
  }
  if (isRecord(raw.adCounters)) {
    const a = raw.adCounters;
    out.adCounters = { day: dayString(a.day), rewardedByPlacement: countMap(a.rewardedByPlacement), levelsCompleted: nonNegInt(a.levelsCompleted) ?? 0 };
  }
  out.purchases = stringList(raw.purchases);
  out.milestones = stringList(raw.milestones);
  if (isRecord(raw.replayGold)) out.replayGold = { day: dayString(raw.replayGold.day), earned: nonNegInt(raw.replayGold.earned) ?? 0 };
  out.goldTradeDay = dayString(raw.goldTradeDay);
  out.defeats = countMap(raw.defeats, Infinity, levels);
  // AUD-Q16: only slots a skip can spend (wallet.ts `skipSlotOf`): a band index under 6 (`EARN_RULES.bands.length`, pinned by
  // tests/ui/saveHostile.test.ts; a literal for the eager bytes) or `LEARNING_SKIP_SLOT_BASE` (100) + a learning level id
  out.skips = intList(raw.skips).filter((n) => n < 6 || LEARNING_LEVEL_IDS.includes(n - 100));
  if (isRecord(raw.achievements)) out.achievements = { unlocked: stringList(raw.achievements.unlocked) };
  out.reviewAsked = raw.reviewAsked === true;
  if (isRecord(raw.settings)) {
    const s = raw.settings;
    if (typeof s.colorBlind === 'boolean') out.settings.colorBlind = s.colorBlind;
    if (typeof s.sound === 'boolean') out.settings.sound = s.sound;
    // AUD-F6 Music, AUD-U20 Vibration, AUD-F18 Screen shake: optional booleans (absent = on / = `sound`)
    for (const k of ['music', 'haptics', 'shake'] as const) if (typeof s[k] === 'boolean') out.settings[k] = s[k];
    if (s.reducedMotion === 'auto' || s.reducedMotion === 'on' || s.reducedMotion === 'off') out.settings.reducedMotion = s.reducedMotion;
    if (isLanguage(s.language)) out.settings.language = s.language;
    if (isToneSet(s.tones)) out.settings.tones = s.tones;
    if (s.textScale === 1 || s.textScale === 1.25 || s.textScale === 1.5) out.settings.textScale = s.textScale;
    if (s.perfOverlay === true) out.settings.perfOverlay = true;
    if (s.diagnostics === true) out.settings.diagnostics = true;
  }
  return out;
}

/**
 * Minimal storage surface so migration can be unit-tested without a DOM. `length` / `key` (as on
 * `Storage`) are optional: without them the corrupt-save backups are written but never pruned.
 */
export interface SaveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length?: number;
  key?(index: number): string | null;
}

/** Prefix of the corrupt-save copies: `towerclash.save.v3.bad.<Date.now()>` (AUD-Q2). */
export const SAVE_BACKUP_PREFIX = `${SAVE_KEY}.bad.`;

/**
 * What the last `loadSaveFrom` met: an unreadable v3 entry (`corrupt`: `kept` = a copy exists), a newer
 * schema, or a storage whose getter threw / is missing (`blocked`, AUD-Q10: read-only and failing).
 */
export type SaveLoadIssue = { kind: 'corrupt'; kept: boolean } | { kind: 'newer'; version: number } | { kind: 'blocked' } | null;

/** The one retry of a write that threw (AUD-Q10): a quota error from a burst of writes often clears by then. Literal in `setItem` (eager bytes). */
export const SAVE_RETRY_MS = 100;

let loadIssue: SaveLoadIssue = null;
/** A newer-schema save is loaded: nothing may write the v3 key this session (AUD-Q3). */
let readOnly = false;
/** The v3 key holds an unreadable original: boot-time writes (`writeSaveAtBoot`) wait for the player's first change. */
let holdingOriginal = false;
/** A write and its retry both threw (or the getter did at boot): the "could not be saved" notice is up (AUD-Q10). */
let failing = false;
/** The retry timer of the newest refused JSON (cleared by every later attempt; a fired one is harmless to clear). */
let retry: ReturnType<typeof setTimeout> | undefined;
const writeListeners = new Set<(json: string) => void>();

export function saveLoadIssue(): SaveLoadIssue {
  return loadIssue;
}

/** True when the loaded save comes from a newer build: `writeSave` writes nothing (title notice "Update Tower Clash…"). */
export function isSaveReadOnly(): boolean {
  return readOnly;
}

/**
 * True while localStorage refuses the save (AUD-Q10): the last write *and* its retry threw, or the getter
 * threw at boot. Cleared by the next write that lands. The notice (src/render/saveNotice.ts) reads it.
 */
export function isSaveFailing(): boolean {
  return failing;
}

/**
 * Native-mirror hook (AUD-Q4, src/native/): `fn` receives the exact JSON of every save the game
 * commits — each `writeSave` and the one-time v1 / v2 migration — whether or not localStorage then
 * accepted it (quota, storage disabled: the listeners run *before* `setItem`, once per write — the
 * AUD-Q10 retry does not notify again), so a mirror can be the copy that survives. Never called while
 * the save is read-only or held at boot (nothing is committed then). Register before `loadSave()` to
 * see a migration write. A throwing listener is ignored. Returns the unsubscribe function.
 */
export function onSaveWritten(fn: (json: string) => void): () => void {
  writeListeners.add(fn);
  return () => void writeListeners.delete(fn);
}

/**
 * The one write of the v3 key: refused when read-only; listeners first, then the store. True iff the
 * store took it at once; false when it threw — the same JSON is retried once after `SAVE_RETRY_MS`
 * (a newer write meanwhile replaces the retry, or cancels it by landing) and a retry that throws too
 * turns `isSaveFailing()` on (AUD-Q10). The in-memory save plays on either way.
 */
function putSave(store: SaveStorage | null, data: unknown): boolean {
  if (readOnly) return false;
  const json = JSON.stringify(data);
  for (const fn of writeListeners) {
    try {
      fn(json);
    } catch {
      /* a broken mirror must not stop the next listener or the local write (REV-10) */
    }
  }
  return setItem(store, json, true);
}

/**
 * `store.setItem` under the retry rule above (`first`: this is the write itself, not its retry). REV-12: a
 * write refused while the previous write's retry is still pending counts as that retry failing — two
 * refusals in a row turn `failing` on at once, so a burst of refused writes faster than `SAVE_RETRY_MS`
 * cannot keep re-arming a first attempt and hide the notice; the one retry still carries the newest JSON.
 */
function setItem(store: SaveStorage | null, json: string, first: boolean): boolean {
  const pending = retry !== undefined;
  cancelRetry();
  try {
    store!.setItem(SAVE_KEY, json);
    failing = false;
    return true;
  } catch {
    /* no storage, private mode, quota */
    if (first) retry = setTimeout(() => setItem(store, json, false), 100); // SAVE_RETRY_MS
    if (!first || pending) failing = true;
    return false;
  }
}

/** Drop the pending retry (REV-11: a load swaps the session, so an older refused JSON must never land in the new one). */
function cancelRetry(): void {
  clearTimeout(retry);
  retry = undefined;
}

/** Parsed v3 entry when it is an object we can read as a save, else null (unparseable, `null`, an array, a stray value). */
function readableSave(text: string): Record<string, unknown> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  if ('version' in raw && typeof raw.version !== 'number') return null;
  return ['version', 'stars', 'gold', 'coins', 'settings'].some((k) => k in raw) ? raw : null;
}

/** True when `loadSaveFrom` would read `text` (under the v3 key) as a save rather than keep it aside as corrupt. */
export function isReadableSaveText(text: string | null | undefined): boolean {
  return !!text && readableSave(text) !== null;
}

/**
 * Copy an unreadable v3 entry aside under `SAVE_BACKUP_PREFIX + nowMs`. True iff the copy landed.
 * Deduplication and the `SAVE_BACKUP_KEEP` limit are `pruneSaveBackups` (./saveRecovery.ts, in the
 * lazy chunk the app fetches at once when this happens) — kept out of the eager bundle.
 */
function keepOriginal(store: SaveStorage, text: string, nowMs: number): boolean {
  try {
    store.setItem(SAVE_BACKUP_PREFIX + nowMs, text);
    return true;
  } catch {
    return false;
  }
}

function storage(): SaveStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The storage every `writeSave` goes to (tests inject a memory store). */
let activeStorage: SaveStorage | null | undefined;

/** Test hook: route `writeSave` to a memory store (`null` = no persistence, `undefined` = localStorage). */
export function setSaveStorageForTests(store: SaveStorage | null | undefined): void {
  cancelRetry(); // a retry armed against the old store must not fire into the new one
  activeStorage = store;
}

/** The store `loadSave` / `writeSave` use: localStorage (null where it is missing or blocked), or the test store. */
export function saveStorage(): SaveStorage | null {
  return activeStorage === undefined ? storage() : activeStorage;
}

/**
 * Load the v3 save, or migrate a v2 / v1 save (written back under the v3 key; the older entry is
 * left untouched so a downgrade still finds it). Sets the session's save state (`saveLoadIssue`):
 * - an unreadable v3 entry (bad JSON, or not a save-shaped object) is copied to a backup key and a
 *   default is returned; the entry itself stays until the player's first change (`writeSave`);
 * - a v3 entry with `version > SAVE_VERSION` (a newer build wrote it) is read as far as this build
 *   understands it and the session turns read-only: nothing writes the key, its bytes stay as found;
 * - a `store` of null, or a getter that throws (AUD-Q10 `blocked`), is read-only *and* failing: a default
 *   is played from memory, nothing writes the key, nothing is mirrored (a default must not overwrite the
 *   native copy either), and the "could not be saved" notice is up for the session.
 */
export function loadSaveFrom(store: SaveStorage | null, nowMs = Date.now()): SaveData {
  cancelRetry(); // REV-11: a refused write of the previous session must not land over (or flag) this one
  loadIssue = null;
  readOnly = holdingOriginal = failing = false;
  let v3: string | null;
  try {
    v3 = store!.getItem(SAVE_KEY);
  } catch {
    // AUD-Q10: no storage, or its getter threw (SecurityError: storage disabled) — a save may well exist
    // under the key, so no default is ever written over it: read-only from memory, with the notice
    readOnly = failing = true;
    loadIssue = { kind: 'blocked' };
    return defaultSave();
  }
  try {
    if (v3) {
      const raw = readableSave(v3);
      if (!raw) {
        holdingOriginal = true;
        loadIssue = { kind: 'corrupt', kept: keepOriginal(store!, v3, nowMs) }; // non-null: the getter above ran
        return defaultSave();
      }
      if (typeof raw.version === 'number' && raw.version > SAVE_VERSION) {
        readOnly = true;
        loadIssue = { kind: 'newer', version: raw.version };
      }
      return normalizeSave(raw);
    }
    const older = store!.getItem(SAVE_KEY_V2) ?? store!.getItem(SAVE_KEY_V1);
    if (!older) return defaultSave();
    const migrated = normalizeSave(JSON.parse(older));
    putSave(store, migrated); // a refused write (quota) plays on with the migrated copy in memory
    return migrated;
  } catch {
    return defaultSave();
  }
}

export function loadSave(): SaveData {
  return loadSaveFrom(saveStorage());
}

/**
 * Persist a change the player made (every progress / economy / settings write). Writes nothing
 * while the save is read-only (AUD-Q3). Ends the boot hold on an unreadable original (AUD-Q2): the
 * player has changed something, and the original is in its backup key. True iff storage took it.
 */
export function writeSave(data: SaveData): boolean {
  if (readOnly) return false;
  holdingOriginal = false;
  data.version = SAVE_VERSION;
  return putSave(saveStorage(), data);
}

/**
 * A write the game makes on its own at boot (the first-run language detection). Skipped while the
 * v3 key still holds an unreadable original, so booting never overwrites it: the value then lands
 * with the player's first `writeSave`.
 */
export function writeSaveAtBoot(data: SaveData): boolean {
  return holdingOriginal ? false : writeSave(data);
}

/** Wipe progress and the economy (settings and purchases survive) and persist. */
export function resetProgress(data: SaveData): void {
  const fresh = defaultSave();
  fresh.settings = data.settings;
  fresh.purchases = data.purchases;
  fresh.entitlements = data.entitlements;
  fresh.reviewAsked = data.reviewAsked; // "once per install", not once per progress
  // pack skins (catalog `source` starter / premium, REV-13) come from store purchases, not progress, and stay owned; crystal skins are wiped
  fresh.skins.owned = data.skins.owned.filter(isPackSkin);
  // REV-98: an equipped pack skin stays equipped; a wiped one falls back to the default look
  for (const f of ['roof', 'helmet', 'theme'] as const) {
    const id = data.skins.equipped[f];
    if (id && fresh.skins.owned.includes(id)) fresh.skins.equipped[f] = id;
  }
  Object.assign(data, fresh);
  writeSave(data);
}

/** Spend gold on a booster. Returns false (and changes nothing) when unaffordable. */
export function spendCoins(data: SaveData, amount: number): boolean {
  if (amount < 0 || data.gold < amount) return false;
  data.gold -= amount;
  writeSave(data);
  return true;
}

/** Stars by clear time (GDD §2.4). */
export function starsFor(level: { star3: number; star2: number }, timeMs: number): number {
  if (timeMs <= level.star3) return 3;
  if (timeMs <= level.star2) return 2;
  return 1;
}

/** Record a win. Returns gold earned (10 per *new* star, first-clear semantics per star). */
export function recordWin(data: SaveData, levelId: number, stars: number, coinsPerStar: number): number {
  const key = String(levelId);
  const before = data.stars[key] ?? 0;
  const after = Math.max(before, stars);
  const earned = Math.max(0, after - before) * coinsPerStar;
  data.stars[key] = after;
  data.gold += earned;
  writeSave(data);
  return earned;
}

/**
 * Level locking (M1-3b): the first level is always open; level N+1 opens once level N has ≥1 star.
 * `levels` is the ordered level list (only `id` is read) and `index` the position in it.
 */
export function isLevelUnlocked(data: SaveData, levels: readonly { id: number }[], index: number): boolean {
  if (index <= 0) return index === 0 && levels.length > 0;
  const prev = levels[index - 1];
  if (!prev) return false;
  return (data.stars[String(prev.id)] ?? 0) >= 1;
}

/** Index of the level the player is "on": first unlocked level without a clear, else the last. */
export function currentLevelIndex(data: SaveData, levels: readonly { id: number }[]): number {
  for (let i = 0; i < levels.length; i++) {
    const level = levels[i]!;
    if (isLevelUnlocked(data, levels, i) && (data.stars[String(level.id)] ?? 0) === 0) return i;
  }
  return Math.max(0, levels.length - 1);
}
