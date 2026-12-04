# REV-0r — review: native bridge and ads flow (2026-12-04, Day 77)

Eighteenth code review (medium). First dedicated pass on `src/native/index.ts`, `review.ts`, `share.ts` and
`src/economy/wallet.ts`, `ads.ts`, `adsFlow.ts`, `catalog.ts`, `entitlements.ts`, `interstitial.ts` (callers in
result.ts, main.ts, shop.ts read alongside). Seven findings — two important, one pre-existing, four nits; none in
wallet, catalog or entitlements. All dispatched the same day to the mobile engineer.

| # | Sev | File | Finding | Fix |
|---|---|---|---|---|
| REV-124 | important | native/review.ts ~125 | `save.reviewAsked = true` is set in memory and `writeSave`'s result ignored → with a read-only / blocked save the OS review sheet is asked again on the next launch (Apple's 3-per-365-days quota) | skip the ask while the save cannot persist; log a refused write |
| REV-125 | important | native/review.ts ~111 / ui/result.ts | the review ask on `ResultScreen.enter` is not coordinated with the interstitial on Next → OS sheet and full-screen ad can overlap, wasting the one ask | review has priority: a requested review skips this result's interstitial (counter / cooldown untouched) |
| REV-126 | pre-existing | economy/interstitial.ts ~59 | `lastAdAtMs` books the pre-show time (REV-25 fixed the rewarded path) → a 30 s ad leaves ~90 s of the 120 s cooldown | re-sample the clock after the await |
| REV-127 | nit | native/share.ts ~58 | a second tap while the native sheet is open returns 'unavailable' → `sharePng` runs the web chain inside the WebView | return 'cancelled' for the in-flight case |
| REV-128 | nit | native/index.ts ~35 | `isNative()` is true for any `window.Capacitor` without `isNativePlatform` (inverted fallback) → PWA with a stray global imports native plugin chunks | `cap.isNativePlatform?.() === true` |
| REV-129 | nit | economy/ads.ts ~80 | `native = adMobAds` assigned before `init()` resolves; a rejected init leaves a half-initialised provider and `nativeInit` cached | assign after init; reset on failure |
| REV-130 | nit | economy/adsFlow.ts ~235 | `showRewarded` has no in-flight guard → two overlapping calls exceed the daily cap with a non-serialising provider | per-placement in-flight set |

Owner: mobile engineer (fable). Results are recorded in `docs/BACKLOG.md` and the Day 77 report. Running total after
this pass: 18 reviews, 131 findings.
