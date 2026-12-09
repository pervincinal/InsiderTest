import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { View } from '../../src/render/view';
import { getPalette } from '../../src/render/palette';
import type { Rect } from '../../src/render/widgets';
import { hitArea, minHit } from '../../src/render/widgets';
import { SETTINGS, settingsAboutLayout } from '../../src/render/menuLayout';
import { drawSettings, withDiagnostics } from '../../src/render/menusSettings';
import type { SettingsOpts } from '../../src/render/menusSettings';
import { createAdSession } from '../../src/economy/adsFlow';
import { registerDictionary, setLanguage, t } from '../../src/ui/i18n';
import { az } from '../../src/ui/locales/az';
import { ru } from '../../src/ui/locales/ru';
import { tr } from '../../src/ui/locales/tr';
import type { SaveData } from '../../src/ui/save';
import { defaultSave, setSaveStorageForTests } from '../../src/ui/save';
import type { App } from '../../src/ui/screens';
import { LICENCES_PATH, LICENCES_URL, SettingsScreen, licencesHref } from '../../src/ui/settings';

/*
 * QA-57-1: Settings → About has a "Licences" row (the card's last) that opens the third-party notices
 * page, public/licenses.html — the copy next to the game in a new tab on the web, the published copy
 * (system browser) in the store apps.
 */

/** A laid-out 360×640 phone (as tests/ui/settingsRelayout.test.ts). */
const VIEW = { cssW: 360, cssH: 640, scale: 0.5, offsetX: 0, offsetY: 0, dpr: 1, insets: { top: 0, right: 0, bottom: 0, left: 0 } } as unknown as View;

function fakeApp(save: SaveData): App {
  return {
    view: VIEW,
    save,
    ads: createAdSession(),
    palette: () => getPalette(false),
    goTitle() {},
    goLevels() {},
    goShop() {},
    goAchievements() {},
    startLevel: () => Promise.resolve(true),
    go() {},
    openSettings() {},
    openHowTo() {},
    setSpeed() {},
    setLanguage() {},
    dayKey: () => '2026-12-09',
    weekKey: () => '2026-12-07',
  };
}

interface Text {
  text: string;
  x: number;
  y: number;
}

/** Canvas stand-in that records every fillText at its logical position (follows translate / save / restore). */
function recorder(out: Text[]): CanvasRenderingContext2D {
  const store: Record<string | symbol, unknown> = { font: '700 10px sans-serif', fillStyle: '#000000', globalAlpha: 1, textAlign: 'left' };
  let tx = 0;
  let ty = 0;
  const stack: { tx: number; ty: number }[] = [];
  const gradient = { addColorStop: () => undefined };
  const methods: Record<string, (...a: never[]) => unknown> = {
    measureText: (s: string) => ({ width: String(s).length * 10 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => null,
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    getLineDash: () => [],
    setTransform: () => {
      tx = 0;
      ty = 0;
    },
    translate: (x: number, y: number) => {
      tx += x;
      ty += y;
    },
    save: () => void stack.push({ tx, ty }),
    restore: () => {
      const s = stack.pop();
      if (s) ({ tx, ty } = s);
    },
    fillText: (text: string, x: number, y: number) => void out.push({ text: String(text), x: x + tx, y: y + ty }),
  };
  return new Proxy({} as CanvasRenderingContext2D, {
    get(_t, key) {
      if (typeof key === 'string' && key in methods) return methods[key];
      if (key in store) return store[key];
      if (key === 'canvas') return { width: 720, height: 1280 };
      return () => undefined;
    },
    set(_t, key, value) {
      store[key] = value;
      return true;
    },
  });
}

const recordingView = (out: Text[]): View => ({ ...VIEW, ctx: recorder(out) }) as unknown as View;

function opts(about: SettingsOpts['about']): SettingsOpts {
  return { soundOn: true, colorBlind: false, reducedMotion: 'auto', language: 'en', confirming: false, totalStars: 0, coins: 0, about, version: '1.0.0', supportId: 'rc-1', diag: { on: true, rows: 3 }, nowMs: 0 };
}

const inside = (r: Rect, x: number, y: number): boolean => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('About card: the Licences row (QA-57-1)', () => {
  it('is the card’s last row in every About shape: inside the card, under the Diagnostics block, its tap area clear of every other', () => {
    for (const support of [false, true]) {
      for (const privacy of [false, true]) {
        for (const actions of [false, true]) {
          const about = withDiagnostics(settingsAboutLayout(support, privacy), actions);
          const r = about.licences;
          const label = `support ${support} privacy ${privacy} actions ${actions}`;
          expect(r, label).toBeDefined();
          expect(r.x, label).toBe(SETTINGS.howto.x);
          expect(r.w, label).toBe(SETTINGS.howto.w);
          expect(r.y, label).toBeGreaterThan(about.diagToggle.y + about.diagToggle.h);
          if (about.diagCopy) expect(r.y, label).toBeGreaterThan(about.diagCopy.y + about.diagCopy.h);
          expect(r.y + r.h, label).toBeLessThanOrEqual(about.card.y + about.card.h - 22);
          for (const other of [about.copy, about.privacy, about.diagToggle, about.diagCopy, about.diagClear]) {
            if (other) expect(overlaps(hitArea(r, minHit(VIEW)), hitArea(other, minHit(VIEW))), label).toBe(false);
          }
        }
      }
    }
  });

  it('draws "Licences" and its line on the row, in every locale (AZ "Lisenziyalar")', async () => {
    registerDictionary('az', az);
    registerDictionary('ru', ru);
    registerDictionary('tr', tr);
    try {
      for (const lang of ['en', 'az', 'ru', 'tr'] as const) {
        await setLanguage(lang);
        const about = withDiagnostics(settingsAboutLayout(true, true), true);
        const out: Text[] = [];
        drawSettings(recordingView(out), getPalette(false), opts(about));
        const r = about.licences;
        const title = out.find((d) => d.text === t('settings.licences'));
        const sub = out.find((d) => d.text === t('settings.licencesSub'));
        expect(title, lang).toBeDefined();
        expect(sub, lang).toBeDefined();
        expect(inside(r, title!.x, title!.y), `${lang} title on the row`).toBe(true);
        expect(inside(r, sub!.x, sub!.y), `${lang} line on the row`).toBe(true);
      }
      await setLanguage('az');
      expect(t('settings.licences')).toBe('Lisenziyalar');
    } finally {
      await setLanguage('en');
    }
  });
});

describe('SettingsScreen: tapping Licences opens licenses.html (QA-57-1)', () => {
  let save: SaveData;
  const data = new Map<string, string>();

  beforeEach(() => {
    data.clear();
    setSaveStorageForTests({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) });
    save = defaultSave();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Scroll the About card into view and tap the middle of the row (screen logical px). */
  function tapLicences(screen: SettingsScreen): void {
    screen.setScroll(screen.maxScroll());
    const r = screen.licencesRow;
    const p = screen.fromLayout(r.x + r.w / 2, r.y + r.h / 2);
    const pointer = { ...p, id: 1, timeMs: 0 };
    screen.down(pointer);
    screen.up(pointer);
  }

  it('web: the shipped copy next to the game, in a new tab; no toast; nothing written to the save', () => {
    const opened = { opener: {} as unknown };
    const open = vi.fn(() => opened);
    vi.stubGlobal('window', { open });
    const screen = new SettingsScreen(fakeApp(save), () => undefined);
    const before = JSON.stringify(save);
    tapLicences(screen);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('./licenses.html', '_blank');
    expect(opened.opener).toBeNull();
    expect(screen.toast.opts(0)).toBeNull();
    expect(JSON.stringify(save)).toBe(before);
  });

  it('store apps: the published page (the system browser), not a page of the WebView', () => {
    const open = vi.fn(() => null);
    vi.stubGlobal('window', { open, Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } });
    const screen = new SettingsScreen(fakeApp(save), () => undefined);
    tapLicences(screen);
    expect(open).toHaveBeenCalledWith(LICENCES_URL, '_blank');
    expect(screen.toast.opts(0)).toBeNull(); // the WebView may answer null after handing the URL over: no false alarm
  });

  it('web: a refused new tab (popup blocker) says so', () => {
    vi.stubGlobal('window', { open: vi.fn(() => null) });
    const screen = new SettingsScreen(fakeApp(save), () => undefined);
    tapLicences(screen);
    expect(screen.toast.opts(0)?.text).toBe(t('settings.licencesFailed'));
  });

  it('a drag that starts on the row scrolls and opens nothing', () => {
    const open = vi.fn(() => null);
    vi.stubGlobal('window', { open });
    const screen = new SettingsScreen(fakeApp(save), () => undefined);
    screen.setScroll(screen.maxScroll());
    const r = screen.licencesRow;
    const p = screen.fromLayout(r.x + r.w / 2, r.y + r.h / 2);
    screen.down({ ...p, id: 1, timeMs: 0 });
    screen.move({ ...p, y: p.y + 120, id: 1, timeMs: 16 });
    screen.up({ ...p, y: p.y + 120, id: 1, timeMs: 32 });
    expect(open).not.toHaveBeenCalled();
  });

  it('licencesHref: the relative copy on the web, the published URL natively; both name licenses.html', () => {
    expect(licencesHref(false)).toBe(LICENCES_PATH);
    expect(licencesHref(true)).toBe(LICENCES_URL);
    expect(LICENCES_PATH).toBe('./licenses.html');
    expect(new URL(LICENCES_URL).pathname.endsWith('/licenses.html')).toBe(true);
    expect(new URL(LICENCES_URL).protocol).toBe('https:');
  });
});
