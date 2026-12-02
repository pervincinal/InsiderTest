import type { Command, GameState, LevelDef, Link, Outcome, SimEvent } from '../sim/types';
import { Rng } from '../sim/rng';
import { C } from '../sim/constants';
import { SnapshotRing, applyContinue } from '../sim/snapshot';
import type { ReplayEntry } from '../sim/replay';
import { createState } from '../sim/create';
import { linksFrom } from '../sim/step';
import { laneStalemate } from '../sim/index';
import { TRIPLE_STREAM_LINKS } from '../economy/achievements';
import { getOutcome } from '../sim/outcome';
import { LEVEL_META, levelIndex } from '../levels/index';
import { aiModule } from './ai';
import type { View } from '../render/view';
import { applyTransform, clipToMap, hudAnchors, toHudSpace } from '../render/view';
import { drawGame } from '../render/draw';
import { BAND_TOWER_REACH, BOOSTERS, HUD, PAUSE, TOWER_HIT_RADIUS } from '../render/layout';
import { playCamera, proj, setPlayFit, unproj } from '../render/camera';
import type { Rect } from '../render/widgets';
import { hitRect } from '../render/widgets';
import { ParticleSystem, prefersReducedMotion } from '../render/particles';
import type { HudPlayUi } from '../render/hud';
import { STALEMATE_CARD_S, STALL, drawStallCard, hudOverlaysLoaded, lessonCardLayout, warmHudOverlays } from '../render/hud';
import type { PointerPoint } from '../input/pointer';
import { PlayGestures, hitTower } from '../input/pointer';
import { GameLoop } from './loop';
import { starsFor, writeSave } from './save';
import type { App, Screen, StartOptions } from './screens';
import { Toast } from './screens';
import type { ResultInfo, ResultScreen } from './result';
import { logResultDiag, makeResultScreen, queueResultDiag, resultChunkFailures, warmResultChunk } from './resultChunk';
import type { Tutorial, TutorialStep } from './tutorial';
import { stepTowerId, tutorialFor } from './tutorial';
import { drawTutorial } from '../render/tutorialDraw';
import { TUTORIAL_CHUNK, loadTutorialSteps, needsTutorialSteps, tutorialStepsLoaded } from './tutorialChunk';
import { chunkBackoff } from '../lazyChunk';
import type { BoosterKind, BoosterWallet } from './boosters';
import { BOOSTER_KINDS, allBoosterStatus, boosterStatus, canUseBooster } from './boosters';
import { modifiersFromSave } from './upgrades';
import { boosterPrice, equippedSkin } from '../economy/entitlements';
import { canShowRewarded, showRewarded } from '../economy/adsFlow';
import type { ResultEarnings } from '../economy/wallet';
import { recordResult, spendGold } from '../economy/wallet';
import type { MatchSummary } from '../economy/achievements';
import { L3_LEVEL, emptyMatch, evaluateAchievements } from '../economy/achievements';
import { CRYSTAL_SERVICES } from '../economy/catalog';
import type { DailyChallenge, WeeklyChallenge } from '../daily/challenge';
import type { ChallengeChunk } from './challengeChunk';
import { challengeChunk, challengeChunkFailures, loadChallengeChunk, warmChallengeChunk } from './challengeChunk';
import { isMuted, onSimEvents, onSimFrame, playSfx, resetAudioLevel, toggleMuted } from '../audio/index';
import { hapticCapture } from '../native/index';
import { t } from './i18n';

/** Player-side bot for the debug autoplay (the reference player's signature). */
export type PlayerBot = (state: GameState, rng: Rng) => Command[];

/** Transient visual effect driven by sim events (capture flash / death puff). */
interface Effect {
  x: number;
  y: number;
  color: string;
  bornMs: number;
  lifeMs: number;
  kind: 'ring' | 'puff';
}

/**
 * One entry of the continue ring (ECONOMY.md §3.5): the sim state plus the AI / autoplay rng
 * streams, which live outside `GameState` and must rewind with it so a replayed stretch stays
 * deterministic. `time` mirrors `state.time` for `SnapshotRing`.
 */
interface Snapshot {
  time: number;
  state: GameState;
  rng: { player: number; enemies: Record<string, number> };
  /** REV-109: the achievement facts as of `time` (cloned by the ring with the state). */
  match: MatchSummary;
}

/** Sim ms a player stream may run without landing anything before the stalemate hint may fire (FE-1 / BUG-13). */
export const STALEMATE_HINT_MS = 8000;

/**
 * Stalemate hint (FE-1, GDD §2.0b "Structural consequence"): equal streams on one lane cancel
 * forever, and a first-time player does not realise the stream must be stopped and re-aimed.
 * One window per player link (keyed `from->to`): it opens at the link's creation and restarts on
 * every `landed` event of the player's on the link's target; once it has run `STALEMATE_HINT_MS`
 * of sim time and the sim reports the lane as a stalemate (`laneStalemate`), the hint fires — once
 * per link. A link that ends drops its window, so a re-created link gets a fresh chance.
 * BUG-14: when the opposing stream meets the player's units on the spawn tick, they die before
 * `laneStalemate` (which reads surviving units at tick end) can see them — so a clash death of a
 * player unit on the link's lane (`onClash`) counts as "opposing stream seen" for the next check.
 * Disabled on the tutorial's first level. Pure bookkeeping: the sim is only read.
 */
export class StalemateWatch {
  private readonly lanes = new Map<string, { to: string; since: number; shown: boolean }>();
  /** Lanes on which a player unit died in a clash since the last `check`. */
  private readonly clashed = new Set<string>();

  constructor(
    private readonly enabled: boolean,
    private readonly isStalemate: (state: GameState, link: Link) => boolean = laneStalemate,
  ) {}

  /** Something of the player's landed on `towerId` at sim time `time`: the windows of the links into it restart. */
  onLanded(towerId: string, time: number): void {
    for (const w of this.lanes.values()) if (w.to === towerId) w.since = time;
  }

  /** A player unit died in a clash on `roadId`: the lane carries an opposing stream even if nothing survives the tick. */
  onClash(roadId: string): void {
    this.clashed.add(roadId);
  }

  /** Once per tick. Returns the (at most one) player link whose hint fires now, or null. */
  check(state: GameState): Link | null {
    const live = new Set<string>();
    let fire: Link | null = null;
    for (const link of state.links) {
      if (link.owner !== 'player') continue;
      const key = `${link.from}->${link.to}`;
      live.add(key);
      let w = this.lanes.get(key);
      if (!w) {
        w = { to: link.to, since: link.createdMs, shown: false };
        this.lanes.set(key, w);
      }
      if (!this.enabled || w.shown || fire !== null || state.time - w.since < STALEMATE_HINT_MS) continue;
      if (this.clashed.has(link.roadId) || this.isStalemate(state, link)) {
        w.shown = true;
        fire = link;
      }
    }
    for (const key of this.lanes.keys()) if (!live.has(key)) this.lanes.delete(key); // the link ended: forget it
    this.clashed.clear();
    return fire;
  }
}

/** AUD-B11 (GDD §4): the lesson card's fade after the first input — presentation only, the sim starts at once. */
export const LESSON_FADE_MS = 250;
/**
 * AUD-F4: real ms between the outcome and the result screen (dim + card) so the last capture is seen;
 * the world keeps drawing (the capture effect, the confetti spawned at the outcome) and input is
 * ignored meanwhile. Reduced motion and a Retreat go to the result at once.
 */
export const RESULT_BEAT_MS = 600;
/** AUD-B2 / A11 (GDD §2.4): sim ms without any capture before the "Nothing is changing" card. */
export const STALEMATE_CARD_MS = STALEMATE_CARD_S * 1000;
/** The card is never shown below this level (the tutorial band, GDD §2.4). */
export const STALEMATE_CARD_FROM_LEVEL = 9;

/**
 * "Nothing is changing" card bookkeeping (AUD-B2 / A11, GDD §2.4): one window that opens at the sim
 * start and restarts on every `capture` event (any tower, any owner), on "Keep playing" and on a
 * Continue rewind. Once it has run `STALEMATE_CARD_MS` of sim time the card is due — at most once per
 * window. Pure bookkeeping over sim time; the sim never sees it.
 */
export class StalemateCardWatch {
  private since = 0;
  private shown = false;

  constructor(readonly enabled: boolean) {}

  /** A new window from sim time `time` (sim start, a capture, Keep playing, a Continue). */
  restart(time: number): void {
    this.since = time;
    this.shown = false;
  }

  /** True once per window, when the window has run `STALEMATE_CARD_MS` at sim time `time`. */
  due(time: number): boolean {
    if (!this.enabled || this.shown || time - this.since < STALEMATE_CARD_MS) return false;
    this.shown = true;
    return true;
  }
}

/** The stalemate card's choices; `outside` = a tap off the card (Keep playing, GDD §2.4). */
type StallButton = 'keep' | 'restart' | 'retreat' | 'outside';

/**
 * Tappable things on the play HUD bands (BUG-36: each acts only for a press that began on it). The
 * STREAMS and coin pills are labels (no tap area); a press on them is still the band's, never the world's.
 */
type HudButton = 'pause' | 'mute' | 'menu' | BoosterKind;

export class PlayScreen implements Screen {
  readonly name = 'play' as const;
  readonly loop: GameLoop;
  readonly gestures: PlayGestures;
  private readonly effects: Effect[] = [];
  /** Toy-look particles (render/particles.ts); fed straight from the loop's event hook. */
  private readonly particles = new ParticleSystem();
  private enemyRngs = new Map<string, Rng>();
  private playerRng: Rng;
  /**
   * SIM-R1 replay record of this match: every command the loop applied, in order, with its tick time
   * (`sim/replay.ts` `ReplayEntry`; `a: 1` = produced by the AI hook — enemies, autoplay, the lose bot).
   * A plain push per command; the debug surface (`getReplay`) serializes it on demand. SIM-R3: a Continue
   * rewind is logged as its own entry (`{ t: <defeat time>, r: { toMs, freezeMs, infantry } }`,
   * `resumeFromSnapshot`) after the abandoned future's commands; `runReplay` replays it (the record verifies).
   */
  readonly replayLog: ReplayEntry[] = [];
  /** Debug-only command sources (src/debug.ts): the reference player (autoplay) and "auto lose"; null when off. */
  private playerBot: PlayerBot | null = null;
  private loseBot: ((state: GameState) => Command[]) | null = null;
  private finishedHandled = false;
  private nowMs = 0;
  private earnings: ResultEarnings = { stars: 0, gold: 0, crystals: 0, notes: [], replayCapped: false };
  private tutorial: Tutorial | null;
  /** PERF-10: a first play of levels 2–4 whose tutorial-steps chunk was not in at the start (`lateTutorial`). */
  private tutorialLate: boolean;
  private tutorialLoading = false;
  /** GD-5f: `hint.supplyLine` was shown this match (or the tutorial's supply-line step taught that link). */
  private supplyHintDone = false;
  /** BUG-50 / BUG-51: the last tutorial step whose `select` was applied. */
  private selectedFor: TutorialStep | null = null;
  /** Airstrike targeting mode (M3-1): the next tap on an enemy tower fires, anywhere else cancels. */
  targeting = false;
  private pressedBooster: BoosterKind | null = null;
  /** FEEL-1-5: the last booster cast (the HUD pops and bursts the button from `at`, the frame clock). */
  private cast: { kind: BoosterKind; at: number } | null = null;
  /**
   * Where the current press began (BUG-36 / BUG-37): `world` = handed to the gestures (a tap / drag /
   * swipe there always ends through `gestures.up` / `cancel`, wherever the finger lifts); `hud` = on
   * the HUD bands, with the button it started on (null once the finger left it); `target` = an
   * airstrike-targeting tap; `card` = while paused, with the pause card's button it started on
   * (AUD-U7); null = no press (hover moves, a lift whose down was never seen).
   */
  private press:
    | { kind: 'world' }
    | { kind: 'hud'; button: HudButton | null }
    | { kind: 'target' }
    | { kind: 'card'; button: Rect | null }
    | { kind: 'stall'; button: StallButton | null }
    | null = null;
  /** AUD-B11: the lesson card holds the match — no tick runs until the first input (`startMatch`). */
  private held = true;
  /** `nowMs` of the first input (the lesson card's fade starts there), or null while held. */
  private cardGoneAt: number | null = null;
  /** The lesson card's rect this frame (HUD layout space, top band frame), for the "tap on the card" start. */
  private cardRect: Rect | null = null;
  /** AUD-B2 / A11: the "Nothing is changing" card is up (the sim is held while it is). */
  private stallUp = false;
  private readonly stallWatch: StalemateCardWatch;
  /** The player chose Retreat on the stalemate card: the match ends as a defeat (GDD §2.4). */
  private retreated = false;
  /**
   * AUD-F4: the result waiting out `RESULT_BEAT_MS` from the outcome (`nowMs`) — and, PERF-11, for the
   * lazy result chunk when it is not in by then (`failures`: the chunk's download failures already toasted).
   * FEEL-1-8: `screen`, built half way through the beat (`ResultScreen.warm`), is the one shown.
   */
  private pendingResult: { info: ResultInfo; at: number; failures: number; diag: boolean; screen?: ResultScreen | null } | null = null;
  /**
   * PERF-16: a Daily / Weekly outcome waiting for the challenge rules chunk (src/ui/challengeChunk.ts) before it
   * is booked: `at` is the outcome's `nowMs` (the result beat counts from there, so a chunk that lands inside the
   * beat changes nothing on screen), `failures` the chunk's failed downloads already toasted.
   */
  private pendingBook: { at: number; failures: number } | null = null;
  /** This attempt already used its "Reinforcements" continue (ECONOMY.md §3.5) — offered once per attempt. */
  private continued: boolean;
  /** State + rng snapshots of the last `C.SNAPSHOT_CAPACITY_MS` of sim time, one per `C.SNAPSHOT_INTERVAL_MS`. */
  private readonly ring = new SnapshotRing<Snapshot>();
  /** Sim ms discarded by continues: the star clock is `state.time + rewoundMs` (continuing never improves it). */
  private rewoundMs = 0;
  /**
   * REV-4: a rewarded video for a free booster charge is in flight — its own hold, like `held` /
   * `stallUp`: no tick runs, no card is drawn (the ad covers the screen), all input is ignored.
   * `loop.paused` is left alone so the pause card, its hit tests and its focus items stay off.
   */
  private adPending = false;
  /** REV-4: `pause()` came in during the ad (app sent to background): the pause card opens after it. */
  private pauseAfterAd = false;
  /** AUD-B6: boosters this try paid for (charges or gold), for the diagnostics row. */
  boosters = 0;
  readonly toast = new Toast();
  /** Stalemate hint bookkeeping (FE-1): fed by `landed` events, checked after every sim frame. */
  private readonly stalemate: StalemateWatch;
  /** Debug (e2e): throw every garrison at the enemy each AI tick so the level is lost quickly. */
  /** Facts about this match for the achievement rules (ECON-4), collected from sim events. */
  readonly match: MatchSummary = emptyMatch();
  /** Daily Challenge match (GDD §7): fixed twist modifiers, no upgrades or continues; boosters on (AUD-B8). */
  readonly challenge: DailyChallenge | null;
  /** Weekly Challenge match (GDD §8): the same fixed-match rules as `challenge`, booked per week. */
  readonly weekly: WeeklyChallenge | null;
  /** Yesterday's map (DAILY-6): `challenge` is yesterday's and the result writes nothing. */
  readonly practice: boolean;
  /**
   * AUD-U9 (GDD §4): levels 1–4 (never a daily / weekly: their pool starts at 9) on a save that never had
   * gold — 0 gold and level 1 not cleared (its first win pays gold, so a clear with 0 gold left means it
   * was spent on boosters): no booster bar and no coin pill, and a tap on a booster rect or a booster
   * hotkey does nothing (`useBooster`). Fixed for the match (gold only changes through a booster, or at
   * the result). Pre-paid charges are not checked: before the first win they can only come from the
   * 60-crystal crate, and they are kept for the bar's first showing.
   */
  readonly bare: boolean;

  constructor(
    private readonly app: App,
    readonly level: LevelDef,
    seed: number = (Date.now() >>> 0) || 1,
    speed = 1,
    opts: StartOptions = {},
  ) {
    this.challenge = opts.challenge ?? null;
    this.weekly = opts.weekly ?? null;
    this.practice = opts.practice === true && this.challenge !== null;
    if (this.practice) this.toast.show(t('daily.yesterdayNoReward'), 'ok', performance.now(), 3200);
    this.continued = opts.reinforcements === true && !this.fixed;
    this.bare = level.id < 5 && !app.save.gold && !app.save.stars[1];
    this.loop = new GameLoop({
      beforeTick: (s) => this.runAi(s),
      onCommand: (c, t, a) => void this.replayLog.push({ t, c, a }),
      onEvents: (ev) => {
        this.particles.onEvents(ev, this.state, this.app.palette(), this.nowMs);
        this.onEvents(ev);
      },
    });
    this.loop.speed = speed;
    // Commander upgrades are sim input, fixed for the whole match. The bonus garrison is only the
    // fallback continue (no usable snapshot): the normal continue rewinds instead (`resumeFromSnapshot`).
    // A challenge is equal for everyone: the twist's modifiers stand in for the commander upgrades.
    const twist = this.challenge?.twist ?? this.weekly?.twist;
    const modifiers = twist ? { ...twist.modifiers } : modifiersFromSave(app.save, this.continued ? CRYSTAL_SERVICES.continue.bonusInfantry : 0);
    this.loop.load(createState(level, seed, modifiers));
    setPlayFit(this.state, () => hudAnchors(this.app.view)); // AUD-U21: the camera frames this level's content (AUD-U21b: in the real play band)
    resetAudioLevel();
    const rngs = aiModule().rngsFor(seed, level.enemies);
    this.playerRng = rngs.player;
    rngs.enemies.forEach((rng, owner) => this.enemyRngs.set(owner, rng));
    const stars = app.save.stars[String(level.id)] ?? 0;
    this.tutorial = tutorialFor(level.id, stars);
    this.tutorialLate = this.tutorial === null && needsTutorialSteps(level.id, stars);
    this.stalemate = new StalemateWatch(level.id !== 1); // the first tutorial level teaches one stream, no hint there
    this.stallWatch = new StalemateCardWatch(level.id >= STALEMATE_CARD_FROM_LEVEL);
    warmResultChunk(); // PERF-11: the result screen chunk (normally in already from the title's idle preload)
    if (this.challenge || this.weekly) warmChallengeChunk(); // PERF-16: the challenge result rules (normally in with the level map)
    this.gestures = new PlayGestures({
      getState: () => (this.over ? null : this.loop.state),
      limitHintText: (n) => t('hint.linkLimit', { n }),
      blockedHintText: () => t('hint.blocked'),
      emptyHintText: () => t('hint.empty'),
      fullTopHintText: () => t('hint.fullTop'),
      viewScale: () => this.app.view.scale, // AUD-U3: the drag slop is measured on the screen
      // the drawn-building capsule on the flat map too (ART-24: the roof of a zoomed tower takes a tap)
      hitProjection: () => {
        const cam = playCamera();
        return (x, y) => proj(cam, x, y);
      },
      onCommand: (cmd) => {
        const step = this.tutorialStep();
        this.tutorial?.onCommand(cmd, this.state);
        // GD-5f: the link that completes the supply-line step raises no `hint.supplyLine` (the step was the lesson)
        if (step?.supplyLine && cmd.type === 'link' && this.tutorialStep() !== step) this.supplyHintDone = true;
        this.command(cmd);
      },
    });
  }

  /** A player command (gesture, booster): the first one also starts a held match (AUD-B11). */
  private command(cmd: Command): void {
    this.startMatch();
    this.loop.enqueue(cmd);
  }

  /** The tutorial step currently on screen (null when none / paused / finished / the lesson card is still up or fading — AUD-B11). */
  /** Debug: the tutorial's step index (gated or not), null without a tutorial. */
  tutorialStepIndex(): number | null {
    return this.tutorial ? this.tutorial.stepIndex : null;
  }

  tutorialStep(): TutorialStep | null {
    if (!this.tutorial || this.loop.paused || this.adPending || this.over || this.stallUp || this.lessonCardAlpha(this.nowMs) > 0) return null;
    return this.tutorial.current(this.state);
  }

  /** The match is over: the sim decided it, or the player retreated (GDD §2.4). */
  get over(): boolean {
    return this.retreated || this.loop.finished;
  }

  /** The outcome the UI shows: a Retreat is a defeat at the current sim time. */
  outcome(): Outcome {
    return this.retreated ? 'lost' : getOutcome(this.state);
  }

  /** AUD-B11: the lesson card still holds the match (no first input yet). */
  get cardUp(): boolean {
    return this.held;
  }

  /** AUD-B2 / A11: the "Nothing is changing" card is on screen. */
  get stalemateCardUp(): boolean {
    return this.stallUp;
  }

  /**
   * AUD-B11 (GDD §4): end the lesson card's hold — the sim runs from the next frame (the first input's
   * frame), the card fades over `LESSON_FADE_MS` (reduced motion: gone at once). Called by the first
   * press on the map or the card, the first player command and the debug bots / `startMatch` hook.
   * False when the match was already running.
   */
  startMatch(): boolean {
    if (!this.held) return false;
    this.held = false;
    this.cardGoneAt = this.nowMs;
    this.stallWatch.restart(this.state.time);
    return true;
  }

  /** The lesson card's opacity at `nowMs`: 1 while held, then the fade, 0 once gone. */
  private lessonCardAlpha(nowMs: number): number {
    if (this.held) return 1;
    if (this.cardGoneAt === null || prefersReducedMotion()) return 0;
    return Math.max(0, Math.min(1, 1 - (nowMs - this.cardGoneAt) / LESSON_FADE_MS));
  }

  get state(): GameState {
    return this.loop.state!;
  }

  /** Match clock for stars and results: sim time plus whatever the continue rewound (ECONOMY.md §3.5). */
  elapsedMs(): number {
    return this.state.time + this.rewoundMs;
  }

  /** Whether the once-per-attempt "Reinforcements" continue was already used. */
  get hasContinued(): boolean {
    return this.continued;
  }

  private snapshot(): Snapshot {
    const enemies: Record<string, number> = {};
    for (const [owner, rng] of this.enemyRngs) enemies[owner] = rng.state;
    return { time: this.state.time, state: this.state, rng: { player: this.playerRng.state, enemies }, match: this.match };
  }

  /**
   * "Reinforcements" continue (ECONOMY.md §3.5): rewind to the snapshot `C.CONTINUE_REWIND_MS` before
   * the defeat, restore the rng streams, grant the free Freeze + infantry (`applyContinue`) and resume
   * on this screen with the tutorial and HUD intact. Returns false — and changes nothing — when the
   * continue was used, the level is still running, or no snapshot with a player tower exists (the
   * caller then falls back to a restart with the bonus garrison).
   */
  resumeFromSnapshot(): boolean {
    if (this.continued || this.retreated || !this.loop.finished) return false;
    const snap = this.ring.rewind(C.CONTINUE_REWIND_MS);
    if (!snap) return false;
    const restored = applyContinue(snap.state);
    if (!restored) return false;
    this.replayLog.push({ t: this.state.time, r: { toMs: restored.time, freezeMs: C.CONTINUE_FREEZE_MS, infantry: C.CONTINUE_INFANTRY } }); // SIM-R3
    this.rewoundMs += this.state.time - restored.time;
    // REV-109: the facts `evaluateAchievements` reads at the result describe the kept timeline only — a fortress /
    // tank factory capture, an L3 upgrade, a lost tower or a triple stream in the abandoned future never happened,
    // so they rewind with the state. What was really spent or seen stays: `boosters` (gold / charges paid),
    // `supplyHintDone` (the hint was on screen), `rewoundMs` (the star clock).
    Object.assign(this.match, snap.match);
    this.playerRng.state = snap.rng.player;
    for (const [owner, rng] of this.enemyRngs) {
      const saved = snap.rng.enemies[owner];
      if (saved !== undefined) rng.state = saved;
    }
    this.continued = true;
    this.finishedHandled = false;
    this.pendingResult = null;
    this.pendingBook = null;
    this.stallUp = false;
    this.stallWatch.restart(restored.time); // GDD §2.4: a Continue restarts the stalemate window
    this.targeting = false;
    this.pressedBooster = null;
    this.effects.length = 0;
    this.gestures.reset();
    this.loop.load(restored); // also drops queued commands and unpauses
    this.ring.record(this.snapshot()); // the abandoned future is forgotten; the rewound state is the new base
    resetAudioLevel();
    playSfx('reward');
    this.app.go(this);
    return true;
  }

  /* ----- AI wiring: every C.AI_TICK_MS of sim time the loop applies these right before the tick ----- */
  private runAi(state: GameState): Command[] | undefined {
    const ai = aiModule();
    if (!ai.isAiTick(state)) return undefined;
    const cmds: Command[] = [];
    for (const enemy of state.enemies) {
      const rng = this.enemyRngs.get(enemy.owner);
      if (rng) cmds.push(...ai.enemyCommands(state, enemy, rng, undefined, this.level.ai)); // LV-13: the level's own switch (none set)
    }
    if (this.playerBot) cmds.push(...this.playerBot(state, this.playerRng));
    if (this.loseBot) cmds.push(...this.loseBot(state));
    return cmds;
  }

  /** Debug (e2e autoplay): a bot that issues the player's commands on every AI tick, or null to stop. */
  setPlayerBot(bot: PlayerBot | null): void {
    this.playerBot = bot;
    if (bot) this.startMatch(); // a programmatic player counts as the first input (AUD-B11)
  }

  /** Debug (e2e "auto lose"): a command source that throws the level, or null to stop. */
  setLoseBot(bot: ((state: GameState) => Command[]) | null): void {
    this.loseBot = bot;
    if (bot) this.startMatch();
  }

  setSpeed(n: number): void {
    this.loop.speed = Math.max(0.1, Math.min(20, n));
  }

  private onEvents(events: SimEvent[]): void {
    const pal = this.app.palette();
    const m = this.match;
    for (const ev of events) {
      if (ev.type === 'capture') {
        warmHudOverlays(); // the result card's chunk (PERF-6): a capture means an outcome is on its way
        if (ev.by === 'player' && this.app.save.settings.haptics !== false) hapticCapture(); // AUD-U20: Settings → Vibration
        if (ev.from === 'player') m.lostTower = true;
        const t = this.state.towers[ev.towerId];
        if (t && ev.by === 'player') {
          if (t.kind === 'fortress') m.capturedFortress = true;
          if (t.kind === 'tankFactory') m.capturedTankFactory = true;
        }
        if (t) this.effects.push({ x: t.x, y: t.y, color: pal.owners[ev.by], bornMs: this.nowMs, lifeMs: 450, kind: 'ring' });
        this.stallWatch.restart(this.state.time); // any owner change restarts the stalemate window (GDD §2.4)
      } else if (ev.type === 'unitDied') {
        this.effects.push({ x: ev.x, y: ev.y, color: pal.owners[ev.owner], bornMs: this.nowMs, lifeMs: 300, kind: 'puff' });
        if (ev.owner === 'player' && ev.cause === 'clash') this.stalemate.onClash(ev.roadId);
      } else if (ev.type === 'upgrade') {
        const t = this.state.towers[ev.towerId];
        if (t?.owner === 'player' && ev.level >= L3_LEVEL) m.upgradedToL3 = true;
        if (t) this.effects.push({ x: t.x, y: t.y, color: pal.star, bornMs: this.nowMs, lifeMs: 350, kind: 'ring' });
      } else if (ev.type === 'linked') {
        if (ev.owner === 'player') {
          // its `send` tick (manual or autoplay) is the recipes chunk's (sfxRules.ts, FEEL-1-9)
          if (linksFrom(this.state, ev.from).length >= TRIPLE_STREAM_LINKS) m.tripleStream = true;
          this.confirmSupplyLine(ev.from, ev.to);
        }
      } else if (ev.type === 'unlinked') {
        if (ev.owner === 'player' && ev.reason === 'manual') playSfx('button'); // auto-ends (target full, source empty / lost) stay silent
      } else if (ev.type === 'landed') {
        if (ev.owner === 'player') this.stalemate.onLanded(ev.towerId, this.state.time);
      }
    }
    onSimEvents(events, this.state);
  }

  /**
   * GD-5f (GDD §3.11 b): the first player supply line of the match — a link the sim made a relay
   * (rule 13) — is confirmed once in the hint bubble over the full tower it runs into. Not while the
   * tutorial's supply-line step (level 2) is on screen: that step already asks for it.
   */
  private confirmSupplyLine(from: string, to: string): void {
    if (this.supplyHintDone || !this.state.links.some((l) => l.owner === 'player' && l.from === from && l.to === to && l.relay)) return;
    this.supplyHintDone = true;
    if (!this.tutorialStep()?.supplyLine) this.gestures.notify(t('hint.supplyLine'), to, this.nowMs);
  }

  /**
   * BUG-50 / BUG-51: a step's `select` sets the selection its instruction assumes, once — the first frame
   * the step is on screen while no press is under way (a press keeps the selection it started with).
   */
  private applyStepSelection(): void {
    const step = this.tutorialStep();
    if (!step?.select || step === this.selectedFor || this.press !== null) return;
    this.selectedFor = step;
    const id = step.select(this.state);
    this.gestures.selectedTowerId = id !== null && this.state.towers[id]?.owner === 'player' ? id : null;
  }

  /** PERF-10: the level 2–4 steps arrived after the start (late or failed chunk): the tutorial begins now. */
  private lateTutorial(): void {
    if (tutorialStepsLoaded()) {
      this.tutorialLate = false;
      this.tutorial = tutorialFor(this.level.id, 0);
    } else if (!this.tutorialLoading && !chunkBackoff(TUTORIAL_CHUNK)) {
      this.tutorialLoading = true;
      const done = (): void => {
        this.tutorialLoading = false;
      };
      loadTutorialSteps().then(done, done);
    }
  }

  update(dtMs: number, nowMs: number): void {
    this.nowMs = nowMs;
    this.gestures.tick(nowMs);
    if (this.tutorialLate) this.lateTutorial();
    this.tutorial?.onSelect(this.gestures.selectedTowerId, this.state);
    // a step on screen for TUTORIAL_STEP_TIMEOUT_MS without completion gives way (BUG-33: no overlay softlock)
    if (this.tutorialStep()) this.tutorial?.elapse(dtMs, this.state);
    this.applyStepSelection();
    // AUD-B11: nothing ticks while the lesson card holds the match; AUD-B2: nor while the stalemate card is up; REV-4: nor during an ad
    if (!this.held && !this.stallUp && !this.adPending && !this.retreated && this.loop.advance(dtMs) > 0) {
      this.ring.record(this.snapshot()); // the ring clones at most once per interval
      if (this.stalemate.check(this.state)) {
        this.toast.show(t('hint.stalemate'), 'error', nowMs, 3200);
        playSfx('stalemate');
      }
      // the card's strings and drawer are the overlay chunk's (warmed at level start): due only once it is in
      if (!this.loop.finished && hudOverlaysLoaded() && this.stallWatch.due(this.state.time)) this.openStall();
    }
    onSimFrame(this.state); // own-unit arrivals are detected by diffing units (no sim event for them)
    if (this.over && !this.finishedHandled) {
      this.finishedHandled = true;
      warmHudOverlays(); // outcome decided: a last chance for the result card to land before its first frame
      this.finish();
    }
    if (this.pendingBook) this.awaitChallengeChunk(this.pendingBook); // PERF-16: books (and starts presenting) once the chunk is in
    // AUD-F4: the result screen follows the outcome after the beat (PERF-11: once its chunk is in)
    const pending = this.pendingResult;
    if (pending && nowMs - pending.at >= RESULT_BEAT_MS) this.showResult(pending);
    // FEEL-1-8: half way through the beat the card's first-frame work (share chunk, the drawer's first pass) is done off screen
    else if (pending && nowMs - pending.at >= RESULT_BEAT_MS / 2) (pending.screen ??= makeResultScreen(this.app, pending.info))?.warm();
  }

  /**
   * PERF-11: open the result screen when its lazy chunk is in; otherwise keep the beat's undimmed frame
   * (`pendingResult` stays set, input stays ignored), re-request the chunk under the back-off and say
   * so once per failed download. Platform back leaves for the map after a failure (the result is booked;
   * REV-86: the diagnostics row still waiting goes to `queueResultDiag`).
   */
  private showResult(pending: { info: ResultInfo; at: number; failures: number; diag: boolean; screen?: ResultScreen | null }): boolean {
    const screen = pending.screen ?? makeResultScreen(this.app, pending.info);
    if (!screen) {
      warmResultChunk();
      const failures = resultChunkFailures();
      if (failures > pending.failures) this.toast.show(t('common.loadFailed'), 'error', this.nowMs);
      pending.failures = failures;
      return false;
    }
    // AUD-B6: the diagnostics row, once, through the chunk that is in now (QA-49-2: a failed download only delays it;
    // REV-86: `back` after one hands it to the loader instead)
    if (pending.diag) pending.diag = !logResultDiag(this.app.save, pending.info, this);
    this.pendingResult = null;
    this.app.go(screen);
    return true;
  }

  /**
   * PERF-16: the outcome of a challenge match waits for the challenge rules chunk. Once it is in, `finish`
   * books and presents the result (the beat counted from the outcome); until then re-request it under the
   * back-off and show the load-failed toast once per failed download. The world frame stays as the beat's;
   * after a failed download platform back leaves for the map unbooked (REV-84, `back`).
   */
  private awaitChallengeChunk(book: { at: number; failures: number }): void {
    if (challengeChunk()) {
      this.finish();
      return;
    }
    warmChallengeChunk();
    const failures = challengeChunkFailures();
    if (failures > book.failures) this.toast.show(t('common.loadFailed'), 'error', this.nowMs);
    book.failures = failures;
  }

  /* ----- "Nothing is changing" card (AUD-B2 / A11, GDD §2.4) ----- */

  private openStall(): void {
    this.stallUp = true;
    this.targeting = false;
    this.pressedBooster = null;
    this.gestures.cancel();
    playSfx('stalemate');
  }

  /** Keep playing: the card closes, the sim resumes and the 45 s window restarts. */
  keepPlaying(): void {
    if (!this.stallUp) return;
    this.stallUp = false;
    this.stallWatch.restart(this.state.time);
    playSfx('button');
  }

  /** Retreat: the match ends as a defeat at the current sim time (the loss result flow, no Continue). */
  retreat(): void {
    if (!this.stallUp || this.over) return;
    this.stallUp = false;
    this.retreated = true;
    playSfx('button');
  }

  private stallAction(b: StallButton): void {
    if (b === 'restart') this.restart();
    else if (b === 'retreat') this.retreat();
    else this.keepPlaying();
  }

  /** The stalemate card's button under `p`, `outside` off the card, null on the card between buttons. */
  private stallButtonAt(p: PointerPoint): StallButton | null {
    const v = this.app.view;
    if (hitRect(v, STALL.keep, p.x, p.y)) return 'keep';
    if (hitRect(v, STALL.restart, p.x, p.y)) return 'restart';
    if (hitRect(v, STALL.retreat, p.x, p.y)) return 'retreat';
    const c = STALL.card;
    return p.x >= c.x && p.x <= c.x + c.w && p.y >= c.y && p.y <= c.y + c.h ? null : 'outside';
  }

  /** Gold, discounted prices, pre-paid charges and the free-charge video offer for the booster bar. */
  private wallet(): BoosterWallet {
    const save = this.app.save;
    return {
      gold: save.gold,
      prices: { overdrive: boosterPrice(save, 'overdrive'), freeze: boosterPrice(save, 'freeze'), airstrike: boosterPrice(save, 'airstrike') },
      charges: save.charges,
      adOffer: !this.adPending && canShowRewarded(this.app.ads, save, 'rv_free_booster'),
    };
  }

  /** A daily or weekly challenge: equal for everyone (no upgrades, continue, skip; NEXT → the map). Boosters: weekly only off. */
  private get fixed(): boolean {
    return this.challenge !== null || this.weekly !== null;
  }

  private buildUi(): HudPlayUi {
    const outcome = this.outcome();
    const idx = levelIndex(this.level.id);
    const twist = this.challenge?.twist ?? this.weekly?.twist;
    return {
      hud: {
        boosters: this.weekly ? [] : allBoosterStatus(this.state, this.wallet()), // AUD-B8: the daily has them
        bare: this.bare,
        challenge: twist ? { twist: t(`daily.twist.${twist.id}`), weekly: this.weekly !== null } : undefined,
        targeting: this.targeting,
        muted: isMuted(),
        pressedBooster: this.pressedBooster,
        cast: this.cast,
        streams: this.state.links.filter((l) => l.owner === 'player').length,
        wallet: { gold: this.app.save.gold, crystals: this.app.save.crystals },
        toast: this.toast.opts(this.nowMs),
      },
      skin: equippedSkin(this.app.save),
      clockMs: this.elapsedMs(),
      cardUp: this.held,
      cardFade: this.lessonCardAlpha(this.nowMs),
      resultBeat: this.pendingResult !== null || this.pendingBook !== null || undefined,
      level: this.level,
      palette: this.app.palette(),
      alpha: this.loop.alpha,
      selectedTowerId: this.gestures.selectedTowerId,
      hoverTowerId: this.gestures.hoverTowerId,
      pressedTowerId: this.gestures.pressedTowerId,
      drag: this.gestures.drag ?? undefined,
      swipeTrail: this.gestures.trail,
      paused: this.loop.paused && !this.adPending, // REV-4: never the pause card under an ad
      limitHint: this.gestures.limitHint ?? undefined,
      limitHintText: this.gestures.limitHintText || undefined,
      outcome,
      stars: outcome === 'won' ? starsFor(this.level, this.elapsedMs()) : 0,
      hasNext: this.fixed ? true : idx >= 0 && idx + 1 < LEVEL_META.length,
      speed: this.loop.speed,
      coinsEarned: this.earnings.gold,
      coinsTotal: this.app.save.gold,
      particles: this.particles,
      shake: this.app.save.settings.shake, // AUD-F18: Settings → Screen shake (absent = on)
    };
  }

  private finish(): void {
    const outcome = this.outcome();
    if (outcome === 'playing') return;
    const elapsed = this.elapsedMs();
    this.match.outcome = outcome;
    this.match.levelId = this.level.id;
    this.match.timeMs = elapsed;
    // PERF-16: the challenge / weekly rules are a lazy chunk; not in yet → hold the beat and book once it lands
    const rules = this.challenge || this.weekly ? challengeChunk() : null;
    if ((this.challenge || this.weekly) && !rules) {
      this.pendingBook ??= { at: this.nowMs, failures: 0 };
      warmChallengeChunk();
      return;
    }
    const bookedAt = this.pendingBook?.at;
    this.pendingBook = null;
    if (rules && this.challenge && this.practice) {
      // Yesterday's map (DAILY-6, ECONOMY.md §6.1): practice — no reward, streak, best, milestone or
      // achievement; nothing is written, so the save stays byte-identical.
      const daily = rules.practiceResult(this.challenge, this.level, outcome, elapsed);
      this.earnings = { stars: daily.stars, gold: 0, crystals: 0, notes: [], replayCapped: false };
      const ui = this.buildUi();
      this.gestures.reset();
      this.present({ state: this.state, level: this.level, ui, earnings: this.earnings, continued: this.continued, achievements: { unlocked: [], crystals: 0 }, challenge: this.challenge, daily }, bookedAt);
      return;
    }
    if (rules && this.challenge) {
      // Separate path (GDD §7): no level stars, first-clear gold or milestones — the daily reward is
      // paid once per day by `recordChallengeResult`. Achievements run without the match (ECONOMY.md
      // §6.3): only the save counters (`challenge_streak_7`, `challenge_wins_30`, …) can fire here, the
      // match facts (`first_win`, `flawless`, …) stay campaign-only; the grant rides on `achievements`,
      // not on `daily.crystals`.
      const daily = rules.recordChallengeResult(this.app.save, this.challenge, this.level, outcome, elapsed);
      const achievements = evaluateAchievements(this.app.save);
      this.earnings = { stars: daily.stars, gold: daily.gold, crystals: daily.crystals, notes: [], replayCapped: false };
      const ui = this.buildUi();
      this.gestures.reset();
      this.present({ state: this.state, level: this.level, ui, earnings: this.earnings, continued: this.continued, achievements, challenge: this.challenge, daily }, bookedAt);
      return;
    }
    if (rules && this.weekly) {
      // Same separate path for the weekly (GDD §8): gold once per week, crystals once at the 3★ target.
      const weeklyOutcome = rules.recordWeeklyResult(this.app.save, this.weekly, this.level, outcome, elapsed);
      const achievements = evaluateAchievements(this.app.save); // save counters only (`weekly_streak_4`), no match
      this.earnings = { stars: weeklyOutcome.stars, gold: weeklyOutcome.gold, crystals: weeklyOutcome.crystals, notes: [], replayCapped: false };
      const ui = this.buildUi();
      this.gestures.reset();
      this.present({ state: this.state, level: this.level, ui, earnings: this.earnings, continued: this.continued, achievements, weekly: this.weekly, weeklyOutcome }, bookedAt);
      return;
    }
    const first = !this.app.save.stars[this.level.id]; // AUD-B6: before recordResult books the stars
    this.earnings = recordResult(this.app.save, this.level, outcome, elapsed);
    const achievements = evaluateAchievements(this.app.save, this.match);
    const ui = this.buildUi(); // after recordResult so the totals are final
    this.gestures.reset();
    this.present({
      state: this.state,
      level: this.level,
      ui,
      earnings: this.earnings,
      continued: this.continued,
      achievements,
      // GDD §2.4: a Retreat is the player's choice to leave — no Continue offer on its result
      resume: this.retreated ? undefined : () => this.resumeFromSnapshot(),
      retreated: this.retreated || undefined,
      first,
    });
  }

  /**
   * AUD-F4: the result screen after `RESULT_BEAT_MS` of the world still drawing the last capture (the
   * save is already written); at once under reduced motion or after a Retreat (no capture to watch).
   * PERF-11: either way only once the result chunk is in (`showResult`).
   */
  private present(info: ResultInfo, outcomeAt = this.nowMs): void {
    const now = this.retreated || prefersReducedMotion();
    // AUD-B6: the opt-in diagnostics row, booked with the result (src/ui/diagnostics.ts through the result chunk, normally
    // in by now); when the chunk is not in, `showResult` books it the moment it lands (QA-49-2: a one-shot load here lost the
    // row when the download failed at the outcome). Off — the default — never touches the chunk loader (PERF-11's back-off).
    const pending = { info, at: now ? this.nowMs - RESULT_BEAT_MS : outcomeAt, failures: 0, diag: this.app.save.settings.diagnostics === true && !logResultDiag(this.app.save, info, this) };
    if (!now || !this.showResult(pending)) this.pendingResult = pending;
  }

  /**
   * Restart this level; a challenge keeps its seed and twist (src/ui/daily.ts `restartLevel`, PERF-16: through the
   * challenge chunk, normally in since the match start; a failed download says so and the pause menu stays).
   */
  restart(): void {
    if (!this.challenge && !this.weekly) {
      void this.app.startLevel(this.level.id, undefined, undefined); // what `restartLevel` does for a campaign level
      return;
    }
    const run = (m: ChallengeChunk): void => m.restartLevel(this.app, this.level.id, this.challenge, this.weekly, this.practice);
    const rules = challengeChunk();
    if (rules) run(rules);
    else loadChallengeChunk().then(run, () => this.toast.show(t('common.loadFailed'), 'error', this.nowMs));
  }

  draw(view: View, nowMs: number): void {
    const ui = this.buildUi();
    const step = this.tutorialStep();
    // BUG-57: the select hint leaves the bubble room round the step's tower
    if (step) ui.tutorialTowerId = stepTowerId(step, this.state);
    // AUD-B11: where the lesson card is, for the "tap on the card" start (layout as hud.ts draws it)
    this.cardRect = this.held ? (lessonCardLayout(view.ctx, this.state, ui)?.rect ?? null) : null;
    // the tutorial bubble and the stalemate card paint over the HUD, so those frames keep the single-canvas path
    drawGame(view.ctx, this.state, view, ui, nowMs, !step && !this.stallUp);
    this.effects.length = 0; // legacy flat ring/puff list: particles.ts renders these now
    if (this.stallUp) {
      const ctx = view.ctx;
      ctx.save();
      applyTransform(view);
      const press = this.press;
      const b = press?.kind === 'stall' ? press.button : null;
      drawStallCard(ctx, view, ui, b === 'keep' ? STALL.keep : b === 'restart' ? STALL.restart : b === 'retreat' ? STALL.retreat : null);
      ctx.restore();
    } else if (step) {
      const ctx = view.ctx;
      ctx.save();
      applyTransform(view);
      clipToMap(view);
      // GD-5c: the bubble keeps clear of every badge, chip and tower body of this frame (render/tutorialBubble.ts)
      drawTutorial(ctx, this.state, view, ui, step, nowMs, playCamera());
      ctx.restore();
    }
  }

  /* ----- boosters (M3-1) ----- */

  /**
   * `p` in HUD layout coordinates (BUG-34): the bands are anchored to the screen's safe-area edges, so
   * a tap on them is mapped back onto the layout.ts rects; a point on the world comes back unchanged.
   */
  private hudPoint(p: PointerPoint): { x: number; y: number } {
    return toHudSpace(hudAnchors(this.app.view), p.x, p.y);
  }

  /**
   * ART-21: a screen logical point on the world → map coordinates (the camera undone, exactly). The
   * gestures, the hit tests and the drag / swipe previews all work in map coordinates; the renderer
   * draws them back through the same camera, so the line still ends under the finger.
   */
  private toWorld(p: PointerPoint): PointerPoint {
    const cam = playCamera();
    return cam.flat ? p : { ...p, ...unproj(cam, p.x, p.y) };
  }

  /**
   * Layout point → screen logical point (Screen.fromLayout; the debug hooks `toClient` /
   * `layoutToClient` use it): while the world takes input, a map point goes through the camera
   * (ART-21); the HUD bands, the pause card and anything else are drawn untilted and come back
   * unchanged. REV-9: "map point" is decided on the same anchored band as `toLayout` (`inWorld`,
   * HUD.mapTop + a.top..HUD.mapBottom + a.bottom — on a tall phone the world reaches into the room the
   * moved HUD bands left): the point lies in it, or its projection does (so every screen point of the
   * band round-trips: `fromLayout(toLayout(p)) = p`).
   */
  fromLayout(x: number, y: number): { x: number; y: number } {
    if (this.loop.paused || !this.inWorld({ id: 0, x, y, timeMs: 0 })) return { x, y };
    const p = proj(playCamera(), x, y);
    return { x: p.x, y: p.y };
  }

  /** Inverse of `fromLayout` for a point on the world's screen band. */
  toLayout(x: number, y: number): { x: number; y: number } {
    if (this.loop.paused || !this.inWorld({ id: 0, x, y, timeMs: 0 })) return { x, y };
    return unproj(playCamera(), x, y);
  }

  /** Between the two (anchored) HUD bands: where gestures act on the world. */
  private inWorld(p: PointerPoint): boolean {
    const a = hudAnchors(this.app.view);
    return p.y >= HUD.mapTop + a.top && p.y <= HUD.mapBottom + a.bottom;
  }

  /**
   * AUD-U19 (GDD §4): a press where the gestures act — the world, or a band's BAND_TOWER_REACH px next
   * to the map that is on no HUD tap rect and on a tower's hit area (a tower near the map's edge keeps its
   * disc there). The HUD rects keep priority; the lesson card (hud.ts, y 108) lies on the map, below the strip.
   */
  private onWorld(p: PointerPoint): boolean {
    if (this.inWorld(p)) return true;
    const y = this.hudPoint(p).y; // the bands' moved edges mapped back onto HUD.mapTop / HUD.mapBottom (BUG-34)
    return y >= HUD.mapTop - BAND_TOWER_REACH && y <= HUD.mapBottom + BAND_TOWER_REACH && !this.hudButtonAt(p) && !!this.towerAt(p);
  }

  /** The tower whose hit area (pointer.ts `hitTower`, through the play camera) is under screen point `p`, or null. */
  private towerAt(p: PointerPoint) {
    const w = this.toWorld(p);
    const cam = playCamera();
    return hitTower(this.state, w.x, w.y, TOWER_HIT_RADIUS, (x, y) => proj(cam, x, y));
  }

  private boosterAt(p: PointerPoint): BoosterKind | null {
    const h = this.hudPoint(p);
    for (const k of BOOSTER_KINDS) if (hitRect(this.app.view, BOOSTERS[k], h.x, h.y)) return k;
    return null;
  }

  /** Pay for one booster use: a pre-paid charge first, else the discounted gold price. */
  private payBooster(kind: BoosterKind): boolean {
    const save = this.app.save;
    if (save.charges[kind] > 0) {
      save.charges[kind] -= 1;
      writeSave(save);
    } else if (!spendGold(save, boosterPrice(save, kind))) return false;
    this.boosters++;
    return true;
  }

  /**
   * Buy and fire a booster. Overdrive/freeze apply at once; airstrike only enters targeting mode
   * (paid when a tower is hit). Returns false when unaffordable / already active. An unaffordable
   * booster with a rewarded video on offer starts the "free charge" flow instead (ECONOMY.md §5.2).
   */
  useBooster(kind: BoosterKind): boolean {
    if (this.loop.paused || this.adPending || this.over || this.stallUp || this.bare) return false;
    if (this.weekly) {
      this.toast.show(t('weekly.noBoosters'), 'error', this.nowMs);
      return false;
    }
    const status = boosterStatus(this.state, kind, this.wallet());
    if (status.adOffer) {
      void this.freeCharge(kind);
      return false;
    }
    if (!canUseBooster(this.state, kind, this.wallet())) return false;
    if (kind === 'airstrike') {
      this.targeting = !this.targeting;
      this.gestures.reset();
      playSfx('button');
      return this.targeting;
    }
    this.targeting = false;
    if (!this.payBooster(kind)) return false;
    this.command({ type: 'booster', owner: 'player', booster: kind });
    this.cast = { kind, at: this.nowMs };
    playSfx(kind); // AUD-F3: its own cast sound ('freeze' / 'overdrive'; airstrike returned above)
    return true;
  }

  /**
   * Rewarded video → +1 charge of `kind`. REV-4: the video is its own hold (`adPending`): the sim does
   * not tick, nothing is drawn over the world and input is ignored; a `pause()` meanwhile opens the
   * pause card once the video ends, otherwise the match simply goes on. Only from a running match.
   */
  async freeCharge(kind: BoosterKind): Promise<boolean> {
    if (this.adPending || this.over || this.loop.paused || this.stallUp) return false;
    this.adPending = true;
    this.pauseAfterAd = false;
    this.press = null;
    this.targeting = false;
    this.pressedBooster = null;
    this.gestures.cancel();
    const ok = await showRewarded(this.app.ads, this.app.save, 'rv_free_booster').catch(() => false); // REV-110: a provider failure is "no reward", never a stuck hold
    this.adPending = false;
    if (this.pauseAfterAd) {
      this.pauseAfterAd = false;
      this.pause();
    }
    if (ok) {
      this.app.save.charges[kind] += 1;
      writeSave(this.app.save);
      playSfx('reward');
      this.toast.show(t('play.freeCharge', { kind: t(`booster.${kind}`) }), 'ok', this.nowMs);
    }
    return ok;
  }

  /** Airstrike on `towerId` (must be enemy-owned). Spends the charge / gold and leaves targeting mode. */
  airstrike(towerId: string): boolean {
    const t = this.state.towers[towerId];
    if (!t || t.owner === 'player' || t.owner === 'neutral') return false;
    if (!canUseBooster(this.state, 'airstrike', this.wallet())) return false;
    if (!this.payBooster('airstrike')) return false;
    this.command({ type: 'booster', owner: 'player', booster: 'airstrike', towerId });
    this.targeting = false;
    // FEEL-1-2: its own chain (lazy render/combatFx.ts) — shell + shadow, impact, count-down, shake, medium haptic (AUD-U20)
    this.particles.airstrike(t, this.app.palette(), this.nowMs, () => this.app.save.settings.haptics !== false && hapticCapture(true));
    playSfx('airstrike');
    return true;
  }

  /* ----- input ----- */

  /** The HUD button under `p` (moved bands mapped back, BUG-34), or null. */
  private hudButtonAt(p: PointerPoint): HudButton | null {
    const h = this.hudPoint(p);
    const v = this.app.view;
    if (hitRect(v, HUD.pause, h.x, h.y)) return 'pause';
    if (hitRect(v, HUD.mute, h.x, h.y)) return 'mute';
    if (hitRect(v, HUD.menu, h.x, h.y)) return 'menu';
    return this.bare ? null : this.boosterAt(p); // AUD-U9: no bar drawn, no tap (AUD-U19: a tower under it takes the press)
  }

  /** A tap on HUD button `b` (pressed and released on it). AUD-U4: MENU opens the pause card (its MENU leaves). */
  private hudAction(b: HudButton): void {
    if (b === 'pause' || b === 'menu') this.togglePause();
    else if (b === 'mute') toggleMuted();
    else this.useBooster(b);
  }

  /**
   * The pause card's button under `p`, as its PAUSE rect; the band's pause and MENU close the card
   * (RESUME), its mute is SOUND. AUD-U7: the card acts only for a press that began on the button.
   */
  private cardButtonAt(p: PointerPoint): Rect | null {
    const b = this.hudButtonAt(p);
    if (b === 'pause' || b === 'menu') return PAUSE.resume;
    if (b === 'mute') return PAUSE.sound;
    for (const r of [PAUSE.resume, PAUSE.speed, PAUSE.sound, PAUSE.settings, PAUSE.retry, PAUSE.menu, PAUSE.howto]) if (hitRect(this.app.view, r, p.x, p.y)) return r;
    return null;
  }

  private cardAction(r: Rect): void {
    if (r === PAUSE.resume) this.togglePause();
    else if (r === PAUSE.speed) this.toggleSpeed();
    else if (r === PAUSE.sound) toggleMuted();
    else if (r === PAUSE.settings) this.app.openSettings(this);
    else if (r === PAUSE.howto) this.app.openHowTo(this);
    else if (r === PAUSE.retry) this.restart();
    else if (r === PAUSE.menu) this.app.goLevels();
  }

  togglePause(): void {
    if (this.adPending) return; // REV-4: Esc / P / the band's pause do nothing during an ad
    this.loop.paused = !this.loop.paused;
    this.targeting = false;
    this.pressedBooster = null;
    this.gestures.cancel();
  }

  /** ×1 ↔ ×2 (any other speed, e.g. the debug ×10, drops back to ×1). Persists via the app. */
  toggleSpeed(): void {
    this.app.setSpeed(this.loop.speed === 1 ? 2 : 1);
  }

  /** Pause if the game is still running (app went to background). */
  pause(): void {
    if (this.adPending) {
      this.pauseAfterAd = !this.over; // REV-4: the pause card opens when the ad ends
      return;
    }
    if (this.loop.paused || this.over || this.stallUp) return; // REV-112: the stalemate card already holds the sim
    this.togglePause();
  }

  /** AUD-B11: `p` (screen logical) is on the lesson card this frame (its rect moves with the top band, BUG-34). */
  private onLessonCard(p: PointerPoint): boolean {
    const r = this.cardRect;
    if (!r) return false;
    const y = r.y + hudAnchors(this.app.view).top;
    return p.x >= r.x && p.x <= r.x + r.w && p.y >= y && p.y <= y + r.h;
  }

  /**
   * Platform back (main.ts `onBack`): swallowed during the result beat; on the stalemate card it is Keep playing
   * (GDD §2.4); false when it did nothing here. After a lazy chunk the beat waits for has failed once, back leaves for
   * the map (the beat frame is never a trap): with the result chunk missing the result is booked already and only the
   * card is lost; with the challenge rules chunk missing (REV-84) the outcome is NOT booked — no gold, no streak, no
   * best — and the daily / weekly stays playable from the map.
   */
  back(): boolean {
    if (this.adPending) return true; // REV-4: swallowed (the ad provider owns the screen)
    if (this.pendingBook) {
      // PERF-16: the outcome is not booked yet — leaving now would lose it, so back is swallowed while the chunk is only
      // slow; REV-84: once a download failed (toasted), leave unbooked rather than hold the player on the beat frame.
      // `pendingBook` is cleared so a stale screen can never book from off screen.
      if (this.pendingBook.failures > 0) {
        this.pendingBook = null;
        this.app.goLevels();
      }
      return true;
    }
    if (this.pendingResult) {
      // AUD-F4: the result beat ignores input, back included — PERF-11: unless the result chunk failed (the result is booked).
      // REV-86: the AUD-B6 diagnostics row the beat was waiting to book goes with the chunk loader, which books it the
      // moment a later download lands (`queueResultDiag`), not with this screen; `pendingResult` is cleared so the left
      // screen can never open the result from off screen.
      if (this.pendingResult.failures > 0) {
        if (this.pendingResult.diag) queueResultDiag(this.app.save, this.pendingResult.info, this);
        this.pendingResult = null;
        this.app.goLevels();
      }
      return true;
    }
    if (!this.stallUp) return false;
    this.keepPlaying();
    return true;
  }

  down(p: PointerPoint): void {
    this.press = null;
    if (this.over || this.adPending) return; // AUD-F4: the result beat ignores input; REV-4: so does an ad // AUD-F4: the result beat ignores input
    if (this.stallUp) {
      this.press = { kind: 'stall', button: this.stallButtonAt(p) };
      return;
    }
    if (this.loop.paused) {
      this.press = { kind: 'card', button: this.cardButtonAt(p) };
      return;
    }
    this.pressedBooster = this.boosterAt(p);
    if (!this.onWorld(p)) {
      this.press = { kind: 'hud', button: this.hudButtonAt(p) };
      return;
    }
    if (this.held) {
      // AUD-B11: the first press on the map (a tower, empty ground) or on the lesson card starts the sim;
      // a press on the map goes on as usual (a drag places its link), one on the card ends there
      const onCard = this.onLessonCard(p);
      this.startMatch();
      if (onCard) {
        this.press = { kind: 'hud', button: null };
        return;
      }
    }
    if (this.targeting) {
      this.press = { kind: 'target' }; // the tap resolves on up: fire or cancel
      return;
    }
    this.press = { kind: 'world' };
    this.gestures.down(this.toWorld(p));
  }

  move(p: PointerPoint): void {
    const press = this.press;
    if (this.over || this.adPending) return;
    // a card / HUD press that slides off its button no longer taps it (BUG-36, AUD-U7)
    if (press?.kind === 'card' && press.button && this.cardButtonAt(p) !== press.button) press.button = null;
    if (press?.kind === 'stall' && press.button && this.stallButtonAt(p) !== press.button) press.button = null;
    if (this.loop.paused || this.stallUp) return;
    if (this.pressedBooster && this.boosterAt(p) !== this.pressedBooster) this.pressedBooster = null;
    if (press?.kind === 'hud' && press.button && this.hudButtonAt(p) !== press.button) press.button = null;
    if (this.targeting || press?.kind === 'hud') return;
    this.gestures.move(this.toWorld(p)); // a world press, or a hover (no press: the gestures only update the hover)
  }

  up(p: PointerPoint): void {
    this.pressedBooster = null;
    const press = this.press;
    this.press = null;
    if (this.over || this.adPending) return;
    if (this.stallUp) {
      // pressed and released on the same button (AUD-U7's rule); off the card both times = Keep playing
      const b = press?.kind === 'stall' ? press.button : null;
      if (b && this.stallButtonAt(p) === b) this.stallAction(b);
      return;
    }
    if (this.loop.paused) {
      // AUD-U7 (BUG-36's rule on the card): pressed and released on the same button
      const b = press?.kind === 'card' ? press.button : null;
      if (b && this.cardButtonAt(p) === b) this.cardAction(b);
      return;
    }
    if (!press || press.kind === 'card' || press.kind === 'stall') return; // BUG-37: a lift whose press nobody saw (or that began while paused) does nothing
    if (press.kind === 'target') {
      // REV-111: an enemy tower fires; anywhere else — ground, a non-enemy tower, a lift on the bands — cancels
      const t = this.onWorld(p) ? this.towerAt(p) : null;
      if (this.targeting && (!t || !this.airstrike(t.id))) this.targeting = false;
      return;
    }
    if (press.kind === 'hud') {
      // BUG-36: a HUD button acts only for a press that began on it and lifts on it; a press that began
      // on the bands never reaches the gestures (BUG-37), wherever it lifts
      const b = press.button;
      if (b && this.hudButtonAt(p) === b) this.hudAction(b);
      else this.targeting = false; // REV-111: a band tap off any button is "tap elsewhere": it cancels targeting
      return;
    }
    // a world press ends through the gestures, wherever the finger lifts (BUG-36: never a HUD button)
    const hintBefore = this.gestures.limitHint;
    this.gestures.up(this.toWorld(p));
    // A refusal (link limit / blocked lane / empty source) is a fresh `limitHint` object: one thud per refused tap.
    if (this.gestures.limitHint && this.gestures.limitHint !== hintBefore) playSfx('refuse');
  }

  /** `at` (platform `pointercancel` only) lets a drag from an own tower finish there (BUG-33, `PlayGestures.cancel`). */
  cancel(at?: PointerPoint): void {
    this.pressedBooster = null;
    const press = this.press;
    this.press = null;
    if (this.loop.paused || this.adPending || this.stallUp || this.over || this.targeting || press?.kind !== 'world') {
      // BUG-37: only a press the gestures saw may finish a drag at `at`
      this.gestures.cancel();
      return;
    }
    const hintBefore = this.gestures.limitHint;
    this.gestures.cancel(at ? this.toWorld(at) : undefined);
    if (this.gestures.limitHint && this.gestures.limitHint !== hintBefore) playSfx('refuse');
  }

  /**
   * AUD-U4: Esc opens / closes the pause card (never leaves); R opens it, R on the card restarts.
   * REV-5: an auto-repeat of a held key is ignored (no pause flicker, no R-hold restart).
   */
  key(e: KeyboardEvent): void {
    if (e.repeat) return;
    if (this.over || this.adPending) return; // AUD-F4: the result beat ignores input; REV-4: so does an ad
    if (this.stallUp) {
      if (e.key === 'Escape') this.keepPlaying(); // GDD §2.4: Esc / back = Keep playing
      return;
    }
    if (e.key === 'Escape') {
      if (this.targeting) this.targeting = false;
      else this.togglePause();
    } else if (e.key === 'p' || e.key === 'P' || e.key === ' ') this.togglePause();
    else if (e.key === 'r' || e.key === 'R') {
      if (this.loop.paused) this.restart();
      else this.pause();
    }
    else if (e.key === '1') this.useBooster('overdrive');
    else if (e.key === '2') this.useBooster('freeze');
    else if (e.key === '3') this.useBooster('airstrike');
  }
}
