# REV-0n — second-pass review: money, save, PWA worker, audio (2026-11-30, Day 73)

Fourteenth code review (medium). Second pass on the files the Day 65–66 fixes changed most: `src/ui/save.ts`,
`src/economy/purchases.ts`, `src/economy/providers/admob.ts`, `src/economy/providers/revenueCat.ts`,
`src/native/saveMirror.ts`, `public/sw.js`, `src/audio/sfx.ts`, `src/audio/recipes.ts`. Nine findings — four
important, three pre-existing, two nits. None in audio or the save mirror. All dispatched the same day.

| # | Sev | File | Finding | Fix |
|---|---|---|---|---|
| REV-90 | important | revenueCat.ts ~189 | `PRODUCT_ALREADY_PURCHASED` for a consumable returns `{ok:true}` without a transaction id → `tryGrantProduct` 'unverified' → "already delivered", 0 crystals, money taken (app killed between native purchase and JS grant). Nothing reads `customerInfo.nonSubscriptionTransactions`. | on alreadyOwned for a consumable read customerInfo and return the newest ungranted transaction id |
| REV-91 | important | revenueCat.ts ~102 / purchases.ts restore | a `PAYMENT_PENDING` purchase is never delivered: restore() reports active entitlements only, `restorePurchases` ignores consumables | restore returns consumable transactions with ids; grant idempotently via `save.purchases` |
| REV-92 | important | purchases.ts ~168 / ui/shop.ts | `tryGrantProduct` ignores `writeSave()` false; read-only session (newer-schema save) or 'blocked' storage → grant in memory only, transaction consumed | shop refuses to buy while save is read-only / blocked; failed write surfaced instead of a success toast |
| REV-93 | important | admob.ts ~170 | `preloadRewarded` starts a new unit's prepare without clearing `rewardedReadyUnit`; late completion after timeout leaves the old unit marked ready while the SDK holds the new one → wrong ad under a placement | null `rewardedReadyUnit` when a new prepare starts |
| REV-94 | nit | admob.ts ~248 | `showPrivacyOptions` never claims `showing` → interstitial can present over the UMP form | `showing = true` try/finally |
| REV-95 | pre-existing | sw.js ~182 | `cacheFirst` `cache.put` is fire-and-forget; worker terminated after respondWith → chunk never cached | `event.waitUntil(cache.put(...))` |
| REV-96 | pre-existing | sw.js ~87 | install `cache.addAll(missing)` rejects the whole install when one module 404s mid-deploy | add modules individually |
| REV-97 | pre-existing | revenueCat.ts ~90 | `ownedNonConsumables` returns one product per active entitlement; two non-consumables on one entitlement lose the other on restore | union with `allPurchasedProductIdentifiers` ∩ catalog |
| REV-98 | nit | ui/save.ts ~648 | `resetProgress` keeps pack skins owned but `equipped` stays null → equipped premium skin reverts to default after Reset | carry `equipped[family]` over when the id survives |

Owners: REV-90…94, 97 frontend (money, fable); REV-95/96/98 frontend (PWA/save, opus). Results are recorded in
`docs/BACKLOG.md` and the Day 73 report. Running total after this pass: 14 reviews, 100 findings.
