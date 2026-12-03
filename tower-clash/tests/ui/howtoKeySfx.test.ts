import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { View } from '../../src/render/view';
import type { App } from '../../src/ui/screens';
import { HowToScreen } from '../../src/ui/howto';
import type { FocusHost } from '../../src/ui/focus';
import { focusKey, resetFocusForTests } from '../../src/ui/focus';
import { playSfx } from '../../src/audio/index';

/*
 * REV-120: the how-to card's keyboard close (Escape / Enter / Space with no focus ring) plays the same
 * 'button' click as CLOSE / BACK under the pointer — once; Enter on the ringed CLOSE goes through the
 * pointer path (focus.ts `activate`) and the card's `key()` never sees it, so it still clicks once.
 */

vi.mock('../../src/audio/index', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/audio/index')>();
  return { ...actual, playSfx: vi.fn(actual.playSfx) };
});

const played = vi.mocked(playSfx);
const clicks = (): number => played.mock.calls.filter((c) => c[0] === 'button').length;
/** A 9:16 phone (360 × 640 CSS px): logical = layout, no bands. */
const VIEW = { cssW: 360, cssH: 640, scale: 0.5, offsetX: 0, offsetY: 0, dpr: 1, insets: { top: 0, right: 0, bottom: 0, left: 0 } } as unknown as View;
const key = (k: string): KeyboardEvent => ({ key: k, shiftKey: false, repeat: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {} }) as unknown as KeyboardEvent;

/** The app shell's keydown order (src/main.ts): the focus ring first, then the screen's own `key`. */
function press(host: FocusHost, card: HowToScreen, k: string): void {
  const e = key(k);
  if (!focusKey(host, e)) card.key(e);
}

describe('how-to card keyboard close sound (REV-120)', () => {
  let backs = 0;
  let card: HowToScreen;
  let host: FocusHost;
  beforeEach(() => {
    resetFocusForTests();
    played.mockClear();
    backs = 0;
    card = new HowToScreen({ view: VIEW } as unknown as App, () => backs++);
    host = { current: card, view: VIEW };
  });

  it.each(['Escape', 'Enter', ' '])('%j without the focus ring closes with one click', (k) => {
    press(host, card, k);
    expect(backs).toBe(1);
    expect(clicks()).toBe(1);
  });

  it('other keys neither close nor click', () => {
    press(host, card, 'x');
    expect(backs).toBe(0);
    expect(clicks()).toBe(0);
  });

  it('Enter on the ringed CLOSE closes through the pointer path with exactly one click', () => {
    press(host, card, 'Tab'); // ring on BACK
    press(host, card, 'Tab'); // ring on CLOSE
    expect(clicks()).toBe(0);
    press(host, card, 'Enter');
    expect(backs).toBe(1);
    expect(clicks()).toBe(1);
  });
});
