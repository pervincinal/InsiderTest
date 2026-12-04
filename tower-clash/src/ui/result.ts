import type { GameState, LevelDef } from '../sim/types';
import { LEVEL_META, levelIndex } from '../levels/index';
import type { View } from '../render/view';
import { CONFIRM, RESULT } from '../render/layout';
import type { Rect } from '../render/widgets';
import { hitRect } from '../render/widgets';
import type { PointerPoint } from '../input/pointer';
import { drawGame } from '../render/draw';
import type { HudPlayUi, ResultExtras } from '../render/hud';
import { drawOverlays, hudOverlaysLoaded, resultShareLayout } from '../render/hud';
import { playSfx } from '../audio/index';
import { ResultCuePlayer, resultCues } from '../audio/resultCues';
import { toastReleaseMs, walletShown } from '../render/resultTimeline';
import { hudAnchors } from '../render/view';
import { canShowRewarded, showRewarded } from '../economy/adsFlow';
import { maybeShowInterstitial, onResultShown } from '../economy/interstitial';
import type { ResultEarnings } from '../economy/wallet';
import { buyLevelSkip, earnGold, skipAvailable, spendCrystals } from '../economy/wallet';
import { AD_PLACEMENTS, CRYSTAL_SERVICES } from '../economy/catalog';
import type { AchievementGrant } from '../economy/achievements';
import { evaluateAchievements } from '../economy/achievements';
import { levelLesson, loadEnglishMenus, t } from './i18n';
import type { DailyChallenge, WeeklyChallenge } from '../daily/challenge';
import type { DailyOutcome } from './daily';
import { restartLevel } from './daily';
import type { WeeklyOutcome } from './weekly';
import type { PreparedShare, ShareRecord } from './share';
import type { App, QueuedToast, Screen } from './screens';
import { ACHIEVEMENT_TOAST_MS, Toast, achievementToastText, appVersion } from './screens';
import { loadChunk } from '../lazyChunk';
import type { ReviewHookResult } from '../native/review';
import { maybeAskForReview } from '../native/review';
import { logSkip } from './diagnostics';

/** AUD-B6: the play screen books its diagnostics row through this chunk (src/ui/play.ts `present`). */
export { logLevelEnd } from './diagnostics';

/*
 * PERF-11: the result screen is a lazy chunk (src/ui/resultChunk.ts loads it). The play screen warms
 * it at level start and the title's idle preload fetches it too (offline first play), so it is
 * normally in long before the first outcome; when it is not, the play screen holds the undimmed last
 * frame (the AUD-F4 result beat) until it lands — never a blank. Nothing eager imports this file
 * (tests/repo/hygiene.test.ts).
 */

/* ---------- Result ---------- */

/**
 * AUD-F16: the result screen's toast. The toast named on `enter` (an achievement, a milestone) is held
 * (`hold`) until the card's sequence has ended (`toastReleaseMs`: after the gold count on a win, once the
 * card has settled on a defeat; at once under reduced motion) instead of popping over the first star; then
 * it takes the slot behind whatever shows (`release`). Leaving the screen first hands it over with the
 * queue (`takeQueued`, FE-9), oldest first.
 */
export class ResultToast extends Toast {
  private held: QueuedToast | null = null;

  hold(item: QueuedToast): void {
    this.held = item;
  }

  /** The held toast (null once released or handed over). */
  heldToast(): QueuedToast | null {
    return this.held;
  }

  release(nowMs: number): void {
    const h = this.held;
    this.held = null;
    if (h) this.enqueue(h.text, h.kind, nowMs, h.durationMs);
  }

  override takeQueued(): QueuedToast[] {
    const out = super.takeQueued();
    if (this.held) out.unshift(this.held);
    this.held = null;
    return out;
  }
}

export interface ResultInfo {
  state: GameState;
  level: LevelDef;
  ui: HudPlayUi;
  earnings: ResultEarnings;
  /** This attempt already used the "Reinforcements" continue (offered once per attempt). */
  continued: boolean;
  /** Achievements this result unlocked (toasted on enter). */
  achievements: AchievementGrant;
  /**
   * Rewind the play screen ~20 s and resume with the reinforcements (`PlayScreen.resumeFromSnapshot`).
   * False = no usable snapshot; the result screen then restarts the level with the bonus garrison.
   */
  resume?: () => boolean;
  /** AUD-B2 / A11: the player retreated from the stalemate card — a defeat with no Continue offer (GDD §2.4). */
  retreated?: boolean;
  /** AUD-B6: a campaign result on a level that had no star before it (the diagnostics row's `first`). */
  first?: boolean;
  /** Daily Challenge match (GDD §7): NEXT returns to the map, RETRY keeps the seed and twist. */
  challenge?: DailyChallenge;
  /** What the challenge result did (reward paid once, streak, best of the day). */
  daily?: DailyOutcome;
  /** Weekly Challenge match (GDD §8): same buttons as a daily; `weeklyOutcome` is what the result did. */
  weekly?: WeeklyChallenge;
  weeklyOutcome?: WeeklyOutcome;
}

const DOUBLE_GOLD = AD_PLACEMENTS.find((p) => p.id === 'rv_double_gold')!;

/**
 * Consecutive defeats of one level in this app session (FE-4 defeat tip): the HOW TO PLAY link
 * appears from the second one. A win, or a result on another level, clears it. Never saved.
 */
let defeatStreak: { levelId: number; count: number } | null = null;

/** Book a result; returns the level's consecutive-defeat count after it (0 after a win). */
export function noteResult(levelId: number, won: boolean): number {
  if (won) {
    defeatStreak = null;
    return 0;
  }
  defeatStreak = defeatStreak?.levelId === levelId ? { levelId, count: defeatStreak.count + 1 } : { levelId, count: 1 };
  return defeatStreak.count;
}

export function resetDefeatStreakForTests(): void {
  defeatStreak = null;
}

/** Wallet notes are plain English data (`"10 levels cleared"`, `"Band 1 at 3★"`); render them in the UI language. */
export function translateNote(note: string): string {
  const levels = /^(\d+) levels cleared$/.exec(note);
  if (levels) return t('result.note.levels', { n: levels[1]! });
  const band = /^Band (\d+) at 3★$/.exec(note);
  if (band) return t('result.note.band', { n: band[1]! });
  return note;
}
const CONTINUE_AD = AD_PLACEMENTS.find((p) => p.id === 'rv_continue')!;

/* ---------- Share card (SHARE-1): the flow and the drawing are a lazy chunk (src/ui/share.ts) ---------- */

type ShareChunk = typeof import('./share');
let shareChunk: Promise<ShareChunk> | null = null;
let lastShare: ShareRecord | null = null;

/** Load the share chunk (idempotent; a failed download is forgotten so the next tap retries). */
function loadShareChunk(): Promise<ShareChunk> {
  // with the card's English strings (PERF-8, a chunk of their own)
  shareChunk ??= Promise.all([loadChunk('share', () => import('./share'), 'shareText'), loadEnglishMenus()]).then(([m]) => m).catch((err: unknown) => {
    shareChunk = null;
    throw err;
  });
  return shareChunk;
}

/** What the last SHARE tap did (debug surface `lastShare`, e2e), or null. */
export function lastShareRecord(): ShareRecord | null {
  return lastShare;
}

/**
 * Shows the frozen final frame under the win/lose overlay (drawn by drawGame) with the economy
 * offers: ×2 gold (rewarded), Reinforcements (crystals or rewarded), level skip (crystals) and the
 * wallet (a read-out: drawn disabled in the dimmed band, no tap — AUD-U10). Leaving the screen is where the level-break interstitial may fire (ECONOMY.md §5.1).
 */
export class ResultScreen implements Screen {
  readonly name = 'result' as const;
  private pressed: Rect | null = null;
  private pending = false;
  private doubled = false;
  private leaving = false;
  private nowMs = 0;
  readonly toast = new ResultToast();
  /** A SHARE tap is being served (card drawing / share sheet open): further taps are ignored. */
  private sharing = false;
  /** The card for this result, drawn once (started on the SHARE press). */
  private sharePrep: Promise<PreparedShare | null> | null = null;
  /** Consecutive defeats of this level in the session, this one included (0 on a win). */
  private readonly defeatCount: number;
  /** AUD-U5: the crystal spend waiting on the confirm card (`CONFIRM`), or null. */
  private ask: 'continue' | 'skip' | null = null;
  /** AUD-F9: the card's sounds (star chords, gold ticks, the defeat chord) on the card's clock, from its first frame (`cueAt`). */
  private readonly cues: ResultCuePlayer;
  private cueAt = -1;
  /**
   * REV-125: the rating prompt's verdict for this result — null while its OS call is still running. The
   * review ask has priority over the level-break interstitial: `leave` skips the ad when the sheet was
   * requested (or may still be: null), so the two full-screen surfaces never overlap and the one ask is
   * not wasted. The interstitial's counter / cooldown are left as they were (the next eligible result
   * shows it); the rewarded buttons are the player's choice and are not touched.
   */
  private review: ReviewHookResult | null = null;

  constructor(
    private readonly app: App,
    readonly info: ResultInfo,
  ) {
    this.defeatCount = noteResult(info.level.id, info.ui.outcome === 'won');
    this.cues = new ResultCuePlayer(resultCues({ won: info.ui.outcome === 'won', stars: info.ui.stars, coins: info.ui.coinsEarned }));
  }

  enter(): void {
    onResultShown(this.app.ads);
    const d = this.info.daily;
    const w = this.info.weeklyOutcome;
    // the daily result line (hud.ts) carries the crystal total; the milestone itself is named by a toast
    // (the weekly's week-streak bonus (WK-1) and 3★ target bonus take the same slot, GDD §8.2) —
    // priority: achievement > daily milestone > week-streak milestone > 3★ target
    const text =
      achievementToastText(this.info.achievements) ??
      (d?.milestone
        ? t('daily.milestone', { day: d.streak, crystals: d.milestone })
        : w?.milestone
          ? t('weekly.resultMilestone', { n: w.streak, crystals: w.milestone })
          : w?.targetHit
            ? t('weekly.resultTarget', { crystals: w.crystals - w.milestone })
            : null);
    // AUD-F16: held until the card's sequence ends (`draw`); on a defeat in the neutral paper tone
    if (text) this.toast.hold({ text, kind: this.okKind, durationMs: ACHIEVEMENT_TOAST_MS });
    if (this.shareOffered()) void loadShareChunk().catch(() => undefined); // warm: the tap's activation must not wait on the network (normally in since the beat, FEEL-1-8)
    // MM-9 rating prompt: off by default, never rejects (the rejection branch is belt and braces: a verdict either way).
    // `enter` runs again when the How-to card closes back onto this result: an ask already made stays recorded.
    if (this.review !== 'requested') {
      this.review = null;
      void maybeAskForReview(this.info, this.app.save).then(
        (r) => (this.review = r),
        () => (this.review = 'unavailable'),
      );
    }
  }

  /** REV-125: true when the level-break interstitial must not fire on this result (see `review`). */
  reviewBlocksInterstitial(): boolean {
    return this.review === null || this.review === 'requested';
  }

  /** FEEL-1-8: the next `warm` step. */
  private warmStep = 0;

  /**
   * FEEL-1-8: what the card's entry frame would otherwise build, done during the AUD-F4 result beat instead — the
   * play screen builds this screen half way through the beat and calls this on every frame after that, one
   * step per call (later calls do nothing) so no beat frame takes it all: (0) the share chunk's import (its module-preload links,
   * the fetch, the module's evaluation); (1) one pass of the card drawer on a 1 × 1 canvas over the settled
   * card (title, time, stars or the defeat tip, offers, SHARE) — the drawer's code compiled, every label and the
   * tip's line fitting measured at their font sizes. The pass reads a shallow copy of the match state, so the
   * card's clock (`resultShownAt`, keyed by the state) still starts on the card's first real frame; no sound,
   * toast, particle or wallet is touched, and the card timeline is unchanged.
   */
  warm(): void {
    const step = this.warmStep++;
    if (step === 0) {
      if (this.shareOffered()) void loadShareChunk().catch(() => undefined);
      return;
    }
    const hud = this.info.ui.hud;
    if (step > 1 || !hud || !hudOverlaysLoaded() || typeof document === 'undefined') return;
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
    // frame clock 0 = the settled card (hud.ts `drawOverlays`: as under reduced motion)
    const ui: HudPlayUi = { ...this.info.ui, resultBeat: undefined, hud: { ...hud, result: this.extras(), toast: null, pressed: null } };
    if (ctx) drawOverlays(ctx, { ...this.info.state }, this.app.view, ui, 0);
  }

  /** SHARE (SHARE-1) is on every result except Yesterday's map — a practice run has no reward and nothing to prove. */
  shareOffered(): boolean {
    return this.info.daily?.practice !== true;
  }

  private prepareShare(): Promise<PreparedShare | null> {
    if (!this.sharePrep) {
      const p = loadShareChunk().then((m) => m.prepareShare(this.info, this.app.palette(), appVersion()));
      this.sharePrep = p;
      p.catch(() => {
        if (this.sharePrep === p) this.sharePrep = null; // retried on the next tap
      });
    }
    return this.sharePrep;
  }

  /**
   * Draw the share card and hand it to the platform (native sheet → Web Share with the PNG → Web
   * Share text-only → PNG download); toast "Shared" / "Saved" / "Sharing not available".
   * Resolves the record (null when not offered or already running). Never rejects.
   */
  share(): Promise<ShareRecord | null> {
    if (!this.shareOffered() || this.sharing) return Promise.resolve(null);
    this.sharing = true;
    playSfx('button');
    return this.prepareShare()
      .then(async (prep) => {
        if (!prep) return null;
        const m = await loadShareChunk();
        const rec = await m.sendShare(prep);
        lastShare = rec;
        const text = m.shareToastText(rec.result);
        if (text) this.toast.show(text, rec.result === 'unavailable' ? 'error' : this.okKind, this.nowMs);
        return rec;
      })
      .catch(() => {
        this.toast.show(t('share.unavailable'), 'error', this.nowMs);
        return null;
      })
      .finally(() => {
        this.sharing = false;
      });
  }

  private get won(): boolean {
    return this.info.ui.outcome === 'won';
  }

  /** AUD-F16: a good-news toast's tone — the celebratory blue on a win, the neutral paper on a defeat. */
  private get okKind(): 'ok' | 'note' {
    return this.won ? 'ok' : 'note';
  }

  /**
   * Level skip (ECONOMY.md §3.4, AUD-B3): after 3 straight defeats of an uncleared level, once per skip
   * slot — one per band, plus one of its own on each learning level (`skipAvailable`).
   */
  private skipOffered(): boolean {
    // REV-15: never on a daily / weekly match (its level is the campaign's; a skip would spend a campaign slot)
    return !this.won && !this.fixed && skipAvailable(this.app.save, this.info.level.id);
  }

  /** A daily / weekly challenge result (fixed seed and twist): no continue, no level skip. */
  private get fixed(): boolean {
    return !!(this.info.challenge ?? this.info.weekly);
  }

  extras(): ResultExtras {
    const save = this.app.save;
    const e = this.info.earnings;
    const continueOffered = !this.won && !this.info.continued && !this.info.retreated && !this.fixed;
    const d = this.info.daily;
    const w = this.info.weeklyOutcome;
    return {
      daily: d ? { won: d.won, firstWin: d.firstWin, gold: d.gold, crystals: d.crystals, streak: d.streak, best: d.best, practice: d.practice } : undefined,
      weekly: w ? { firstWin: w.firstWin, gold: w.gold, streak: w.streak, best: w.best } : undefined,
      crystalsEarned: e.crystals,
      notes: e.notes.map(translateNote),
      replayCapped: e.replayCapped,
      doubleGold: this.won && e.gold > 0 && canShowRewarded(this.app.ads, save, DOUBLE_GOLD.id) ? e.gold : null,
      doubled: this.doubled,
      continueCrystals: continueOffered ? CRYSTAL_SERVICES.continue.costCrystals : null,
      continueAd: continueOffered && canShowRewarded(this.app.ads, save, CONTINUE_AD.id),
      skipCrystals: this.skipOffered() ? CRYSTAL_SERVICES.levelSkip.costCrystals : null,
      pending: this.pending,
      tip: this.won ? null : levelLesson(this.info.level),
      howto: !this.won && this.defeatCount >= 2,
      share: this.shareOffered(),
      sharing: this.sharing,
      confirm: this.ask && { kind: this.ask, crystals: this.cost(this.ask), have: save.crystals },
    };
  }

  private cost(kind: 'continue' | 'skip'): number {
    return (kind === 'skip' ? CRYSTAL_SERVICES.levelSkip : CRYSTAL_SERVICES.continue).costCrystals;
  }

  /** AUD-U5: CONTINUE / SKIP LEVEL tapped — the confirm card, or the "not enough crystals" toast. */
  private askSpend(kind: 'continue' | 'skip'): void {
    const msg = this.app.save.crystals < this.cost(kind) ? 'result.notEnoughCrystals' : hudOverlaysLoaded() ? null : 'common.loadFailed';
    if (msg) this.toast.show(t(msg), 'error', this.nowMs);
    else {
      playSfx('button');
      this.ask = kind;
    }
  }

  /** The confirm card's YES (`yes`) or CANCEL. */
  answer(yes: boolean): void {
    const kind = this.ask;
    this.ask = null;
    if (yes && kind === 'skip') this.skipLevel();
    else if (yes && kind) this.continueWithCrystals();
  }

  draw(view: View, nowMs: number): void {
    this.nowMs = nowMs;
    const ui = this.info.ui;
    const hud = ui.hud;
    // AUD-F14: the wallet holds the pre-match balance until the card's count-up starts, then counts in step with it
    const since = ui.particles?.reducedMotion ? Infinity : this.cueAt < 0 ? 0 : nowMs - this.cueAt;
    if (hud) {
      hud.result = this.extras();
      const won = this.won;
      hud.wallet = {
        gold: walletShown(since, this.app.save.gold, won ? ui.coinsEarned : 0),
        crystals: walletShown(since, this.app.save.crystals, won ? hud.result.crystalsEarned : 0),
        bottom: hudAnchors(view).bottom,
      };
      hud.pressed = this.pressed;
      if (since >= toastReleaseMs(won)) this.toast.release(nowMs);
      hud.toast = this.toast.opts(nowMs);
    }
    drawGame(view.ctx, this.info.state, view, ui, nowMs);
    // AUD-F9: the card's clock as hud.ts runs it (its first frame; settled at once under reduced motion)
    if (this.cueAt < 0) this.cueAt = nowMs;
    this.cues.tick(ui.particles?.reducedMotion ? Infinity : nowMs - this.cueAt, playSfx);
  }

  private rects(): Rect[] {
    if (this.ask) return [CONFIRM.yes, CONFIRM.no];
    const ex = this.extras();
    // AUD-U10: the dimmed bottom band's wallet and MENU are drawn disabled and take no tap (one MENU on screen)
    // AUD-U14: a defeat's RETRY / MENU sit on the top row and it has no NEXT (not drawn)
    const b = this.won ? RESULT : RESULT.loss;
    const list: Rect[] = [b.retry, b.menu];
    if (this.won && this.info.ui.hasNext) list.push(RESULT.next);
    if (ex.doubleGold !== null && !ex.doubled) list.push(RESULT.extra);
    if (ex.skipCrystals !== null) list.push(RESULT.extra);
    const both = ex.continueCrystals !== null && ex.continueAd;
    if (ex.continueCrystals !== null) list.push(both ? RESULT.continueCrystals : RESULT.continueSolo);
    if (ex.continueAd) list.push(both ? RESULT.continueAd : RESULT.continueSolo);
    if (ex.howto) list.push(RESULT.howto);
    const share = resultShareLayout(ex, this.won).share;
    if (share) list.push(share);
    return list;
  }

  /**
   * AUD-U27: the keyboard focus items (the card's buttons, screen logical px; src/ui/focus.ts puts them in
   * reading order — this chunk imports nothing of the menus' one); the spend card: CANCEL first, then SPEND.
   */
  focusRects(): Rect[] {
    if (this.pending || this.leaving) return [];
    return this.ask ? [CONFIRM.no, CONFIRM.yes] : [...new Set(this.rects())];
  }

  /** `r` (a card rect) holds the point. */
  private hits(r: Rect, p: PointerPoint): boolean {
    return hitRect(this.app.view, r, p.x, p.y);
  }

  down(p: PointerPoint): void {
    this.pressed = this.rects().find((r) => this.hits(r, p)) ?? null;
    // draw the card while the finger is down, so the share sheet opens inside the tap's user activation
    if (this.pressed !== null && this.pressed === resultShareLayout(this.extras(), this.won).share && !this.sharing) void this.prepareShare().catch(() => undefined);
  }

  move(p: PointerPoint): void {
    if (this.pressed && !this.hits(this.pressed, p)) this.pressed = null;
  }

  cancel(): void {
    this.pressed = null;
  }

  /**
   * Run the level-break interstitial policy, then navigate. Double taps are ignored. REV-125: no ad when
   * the rating sheet was asked for on this result. REV-126: no explicit `nowMs` — the policy samples the
   * clock itself before and after the ad, so the cooldown runs from the ad's end.
   */
  private leave(go: () => void): void {
    if (this.leaving) return;
    this.leaving = true;
    const ad = this.reviewBlocksInterstitial() ? Promise.resolve(false) : maybeShowInterstitial(this.app.ads, this.app.save);
    void ad.then(go, go);
  }

  private nextLevel(): void {
    const next = LEVEL_META[levelIndex(this.info.level.id) + 1];
    if (next && !this.info.challenge && !this.info.weekly) void this.app.startLevel(next.id);
    else this.app.goLevels();
  }

  /** Same level again; a challenge keeps its seed and twist (unless its UTC day / week has passed — `restartLevel`). */
  private retry(): void {
    restartLevel(this.app, this.info.level.id, this.info.challenge, this.info.weekly, this.info.daily?.practice);
  }

  up(p: PointerPoint): void {
    const hit = this.pressed;
    this.pressed = null;
    if (!hit || !this.hits(hit, p) || this.pending || this.leaving) return;
    const { ui } = this.info;
    if (this.ask) this.answer(hit === CONFIRM.yes);
    else if (hit === RESULT.retry || hit === RESULT.loss.retry) this.leave(() => this.retry());
    else if (hit === RESULT.menu || hit === RESULT.loss.menu) this.leave(() => this.app.goLevels());
    else if (hit === RESULT.next && ui.outcome === 'won' && ui.hasNext) this.leave(() => this.nextLevel());
    else if (hit === RESULT.share || hit === RESULT.shareInline) void this.share();
    else if (hit === RESULT.howto) {
      playSfx('button');
      this.app.openHowTo(this); // the card's CLOSE / BACK / ESC return to this result screen
    }
    else if (hit === RESULT.extra) {
      if (this.won) this.doubleGold();
      else this.askSpend('skip');
    } else if (hit === RESULT.continueCrystals || (hit === RESULT.continueSolo && !this.extras().continueAd)) this.askSpend('continue');
    else if (hit === RESULT.continueAd || hit === RESULT.continueSolo) this.continueWithAd();
  }

  /**
   * REV-14: show a rewarded video for `placementId`; `grant` runs only on a reward. `pending` is reset on every
   * outcome — a reward, no reward, a rejected promise, or a throw in `pre` / the synchronous call (each of the
   * last three is treated as "no video": the toast, no grant) — so the screen never stays locked.
   */
  private rewarded(placementId: string, pre: () => boolean, grant: () => void): void {
    if (this.pending) return;
    const settle = (ok: boolean): void => {
      this.pending = false;
      if (ok) grant();
      else this.toast.show(t('result.noVideo'), 'error', this.nowMs);
    };
    let shown: Promise<boolean>;
    try {
      if (!pre()) return settle(false); // REV-106: no video to offer is said, not a silent tap
      shown = showRewarded(this.app.ads, this.app.save, placementId);
    } catch {
      shown = Promise.resolve(false);
    }
    this.pending = true;
    void shown.then(settle, () => settle(false));
  }

  /** Rewarded ×2 gold: pays the result's gold once more (ECONOMY.md §5.2). */
  doubleGold(): void {
    let gained = 0;
    this.rewarded(
      DOUBLE_GOLD.id,
      () => {
        const ex = this.extras();
        gained = ex.doubleGold ?? 0;
        return ex.doubleGold !== null && !ex.doubled;
      },
      () => {
        earnGold(this.app.save, gained);
        this.doubled = true;
        this.info.ui.coinsEarned += gained;
        this.info.ui.coinsTotal = this.app.save.gold;
        this.info.ui.particles?.coinBurst(360, RESULT.extra.y, 14, this.app.palette());
        playSfx('reward');
        this.toast.show(t('amount.gold', { n: gained }), 'ok', this.nowMs);
      },
    );
  }

  /** Paid continue: rewind and resume; if the snapshot ring cannot serve one, restart with the bonus garrison. */
  private reinforce(): void {
    if (this.info.resume?.()) return;
    playSfx('reward');
    void this.app.startLevel(this.info.level.id, undefined, { reinforcements: true });
  }

  continueWithCrystals(): void {
    if (this.won || this.info.continued || this.info.retreated || this.pending) return;
    if (!spendCrystals(this.app.save, CRYSTAL_SERVICES.continue.costCrystals)) {
      this.toast.show(t('result.notEnoughCrystals'), 'error', this.nowMs);
      return;
    }
    this.reinforce();
  }

  continueWithAd(): void {
    if (this.won || this.info.continued || this.info.retreated || this.pending) return;
    this.rewarded(CONTINUE_AD.id, () => canShowRewarded(this.app.ads, this.app.save, CONTINUE_AD.id), () => this.reinforce());
  }

  /** Level skip: 1★, next level unlocked, no gold, counts toward milestones; once per skip slot (`buyLevelSkip`). */
  skipLevel(): void {
    if (!this.skipOffered() || this.pending) return;
    const save = this.app.save;
    const had = save.stars[String(this.info.level.id)] ?? 0;
    if (!buyLevelSkip(save, this.info.level.id)) {
      this.toast.show(t('result.notEnoughCrystals'), 'error', this.nowMs);
      return;
    }
    logSkip(save, this.info, save.stars[String(this.info.level.id)] ?? 0, had === 0); // AUD-B6 (no-op while diagnostics is off)
    evaluateAchievements(save); // a skip changes the star table (never to 3★, but the rule is "after each result")
    playSfx('unlock'); // AUD-F8: the next level opens
    this.leave(() => this.nextLevel());
  }

  key(e: KeyboardEvent): void {
    if (this.pending || this.leaving) return;
    if (this.ask) {
      if (e.key === 'Escape' || e.key === 'Enter') this.answer(e.key === 'Enter');
    } else if (e.key === 'Escape') this.leave(() => this.app.goLevels());
    else if (e.key === 'Enter') {
      const { ui } = this.info;
      if (ui.outcome === 'won' && ui.hasNext) this.leave(() => this.nextLevel());
      else this.leave(() => this.retry());
    }
  }
}
