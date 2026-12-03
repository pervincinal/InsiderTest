# REV-0q — review: challenges, tutorial, share, i18n, achievements, how-to (2026-12-03, Day 76)

Seventeenth code review (medium). First dedicated pass on `src/ui/daily.ts`, `src/ui/weekly.ts`, `src/ui/achievements.ts`,
`src/ui/share.ts`, `src/ui/tutorial.ts`, `src/ui/tutorialSteps.ts`, `src/ui/i18n.ts`, `src/ui/howto.ts` (their callers in
play.ts, result.ts, main.ts, debug.ts, focus.ts, save.ts, catalogText.ts read alongside). Eight findings — four
pre-existing, four nits; none in tutorial.ts. All dispatched the same day.

| # | Sev | File | Finding | Fix |
|---|---|---|---|---|
| REV-116 | pre-existing | ui/daily.ts ~49, weekly.ts ~183 | a malformed day / week key (debug override stores any string) makes `previousDayKey` / `previousWeekKey` throw on the result-booking path → player sits on the beat frame | validate the override; guard NaN → return the input key |
| REV-117 | pre-existing | ui/daily.ts ~135, weekly.ts ~258 | a win booked against a key older than the 30 kept is paid but its `best` entry is pruned on the same call; `out.best` reports the evicted attempt | never evict the booked key; derive `best` from the kept entry |
| REV-118 | nit | ui/i18n.ts ~173 | `countOf` turns '1,5' into 15 and '1.000' into 1 (wrong plural form) | numbers only / normalise the decimal comma |
| REV-119 | nit | ui/i18n.ts ~99 | `hasEnglish` uses `in` → `Object.prototype` names count as known keys | `Object.hasOwn` |
| REV-120 | nit | ui/howto.ts ~81 | keyboard close is silent while the pointer CLOSE clicks | SFX on the key path |
| REV-121 | pre-existing | ui/tutorialSteps.ts ~235 | `supplyLineTarget` returns null after the first full relaying tower without a source, never checking later towers → level-2 supply-line step hidden | `continue`, null after the loop |
| REV-122 | pre-existing | ui/share.ts ~277 | NotAllowedError from `share({files})` is retried with a text payload that cannot succeed either → web downloads a PNG and toasts "saved" unasked | NotAllowedError terminal; retry only on TypeError / DataError |
| REV-123 | nit | ui/achievements.ts ~50 | rows rebuilt (`achievementProgress` + `t()` per row) on every draw frame | compute on enter / language change |

Owners: REV-116, 117, 122 frontend (challenges + share, fable); REV-118…121, 123 frontend (menus + tutorial, opus).
Results are recorded in `docs/BACKLOG.md` and the Day 76 report. Running total after this pass: 17 reviews, 124 findings.
