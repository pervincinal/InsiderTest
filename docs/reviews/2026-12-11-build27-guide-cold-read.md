# GUIDE-2: cold read of `docs/publishing/BUILD27_DAY_AZ.md` (2026-12-11, Publisher)

Read as the stakeholder (Azerbaijani speaker, iPhone 17 Pro Max, not a developer) would on the test day, then every claim checked against its source. AZ strings come from `tower-clash/src/ui/locales/az.ts`; the draw code is `tower-clash/src/render/menusSettings.ts`. Result: 6 FIXED, 7 PASS, 4 NOTE. `tower-clash/src` and the other sources were not changed.

## 1. UI labels (exact AZ strings the app shows)

| Guide label | App string | Where | Verdict |
|---|---|---|---|
| Ayarlar (Settings) | title button `Ayarlar`; the screen header reads `AYARLAR` | az.ts:23, :140 | PASS |
| **Haqqında (About)** | **no such label.** The grep for "haqqında" in `src/` finds nothing. The card is untitled: `Tower Clash`, `İrəliləyiş bu cihazda saxlanılır`, `Versiya {v}` | menusSettings.ts:231-244, az.ts:174-175 | **FIXED** — "Haqqında" is the team's name for the card (and the iPhone's own Settings → General → About). The guide now says "ən aşağıdakı kart (üstündə Tower Clash, sağda Versiya …)" and "aşağı sürüşdür" (the Settings body scrolls, settings.ts:102, :203-206) |
| Diaqnostika (Diagnostics) | `Diaqnostika` (+ sub `Bu telefonda saxlanılır, heç vaxt göndərilmir`) | az.ts:187-188 | PASS |
| "Diaqnostika: N hadisə" counter | `Diaqnostika: {n} hadisə`; counter and both buttons appear only while the switch is on or the log has rows | az.ts:189, menusSettings.ts:215, settings.ts:127 | PASS (guide now says they appear after the switch is turned on) |
| JURNALI TƏMİZLƏ (CLEAR LOG) | `JURNALI TƏMİZLƏ`, toast `Diaqnostika jurnalı təmizləndi` | az.ts:191, :195 | PASS |
| JURNALI KOPYALA (COPY LOG) | `JURNALI KOPYALA` | az.ts:190 | PASS |
| Toast "Diaqnostika jurnalı kopyalandı" | `Diaqnostika jurnalı kopyalandı` (if older records were left out: `Jurnal kopyalandı; köhnə matç qeydləri sığmadı`) | az.ts:192-193, settings.ts:345 | PASS |
| İRƏLİLƏYİŞİ SIFIRLA (RESET PROGRESS) → SIFIRLA | `İRƏLİLƏYİŞİ SIFIRLA`, confirm card `İrəliləyiş sıfırlansın?`, button `SIFIRLA` | az.ts:169-173 | PASS |
| Lisenziyalar (Licences) | `Lisenziyalar` (sub `Açıq mənbəli proqramlar və şriftlər`) | az.ts:198-199 | PASS |
| Licences "opens in the system browser" | true on the phone, but it is an https URL (`https://pervincinal.github.io/InsiderTest/licenses.html`), so it needs internet | settings.ts:54-59, :367-371 | **FIXED** — guide says "internet lazımdır, Təyyarə rejimi söndürülü" |
| Build number `1.0.0 (27)` in the app | the app shows `Versiya 1.0.0 (build 27)`; `1.0.0 (27)` is how TestFlight shows it | screens.ts:130-134, az.ts:175 | **FIXED** — guide gives both |

NOTE 1: the TestFlight plan and the playtest sheet also say "Ayarlar → Haqqında → Diaqnostika" (plan lines 20, 27, 353; sheet line 22, 94). It is a nickname there and is understandable to the team, so it was left alone; the stakeholder reads only the one-page guide, which no longer uses it as a menu name. If the Producer wants the sources to match, the cheapest fix is one added clause "(the last card, headed `Tower Clash · Versiya`)" in plan 0 item 12.

## 2. Step order

| Check | Evidence | Verdict |
|---|---|---|
| Box → sheet → RESET last | plan box line 33 ("vərəq TF-28-dən əvvəl"), sheet line 20, BACKLOG T7a "Order on that day" | PASS |
| Diagnostics on after the update, before the box levels | plan box step 3 (line 20); box step 2 needs the OLD build for its screenshot | **FIXED** — guide step 2 told the stakeholder to press Update straight away; it now asks for the old-build map screenshot first (box step 2, TF-00, plan lines 19, 96) |
| Box 1–10, send log (step 10), CLEAR LOG, sheet, sheet log, RESET (box 11), report (box 12) | plan lines 27, 29, 33; sheet lines 22, 94 | PASS; **FIXED** — the guide omitted box step 12 (the short report message) and now lists it last |
| CLEAR LOG before the box | plan TF-30 step 1 (line 353) clears at the start, box step 3 does not; sheet §1.4 clears only if rows exist | PASS (guide: clear at start if N is not 0) |
| Log is wiped by RESET | plan line 16 ("jurnalı da silir") | **FIXED** — guide step 4 now says both logs are sent before RESET |
| Airplane mode | sheet §1.3 wants it on during the sheet; box step 7 turns it off; sending a file needs the network | **FIXED** — new stuck point: guide tells her to switch it off after the sheet, before sending |
| Sheet extras the guide skipped | sheet §1.8: screen recording with microphone on levels 17 / 33 / 49 | NOTE 2: guide mentions the recordings in one clause and links the sheet; the sheet itself carries the how-to |

## 3. Durations

| Claim | Source | Verdict |
|---|---|---|
| ≈ 1 h 10 min on the phone | box ≈ 20 min (plan line 14, 16) + sheet "35–45 minutes", header ≈ 40 (sheet lines 11, 62) + sending/clearing ≈ 10 | PASS (sum 65–75) |
| TestFlight 45–60 min | MOBILE.md:102 gives ≈ 20–30 min runner + 15–30 min Apple processing = 35–60 | **FIXED** to ≈ 35–60 |
| PLA ≈ 3 min | no source gives a number | NOTE 3: kept as an estimate; the Apple "Active" wait of 1–3 days in LAUNCH_CHECKLIST line 119 concerns the *Paid Applications* agreement, not the PLA, and is not on this path |

## 4. Where a non-developer could misread or get stuck

| Point | Verdict |
|---|---|
| Where the agreement is accepted: the guide named only App Store Connect → Business; MM-15 (BACKLOG:11) and Apple's own error say developer.apple.com → Agreements, Tax, and Banking or the account banner | **FIXED** — both sites named; Business kept as the App Store Connect name |
| Unexplained "söhbət", and "Ayarlar" meaning the game's or the iPhone's | **FIXED** — defined in the intro |
| "send as file or e-mail": to whom, how | **FIXED** — concrete route: Notes (Qeydlər) → paste → Share → Save to Files / Mail → attach the .txt to the chat; never paste into a message. NOTE 4: the sources never name a recipient mailbox for an e-mail, and the Apple/ASC contact mailbox is not defined for this. The guide therefore makes the chat attachment the route and tells her to write `jurnal fayl kimi getmir` if it fails; the Producer should be ready to answer that line |
| Build number not 27 | plan 0 item 1 and sheet §1.1 accept 27 or higher, the guide said "27 olmalıdır" | **FIXED** — "27 və ya daha böyük", stop only at 26 or lower, with the line `köhnə build N` |
| Quote `"build 27 is ready to test"` as the e-mail subject | not found in any source; Apple's wording varies | **FIXED** — replaced by a generic description, plus "open TestFlight yourself if no e-mail" |
| English words (Update, Install, Open, Account Holder, Agree, Business) | Apple's own English labels; each now has an AZ gloss or is explained (Account Holder = "hesabın sahibi, yəni sən") | PASS |
| "hər matç eyni nəticə ilə təkrar oynanır", "fərziyyə" in step 6 | jargon | **FIXED** — plain wording; redundant sentence about the next report merged |
| iOS has no Azerbaijani UI | the iPhone-side names (Notes, Share, Files, Mail, Update, Install) are given as AZ (EN) pairs with the English name that will actually show | PASS |

## 5. Links

Anchors checked against GitHub slugs: `#20-dəqiqəlik-qutu--ağır-nasazlıqlar-build-26-da-əvvəlcə-bunu-et-aud-q1` (plan line 14), `#6-hesabat-bir-mesaj` (sheet line 84), `#7-komanda-bununla-nə-edəcək-qısa` (sheet line 96), `MOBILE.md#42-build-27-readiness-2026-11-09-mm-16` (MOBILE.md:236): PASS.

Edit method note: the guide was rewritten as a whole with Write (not Edit) because eight of its ten paragraphs changed; the file is still one page of Azerbaijani.
