# Doc consistency check, build-27 / playtest day (DOC-14, 2026-12-09, Publisher)

Read together: the human playtest sheet (`2026-11-05-human-playtest-sheet.md` §A–§D), `docs/publishing/TESTFLIGHT_TEST_PLAN.md`, `APP_STORE_CONNECT_SHEET.md` §7 and §10, `LAUNCH_CHECKLIST.md` §0b and rows A6 A7 A18 V1 V4 T4 T7 T7a, `docs/MOBILE.md` §3.2 / §4.2, and `reports/2026-12-08.md`. Checked against the code (`src/ui/diagnostics.ts`: `DIAG_SHARE_MAX` 400 kB, `DIAG_REPLAY_MAX` 32 kB, `DIAG_CAP` 400 rows, 15 CSV columns), `package.json` scripts, and `--help` of `scripts/playtestLog.ts`, `playtestDecide.ts`, `replay.ts`.

Held up, no change needed: build 27 and the four request steps (A6 = MOBILE §4.2, same order and numbers); `npm run playtest:log` / `playtest:decide` flags (`--tester`, `--out`, `--since` UTC, `--verify`, `--verify-timeout`, `--date`) match the scripts; `replay.ts --from-log [--row N]` matches; the Diagnostics location (Settings → About → Diagnostics, COPY LOG / CLEAR LOG; AZ JURNALI KOPYALA / TƏMİZLƏ) matches the locale strings in every document; 400 kB / 32 kB / 20 records match the code everywhere they are stated; durations (20-min box, ~40-min sheet, 35–45 min) agree; every relative link in the six documents resolves.

| # | Where | What | Status |
|---|---|---|---|
| 1 | `APP_STORE_CONNECT_SHEET.md` §7 "What to Test, build 27", step 5 (EN + AZ) | Told the tester to tap CLEAR LOG after the 15 levels and before COPY LOG in step 6: it would have wiped the playtest log. The sheet says CLEAR LOG first, at the start. Moved to step 1; char counts 1797 / 1790 → 1839 / 1834 | fixed |
| 2 | `TESTFLIGHT_TEST_PLAN.md` 20-minute box step 10 and step 12 (EN + AZ) | "Paste the text into your report message" vs the sheet and §7 "file or e-mail, not a chat (up to 400 kB)". Now: file or e-mail, with the `#replay` lines named | fixed |
| 3 | `TESTFLIGHT_TEST_PLAN.md` TF-30 "Expected" (EN + AZ) | Listed 13 CSV columns, ending `textScale`; the code has 15 (`…,textScale,speed,had`). Example row extended | fixed |
| 4 | `TESTFLIGHT_TEST_PLAN.md` TF-30 (AZ) | The "Sending the log" bullet (`#replay`, 400 kB, 32 kB, `speed`, `had`, `replay.ts --from-log`) existed in EN only | fixed (AZ bullet added) |
| 5 | Box vs sheet order | The box ends with step 11 (TF-28, reset progress); the sheet must run before TF-28 and needs a cleared log. No document said how to combine them on build-27 day | fixed in the TF plan (both languages, note under the box) and `LAUNCH_CHECKLIST.md` T7a; the sheet's own line is proposed (P2) |
| 6 | `LAUNCH_CHECKLIST.md` §0b "Who does what" (EN + AZ) | "The build for the store is now 1.0.0 (16)" and "remove 8, pick 16"; A18 already says the candidate is 27 | fixed |
| 7 | `APP_STORE_CONNECT_SHEET.md` §10 | Names 26 as the candidate in heading, AZ steps, Cowork prompt and `build=26`. Build 26 never reached App Store Connect (the stakeholder would be told to pick a build not in the list) | fixed by a status banner under the heading (renumbering all 60-odd mentions waits for the day 27 is uploaded, as the section's own rule says; screenshot status must be re-checked then) |
| 8 | `LAUNCH_CHECKLIST.md` V4 (col. 3) and T4 (col. 1) | "passes at 1.0.0 / 7", "Version 1.0.0 / build 7" | fixed (current build, 26 now, 27 after A6) |
| 9 | Playtest sheet line 5 | "Raw output" paths in a scratchpad folder that no longer exists | proposed (P1) |
| 10 | Playtest sheet AZ §6 | The 32 kB record cap is in EN only | proposed (P3) |
| 11 | Playtest sheet AZ §2 / §4 vs EN and §D | Retreat is `G` in AZ, `R` in EN and the CSV | proposed (P4), low |
| 12 | `docs/MOBILE.md` §4.2 "One-command option" | Points at a `build27.diff` patch that is not in the repo (it was a scratch file) | proposed (P6) |
| 13 | `docs/MOBILE.md` §3.2 step 3 | "(1.0.0: build **8** …)" reads as the current candidate | proposed (P7), low |
| 14 | `LAUNCH_CHECKLIST.md` A7 | Mentions "1.0.0 / 7 since 2026-09-27" | left, it is dated history |

Open (not a contradiction): what the 20-minute box, the sheet and the device pass are asked of the stakeholder is now consistent, but `reports/2026-12-08.md` says "20 min + ~40 min" without the order; the next report can repeat the order from the TF plan.
