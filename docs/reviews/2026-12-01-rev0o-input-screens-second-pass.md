# REV-0o — second-pass review: input and menu screens (2026-12-01, Day 74)

Fifteenth code review (medium). Second pass on `src/input/pointer.ts`, `src/ui/settings.ts`, `src/ui/levelSelect.ts`,
`src/ui/result.ts`, `src/ui/screens.ts`, `src/ui/focus.ts`, `src/ui/screenSlide.ts`, `src/ui/diagnostics.ts` — the
screens the Day 62–68 fixes (REV-34…52) changed most. Nine findings — two important, five pre-existing, two nits; none
in levelSelect or diagnostics. All dispatched the same day.

| # | Sev | File | Finding | Fix |
|---|---|---|---|---|
| REV-99 | important | input/pointer.ts ~581 | a platform `pointercancel` during a drag from an own tower runs `up(at,false)`; its `!target` branch is the AUD-U8 slash → every own stream the path crossed is unlinked though the finger never lifted (iOS WKWebView scroll hand-off) | on cancel finish the drag only with a tower under the point; otherwise drop the press |
| REV-100 | important | ui/focus.ts ~158 | `sync` resets the ring index to 0 when the item count changes on the same screen (settings relayout, Yesterday row, result `pending`) → next Enter hits BACK | re-locate the ringed rect / clamp; reset only on a screen change |
| REV-101 | pre-existing | ui/screenSlide.ts ~169 | a press whose `down` went to the outgoing screen leaks its `up` into the incoming one on a keyboard / async `go` (level map treats it as a node tap) | mark a live press as held at `startSlide` |
| REV-102 | pre-existing | ui/screens.ts ~330 | title buttons fire on release position alone (SOUND → slide → PLAY opens the map); REV-42 fixed the other menus | act only when the rect under the lift is the one pressed |
| REV-103 | pre-existing | ui/screens.ts ~387 | `claimChest` has no rejection handler: a throw from `isAvailable()` / `rollDay` / mirror leaves `pendingAd` true for the title's life | `.then(ok, () => false)` + `finally` reset, as result.ts (REV-14) |
| REV-104 | pre-existing | input/pointer.ts ~512 | `up` with no live press (after `cancel()`) is a fresh tap at the lift point — pause / unpause by key during one press links to the tower under the finger | return early when `!pointerDown` |
| REV-105 | pre-existing | ui/screens.ts ~224 | `handOverToasts` drops carried toasts when the target screen has no toast (how-to card) | keep them waiting like the 'loading' case |
| REV-106 | nit | ui/result.ts ~476 | `rewarded()` does nothing visible when `pre()` is false (offer vanished between draw and tap) | `result.noVideo` toast |
| REV-107 | nit | ui/settings.ts ~386 | `move()` nulls `pressed` but not `pressedKind`; a mid-drag `relayout()` re-draws the button pressed | clear both when dragging |

Owners: REV-99, 104 frontend (input, fable); REV-100…103, 105…107 frontend (screens, opus). Results are recorded in
`docs/BACKLOG.md` and the Day 74 report. Running total after this pass: 15 reviews, 109 findings.
