/**
 * Achievements screen (ECON-4): every catalog achievement with a progress bar and its crystal
 * reward; unlocked rows are marked. Entering re-evaluates the save (a migrated save with 3★ levels
 * gets its star goals paid here). Loaded lazily with its drawing (PERF-1, src/ui/lazyScreens.ts).
 */
import type { View } from '../render/view';
import { hudAnchors } from '../render/view';
import { ACHIEVEMENTS_BANDS, ACHIEVEMENTS_LAYOUT, achievementRowRect, achievementsMaxScroll, bandToScreen, screenToBand } from '../render/menuLayout';
import type { Rect } from '../render/widgets';
import { hitRect } from '../render/widgets';
import { dragThreshold } from '../input/pointer';
import type { AchievementRow } from '../render/menusAchievements';
import { drawAchievements } from '../render/menusAchievements';
import type { PointerPoint } from '../input/pointer';
import { playSfx } from '../audio/index';
import { ACHIEVEMENTS } from '../economy/catalog';
import { achievementName } from './catalogText';
import { currentLanguage, isLanguageLoaded } from './i18n';
import { evaluateAchievements } from '../economy/achievements';
import { achievementCrystalsEarned, achievementProgress } from '../economy/achievementProgress';
import type { App, Screen } from './screens';
import type { FocusItem } from './focus';
import { onScreen } from './focus';
import { Toast, achievementToastText } from './screens';

export class AchievementsScreen implements Screen {
  readonly name = 'achievements' as const;
  private scroll = 0;
  private downY = 0;
  private scrollAtDown = 0;
  private held = false;
  private dragging = false;
  private pressed: Rect | null = null;
  private nowMs = 0;
  /** REV-123: the rows of this visit and the language (`?` = its dictionary not in yet) their labels were built in. */
  private built: AchievementRow[] | null = null;
  private builtFor = '';
  readonly toast = new Toast();

  constructor(
    private readonly app: App,
    private readonly back: () => void = () => app.goTitle(),
  ) {}

  enter(): void {
    const text = achievementToastText(evaluateAchievements(this.app.save));
    if (text) {
      playSfx('achievement');
      this.toast.show(text, 'ok', performance.now(), 3500);
    }
    this.built = null; // progress as of this visit
  }

  /**
   * REV-123: progress and one `t()` label per row, built once per visit (nothing on this screen changes
   * the save) and again when the language switches or its dictionary arrives — not on every frame.
   */
  rows(): AchievementRow[] {
    const lang = currentLanguage();
    const stamp = isLanguageLoaded(lang) ? lang : `${lang}?`;
    if (!this.built || this.builtFor !== stamp) {
      this.built = achievementProgress(this.app.save).map((p, i) => ({ ...p, label: achievementName(p), rect: achievementRowRect(i) }));
      this.builtFor = stamp;
    }
    return this.built;
  }

  /** The rows' viewport grows by the room a tall screen adds (FE-11), so the list scrolls less. */
  private maxScroll(): number {
    const a = hudAnchors(this.app.view);
    return achievementsMaxScroll(ACHIEVEMENTS.length, a.bottom - a.top);
  }

  /** FE-11: screen logical point → layout point (header, summary and rows follow the header up on a tall screen). */
  toLayout(x: number, y: number): { x: number; y: number } {
    return screenToBand(hudAnchors(this.app.view), ACHIEVEMENTS_BANDS, x, y);
  }

  /** Where layout point (x, y) is drawn (e2e: `layoutToClient`). */
  fromLayout(x: number, y: number): { x: number; y: number } {
    return bandToScreen(hudAnchors(this.app.view), ACHIEVEMENTS_BANDS, x, y);
  }

  /** AUD-U27: the keyboard focus items — BACK (the rows are not buttons). */
  focusRects(): FocusItem[] {
    return [onScreen(this, ACHIEVEMENTS_LAYOUT.back)];
  }

  setScroll(y: number): void {
    this.scroll = Math.max(0, Math.min(this.maxScroll(), y));
  }

  draw(view: View, nowMs: number): void {
    this.nowMs = nowMs;
    this.setScroll(this.scroll); // the viewport grows / shrinks with the screen's height (FE-11): re-clamp
    const save = this.app.save;
    drawAchievements(view, this.app.palette(), {
      rows: this.rows(),
      unlockedCount: save.achievements.unlocked.length,
      total: ACHIEVEMENTS.length,
      crystalsEarned: achievementCrystalsEarned(save),
      scroll: this.scroll,
      backRect: ACHIEVEMENTS_LAYOUT.back,
      nowMs,
      pressed: this.pressed,
      toast: this.toast.opts(nowMs),
    });
  }

  down(p: PointerPoint): void {
    this.held = true;
    this.downY = p.y;
    this.scrollAtDown = this.scroll;
    this.dragging = false;
    const l = this.toLayout(p.x, p.y);
    this.pressed = hitRect(this.app.view, ACHIEVEMENTS_LAYOUT.back, l.x, l.y) ? ACHIEVEMENTS_LAYOUT.back : null;
  }

  move(p: PointerPoint): void {
    if (!this.held) return;
    if (Math.abs(p.y - this.downY) > dragThreshold(this.app.view.scale)) {
      this.dragging = true;
      this.pressed = null;
    }
    if (this.dragging) this.setScroll(this.scrollAtDown - (p.y - this.downY));
  }

  up(p: PointerPoint): void {
    const hit = this.pressed;
    this.pressed = null;
    const wasDrag = this.dragging;
    this.held = false;
    this.dragging = false;
    if (wasDrag) return;
    const l = this.toLayout(p.x, p.y);
    if (hit === ACHIEVEMENTS_LAYOUT.back && hitRect(this.app.view, hit, l.x, l.y)) this.back();
  }

  wheel(dy: number): void {
    this.setScroll(this.scroll + dy);
  }

  cancel(): void {
    this.held = false;
    this.dragging = false;
    this.pressed = null;
  }

  key(e: KeyboardEvent): void {
    if (e.key === 'Escape') this.back();
    else if (e.key === 'ArrowDown') this.setScroll(this.scroll + 120);
    else if (e.key === 'ArrowUp') this.setScroll(this.scroll - 120);
  }
}
