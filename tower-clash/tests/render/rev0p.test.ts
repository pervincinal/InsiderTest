import { describe, expect, it, vi } from "vitest";
import type { PlayUi } from "../../src/render/draw";
import { drawGame } from "../../src/render/draw";
import type { HudPlayUi } from "../../src/render/hud";
import { drawHud } from "../../src/render/hud";
import { DEFAULT_PALETTE } from "../../src/render/palette";
import type { View } from "../../src/render/view";
import type { Outcome } from "../../src/sim/types";
import { createState } from "../../src/sim/create";
import { t } from "../../src/ui/i18n";
import { makeLevel } from "../helpers";

/*
 * Producer code review 16 (REV-0p).
 * REV-108: a `common.loadFailed` toast raised during the result beat (NEXT / RETRY) or from the pause card's
 * RETRY was never drawn — `drawHud` draws its toast only while playing and unpaused, and `drawOverlays`
 * returned before its toast in the beat and in the pause branch. Now both draw it, after the dim / card.
 * REV-114: once the level is over the STREAMS pill is dimmed with the rest of the bottom band (REV-50).
 */

interface Op {
  op: string;
  text?: string;
  alpha: number;
}

/** A canvas mock that logs fill / fillText calls with the effective globalAlpha (save / restore honoured). */
function recordingCtx(ops: Op[]): CanvasRenderingContext2D {
  let store: Record<string | symbol, unknown> = { globalAlpha: 1 };
  const stack: Record<string | symbol, unknown>[] = [];
  return new Proxy({} as CanvasRenderingContext2D, {
    get(_t, key) {
      if (key === "measureText")
        return (s: string) => ({
          width: s.length * 10,
          actualBoundingBoxAscent: 8,
          actualBoundingBoxDescent: 2,
        });
      if (key === "getImageData")
        return () => ({ data: new Uint8ClampedArray(4) });
      if (
        key === "createLinearGradient" ||
        key === "createRadialGradient" ||
        key === "createPattern"
      )
        return () => ({ addColorStop: () => undefined });
      if (key === "save") return () => stack.push({ ...store });
      if (key === "restore")
        return () => {
          store = stack.pop() ?? store;
        };
      if (key in store) return store[key];
      return (...args: unknown[]) => {
        if (key === "fillText" || key === "fill" || key === "fillRect")
          ops.push({
            op: key,
            text: key === "fillText" ? String(args[0]) : undefined,
            alpha: Number(store.globalAlpha),
          });
      };
    },
    set(_t, key, value) {
      store[key] = value;
      return true;
    },
  });
}

vi.stubGlobal("document", {
  createElement: () => ({
    width: 0,
    height: 0,
    style: {},
    getContext: () => recordingCtx([]),
  }),
});

const TOAST = "Couldn't load — check your connection";

function frame(
  opts: { outcome: Outcome; beat?: boolean; paused?: boolean; toast?: boolean; levelId?: number },
  hudOnly = false,
): Op[] {
  const level = makeLevel({ id: opts.levelId ?? 999 });
  const state = createState(level, 1);
  const ops: Op[] = [];
  const ctx = recordingCtx(ops);
  const view = {
    canvas: { width: 360, height: 640 },
    ctx,
    dpr: 1,
    cssW: 360,
    cssH: 640,
    scale: 0.5,
    offsetX: 0,
    offsetY: 0,
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
  } as unknown as View;
  const ui = {
    level,
    palette: DEFAULT_PALETTE,
    alpha: 0,
    selectedTowerId: null,
    paused: opts.paused ?? false,
    outcome: opts.outcome,
    stars: opts.outcome === "won" ? 3 : 0,
    hasNext: true,
    speed: 1,
    coinsEarned: 0,
    coinsTotal: 0,
    resultBeat: opts.beat || undefined,
    hud: {
      boosters: [],
      targeting: false,
      muted: false,
      streams: 2,
      toast: opts.toast ? { text: TOAST, kind: "error", t: 0.5 } : null,
    },
  } as unknown as HudPlayUi;
  if (hudOnly) drawHud(ctx, state, view, ui as PlayUi, 5_000);
  else drawGame(ctx, state, view, ui as PlayUi, 5_000);
  return ops;
}

const toastAt = (ops: Op[]): number =>
  ops.findIndex((o) => o.op === "fillText" && o.text?.includes("check your connection"));

describe("REV-108: the play screen's toast during the result beat and the pause card", () => {
  for (const outcome of ["won", "lost"] as const) {
    it(`${outcome}: the result beat draws the toast`, () => {
      expect(toastAt(frame({ outcome, beat: true, toast: true }))).toBeGreaterThanOrEqual(0);
      expect(toastAt(frame({ outcome, beat: true }))).toBe(-1);
    });
  }

  it("paused: the toast is drawn above the pause card (after its RETRY label)", () => {
    const ops = frame({ outcome: "playing", paused: true, toast: true });
    const retry = ops.map((o) => o.text).lastIndexOf(t("common.retry"));
    expect(retry).toBeGreaterThanOrEqual(0);
    expect(toastAt(ops)).toBeGreaterThan(retry);
  });

  it("the result card still draws its toast once (no double draw)", () => {
    const ops = frame({ outcome: "won", toast: true });
    expect(ops.filter((o) => o.text?.includes("check your connection"))).toHaveLength(1);
  });
});

describe("REV-114: over, the STREAMS pill is dimmed with the bottom band", () => {
  const caption = (ops: Op[]): Op | undefined => ops.find((o) => o.op === "fillText" && o.text === t("hud.streams"));

  it("over (won / lost): the pill's caption is drawn at the band's 0.45 alpha", () => {
    for (const outcome of ["won", "lost"] as const) {
      expect(caption(frame({ outcome, levelId: 5 }, true))?.alpha, outcome).toBeCloseTo(0.45, 6);
    }
  });

  it("playing: the pill stays at full alpha", () => {
    expect(caption(frame({ outcome: "playing", levelId: 5 }, true))?.alpha).toBe(1);
  });
});
