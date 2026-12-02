# REV-0p — second-pass review: play screen and HUD (2026-12-02, Day 75)

Sixteenth code review (medium). Second pass on `src/ui/play.ts`, `src/render/hud.ts`, `src/render/hudOverlays.ts`,
`src/ui/loop.ts`, `src/ui/fling.ts`, `src/ui/boosters.ts`, `src/ui/upgrades.ts` — the match screen the Day 60–72
fixes (REV-9…19, 34…44, QA-49, PERF-16) changed most. Seven findings — two important, five nits; none in loop,
fling, upgrades or hudOverlays. All dispatched the same day.

| # | Sev | File | Finding | Fix |
|---|---|---|---|---|
| REV-108 | important | render/hud.ts ~918 | the `common.loadFailed` toast shown during the result beat (challenge / result chunk failed) or from the pause card's RETRY is never drawn: `drawHud` draws toasts only while playing, `drawOverlays` returns before its toast under `resultBeat` and draws none in the pause branch — frozen frame, no message | draw the toast in both branches; toast key in `hudKey` |
| REV-109 | important | ui/play.ts ~443 | a Reinforcements CONTINUE rewinds the sim 20 s but keeps `MatchSummary` facts from the discarded future (fortress / tank-factory capture, L3 upgrade, triple stream, lost tower) → achievements credited for undone events | snapshot and restore the summary facts with the state |
| REV-110 | nit | ui/play.ts ~1005 | `freeCharge` awaits `showRewarded` without try/finally; a rejection leaves `adPending` true for the match (softlock) | try/finally clearing `adPending` |
| REV-111 | nit | ui/play.ts ~1208 | "tap elsewhere to cancel" does not cancel airstrike targeting on a band tap off a button or a lift off the world | treat both as cancel while targeting |
| REV-112 | nit | ui/play.ts ~1089 | background `pause()` ignores `stallUp` → pause card under the stall card; match stays paused after KEEP PLAYING | skip / defer while the stall card is up |
| REV-113 | nit | ui/boosters.ts ~67 | `adOffer` ignores `active`: an unaffordable running booster shows the FREE chip but the tap is refused | offer only when `remainingMs <= 0` |
| REV-114 | nit | render/hud.ts ~736 | STREAMS pill drawn before the over-band dim → stays bright when the rest is disabled (REV-50) | draw below the alpha line |

Owners: REV-109…113 frontend (play, fable); REV-108, 114 frontend (HUD, opus). Results are recorded in
`docs/BACKLOG.md` and the Day 75 report. Running total after this pass: 16 reviews, 116 findings.
