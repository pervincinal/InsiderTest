# Tower Clash on iOS and Android

## Qısa xülasə (Azərbaycanca)

Tower Clash artıq üç formada telefonda oynanıla bilər:

1. **PWA (ən asan, indi işləyir):** oyunun veb ünvanını Safari (iPhone) və ya Chrome (Android) ilə açın və "Ana ekrana əlavə et" / "Tətbiqi quraşdır" seçin. Heç bir mağaza, hesab və ya ödəniş lazım deyil.
2. **Android APK (test üçün):** hər push-dan sonra GitHub Actions avtomatik `app-debug.apk` faylı hazırlayır. Onu yükləyib telefona quraşdırmaq olar (aşağıda addım-addım izah var). **Google Play üçün imzalı build:** `tower-clash-android-release` iş axını imzalı `.aab` (Play Console üçün) və `.apk` hazırlayır; kompüter lazım deyil — əvvəlcə `ANDROID_KEYSTORE_PASSWORD` secret-ini yarat (ən azı 12 simvol, parolu parol menecerində saxla), sonra `tower-clash-android-keystore` iş axını yükləmə açarını (upload key) özü yaradır: onun faylındakı mətni iPhone-da kopyalayıb `ANDROID_KEYSTORE_BASE64` secret-i kimi yapışdırırsan, faylın surətini iCloud Drive-da / parol menecerində saxlayırsan (fayl GitHub-da 1 gündən sonra silinir). **2026-10-09-dan (MM-13):** açarın yaradılmasını və imzalı build-i komanda bir commit ilə başladır (`tower-clash/release/android-keystore.request`, `tower-clash/release/android-release.request`) — sən yalnız sirləri əlavə edirsən və hesabat mövzusuna yazırsan ("parol sirrini əlavə etdim", "açar sirri hazırdır"). `PLAY_SERVICE_ACCOUNT_JSON` olmadan `.aab` faylını Play Console-a özün yükləyirsən (run-un xülasəsi artefaktın adını yazır); bu sirr olanda yükləmə də avtomatikdir. Addım-addım: §6.
3. **iOS tətbiqi:** Capacitor layihəsi hazırdır (`tower-clash/ios/`) və Apple Developer hesabı təsdiqlənib; `tower-clash-ios-release` iş axını Mac olmadan, yalnız App Store Connect API açarı ilə (4 secret: `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_API_ISSUER_ID`, `APP_STORE_CONNECT_API_KEY_P8`, `APPLE_TEAM_ID` — §3-də brauzerdən necə alınacağı yazılıb) imzalayıb TestFlight-a / App Store-a yükləyir; sertifikat və profili ilk işə salınmada Apple özü yaradır. **2026-10-09-dan (MM-12):** build-i, mağaza mətnlərini, skrinşotları, yaş reytinqini və rəyə göndərməni komanda bir commit ilə başladır (`tower-clash/release/ios-release.request`, `tower-clash/release/ios-store.request`) — sən yalnız sirləri əlavə edirsən, App Privacy formasını doldurursan və sonda *Release This Version* düyməsini basırsan (§3.2, `LAUNCH_CHECKLIST.md` §0b).

Mağazalara (App Store / Google Play) çıxarmaq üçün nə lazımdır: Apple Developer hesabı (99 USD/il), Google Play Console hesabı (25 USD, bir dəfə), imza açarları, skrinşotlar və məxfilik siyasəti səhifəsi (oyun heç bir məlumat toplamır, şəbəkəyə çıxmır — siyasət bir cümlədən ibarət ola bilər). Ətraflı ingiliscə izah aşağıdadır.

---

## 1. Install as a PWA (no store, works today)

The web build ships a `manifest.webmanifest`, home-screen icons (`public/icons/`), the iOS `apple-mobile-web-app-*` meta tags and a service worker, so once pinned to the home screen it opens fullscreen with the Tower Clash icon and works offline.

**iPhone / iPad (Safari only — Chrome on iOS cannot install PWAs):**
1. Open the game URL in Safari.
2. Tap **Share** (the square with the arrow).
3. Scroll and tap **Add to Home Screen**, then **Add**.
4. Launch "Tower Clash" from the home screen. It opens fullscreen without the Safari bars.

**Android (Chrome):**
1. Open the game URL in Chrome.
2. Tap the **⋮** menu → **Install app** (or **Add to Home screen**), then **Install**.
3. Launch from the app drawer.

## 2. Get the Android debug APK from GitHub Actions

Every push that touches `tower-clash/` (except iOS-only changes) runs the **tower-clash-android** workflow, which produces an unsigned debug APK.

1. Open the repository on GitHub → **Actions** → **tower-clash-android**.
2. Click the latest green run for your branch.
3. Scroll to **Artifacts** and download **tower-clash-debug-apk** (a zip containing `app-debug.apk`). Artifacts are kept for 30 days.
4. Copy `app-debug.apk` to the phone (USB, Google Drive, Telegram "send as file", etc.) and tap it.
5. Android will ask to allow installs from that source ("Install unknown apps") — allow it once for that app (Files/Chrome/Drive).
6. Tap **Install**. Play Protect may warn that the app is unverified because it is a debug build; choose **Install anyway**.

You can also trigger the workflow manually: **Actions → tower-clash-android → Run workflow**.

Alternative with a USB cable and the Android SDK installed: `adb install -r app-debug.apk`.

**Signed release build (Google Play).** The debug APK is signed with a throw-away debug key and can never go to Google Play. The **tower-clash-android-release** workflow (`.github/workflows/tower-clash-android-release.yml`, §6) builds the same app in release mode and signs it with the Play *upload key*; its run page has two artifacts: **tower-clash-android-`<version>`-`<code>`-aab** (the file Play Console wants) and **…-apk** (installs on a phone exactly like steps 4–6 above). Android refuses to update an app signed with a different key ("App not installed"), so uninstall the debug build (or a copy installed from Play, which Google re-signs) before installing the release APK, and vice versa.

## 3. iOS builds

The **tower-clash-ios** workflow (manual, or automatic when `tower-clash/ios/**` changes) runs on a macOS runner and builds the app **for the iOS Simulator, unsigned**. The artifact **tower-clash-ios-simulator** contains `App.app`; it runs in Xcode's Simulator on a Mac (`xcrun simctl install booted App.app`) but **cannot be installed on a real iPhone**. Installing on a physical device requires an Apple Developer account and code signing (see section 5). It has run successfully on `macos-latest` (commit `16d720b`, 2026-09-27), so the AdMob and RevenueCat Swift packages resolve on the runner. Since AUD-Q5 (2026-10-31) the job also boots the built app once in an iPhone simulator and keeps a screenshot (artifact **tower-clash-ios-simulator-launch**, §3.3).

### Signed TestFlight / App Store build from CI — no Mac needed

The **tower-clash-ios-release** workflow (`.github/workflows/tower-clash-ios-release.yml`) archives the app for real iPhones, signs it and uploads it to App Store Connect. Everything happens on the GitHub macOS runner; the stakeholder never needs a Mac or Xcode. Signing uses an **App Store Connect API key** and Xcode's *cloud-managed* Apple Distribution certificate — Apple keeps the private key, there is nothing to export or back up.

**Secrets to create (GitHub → repository → Settings → Secrets and variables → Actions → New repository secret), exact names:**

| Secret | Value | Where to get it (browser only) |
|---|---|---|
| `APPLE_TEAM_ID` | 10 characters, e.g. `A1B2C3D4E5` | <https://developer.apple.com/account> → sign in → **Membership details** (left menu or the card on the overview) → **Team ID** |
| `APP_STORE_CONNECT_API_KEY_ID` | 10 characters, e.g. `2X9R4HXF34` | <https://appstoreconnect.apple.com> → **Users and Access** → tab **Integrations** → **App Store Connect API** → **Team Keys**. The very first time, press **Request Access** (the Account Holder must accept the terms; it is instant). Then **"+"** (Generate API Key): Name `GitHub CI`, **Access: Admin** → **Generate**. The **Key ID** appears in the new row |
| `APP_STORE_CONNECT_API_ISSUER_ID` | UUID like `69a6de7e-…` | Same page, top: **Issuer ID** → Copy |
| `APP_STORE_CONNECT_API_KEY_P8` | the whole text of `AuthKey_<KEY ID>.p8` (begins with `-----BEGIN PRIVATE KEY-----`) | Same row → **Download API Key**. Apple lets you download it **only once**; open the file with a text editor (on iPhone: Files app → tap it), copy all of it, paste as the secret value. Keep the file somewhere safe too. If it is lost, revoke the key and generate a new one (a new Key ID) |

Why **Admin** and not App Manager: creating the cloud-managed *Apple Distribution* certificate for the team is allowed only for Admin / Account Holder. After the first successful run the certificate exists and a key with the App Manager role (which has "Access to Cloud Managed Distribution Certificate") is enough — the Admin key can then be revoked and replaced if you prefer. Also make sure the **Paid Apps agreement** is *Active* (App Store Connect → Business / Agreements; `docs/publishing/ACCOUNTS.md` §5.2) — uploads work without it, but TestFlight builds with in-app purchases will not show products.

**How to run it:** since MM-12 (2026-10-09) the team starts it with a commit that changes `tower-clash/release/ios-release.request` (§3.2) — GitHub shows no *Run workflow* button while the workflow is not on `main`, and the team's GitHub access cannot dispatch runs or push tags. Where the button exists: GitHub → **Actions** → **tower-clash-ios-release** → **Run workflow** → lane `testflight` (default) → Run. About 20–30 minutes later the build shows up in App Store Connect → **TestFlight** as "Processing", then "Ready to Test"; add yourself under *Internal Testing* and install the **TestFlight** app on the iPhone. The `appstore` lane does the same upload but must run on the release tag `tower-clash-v<version>` (a `tower-clash-v*` tag push starts the job with lane `appstore` automatically) or from a request-file commit (`lane=appstore`); attaching that build to the store version and submitting it for review is the store workflow of §3.2 (`action=submit`).

**What the first run does by itself (with the API key):** registers the App ID `com.pervincinal.towerclash` in *Certificates, Identifiers & Profiles* if it does not exist yet (In-App Purchase is enabled on every App ID by default; the game needs no other capability, so there is no entitlements file); creates an *Apple Development* certificate for the runner and a development profile for the archive step; creates the cloud-managed *Apple Distribution* certificate and an *App Store* provisioning profile at export time; signs the `.ipa`; validates and uploads it with `xcrun altool --upload-app` (fallback: `xcodebuild -exportArchive` with `destination = upload`, the Xcode Organizer's own uploader). What it **cannot** do: create the app record in App Store Connect (A9 — do that first, same bundle id), answer App Privacy, or accept agreements; the listing, screenshots, export compliance and the submission are `tower-clash-ios-store.yml` (§3.2). The job fails in its first step with the list of missing secrets if any of the four is absent, and `npm run version:check` stops it when `package.json` and the Xcode project disagree. App Store Connect refuses a build number it has seen before: bump `config.buildNumber` in `package.json` + `npm run version:sync` for every upload (§4).

**Known limits:** (1) every run on a fresh runner creates a new *Apple Development* certificate; Apple caps them per account and run 17 (build 16, 2026-10-14) hit "maximum number of certificates" (BUG-45). Since then the job revokes every *Apple Development* certificate through the App Store Connect API right before the archive (`scripts/ascCertificates.mjs revoke-development`, automatic signing only; distribution certificates are never touched) — they are worthless outside that runner and nobody on the team develops with Xcode. If the API key's role cannot manage certificates (403) the step only warns: give the key the Admin role, or delete the old development certificates at developer.apple.com → Certificates by hand and re-run. (2) `xcrun altool` is Apple's older uploader (its *notarization* use was retired in 2023; app upload still ships with Xcode 16/26); when it disappears the fallback step uploads through `xcodebuild` instead. (3) The manual-signing fallback (secrets `APPLE_CERTIFICATE_P12_BASE64`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_PROVISIONING_PROFILE_BASE64`, §6) exists only for the case that someone with a Mac exported a certificate by hand; it is not needed and not recommended. (4) The privacy manifest `ios/App/App/PrivacyInfo.xcprivacy` (tracking: no; Device ID, purchases, advertising data, product interaction, crash/performance data, coarse location — all not linked, not for tracking; required-reason APIs UserDefaults `CA92.1`, file timestamp `C617.1`, system boot time `35F9.1`) is part of the App target and must match the App Privacy answers (`LAUNCH_CHECKLIST.md` A14); Apple's ITMS-91053 e-mail after an upload means a required-reason API is missing from it.

### 3.1 First-launch language and screen edges on iPhone (MM-7)

- **Language.** On the very first launch the game picks its language from the phone (`navigator.languages`; later launches use the saved choice). Inside an iOS app, the web view only reports the phone languages that the app itself declares as supported. Until 2026-10 the app declared only English, so an Azerbaijani, Russian or Turkish iPhone opened the game in English. `ios/App/App/Info.plist` now lists `CFBundleLocalizations` = `en`, `az`, `ru`, `tr` (the four game languages; `CFBundleDevelopmentRegion` stays `en`), and the Xcode project's `knownRegions` lists the same codes. No `.lproj` folders are needed for this: the key alone makes iOS treat the languages as supported. Side effect: the App Store page will list English, Azerbaijani, Russian and Turkish as the app's languages, which is correct. **When a fifth game language is added** (`src/ui/i18n.ts` `LANGUAGE_CODES`), add its code to that list too. Optional, needs a Mac: to translate the home-screen name per language, in Xcode select the project → *Info* → *Localizations* → `+` for each language, then create `InfoPlist.strings` with `"CFBundleDisplayName" = "Tower Clash";` — not needed while the name is the same everywhere. **Android** needs nothing: `android/app/build.gradle` has no `resConfigs` / `localeFilters`, so the WebView reports the phone's languages unchanged.
- **Check (TestFlight plan TF-02):** set the iPhone to Azərbaycanca (Settings → General → Language & Region), delete the app, install the TestFlight build, open it: the title screen must be in Azerbaijani. Same for Russian / Turkish. An already installed app keeps its saved language — delete and reinstall to repeat the test.
- **Notch / Dynamic Island.** The game re-reads the screen's safe edges on its first 10 frames and every time it comes back from the background, not only when the window is resized, so the HUD cannot stay under the Dynamic Island if iOS reports the edge a moment late.
- **Sound in the background (TF-10).** When the app goes to the background the game suspends its sound engine itself (and resumes it on return; if iOS refuses, the first tap resumes it), instead of relying on iOS to mute the hidden web view.

### 3.2 Commit-triggered iOS builds and store upload (MM-12)

**Why.** On 2026-10-09 the stakeholder asked in the chat for the App Store upload and the review submission to be automated from CI ("1-ci variant, avtomatik et") once their own credentials are in the GitHub secrets. The team's GitHub access blocks every `/actions` API path (no *Run workflow*, no *Re-run*, no secrets listing) and cannot push tags, so **a commit is the trigger**: two small request files on the working branch `claude/tower-war-game-plan-weqwpb`. Nothing runs without the stakeholder's secrets (each workflow checks them in its first step, before the checkout), and nothing is released to the public: the version is set to *Manually release this version*, and *Release This Version* stays the stakeholder's click.

| Request file | Workflow (runner) | What a push that changes the file does |
|---|---|---|
| `tower-clash/release/ios-release.request` | `tower-clash-ios-release.yml` (macos-latest) | archive, sign (cloud signing, §3), upload the build of `package.json` `version` / `config.buildNumber` to App Store Connect; it then appears under TestFlight |
| `tower-clash/release/ios-store.request` | `tower-clash-ios-store.yml` (ubuntu-latest, fastlane deliver) | `metadata`: listing texts, screenshots, age rating, categories, price + countries (only if unset), TestFlight group "Team" — never submits. `submit`: the same, then attaches build `build`, answers export compliance / content rights, submits for App Review |

Pushes to any other branch never start either workflow. The release workflow still runs on a `tower-clash-v*` tag push (lane `appstore`); its old trigger "push of the workflow file itself" was **removed** with MM-12, so editing a workflow can never start a real upload once the secrets exist.

**File format** (both files): one `key=value` per line, `#` lines are comments, every key at most once, unknown keys are an error (`scripts/releaseRequest.mjs` parses them in CI and in the tests; `node scripts/releaseRequest.mjs ios-store release/ios-store.request` checks a file locally).

| File | Key | Values |
|---|---|---|
| `ios-release.request` | `lane` | `testflight` (default when empty) or `appstore` (the App Review build; warns when the AdMob ids are missing) |
| both | `note` | free text for the run log, ≤ 200 characters |
| both | `requested` | UTC time of the request, `2026-10-09T15:30:00Z` (or without seconds) — **change it on every request**: GitHub starts the run only when the file's content changes |
| `ios-store.request` | `action` | `metadata`, `submit` or `status` (required; `status` only reads: version, review state and newest builds in the run log, ASC-2) |
| `ios-store.request` | `build` | the build number to submit, e.g. `8` (required for `submit`, ignored by `metadata`; must not exceed `config.buildNumber`) |
| `ios-store.request` | `iphone65` | `yes` = also upload the 6.5" set; default `no` (see screenshots below) |

**Team procedure** (Mobile Engineer prepares, Producer commits; prefix `chore:`):
1. **Build.** If this build number was uploaded before, bump `config.buildNumber` and run `npm run version:sync` first (App Store Connect accepts each number once). Edit `ios-release.request` (`lane`, `note`, `requested=$(date -u +%Y-%m-%dT%H:%M:%SZ)`), commit, push. ≈ 20–30 min on the macOS runner + 15–30 min Apple processing.
2. **Listing.** Edit `ios-store.request` with `action=metadata` — safe to repeat; it overwrites texts and screenshots with the repository state.
3. **Submit.** When the build shows *Ready to Submit* in TestFlight: `action=submit`, `build=<number>` (1.0.0: build **8** on 2026-10-11, the first with the real AdMob ids; the candidate now is build **27**, `APP_STORE_CONNECT_SHEET.md` §10). The run fails before touching App Store Connect when a review-contact secret is missing, when `public/privacy.html` / `support.html` still contain a `[developer …]` placeholder, or when `build` is higher than `config.buildNumber`.
4. **Result.** The team cannot open the Actions pages, but the commit's check runs are readable: `gh api repos/pervincinal/InsiderTest/commits/<sha>/check-runs` (job names *signed archive + App Store Connect upload* and *App Store Connect metadata / review submission*) and `gh api repos/pervincinal/InsiderTest/check-runs/<id>/annotations` for the `::error::` lines. A failed request is repeated by committing the file again with a new `requested`.

**Reading a failed iOS run** (MM-14, QA-19). The job log stays unreadable for the team, so the release lane runs every `xcodebuild` / `xcrun altool` call (archive, export, validate, upload, the xcodebuild upload fallback) through the `surface` helper: on failure it writes up to 8 of the tool's error lines (xcodebuild `error:` / `** … FAILED **`, altool `ERROR:` / `VERIFY FAILED`, signing messages) as `::error title=<step>::` annotations (first occurrences, each cut at 700 characters), the last 40 log lines as one `::notice title=<step> (log tail)::` (≤ 2000 characters) and a final `::error::<step> failed with exit code N`. Read them all in one call: `node scripts/ciStatus.mjs <sha> --annotations` (the usual `--allow` for the lanes still waiting for secrets) prints every failure and notice annotation of each red job in full, under its job line. When that is not enough, the full logs (`archive.log`, `export.log`, `validate.log`, `upload.log`, `upload-fallback.log`) are in the artifact **`ios-build-logs`** (kept 7 days, uploaded even when the run fails): the stakeholder opens the run in Safari (GitHub → Actions → *tower-clash-ios-release* → the run → *Artifacts* → `ios-build-logs`) and sends the zip or the lines asked for. An annotation titled **Register one device** means Apple cannot create the development profile the archive needs because the team has no registered device: the account owner registers the iPhone's UDID once (`LAUNCH_CHECKLIST.md` §0b step 5b), then the team commits a new `ios-release.request`. `tests/release/surfaceHelper.test.ts` runs the helper with bash and `tests/repo/hygiene.test.ts` pins the calls, the artifact and the hint, so a change that would hide the next failure turns `npm run check` red.

**What the store lane uploads** (`tower-clash/fastlane/`, fastlane **2.240.1** pinned in `fastlane/Gemfile` + `Gemfile.lock`, Ruby 3.3):

| Item | Source | Notes |
|---|---|---|
| Name, subtitle, description, keywords, promotional text, support / marketing / privacy URL | `fastlane/metadata/en-US/*.txt` | copied exactly from `APP_STORE_CONNECT_SHEET.md` variant B (§1, §2, §6.2, §6.3); English (U.S.) only, as the sheet says. `tests/release/storeMetadata.test.ts` fails when a text drifts from the sheet or breaks Apple's limits (name / subtitle ≤ 30, keywords ≤ 100 bytes, promotional ≤ 170, description and review notes ≤ 4000). **When the sheet changes, change the file in the same commit.** If App Store Connect refused "Tower Clash" at app creation, `name.txt` must be set to the name actually used |
| Copyright | `fastlane/metadata/copyright.txt` = `© 2026 [developer name]` | the placeholder is filled at run time with `ASC_REVIEW_FIRST_NAME ASC_REVIEW_LAST_NAME` (the account holder is the review contact); without them the line is not uploaded. For a company account, write the company name into the file instead |
| Categories | `primary_category.txt` `GAMES`, subcategories `GAMES_STRATEGY`, `GAMES_CASUAL`; `secondary_category.txt` empty | sheet §2 |
| Review notes | `fastlane/metadata/review_information/notes.txt` (variant B) | contact name / phone / e-mail come only from the `ASC_REVIEW_*` secrets; *Sign-in required* is sent as No (no demo account) |
| Age rating | `fastlane/age_rating.json` | sheet §5: cartoon/fantasy violence *Infrequent/Mild*, advertising Yes, everything else None / No → 9+. Attribute names are those of Apple's App Store Connect API 4.5.1 (`ageRatingDeclarations`), including the 2025 questions (age assurance, messaging, UGC, parental controls, health topics, social media, guns) |
| Screenshots | `store/screenshots/apple-6.7/en/01…10.png` | 1290×2796 = deliver's `APP_IPHONE_67`, the iPhone **6.9"** slot that App Store Connect requires; uploaded in file order, existing screenshots of the version are replaced. `apple-6.5/en` (1284×2778, `APP_IPHONE_65`) only with `iphone65=yes` — Apple scales the 6.9" set to smaller iPhones, so it is not needed unless the page demands it |
| Release type | `automatic_release: false` | "Manually release this version" (sheet §6.5) |
| Export compliance (submit) | `export_compliance_uses_encryption: false` | sheet §6.6; `Info.plist` already says `ITSAppUsesNonExemptEncryption = NO`, so it is normally pre-answered |
| Content rights (submit) | `content_rights_contains_third_party_content: false` | sheet §2 |
| Price and countries | App Store Connect API (`appPriceSchedules`, `v2/appAvailabilities`) | **Free** (base territory USA) and **Azerbaijan, Türkiye, Kazakhstan, Georgia** only, new countries off (`POST_LAUNCH.md` §2.2) — written **only when App Store Connect has no price / no available country yet**, so a later change in the browser (e.g. "all countries" at week 4) is never undone. fastlane cannot do this (its `price_tier` uses the price tiers Apple retired in 2023 and switches on every country), so the Fastfile calls the API itself; payloads were checked against Apple's OpenAPI specification 4.5.1 but have not run against a real account yet. If it fails, `metadata` continues with a warning and `submit` stops; fallback: App Store Connect → *Pricing and Availability* by hand (sheet §3) |
| TestFlight group | `betaGroups` API | internal group **Team** with access to all builds (sheet §7), created once; testers are App Store Connect users and are added in the browser (optional — only needed to install TestFlight builds on a phone) |

**Not automatable (stays with the stakeholder):** creating the app record (the API has no "create app"), the **App Privacy** questionnaire (not accepted with an API key), the AdMob iOS ids and the four `ASC_REVIEW_*` secrets, the contact e-mail for the privacy / support pages, and *Release This Version*. Step-by-step for the stakeholder: `LAUNCH_CHECKLIST.md` §0b.

**Known uncertainties** (first real run will tell): the price / availability calls (above); the first `metadata` run on a brand-new record renames the default version "1.0" to `1.0.0` (deliver `app_version`); `submit` fails with "Build number … does not exist" while Apple is still processing the build — repeat later; App Store Connect refuses a submission while App Privacy is unpublished — the run then fails with Apple's message and the version stays a draft.

### 3.3 WebKit in CI and the simulator boot (AUD-Q5, 2026-10-31)

Until AUD-Q5 every automated browser run was Chromium, although the game ships first inside iOS WKWebView, and the simulator build was compiled but never started. Two automated checks now cover the WebKit side. Neither replaces the TestFlight pass on a real iPhone (`docs/publishing/TESTFLIGHT_TEST_PLAN.md`).

**1. Playwright WebKit project `webkit-iphone`** (`tower-clash/playwright.config.ts`, spec `tower-clash/e2e/webkit.spec.ts`). It uses Playwright's WebKit on the stakeholder's phone class, the way `e2e/gestures430.spec.ts` models it: 430 × 932 CSS px, DPR 3, touch, mobile viewport, the iOS 26 Safari user agent (`IPHONE_UA` in `e2e/tools/webkit.ts`). The Dynamic Island / home-indicator insets (59 / 34 px) are simulated on `#app`. It runs six tests:

| # | Test | What it checks |
|---|---|---|
| 1 | boot | it really is WebKit with the phone metrics; the map sits inside the safe-area insets (letterbox math of `e2e/webview.spec.ts`); manifest, icons, `apple-touch-icon`, `sw.js`, `apple-mobile-web-app-capable` and `viewport-fit=cover` are served |
| 2 | level 1 by touch | real `touchscreen.tap`s must reach the game as Pointer Events of type `touch`; title → level map → level 1; the lesson card holds the match (sim time 0) until the first touch (AUD-B11); home → camp streams and the garrison holds; the reference player wins (seed 1) → result screen, stars saved |
| 3 | lesson-card hold | `startMatch()` is false with no level, a loaded level stays at sim time 0 until `startMatch()` releases it, and then the tutorial starts |
| 4 | Settings → Text size | 150 % is saved, the "Text size" row is redrawn bigger (canvas pixels), the value survives a reload, and 100 % sets it back |
| 5 | share card | win level 1 → SHARE → `navigator.share` (stubbed) gets one 1080 × 1350 PNG named `towerclash-level-01.png`, and the "Shared" toast shows |
| 6 | replay record (SIM-R1, 2026-11-09) | the node-recorded replay fixture (level 15, seed 1) re-runs on WebKit to the recorded hash: V8 and JavaScriptCore land on the same final state (cross-engine determinism) |

Tests 3–5 tap with the suite's shared mouse-pointer helpers, so a gap in WebKit's touch emulation fails test 2 only. The Settings rects come from the source of `src/render/menuLayout.ts`, so moving a settings row does not break the spec. Audio: WebKit on Linux plays sound through GStreamer, not through iOS. The game's AudioContext guard (`src/audio/synth.ts`) must hold, so an uncaught exception fails the test. Console lines from the Linux media backend are only recorded as annotations. Any other console error fails the test.

**Where it runs:** only in CI, in the job **`e2e (webkit)`** (`.github/workflows/tower-clash-ci.yml`). The job runs in parallel with the check job and the chromium shards, on its own build, with `PW_WEBKIT=1 PW_PORT=4194 PW_OUTPUT=test-results/webkit npx playwright test --project=webkit-iphone`. Since QA-61-1 (2026-12-19) it runs inside the `mcr.microsoft.com/playwright:v1.47.2-jammy` image like the other CI jobs. The image already contains WebKit and its system packages, so the job installs nothing. Before that it ran `npx playwright install --with-deps webkit` on an ubuntu-24.04 runner, and one apt download took 18 minutes. When it fails, the artifact `playwright-report-e2e-webkit` is uploaded. `scripts/ciStatus.mjs` requires this job together with the check job and both shards, so a missing or skipped WebKit job turns the CI line red. **The gate** (`e2e/tools/webkit.ts`):
- With `PW_WEBKIT=1`, the tests always run. If the browser is missing, each test fails with Playwright's "Executable doesn't exist" error, so CI can never go green on a skipped run.
- Without `PW_WEBKIT=1`, the tests run only when Playwright's WebKit build is installed (`webkit.executablePath()`). Otherwise they are skipped with the reason.

The agents' container has Chromium only and must never run `playwright install`. There, `npx playwright test --list --project=webkit-iphone` lists the six tests and a run reports "6 skipped". On a machine with WebKit, run `npm run e2e:webkit`. Before the first CI run, the same five tests passed on Chromium with the same metrics (31 s, scratch run of 2026-10-31). Only CI shows how WebKit behaves.

**2. Simulator boot** (`.github/workflows/tower-clash-ios.yml`, job "simulator build (unsigned)", step *Boot the app in an iPhone simulator*). After the simulator build and the `.app` upload, the step does the following:
- reads the bundle id from the built `Info.plist`;
- picks the first available iPhone of the newest iOS runtime on the runner (`xcrun simctl list --json devices available`);
- boots it, then waits with `bootstatus`;
- runs `simctl install` and `simctl launch`, waits 8 s, and takes `simctl io … screenshot`;
- runs `simctl terminate`.

The step fails, with a `simulator boot` annotation, in these cases:
- `App.app` is missing;
- install or launch errors;
- the app is no longer running 8 s after launch, so `terminate` finds nothing (a crash on start). The last 40 lines of the app's log are then printed and saved.

Only the screenshot may fail without failing the step. The PNG (`launch-8s.png`, plus `app.log` after a crash) is in the artifact **tower-clash-ios-simulator-launch** (30 days). The workflow runs on a push that changes `tower-clash/ios/**` or the workflow file itself, so the commit that added the step also starts its first run. It has not run on macOS yet: the first run is its verification.

## 4. Build locally

Prerequisites: Node 22, and the repo cloned. All commands run inside `tower-clash/`.

```bash
npm ci                 # install dependencies (includes Capacitor)
npm run cap:sync       # store build of the web app into dist/ (npm run build:native, §4.1), then copy it into android/ and ios/
```

**Android (Android Studio, or just the SDK + JDK 21 — the AdMob / RevenueCat Kotlin modules do not build with JDK 17, §8.4):**
```bash
npm run android:build  # = cap:sync + ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
npx cap open android   # or open the android/ folder in Android Studio and press Run
```
Android Studio installs the SDK for you. On the command line, set `ANDROID_HOME` (or `android/local.properties` with `sdk.dir=...`).

**iOS (macOS with Xcode 15+ only):**
```bash
npm run ios:open       # = cap:sync + open ios/App/App.xcodeproj in Xcode
```
Then pick a Simulator (or your iPhone) as the run destination and press Run. The first time Xcode resolves the Capacitor Swift package automatically. To run on a physical iPhone, select your Apple ID team under *Signing & Capabilities* (a free Apple ID works for 7-day personal builds).

**Icons and splash screens** are drawn in code by `src/render/appIcon.ts` (ART-18: the game's clay tower on a sunburst, no image files) and written to every target — PWA icons, iOS AppIcon and launch screen, Android legacy + adaptive mipmaps and splash drawables, `resources/icon.png` / `splash.png` — by one script:
```bash
npm run icons:render   # headless Chromium; `-- --variant=island|duel` renders another candidate, `-- --out=<dir>` previews without touching the tree
```

Project facts:
- App id / bundle id: `com.pervincinal.towerclash`; display name: `Tower Clash`.
- Android: minSdk 24, target/compile SDK 36, portrait only, fullscreen (no status bar), navy (#0f172a) system bars.
- iOS: deployment target iOS 15, portrait only, status bar hidden, `contentInset: never` (the canvas draws under the notch, the web viewport uses `viewport-fit=cover`), `ITSAppUsesNonExemptEncryption = NO` in `Info.plist` (no encryption, no network).
- The native shells only load `dist/`; there is no native game code. Web changes reach the apps through `npx cap sync`.

**Native plugins** (exact pins in `package.json`, all Capacitor 8):

| Package | Version | Used for |
|---|---|---|
| `@capacitor/status-bar` | 8.0.3 | hide the status bar and let the canvas draw under it (`setOverlaysWebView`) |
| `@capacitor/screen-orientation` | 8.0.1 | lock portrait at runtime (in addition to the manifest / Info.plist locks) |
| `@capacitor/haptics` | 8.0.2 | light impact on tower capture, rate-limited to one per 150 ms |
| `@capacitor/app` | 8.1.1 | Android hardware back button: navigate back, exit only from the title screen |
| `@revenuecat/purchases-capacitor` | 13.5.1 | in-app purchases through RevenueCat (StoreKit 2 / Google Play Billing); see §8 |
| `@capacitor-community/admob` | 8.1.0 | interstitial and rewarded ads through Google AdMob + UMP consent; see §8 |

The bridge lives in `src/native/index.ts` (`initNative(hooks)`, `isNative()`, `getPlatform()`, `hapticCapture()`); the purchase and ad providers live in `src/economy/` (§8). Plugins are loaded with dynamic `import()` only inside a native shell, so the web/PWA bundle does not include them. Adding a plugin = `npm install --save-exact @capacitor/<name>@<8.x>` then `npx cap sync`; the sync rewrites `android/capacitor.settings.gradle`, `android/app/capacitor.build.gradle`, `android/app/src/main/assets/capacitor.plugins.json` and `ios/App/CapApp-SPM/Package.swift` — commit those generated files.

**Version numbers** live in `package.json` only and are copied into the native projects by a script:

```bash
# 1. edit package.json: "version": "0.2.0" and "config": { "buildNumber": 2 }
npm run version:sync    # rewrites versionName/versionCode (Android) and MARKETING_VERSION/CURRENT_PROJECT_VERSION (iOS)
npm run version:check   # exits 1 if the native files disagree with package.json (use in CI / before tagging)
```
`version` is the user-visible "0.2.0"; `buildNumber` is the integer both stores require to increase with **every** upload (Google Play `versionCode`, App Store build number). Bump `buildNumber` for every upload even when `version` stays the same. `node scripts/syncVersion.mjs --code 7` overrides the number once without editing package.json.

### 4.1 Build lanes: the store build, source maps, the debug surface (AUD-Q17 / AUD-Q18, 2026-11-03)

There are two web builds. Both are made from the same code; they differ only in what is left out.

| Command | Used by | Debug surface (`window.__towerclash`) | Source maps |
|---|---|---|---|
| `npm run build` | the web game, GitHub Pages, every Playwright e2e run, `npm run e2e*` | **included** (lazy `assets/debug-*.js` chunk) | generated in `dist/` without a reference (`sourcemap: 'hidden'`); Pages moves them out before upload |
| `npm run build:native` | every iOS / Android lane: `tower-clash-android`, `tower-clash-android-release`, `tower-clash-ios`, `tower-clash-ios-release`, and locally `npm run cap:sync` / `android:build` / `ios:open` | **compiled out** — no `debug-*.js` file at all | moved from `dist/` to `sourcemaps/` (git-ignored) before `cap sync` |

**Debug surface policy.** The debug surface is the test bed: Playwright uses it to read the game state, play levels quickly (`autoplay`, `autoLose`), and test the shop (`configureFakeStore`, `economy.grant(productId)` — which hands out any shop product for free). It stays in the web, Pages and e2e builds (nothing is bought on the web; the stakeholder's artifact does not use it). It must **never** be in an app that goes to the App Store or Google Play, because Safari's Web Inspector / Chrome's remote DevTools could reach it on a debuggable build. `npm run build:native` (`scripts/buildNative.mjs`) runs Vite with `VITE_DEBUG_SURFACE=0`; `vite.config.ts` turns that into `__DEBUG_SURFACE__ = false`, and `src/main.ts` then never loads `src/debug.ts`, so the chunk is not even written to `dist/`. An environment variable is used instead of a Vite "mode" on purpose: a custom mode would make Vite skip the `.env.production` file in which the release workflows put the store keys.

**Source maps.** Maps translate a minified error stack back to the source lines. They are about 2.6 MB (of a 3.9 MB build) and are not needed by players, so they never ship: not inside the apps, not on Pages. Every lane uploads them as a run artifact named **`sourcemaps-<commit sha>`** (kept 30 days): open the workflow run on GitHub → **Artifacts** → `sourcemaps-…`. Use the one from the same run as the build you are debugging (the native and the web maps differ: the web build has the debug chunk). To move the maps out of any build by hand: `npm run sourcemaps:strip` (or `node scripts/stripSourcemaps.mjs --dist <dir> --out <dir>`).

**Checks.** `npm run build:native` fails (exit 1) when a `debug-*.js` chunk, a `.map` file or a `sourceMappingURL` comment is left in `dist/`, so a broken store build stops before `cap sync`. `tests/repo/hygiene.test.ts` (AUD-Q17 / AUD-Q18) pins the scripts, the `__DEBUG_SURFACE__` guard in `src/main.ts`, and that every native workflow builds with `build:native` and uploads `sourcemaps-${{ github.sha }}` before `cap sync`. Nothing here needs a manual step.

### 4.2 Build 27 readiness (2026-11-09, MM-16)

A check of the native lane against the Day 47–51 changes (Vibration / Screen shake settings, airstrike haptic, music tension layer and outcome stings, the PERF-12 chunk moves, the 120 ms title ↔ menu slide, keyboard focus, and the gameplay engineer's SIM-R1 `getReplay()`, still uncommitted at the time of the check). `npm run build:native` was run into a scratch folder (`--outDir` / `--maps`; the shared `dist/` was not touched) on `3a6b636` plus the working tree. Results:

| Check | Result |
|---|---|
| No `.map` file, no `sourceMappingURL` in the copied web assets (100 maps moved, 2.8 MB) | pass |
| No debug surface: no `debug-*.js`, no `__towerclash` in any shipped file; `getReplay` / `serializeReplay` absent (they appear only in the web build's `debug-*.js`). `build:native` now also fails on a `__towerclash` string anywhere (MM-16), which catches a static import of `src/debug.ts` that the chunk-name check would miss | pass |
| Native plugin chunks present and lazy: Haptics, AdMob (`admob-*.js` + plugin), RevenueCat (`revenueCat-*.js` + Purchases), plus StatusBar, ScreenOrientation, App, Preferences (save mirror), Share, InAppReview | pass |
| Eager graph = the entry chunk alone (no static imports). `fakeAds-*.js` is in the build as a **lazy** file, loaded only for `?fakeads=1` — the app's WebView URL never carries a query, so it is unreachable in the app | pass (lazy file present) |
| `interstitial.ts` now in the result chunk: it calls `currentAds()` from the entry, which the AdMob provider (`ads.ts` `init()` → `admob-*.js`) backs on the phone; `admob-*.js` holds `prepareInterstitial` / `showInterstitial` | pass |
| Size of the web assets `cap sync` copies | **1 315 941 B (1.32 MB, 116 files)**; 1 316 087 B with the uncommitted SIM-R1 replay log — Day 46: 1.3 MB |
| Vibration off → no `Haptics.impact` on capture (`play.ts`), hit / lost tower (`audio/recipes.ts`), airstrike (`play.ts` → `combatFx.ts`); on → medium on airstrike. Tests: `tests/ui/vibrationSetting.test.ts`, `tests/audio/hits.test.ts`, `tests/render/airstrikeFx.test.ts`; the bridge itself (light / medium style, web no-op, 150 ms limit, a failing impact) is new in `tests/native/haptics.test.ts` | pass |
| iOS audio: the tension layer and the stings schedule nothing while the context is `interrupted` (`tests/audio/interrupted.test.ts` "tension layer under an interruption", stings go through the refused `won` / `lost` path); the first-tap unlock (`synth.ts` `unlock()`) is unchanged and every new voice starts only after it | pass |
| Screen slide: the HUD canvas is hidden only while a slide runs and is shown again on the first frame after 120 ms, or when another navigation (also the Android back button) ends it — time-based, so returning from the background mid-slide also brings it back (`tests/ui/screenSlide.test.ts`) | pass |
| Keyboard focus ring: drawn only after a key press, hidden on any pointer press — nothing changes for touch | pass |
| Capacitor config, `android/`, `ios/`, plugin versions: unchanged since build 26 | pass |

**DIAG-2 on the native build (2026-11-11, MM-17): pass, nothing to fix.** The Diagnostics log's replay record (Settings → About → Diagnostics → COPY LOG adds a `#replay N {…}` line per match) is a shipping feature and survives `build:native`; only the debug `getReplay()` / `verifyReplay()` hooks are stripped. Checked twice on a scratch `build:native`: first on `97dca58`, then again on `97dca58` plus the gameplay engineer's finished SIM-R2 working tree (challenge descriptors, uncommitted at the time). The numbers below are from the second build; the first one gave the same results.
- the lazy `diagnostics-*.js` chunk (5 172 B; 4 959 B before SIM-R2) holds the `#replay ${row} ${JSON}` writer, the record builder and the rules id (`${SNAPSHOT_VERSION}:${fnv1a(constants)}`). There is no `debug-*.js` and no `__towerclash` in any shipped file: pass.
- played in headless Chromium as an Android WebView (Pixel 7, `; wv)` user agent, touch) with no debug surface at all (`window.__towerclash` undefined). Diagnostics was switched on with a tap on the Settings switch, level 13 was started from the level map and left idle at ×2 (pause card → speed), it lost at 91.05 s game time, then Settings → COPY LOG. The copied text (3 554 B) has a `#replay 1 {…}` line: level 13, rules `3:79e900d4`, 35 commands (all AI: the player sent nothing), outcome `lost` at 91 050 ms, 3 106 B. No console error: pass.
- that log was verified off the device with `npx tsx scripts/replay.ts --from-log <log.txt>`, which printed `replay: re-run lost at 91.05 s, hash cd44a399` / `replay: MATCH` (exit 0): pass. The first build also matched (84.35 s, hash `02aa9eab`).
- size of the web assets `cap sync` copies: **1 319 375 B (116 files)**, +3 434 B over Day 52's 1 315 941 B (the DIAG-2 replay record in the diagnostics chunk; 1 319 162 B before SIM-R2).

**Days 55–57 changes on the native build (2026-11-15, MM-18): pass, nothing to fix.** Scratch `build:native` of `cdbf962` (`--outDir` / `--maps` in a scratch folder; the shared `dist/` and the app asset folders were not touched). What was checked: the log's two new columns (`speed`, QA-39-1; `had`, QA-39-4), the 20-record / 400 kB COPY LOG (QA-39-2), the Continue rewind entry in the replay record (SIM-R3), and whether the sandbox browser move (ENV-1, build 1194 → 1243) touches `scripts/buildNative.mjs`.
- the build's own guard passed (`buildNative: OK`, 100 maps moved, 2 830 kB). No `.map`, no `sourceMappingURL`, no `debug-*.js`, no `__towerclash` in any shipped file. The eager graph is still the entry chunk alone (`index-*.js`, 237.5 kB raw / 82 456 B gzip, no static import). The lazy `diagnostics-*.js` (5 565 B, +393 B over MM-17) holds the 15-name column list ending `…,textScale,speed,had`, the 20-record / 400 kB limits and the `#replay ${row} ${JSON}` writer: pass.
- size of the web assets `cap sync` copies: **1 319 938 B (116 files)**, +563 B over MM-17's 1 319 375 B.
- played in headless Chromium as an Android WebView (Pixel 7, `; wv)` user agent, touch) with no debug surface (`window.__towerclash` undefined). The save was seeded with levels 1–12 at 3★ (a plain `localStorage` write before boot). Diagnostics was switched on with a tap on Settings → About → Diagnostics. Level 13 was started from the level map, set to ×2 on the pause card, started with a tap on the lesson card, then left idle. It lost at 98.55 s game time. On the DEFEAT card **CONTINUE (10 crystals)** was tapped, then SPEND. The 15 crystals came from the "Ten 3★ levels" achievement this save unlocked on the first result. The Stalemate card ("Nothing is changing") came up once and was answered with KEEP PLAYING. The continued match lost at 99.95 s sim time (02:00 on the clock). Then level 1 was won with one tap on the home tower and one on the red tower (00:09.9, 3★). COPY LOG on the About card ("Diagnostics: 3 events") put 7 843 B on the clipboard: the column line plus 3 rows, each with 15 cells. `speed` is 2 on all three rows. `had` is 0 on both level 13 rows (never cleared) and 1 on the level 1 row (cleared before). Row 2 has `continued` 1. There are 3 `#replay` lines (2 871 / 4 070 / 301 B), and row 2's record carries the SIM-R3 rewind entry `{"t":98550,"r":{"toMs":78050,"freezeMs":5000,"infantry":15}}`. No console error: pass.
- off the device: `npx tsx scripts/playtestLog.ts <log.txt> --tester native --out <scratch>/native.csv --verify` gave `--verify: 3/3 MATCH` and wrote 2 attempt rows (the Continue folds into the first try). The CSV's `first_ever` is filled from `had`: level 13 → 1, level 1 → 0. There was no "left empty" warning; the only warning was the expected "build 26 is below build 27". `scripts/replay.ts --from-log --row 1/2/3` agreed: MATCH, hashes `93340a0c` / `0d04d556` (the continued match) / `d1ce1cc9`: pass.
- the rewarded-ad Continue (CONTINUE with the ad) was **not** checked. On the phone that button is backed by the AdMob plugin, which does not exist in a browser, so the result card offers only the crystal Continue there. The fake-ads switch (`?fakeads=1`) cannot be reached from the app either (MM-16). Both Continue buttons run the same rewind (`resumeFromSnapshot`), so the crystal Continue above covers SIM-R3's replay entry. The ad itself is part of the device pass.
- `scripts/buildNative.mjs` after ENV-1: it has no browser dependency (no `pw-browsers`, `1194`, `1243` or Playwright reference; it runs `vite build`, moves the maps and scans files), so no change was needed: pass.

Nothing has to be fixed before build 27. One thing to know: the haptic limiter (one impact per 150 ms) takes the first request, so a light capture tick in the 150 ms before an airstrike's impact swallows the medium one (rare; not a blocker).

**What remains for the Producer to request build 27** (MM-15 first: the Apple Program License Agreement must be accepted, or the run fails the same way as build 26):
1. In `tower-clash/package.json` change `"config": { "buildNumber": 26 }` to `27`. (Build 26 never reached App Store Connect, so 26 would also still be accepted; 27 matches the "Build 27" release notes.)
2. Run `cd tower-clash && npm run version:sync` (writes the number into the Android and iOS projects), then `npm run version:check`.
3. In `tower-clash/release/ios-release.request` set `note=build 27 (1.0.0): …` and change `requested=` to the current UTC time (e.g. `requested=2026-11-09T12:00:00Z`).
4. Commit the three changes together and push to `claude/tower-war-game-plan-weqwpb`; the push starts `tower-clash-ios-release.yml`.

**MM-19 dry run (2026-11-17): steps 1–3 run on a scratch copy of `358bac2`, no surprises.** The real tree was not touched.
- `version:check` gives exit 0 on HEAD (26). After step 1 alone it gives **exit 1** ("`android/app/build.gradle` is out of date (expected 1.0.0 / 27)", same for `project.pbxproj`), so a commit that skips `version:sync` fails in the workflow's "Native version numbers match package.json" step before anything is built. After `version:sync` it gives exit 0.
- The whole request is **4 files and 6 lines**, nothing else:
  - `tower-clash/package.json`: `"buildNumber": 26` → `27`;
  - `tower-clash/android/app/build.gradle`: `versionCode 26` → `27`;
  - `tower-clash/ios/App/App.xcodeproj/project.pbxproj`: `CURRENT_PROJECT_VERSION = 26;` → `27;`, twice (Debug and Release);
  - `tower-clash/release/ios-release.request`: the `note=` and `requested=` lines.
  
  `versionName` / `MARKETING_VERSION` stay `1.0.0`, `package-lock.json` does not change, and there is no `cap sync` output to commit.
- The workflow reads the file the way step 3 assumes. The trigger is `push` → `branches: claude/tower-war-game-plan-weqwpb` + `paths: tower-clash/release/ios-release.request`. Then `node scripts/releaseRequest.mjs ios-release release/ios-release.request --env` exports only `LANE` (`note` goes to the log only; `requested` must be a valid UTC timestamp, but it is not compared with anything, it only makes the diff). The build number is not read from the request: the workflow reads it from `package.json` `config.buildNumber`. The scratch request passed the parser (`LANE=testflight`). The PLA has no check of its own: if the agreement is still pending, the archive step fails with exit 65 and shows Xcode's "No profiles" lines as annotations, as build 26 did.
- `build:native` on the bumped copy: `buildNative: OK`, and the entry chunk carries `"1.0.0 (build 27)"` (Settings → About).
- **No patch file is kept:** the dry run's patch lived in a scratch folder and is gone. Do steps 1–4 above by hand; they are the 6 lines in 4 files listed in this section.

**MM-25 re-check (2026-12-12): links that leave the app, and the lane since MM-16. One iOS change, nothing else to fix.**
Settings → About → **Licences** (QA-57-1) is the only place in the game that opens an outside web page. In the apps it runs `window.open('https://pervincinal.github.io/InsiderTest/licenses.html', '_blank')` from the tap (`src/ui/settings.ts` `openLicences`). What Capacitor 8.5.2 does with that was read from its installed sources:

| What the page does | iPhone (iOS) | Android |
|---|---|---|
| `window.open(outside https URL, '_blank')`, the Licences row | **Safari opens it, the game stays** — `WebViewDelegationHandler.swift:334-339` (`createWebViewWith`) hands the URL to `UIApplication.shared.open` and returns no new web view. **But** WebKit calls that only when its popup blocker lets the call through: Capacitor never sets `javaScriptCanOpenWindowsAutomatically` (`CAPBridgeViewController.swift:119-150`), the iOS default is off, and then a call WebKit does not count as a user gesture (the game's taps are canvas `pointerup` events) is dropped silently — the row would do nothing and, on purpose, shows no error toast. **Fixed in MM-25:** `ios/App/App/SceneDelegate.swift` now uses `TowerClashBridgeViewController`, Capacitor's view controller with that one preference on | **Chrome (or the default browser) opens it, the game stays** — the WebView has no multi-window support (no `setSupportMultipleWindows` in Capacitor, no `onCreateWindow` in `BridgeWebChromeClient.java`), so `_blank` becomes a navigation of the game's own page; `Bridge.java:593` already allows `window.open` without a gesture. The navigation goes through `BridgeWebViewClient.java:27-30` → `Bridge.launchIntent` (`Bridge.java:389-427`): the host is not the app's (`https://localhost`) and not in `allowNavigation`, so an `ACTION_VIEW` intent opens the browser (`:418-420`) and `return true` (`:424`) cancels the navigation |
| Same-window navigation to an outside URL (`location.href = …`; nothing in the game does this) | Safari opens it, the game stays — `decidePolicyFor` (`WebViewDelegationHandler.swift:67-125`): not an app URL and a top-level frame → `UIApplication.shared.open` + `.cancel` (`:108-121`) | Same as the row above (`launchIntent`) |
| Share card, rating sheet, purchase sheet, ads, privacy options (UMP) | System share sheet / OS review sheet / StoreKit / the AdMob SDK's own screens — no URL is opened by the page | Same (Android share sheet, Play In-App Review, Play Billing, AdMob SDK) |
| Download fallback `<a download>` (`src/ui/share.ts`) | Never runs in the app (`share.ts` returns before it when native) | Same |

Why nothing can make the page itself go to the outside site: `capacitor.config.ts` has no `server.url` and no `server.allowNavigation` (`cap sync` copies only this file into the untracked `ios/App/App/capacitor.config.json` / `android/app/src/main/assets/capacitor.config.json`), and none of the 10 installed plugins (nor Capacitor's built-in ones) overrides `shouldOverrideLoad` (Android `Plugin.java:1014-1016` default `null`). A future `allowNavigation` entry that matches `pervincinal.github.io` **would** load the Licences page inside the game's WebView instead, with no way back on iPhone — do not add one. `isNative()` (REV-128, now `isNativePlatform?.() === true`) is true in both shells (the injected `native-bridge.js:832-836` defines `isNativePlatform = () => true`), so the apps never take the web branch (`./licenses.html`, which on Android would replace the game).

**REV-0u-7 (2026-12-13): the storyboard's bridge gets the MM-25 flag too.** `Info.plist` names `Main.storyboard` in `UISceneStoryboardFile` (and `UIMainStoryboardFile`), so by UIKit's documented scene order the storyboard's view controller is built in a window before `SceneDelegate.scene(_:willConnectTo:)` replaces that window with `TowerClashBridgeViewController` — a second, discarded bridge (pre-existing: every shipped build does this). Main.storyboard's class is now `TowerClashBridgeViewController` (module App), so whichever bridge ends up on screen has the flag. Removing the two storyboard keys (one bridge only) was prepared and **held by the producer**: it changes the launch path and nothing here can launch the app before build 27's test day — revisit after 1.0 with a simulator launch check. The `tower-clash-ios` simulator build proves the storyboard compiles with the new class, not that the Licences tap opens Safari (device tap on build 27, QA-57-4).

**Lane check since MM-16** (`git log --since=2026-11-09` on `capacitor.config.ts`, `android/`, `ios/`, `package.json`, `src/native*`): 3 commits, none breaks build 27. `0ec6e63` adds the `playtest:log` npm script only; `14fbc05` (save mirror resends a failed write) and `47ccdc6` (`isNative()` strict, a second share tap returns `'cancelled'`, review ask waits for a writable save) are JS inside the existing lazy plugin chunks — no new plugin, no version change, `capacitor.config.ts` / `android/` / `ios/` untouched until MM-25. Outside those paths, `8b8da64` (REV-141…146) hardened `buildNative.mjs` (no shell, refuses unsafe folders), `syncVersion.mjs` (every `versionCode` / `versionName` spelling) and `releaseRequest.mjs` (`requested=` must be a real date): the four request steps above still apply unchanged. Checked today on the working tree: `npm run version:check` exit 0 (26 / 26), `releaseRequest.mjs` parses the current request (`LANE=testflight`), scratch `build:native` → `buildNative: OK` (103 maps moved; no `.map`, `sourceMappingURL`, `debug-*.js` or `__towerclash`), **1 371 313 B in 120 files** (+51 375 B over MM-18's 1 319 938 B: `licenses.html` and the game changes since 2026-11-15); the Licences URL is in the lazy `lazyScreens-*.js`, `licenses.html` ships too.

**Before build 27 is requested:** the SceneDelegate change is native Swift that could not be compiled here (Linux). Its push runs `tower-clash-ios.yml` (paths `tower-clash/ios/**`), and that simulator build must be green before the request commit. **On build 27 or higher (QA-57-4):** with Airplane mode off (the page is online), tap Settings → About → Licences on the iPhone and on Android — Safari / the browser must open the licences page, and switching back to Tower Clash must show the game where it was. If nothing happens on the iPhone, write that down exactly (it would mean WebKit still blocked the call).

## 5. What a real store release needs

The game has no accounts and sends no saves anywhere. Since the monetization work (§8) the native apps **do** talk to the network: RevenueCat (purchase receipts), Google AdMob (ads, advertising id) and the stores' billing systems. The privacy policy, the Play "Data safety" form and the App Store "App Privacy" answers must say so (§8.6). The following are mandatory.

| Item | Apple App Store | Google Play |
|---|---|---|
| Developer account | Apple Developer Program, **USD 99 / year** (needs an Apple ID with 2FA; DUNS number only for company accounts) | Google Play Console, **USD 25 one-time**; new personal accounts must run a 14-day closed test with 12+ testers before production access |
| Signing | Distribution certificate + App Store provisioning profile — created **automatically by the release workflow** from an App Store Connect API key (§3, cloud-managed; no Mac) | Upload keystore — generated **on a GitHub runner** by `tower-clash-android-keystore.yml` (no computer; §6) or with `keytool`; keep a copy in iCloud Drive / a password manager. Play App Signing (default for new apps) keeps the real app signing key at Google, so a lost upload key is reset through Play support instead of losing the app |
| App identifier | Bundle ID `com.pervincinal.towerclash` registered in the developer portal | Package name `com.pervincinal.towerclash` (fixed forever after first upload) |
| Build format | `.ipa` archived, signed and uploaded by the `tower-clash-ios-release` workflow (§3) | `.aab`, built and signed by the `tower-clash-android-release` workflow (`./gradlew bundleRelease`, §6), not `.apk` |
| Store listing | Name, subtitle, description, keywords, category (Games / Strategy), age rating questionnaire, support URL | Title, short/full description, category, content rating questionnaire (IARC), Data safety form ("no data collected") |
| Screenshots | 6.7" and 6.5" iPhone (and 12.9" iPad if iPad is supported) | Phone screenshots (min 2), 512×512 icon, 1024×500 feature graphic |
| Privacy policy | Public URL required even for no-data apps | Public URL required |
| Review | Apple manual review, typically 1–3 days | Automated + policy review, hours to days |

Suggested privacy policy text (host it as a public page, e.g. GitHub Pages) — **valid only for the web/PWA build**; the store builds need the wording in §8.6:
> Tower Clash (web version) does not collect, store or transmit any personal data. The game has no accounts and no analytics.

Versioning: edit `version` / `config.buildNumber` in `package.json` and run `npm run version:sync` (section 4) for every store upload — never edit the Gradle / Xcode numbers by hand, the script overwrites them.

## 6. CI secrets for signed builds (names only)

None of these exist yet (2026-10-02); the release workflows stop in their first step with the list of missing names. The names below are the **authoritative** ones from `docs/publishing/LAUNCH_CHECKLIST.md` §5. Add secrets under *Settings → Secrets and variables → Actions* (direct link: <https://github.com/pervincinal/InsiderTest/settings/secrets/actions/new>; on the iPhone, if GitHub shows the mobile page without *Settings*, tap **aA** in Safari's address bar → **Request Desktop Website**). GitHub never shows a secret's value again after saving it.

**Android (release AAB/APK, Google Play) — `tower-clash-android-release.yml`; the upload key can come from `tower-clash-android-keystore.yml`:**

| Secret | Needed | Value | Where it comes from |
|---|---|---|---|
| `ANDROID_KEYSTORE_PASSWORD` | **yes** | a password of **at least 12 characters** that you choose | you — save it in your password manager *before* creating the secret |
| `ANDROID_KEYSTORE_BASE64` | **yes** | the upload keystore as one line of text (base64), about 3 500 characters | path A step 4 (the `android-upload-keystore` artifact), or path B |
| `ANDROID_KEY_ALIAS` | no — default `towerclash` | the key's alias | only if a keystore made by hand (path B) used another alias |
| `ANDROID_KEY_PASSWORD` | no — default = `ANDROID_KEYSTORE_PASSWORD` | the key password | only for an old-style JKS keystore with a separate key password (keytool's PKCS12 stores have one password) |
| `PLAY_SERVICE_ACCOUNT_JSON` | no for `internal`; **yes** for `closed` / `production` requests | Google Cloud service-account key (JSON) with release rights in Play Console | automatic Play upload (draft by default), see "Automatic upload" below and `LAUNCH_CHECKLIST.md` G4b |

*Path A — no computer (recommended; iPhone + Safari, about 10 minutes):*
1. **Pick the password.** At least 12 characters (e.g. the iPhone's *Strong Password* suggestion, or four random words and a number). Save it first: iPhone **Settings → Passwords** (or the *Passwords* app) → **+** → title `Tower Clash upload key` → password → Save.
2. **Create the secret** `ANDROID_KEYSTORE_PASSWORD`: open <https://github.com/pervincinal/InsiderTest/settings/secrets/actions/new> → *Name* `ANDROID_KEYSTORE_PASSWORD` → *Secret*: the password → **Add secret**.
3. **Tell the team — it starts the keystore workflow.** Write **"parol sirrini əlavə etdim"** in the report thread. The team commits `tower-clash/release/android-keystore.request` with a new `requested=` time (MM-13); that push starts the workflow within a minute and the team tells you when the run is green (it can read the result, not download the artifact). *Fallback without the team:* open <https://github.com/pervincinal/InsiderTest/actions/workflows/tower-clash-android-keystore.yml> → tap the newest run (the workflow ran by itself when the team pushed its file or the request and failed at "Check secrets" because the password did not exist yet) → **Re-run all jobs** (top right; on the mobile layout it may sit under **…**). A re-run uses the secrets as they are now. (**Run workflow** works too, but GitHub shows that button only for workflows that also exist on the default branch `main`, which has none today.)
4. **Copy the key text.** Open <https://github.com/pervincinal/InsiderTest/actions/workflows/tower-clash-android-keystore.yml> → the newest **green** run (about a minute after the start) → scroll to **Artifacts** → tap **android-upload-keystore** (Safari downloads a .zip) → **Files** app → *Downloads* → tap the .zip (it unpacks into a folder) → tap **release.jks.base64.txt** → press and hold on the text → **Select All** → **Copy**.
5. **Create the secret** `ANDROID_KEYSTORE_BASE64`: same link as step 2 → *Name* `ANDROID_KEYSTORE_BASE64` → *Secret*: paste → **Add secret**. Then write **"açar sirri hazırdır"** in the report thread — the team starts the release build (below).
6. **Back up** (do not skip — GitHub will never show the secret again): in Files long-press `release.jks.base64.txt` → **Move** → **iCloud Drive**; and paste the same text into the *Notes* field of the password entry from step 1. The text plus the password are the whole key. Move `upload_certificate.pem` (same folder; public, not a secret) to iCloud Drive too — it is only needed for an upload-key reset.
7. **Delete the artifact** on the run page (trash icon next to it). It is deleted automatically after 1 day anyway.

The job prints only public facts (alias, the certificate's SHA-256 fingerprint, validity), never the password or the key. It refuses to make a second key once `ANDROID_KEYSTORE_BASE64` exists, unless the request file says `replace_existing=yes` (or *replace_existing* is ticked in *Run workflow*) — after the first Play upload a new key would also need the upload-key reset below.

*Path B — with a computer and a JDK:*
```bash
keytool -genkeypair -v -keystore release.jks -storetype PKCS12 -alias towerclash -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Tower Clash, O=pervincinal"
base64 -w0 release.jks > release.jks.base64.txt     # macOS: base64 -i release.jks -o release.jks.base64.txt
```
Use the same password for the store and the key, then create the same two secrets (and `ANDROID_KEY_ALIAS` only if you chose another alias). Keep `release.jks` and the password in two places.

*Why a CI-generated key is acceptable:* with **Play App Signing** (the default for every new app; Play Console asks at the first release and "Use Google-generated key" is preselected) the key that signs the app on users' phones stays with Google. Ours is only the **upload key** that proves an upload comes from us. If it is lost or leaks, the account owner asks for a reset: Play Console → Tower Clash → *Test and release* → *App integrity* (older layout: *Release* → *Setup* → *App integrity*) → *Play app signing* → **Request upload key reset**, attaching the new key's `upload_certificate.pem` (run path A again with *replace_existing*; the artifact contains that file). Updates continue after Google confirms (usually a few days). Artifacts of a public repository can be downloaded by any signed-in GitHub user during that one day; the keystore inside is encrypted with your password, which is why the workflow insists on 12+ characters.

**How to run it (MM-13).** The team cannot press *Run workflow* or call the GitHub Actions API, and tags cannot be pushed from an iPhone, so both Android workflows start from **request files** committed on the working branch `claude/tower-war-game-plan-weqwpb` — the same pattern as iOS (§3.2, same parser `scripts/releaseRequest.mjs`). The stakeholder's part is only the secrets (and, while `PLAY_SERVICE_ACCOUNT_JSON` does not exist, the manual `.aab` upload the run summary names).

| Request file | Workflow | What a push that changes the file does |
|---|---|---|
| `tower-clash/release/android-keystore.request` | `tower-clash-android-keystore.yml` | makes the upload key (path A above). The workflow also still runs when its own `.yml` is pushed, so the Safari *Re-run all jobs* fallback always has a run to re-run; every push run reads the request file of its commit |
| `tower-clash/release/android-release.request` | `tower-clash-android-release.yml` | signed `.aab` + `.apk` of `package.json` `version` / `config.buildNumber`, then the Play upload when `PLAY_SERVICE_ACCOUNT_JSON` exists. Editing the workflow file no longer starts it (removed with MM-13, like MM-12 for iOS: once the secrets exist, an edit must never upload) |

| File | Key | Values |
|---|---|---|
| `android-release.request` | `track` | `internal` (default when empty) = Play *Internal testing*; `closed` = *Closed testing* (Play API track `alpha`); `production` |
| `android-release.request` | `status` | `draft` (default) — the release waits in Play Console for *Review release* → *Start rollout*; `completed` — Play rolls it out by itself (testers at once; production after Google's review, to every user). `production` + `completed` only after the stakeholder's written go-ahead in the chat, and the parser then requires a `note` naming it. Google accepts only `draft` while the app has never been rolled out ("Only releases with status draft may be created on draft app") |
| `android-keystore.request` | `generate` | `yes` = make the key; `no` = read the file and stop (required) |
| `android-keystore.request` | `replace_existing` | `no` (default) = refuse when `ANDROID_KEYSTORE_BASE64` exists; `yes` = new key anyway (needs a Play upload-key reset once the old key was used) |
| both | `note` | free text for the run log, ≤ 200 characters |
| both | `requested` | UTC time, `2026-10-09T15:30:00Z` — **change it on every request**: GitHub starts the run only when the file's content changes |

What the release run does with the Play upload:
- **`internal` without `PLAY_SERVICE_ACCOUNT_JSON`:** builds and signs; the run summary says **Play upload: SKIPPED** and names the artifact **tower-clash-android-`<version>`-`<code>`-aab** that the stakeholder uploads by hand (steps below); the same text is a `::notice::` annotation the team can read.
- **`closed` / `production` without `PLAY_SERVICE_ACCOUNT_JSON`:** the run stops in the step *Read the request file and choose the Play track*, right after the checkout and before `npm ci` — nothing is built. Add the secret (`LAUNCH_CHECKLIST.md` G4b) and request again, or request `internal`.
- **With `PLAY_SERVICE_ACCOUNT_JSON`:** the `.aab` is uploaded on the track with the requested `status` (`r0adkll/upload-google-play`; `inAppUpdatePriority` is not set). A malformed secret (no `client_email` / `private_key`) fails in the first step.

**Team procedure** (Mobile Engineer prepares, Producer commits; prefix `chore:`):
1. **Keystore** — on "parol sirrini əlavə etdim": edit `android-keystore.request` (`generate=yes`, `replace_existing=no`, `requested=$(date -u +%Y-%m-%dT%H:%M:%SZ)`), commit, push. Then tell the stakeholder to copy the artifact the **same day** (it expires after 1 day; path A steps 4–7).
2. **Build** — on "açar sirri hazırdır" (both keystore secrets exist): if this `versionCode` was uploaded before, bump `config.buildNumber` + `npm run version:sync` first; edit `android-release.request` (`track`, `status`, `note`, new `requested`), commit, push. ≈ 15–20 min.
3. **Result** — `node scripts/ciStatus.mjs <sha>` or `gh api repos/pervincinal/InsiderTest/commits/<sha>/check-runs` (job names *generate upload keystore* and *signed AAB + APK*) and `gh api repos/pervincinal/InsiderTest/check-runs/<id>/annotations` for the `::error::` / `::notice::` lines. A failed request is repeated by committing the file again with a new `requested`.

Other ways to start the release workflow (stakeholder, from GitHub):
- **Re-run from Safari (fallback):** <https://github.com/pervincinal/InsiderTest/actions/workflows/tower-clash-android-release.yml> → the newest run → **Re-run all jobs**. A re-run rebuilds *that* commit with *its* request file and the secrets as they are now; if that build already reached Play, Play refuses the same `versionCode` again — ask the team for a new request instead.
- **Tag:** the tag `tower-clash-v<version>` created on the *Releases* page (`LAUNCH_CHECKLIST.md` V3) starts this workflow (track *internal*, status draft) **and** `tower-clash-ios-release` (lane *appstore*).
- **Run workflow:** only if GitHub shows the button (see path A step 3); *track* input, always a draft; a manual `closed` / `production` run without the service account still builds and leaves the upload to a person.

About 15–20 minutes later the run page shows the artifacts **tower-clash-android-`<version>`-`<code>`-aab** and **…-apk** (kept 90 days) and a summary with the Play Console steps. **First upload (always by hand):** download the `-aab` artifact on the iPhone (Files → unzip → `tower-clash-<version>-<code>.aab`) → <https://play.google.com/console> → Tower Clash → *Test and release* → *Testing* → **Internal testing** → **Create new release** → at the first release keep *Play App Signing* with the Google-generated key → **Upload** → pick the `.aab` from Files → *Release name* `1.0.0 (7)` → release notes from `RELEASE_NOTES.md` → **Next** → **Save and publish**. Closed testing (G19) and production (G20) are the same screen under their own track. Every upload needs a higher `versionCode`: bump `config.buildNumber` in `package.json` + `npm run version:sync` (§4).

*Automatic upload (`PLAY_SERVICE_ACCOUNT_JSON`) — stakeholder, browser only, ≈ 15 min; checklist row `LAUNCH_CHECKLIST.md` G4b.* Optional for `internal`, required for `closed` / `production` requests, and it only works after the first manual upload (Google's API cannot create an app's first release).
1. <https://console.cloud.google.com> (same Google account as Play Console) → project picker at the top → **New project** → name `tower-clash-play` → **Create** (or pick an existing project).
2. ☰ → *APIs & Services* → *Library* → search **Google Play Android Developer API** → **Enable**.
3. ☰ → *IAM & Admin* → *Service Accounts* → **+ Create service account** → name `github-play-upload` → **Create and continue** → skip the role (no Google Cloud role is needed) → **Done**.
4. Tap the new account → tab **Keys** → **Add key** → *Create new key* → **JSON** → **Create**. A `.json` file downloads (iPhone: Files → *Downloads*). Copy the account's e-mail (`github-play-upload@…iam.gserviceaccount.com`) from the *Details* tab.
5. <https://play.google.com/console> → **Users and permissions** (left menu, account level) → **Invite new users** → *Email address*: the service-account e-mail → tab **App permissions** → **Add app** → Tower Clash → **Apply** → tick **Release apps to testing tracks** and **Release to production, exclude devices, and use Play App Signing** (the second is what lets `production` requests run without a click; leave it off to keep production manual) → **Apply** → **Invite user** → confirm. No e-mail has to be accepted for a service account; access works within minutes (rarely up to 24 h).
6. Files → tap the `.json` → press and hold → **Select All** → **Copy** → <https://github.com/pervincinal/InsiderTest/settings/secrets/actions/new> → *Name* `PLAY_SERVICE_ACCOUNT_JSON` → paste → **Add secret**. Then **delete the downloaded file** (it is a real key; Google can make a new one any time) and write "Play açarı əlavə olundu" in the report thread.

From then on every release run uploads: request runs with the file's `track` / `status` (draft unless the request says `completed`), tag and manual runs as a draft. The draft waits in Play Console for *Review release* → *Start rollout*.

**What the job does** (`.github/workflows/tower-clash-android-release.yml`, ubuntu runner): secrets check (fails listing `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` if absent; reports the alias / key-password defaults; checks the shape of `PLAY_SERVICE_ACCOUNT_JSON` when set) → checkout + Node 22 → request file read on a request push (track / status; `closed` / `production` without the service account stop here) → `npm ci` → `npm run version:check` → tag must equal `tower-clash-v<package.json version>` when started by a tag → `.env.production` from `RC_ANDROID_KEY` / `ADMOB_ANDROID_INTERSTITIAL` / `ADMOB_ANDROID_REWARDED` and the `strings.xml` AdMob app id from `ADMOB_ANDROID_APP_ID` (exactly as the debug workflow, §8.3; warnings on track `production` when missing) → `npm run build:native` (no debug surface, maps moved out; artifact `sourcemaps-<sha>`, §4.1) → `npx cap sync android` → JDK **21** (the AdMob / RevenueCat Kotlin modules need it — same as the debug job; JDK 17 does not build them) + Android SDK 36 / build-tools 36.0.0 + Gradle cache → keystore decoded to `$RUNNER_TEMP/release.jks` and opened with `keytool` (wrong password / alias fails here, in seconds) → `./gradlew bundleRelease assembleRelease` with `ANDROID_KEYSTORE_FILE` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` (default `towerclash`) / `ANDROID_KEY_PASSWORD` (default = keystore password); the build fails if Gradle printed the debug-key fallback → **signature check**: `.aab` with `jarsigner -verify` + `keytool -printcert -jarfile` (bundles are JAR-signed; `apksigner` does not read `.aab`), `.apk` with `apksigner verify --print-certs` from the newest build-tools (minSdk 24 → v2/v3 signatures only, which `jarsigner` cannot see; if `apksigner` were missing the APK check is skipped with a warning); both certificates' SHA-256 must equal the keystore's → artifacts `tower-clash-android-<version>-<code>-aab` / `-apk` (files `tower-clash-<version>-<code>.aab` / `.apk`, 90 days) → optional Play upload (`r0adkll/upload-google-play@v1`, status draft / completed) → summary (says when the upload was skipped and which artifact to upload by hand) → keystore deleted. The defaults live in the workflow; `android/app/build.gradle` is unchanged and still falls back to the **debug** key when a variable is missing (local builds, forks), printing `Tower Clash: ANDROID_KEYSTORE_* not set …` — such an `.aab` installs but Play rejects it.

**iOS (device / TestFlight / App Store builds) — `tower-clash-ios-release.yml`:**

Primary path (required, browser only — step-by-step in §3):

| Secret | What it is | How to create it |
|---|---|---|
| `APPLE_TEAM_ID` | the 10-character Apple Developer Team ID | developer.apple.com → Account → Membership details → Team ID |
| `APP_STORE_CONNECT_API_KEY_ID` | Key ID of an App Store Connect API key (**Admin** role for the first run — it creates the cloud-managed distribution certificate; App Manager is enough afterwards) | App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys → "+" |
| `APP_STORE_CONNECT_API_ISSUER_ID` | Issuer ID shown at the top of the same page | — |
| `APP_STORE_CONNECT_API_KEY_P8` | contents of the downloaded `AuthKey_<ID>.p8` (raw text or base64; can be downloaded only once) | — |

App Review contact for `tower-clash-ios-store.yml` (§3.2) — required for `action=submit`, optional for `action=metadata`; Apple shows them only to its reviewers:

| Secret | What it is | Example |
|---|---|---|
| `ASC_REVIEW_FIRST_NAME` | first name of the person Apple contacts during review (also the copyright holder) | — |
| `ASC_REVIEW_LAST_NAME` | last name | — |
| `ASC_REVIEW_PHONE` | phone with `+` and country code | `+994 50 123 45 67` |
| `ASC_REVIEW_EMAIL` | a mailbox read daily during review | — |

Optional manual-signing fallback (all three or none; only if a Mac exported them — the job then imports the certificate into a temporary keychain, installs the profile and archives with manual signing instead of the cloud certificate; the API key is still required for the upload):

| Secret | What it is | How to create it |
|---|---|---|
| `APPLE_CERTIFICATE_P12_BASE64` | Apple Distribution certificate + private key exported as `.p12`, base64 | Xcode → Settings → Accounts → Manage Certificates → "+" → Apple Distribution; then in Keychain Access right-click the certificate → Export → `.p12` with a password; `base64 -i cert.p12` |
| `APPLE_CERTIFICATE_PASSWORD` | the password chosen while exporting the `.p12` | — |
| `APPLE_PROVISIONING_PROFILE_BASE64` | App Store provisioning profile for `com.pervincinal.towerclash`, base64 | developer.apple.com → Profiles → "+" → App Store → select the bundle id and the certificate → download `.mobileprovision`; `base64 -i profile.mobileprovision` |

What the job does (`.github/workflows/tower-clash-ios-release.yml`): secrets check → `npm ci` → `npm run version:check` → `.env.production` + `GADApplicationIdentifier` from the `RC_IOS_KEY` / `ADMOB_IOS_*` secrets (§8.3, same as the simulator job) → `npm run build:native` (no debug surface, maps moved out; artifact `sourcemaps-<sha>`, §4.1) → `npx cap sync ios` → `xcodebuild archive` (Release, `generic/platform=iOS`, `-allowProvisioningUpdates` + `-authenticationKeyPath/ID/IssuerID`, `DEVELOPMENT_TEAM`, `CODE_SIGN_STYLE=Automatic`) → `ExportOptions.plist` written in the job (`method app-store-connect` on Xcode ≥ 15.4, `signingStyle automatic`, `teamID`, `uploadSymbols true`, `manageAppVersionAndBuildNumber false`, `destination export`) → `-exportArchive` → `xcrun altool --validate-app` / `--upload-app -t ios --apiKey … --apiIssuer …` (the `.p8` is copied to `~/private_keys/` for altool) → fallback `-exportArchive` with `destination upload` → artifacts `tower-clash-ios-<version>-<build>-ipa` and `…-dSYMs` (90 days) → keys and keychain removed. The Xcode project itself needs no signing changes (`CODE_SIGN_STYLE = Automatic`, no `DEVELOPMENT_TEAM` committed).

**Repository variables (not secrets) — both release workflows:**

A *variable* is a plain setting that GitHub shows openly (unlike a secret it can be read and changed later). Add it under *Settings → Secrets and variables → Actions* → tab **Variables** → **New repository variable** (direct link: <https://github.com/pervincinal/InsiderTest/settings/variables/actions/new>). The debug/CI workflows (`tower-clash-ci.yml`, `tower-clash-android.yml`, `tower-clash-ios.yml`, Pages) ignore it.

| Variable | Needed | Value | What it does |
|---|---|---|---|
| `RATING_PROMPT` | no — default off | `on` (exactly, lower case) | turns the rating prompt on in the **release** builds (`tower-clash-ios-release.yml`, `tower-clash-android-release.yml`, baked in as `VITE_RATING_PROMPT`); unset or any other value = off. Set it for 1.0.1 only when the organic store rating is ≥ 4.3 — see §8.8 |

## 8. In-app purchases and ads (RevenueCat + AdMob)

### 8.1 What is built

The game never talks to a store SDK directly. Two small interfaces in `tower-clash/src/economy/` hide the platform:

| File | Role |
|---|---|
| `src/economy/store.ts` | `StoreProvider` interface + `getStore()` — RevenueCat inside the native apps, an in-memory fake on the web/PWA and in tests |
| `src/economy/ads.ts` | `AdsProvider` interface + `getAds()` — AdMob inside the native apps, a no-op on the web (`isAvailable() === false`, so the UI hides ad buttons) |
| `src/economy/providers/fakeStore.ts` | fake store: every purchase succeeds after 300 ms; `configureFakeStore({ failNext: 'cancelled' \| 'unavailable' \| 'failed' })` forces the next one to fail (for e2e and manual QA); prices come from `src/economy/catalog.ts` (`priceUsd`) |
| `src/economy/providers/revenueCat.ts` | RevenueCat: offerings/packages → products, purchase, restore, error mapping (user cancel → `cancelled`) |
| `src/economy/providers/noAds.ts` | web no-op |
| `src/economy/providers/admob.ts` | AdMob: initialize (max ad content rating G) → UMP consent form (EEA/UK only) → preload interstitial + rewarded; `showRewarded()` reports `rewarded: true` only on the SDK's reward event; **no iOS tracking prompt**, iOS requests non-personalised ads (`npa`) — see §8.7 |
| `src/economy/providers/config.ts` | where the keys/ids are read from (below) |

`revenueCat.ts`, `admob.ts` and `config.ts` (with the `capacitor.config.ts` it reads) are loaded on demand inside the native shell: `getStore()` / `getAds()` return a small wrapper there whose `init()` pulls the provider in with a dynamic `import()` and then delegates to it; until that resolves (or if the chunk fails to load) the wrapper answers "unavailable", exactly like the provider before its own `init()`.
The web / PWA build never downloads these chunks (PERF-7 — they are separate files under `dist/assets/`, only referenced from the `init()` call), so nothing in this table costs the browser player any bytes; `node scripts/checkBundle.mjs` guards that.

Settings-screen hooks promised by the privacy policy (`docs/publishing/PRIVACY_POLICY.md` B.2 / B.7, backlog ECON-2) — the Frontend Engineer wires the UI against exactly these names:

| Method | Provider behaviour | UI contract |
|---|---|---|
| `AdsProvider.privacyOptionsRequired(): Promise<boolean>` | AdMob: UMP `privacyOptionsRequirementStatus === 'REQUIRED'` (EEA/UK user who saw the consent form); web no-op: `false` | show Settings → "Privacy options" only when `true` |
| `AdsProvider.showPrivacyOptions(): Promise<void>` | AdMob: `showPrivacyOptionsForm()`, then re-reads consent (ads may become unavailable if consent was withdrawn); web: no-op | call on tap; never rejects |
| `StoreProvider.getSupportId(): Promise<string \| null>` | RevenueCat: `Purchases.getAppUserID()` (anonymous `$RCAnonymousID:…`); fake store / web: `null` | Settings → About → "Support ID" with a copy button; hide the row on `null` |

The plugin packages are loaded with dynamic `import()` only inside a native shell; the web bundle does not contain them. Product ids are opaque strings defined by `docs/ECONOMY.md` / `src/economy/catalog.ts` (e.g. `crystals_100`, `remove_ads`, `premium_bundle`) and **must be typed identically** in App Store Connect, Google Play Console and RevenueCat.

Without any keys the apps still run: the store reports "unavailable" (buy buttons can be hidden) and AdMob serves **Google's test ads** (never real ads, never revenue). Nothing in this section is a secret in the cryptographic sense — API keys and ad ids are "public" keys that ship inside every app binary — but keep the real ones out of the repository anyway so test builds never show real ads (AdMob bans accounts for that).

### 8.2 Accounts and ids you need (one-time, ~1 hour, all free)

| # | Where | What to create | What you get (paste it in §8.3) |
|---|---|---|---|
| 1 | **App Store Connect** (needs the Apple Developer account, §5) → My Apps → Tower Clash → *In-App Purchases* | one product per catalog row: type **Consumable** for `crystals_*` / `weekend_pack`, **Non-Consumable** for `starter_pack`, `remove_ads`, `premium_bundle`, `premium_upgrade`. Product ID = the catalog id exactly. Fill the price tier, a display name and a review screenshot (any screenshot of the shop) | nothing to paste; the ids must match |
| 2 | **App Store Connect** → Users and Access → Integrations → *In-App Purchase* → "+" | an In-App Purchase key (StoreKit 2 / App Store Server API); also note the **Shared Secret** (My Apps → Tower Clash → App Information → App-Specific Shared Secret) | the `.p8` file, Key ID, Issuer ID, shared secret → uploaded to RevenueCat in step 5, not to us |
| 3 | **Google Play Console** (§5) → Tower Clash → Monetize → *Products → In-app products* | the same products (Play has no consumable/non-consumable flag; RevenueCat consumes `crystals_*` automatically). Requires an app bundle uploaded to at least the *internal testing* track first | ids must match |
| 4 | **Google Cloud Console** (linked from Play Console → Setup → API access) | a service account with *View financial data* + *Manage orders* on the Play Console; download its JSON key | JSON key → RevenueCat step 5 |
| 5 | **RevenueCat** (app.revenuecat.com, free up to USD 2.5k/month revenue) → New project "Tower Clash" | add two apps: *Apple App Store* (bundle id `com.pervincinal.towerclash`, upload the key from step 2) and *Google Play Store* (package name, upload the JSON from step 4). Then **Products**: import the ids. **Entitlements**: create `no_ads` and attach `remove_ads` + `premium_bundle`; create `premium` and attach `premium_bundle` + `premium_upgrade`; create `starter` and attach `starter_pack`. Do **not** attach `crystals_*` to any entitlement (consumables). **Offerings**: one offering `default` with one package per product (package identifier = anything, e.g. the product id) | **Public API keys**: Project → API keys → `appl_…` (iOS) and `goog_…` (Android) |
| 6 | **AdMob** (admob.google.com, needs a Google account with AdSense/payment details) → Apps → Add app | two apps: *Android* and *iOS* (link them to the store listings when those exist). In each app → *Ad units* create **Interstitial** and **Rewarded** | per platform: **App ID** `ca-app-pub-…~…` and two **Ad unit IDs** `ca-app-pub-…/…` |
| 7 | **AdMob** → Privacy & messaging → *European regulations* (and *US state regulations*) | create and publish a consent message for both apps; this is what the in-game consent form shows in the EEA/UK (Google UMP). Without a published message the form is skipped and the SDK serves non-personalized ads | nothing to paste |

Do **not** attach `remove_ads` to a package that also grants crystals in RevenueCat — the crystal grant is done by the game on `purchase()` success, RevenueCat only tracks ownership.

### 8.3 Where to paste the ids

Placeholders in the repository (safe to commit; all empty/test by default):

| Value | File | Field | Default when empty |
|---|---|---|---|
| RevenueCat iOS key `appl_…` | `tower-clash/capacitor.config.ts` | `towerClashPluginConfig.revenueCat.ios` | store unavailable |
| RevenueCat Android key `goog_…` | same | `towerClashPluginConfig.revenueCat.android` | store unavailable |
| AdMob iOS **ad units** | same | `towerClashPluginConfig.adMob.ios.interstitial` / `.rewarded` | Google test units |
| AdMob Android **ad units** | same | `towerClashPluginConfig.adMob.android.interstitial` / `.rewarded` | Google test units |
| AdMob Android **App ID** | `tower-clash/android/app/src/main/res/values/strings.xml` | `<string name="admob_app_id">` | Google test app id `ca-app-pub-3940256099942544~3347511713` |
| AdMob iOS **App ID** | `tower-clash/ios/App/App/Info.plist` | `GADApplicationIdentifier` | Google test app id `ca-app-pub-3940256099942544~1458002511` |

The App ID must never be an ad unit id (`~` vs `/`): a wrong app id crashes the app at startup on both platforms.

For CI and local release builds, **environment variables override the config file** at `npm run build` / `npm run build:native` time (Vite bakes them in), so the real values never need to be committed:

| GitHub secret / env var | Overrides |
|---|---|
| `RC_IOS_KEY` → export as `VITE_RC_IOS_KEY` | `revenueCat.ios` |
| `RC_ANDROID_KEY` → export as `VITE_RC_ANDROID_KEY` | `revenueCat.android` |
| `ADMOB_IOS_INTERSTITIAL`, `ADMOB_IOS_REWARDED` → `VITE_ADMOB_IOS_INTERSTITIAL`, `VITE_ADMOB_IOS_REWARDED` | iOS ad units |
| `ADMOB_ANDROID_INTERSTITIAL`, `ADMOB_ANDROID_REWARDED` → `VITE_ADMOB_ANDROID_INTERSTITIAL`, `VITE_ADMOB_ANDROID_REWARDED` | Android ad units |
| `ADMOB_ANDROID_APP_ID` | `strings.xml` (`sed` step below) |
| `ADMOB_IOS_APP_ID` | `Info.plist` (`plutil` step below) |

Snippet for the (future) release jobs — add before "Build web app":

```yaml
- name: Build web app with store keys
  run: npm run build:native
  env:
    VITE_RC_IOS_KEY: ${{ secrets.RC_IOS_KEY }}
    VITE_RC_ANDROID_KEY: ${{ secrets.RC_ANDROID_KEY }}
    VITE_ADMOB_ANDROID_INTERSTITIAL: ${{ secrets.ADMOB_ANDROID_INTERSTITIAL }}
    VITE_ADMOB_ANDROID_REWARDED: ${{ secrets.ADMOB_ANDROID_REWARDED }}
    VITE_ADMOB_IOS_INTERSTITIAL: ${{ secrets.ADMOB_IOS_INTERSTITIAL }}
    VITE_ADMOB_IOS_REWARDED: ${{ secrets.ADMOB_IOS_REWARDED }}
- name: Set AdMob app id (Android)
  if: ${{ secrets.ADMOB_ANDROID_APP_ID != '' }}
  run: sed -i "s#ca-app-pub-3940256099942544~3347511713#${{ secrets.ADMOB_ANDROID_APP_ID }}#" android/app/src/main/res/values/strings.xml
# iOS (macOS runner):
# plutil -replace GADApplicationIdentifier -string "$ADMOB_IOS_APP_ID" ios/App/App/Info.plist
```

Locally: create `tower-clash/.env.local` with the same `VITE_*` lines (`VITE_RC_ANDROID_KEY=goog_…`, one per line), then `npm run cap:sync`. **`.env.local` is not git-ignored in this repository yet** — never `git add` it (or add a `.env*.local` line to `tower-clash/.gitignore` first).

### 8.4 Native project changes already in place

- **Android** `AndroidManifest.xml`: `com.google.android.gms.ads.APPLICATION_ID` meta-data → `@string/admob_app_id`. The `com.android.vending.BILLING` (Play Billing) and `com.google.android.gms.permission.AD_ID` (Android 13+) permissions are merged in automatically from the RevenueCat / AdMob libraries. The AdMob plugin is Kotlin and targets Java 21, so builds need **JDK 21** (the workflow already uses it).
- **iOS** `Info.plist`: `GADApplicationIdentifier` and `SKAdNetworkItems` with Google's published list (100 entries, `cstr6suwn9.skadnetwork` first). Refresh the list from <https://developers.google.com/admob/ios/ios14> when the AdMob SDK is bumped. There is deliberately **no** `NSUserTrackingUsageDescription` (§8.7): without it iOS cannot even show the tracking prompt, which is the technical proof for the "no tracking" App Privacy answer.
- **iOS In-App Purchase capability:** nothing to do — StoreKit needs no entitlement, Xcode's "In-App Purchase" capability only adds the framework link, and every App ID has In-App Purchase enabled by default (the release job registers the App ID, §3). Products appear only once they exist in App Store Connect and the Paid Apps agreement is active (§8.2 step 1, `ACCOUNTS.md` §5.2).
- **iOS privacy manifest** `ios/App/App/PrivacyInfo.xcprivacy` (App target resource): tracking no, the A14 data types (Device ID, Purchase History, Advertising Data, Product Interaction, Crash/Performance Data, Coarse Location — not linked, not for tracking) and the required-reason APIs UserDefaults `CA92.1`, file timestamp `C617.1`, system boot time `35F9.1`. The AdMob and RevenueCat SDKs ship their own manifests; Xcode merges all of them into the privacy report.
- **Xcode SPM**: `npx cap sync` added `CapacitorCommunityAdmob` (pulls Google Mobile Ads 13.6.0 + UMP) and `RevenuecatPurchasesCapacitor` (purchases-hybrid-common 18.36.1) to `ios/App/CapApp-SPM/Package.swift`; the first macOS build resolves them from GitHub.
- **Share card (MM-8)**: `@capacitor/share` 8.0.3 and `@capacitor/filesystem` 8.1.4 (exact pins). When the player taps *Share* inside the app, `src/native/share.ts` writes the result-card PNG into the app's private **cache** folder (one file, `tower-clash-share.png`, overwritten each time) and opens the phone's normal share sheet with the picture and the text; if the picture cannot be saved it shares the text alone, and closing the sheet just returns to the game (a second tap while the sheet is still open does nothing — it counts as that same sheet, REV-127). Nothing is uploaded and the app makes no network call — the image leaves the phone only through the app the player picks. Both plugins are loaded only inside the native app (dynamic `import()`), so the web/PWA download is unchanged. No new permission or Info.plist key: iOS needs none for the share sheet, and on Android the plugin hands the file out through the app's own `FileProvider` (`${applicationId}.fileprovider` in `AndroidManifest.xml`, `<cache-path>` in `res/xml/file_paths.xml`, both from the Capacitor template and already committed — the plugin does **not** ship its own provider, so do not delete them). `npx cap update android ios` (runs on Linux, no build needed) added `:capacitor-share` / `:capacitor-filesystem` to `android/capacitor.settings.gradle` + `android/app/capacitor.build.gradle` and `CapacitorShare` / `CapacitorFilesystem` to `ios/App/CapApp-SPM/Package.swift`; the first builds additionally download `io.ionic.libs:ionfilesystem-android` (Maven Central) and `ion-ios-filesystem` (GitHub, SPM). Info.plist: `NSPhotoLibraryAddUsageDescription` is required because the share sheet offers "Save Image" (added 2026-10-08, PUB-16 finding); the app never reads the library.
- **Rating prompt (MM-9, §8.8)**: `@capacitor-community/in-app-review` 8.0.0 (exact pin). `npx cap update android ios` added `:capacitor-community-in-app-review` to `android/capacitor.settings.gradle` + `android/app/capacitor.build.gradle` and `CapacitorCommunityInAppReview` to `ios/App/CapApp-SPM/Package.swift`; the first Android build downloads `com.google.android.play:review:2.0.2` (Google Maven). Java 21 like AdMob; no manifest, permission or Info.plist change.
- **Save mirror (AUD-Q4, §8.9)**: `@capacitor/preferences` 8.0.1 (exact pin). `npm run cap:sync` added `:capacitor-preferences` to `android/capacitor.settings.gradle` + `android/app/capacitor.build.gradle` and `CapacitorPreferences` to `ios/App/CapApp-SPM/Package.swift` — nothing else under `android/` / `ios/` changed. No permission, no manifest or Info.plist key; the iOS privacy manifest already declares UserDefaults (`CA92.1`, same-app data), which is what the plugin uses.

### 8.5 How test purchases and test ads work

**Purchases (nothing is charged):**
- *iOS — sandbox:* in App Store Connect → Users and Access → *Sandbox Testers* create a tester Apple ID. On the iPhone: Settings → App Store → Sandbox Account → sign in with it. Install the app from Xcode or TestFlight; purchases show "[Environment: Sandbox]" in the sheet and cost nothing. Consumables can be bought repeatedly; to re-test a non-consumable, use Settings → App Store → Sandbox Account → *Manage* → clear purchase history. Xcode's *StoreKit Configuration* file is not used (RevenueCat needs the real sandbox to validate receipts).
- *Android — license testers:* Play Console → Setup → *License testing* → add the Gmail addresses of testers; install a build from the **internal testing** track (or the same signed APK) and purchases go through with "Test card, always approves". Debug-signed APKs cannot make purchases — the package must be signed with the upload key registered in Play. To re-test non-consumables, refund/cancel the order in Play Console → Order management.
- RevenueCat shows every sandbox transaction under *Customers* with a "Sandbox" badge; the app's `restore()` returns the product ids of active entitlements, which is how "remove ads" survives a reinstall.
- *Deferred payments (Android only):* Play can accept an order without charging it yet ("pending transactions": cash at a store, parental approval; license testers can force it with the "Test card, slow approval" option). RevenueCat then rejects the purchase with `PAYMENT_PENDING_ERROR` (code 20); the app reports it as `error: 'pending'` (REV-26), grants nothing and must not call it a failure. The store completes the transaction later — for non-consumables "Restore purchases" then grants them; for crystal packs the automatic catch-up grant is a tracked follow-up (`customerInfo.nonSubscriptionTransactions` + `addCustomerInfoUpdateListener`), so a tester who forces a slow approval on a crystal pack will not see the crystals yet.
- *Web / PWA / e2e:* the fake store; `configureFakeStore({ failNext: 'cancelled' })` (exposed by the frontend on its debug hook) simulates a cancelled purchase.

**Ads:**
- With empty ad-unit placeholders the app uses Google's official **test ad units** (`ca-app-pub-3940256099942544/…`), which always fill with "Test Ad" creatives and are safe to click. The app also passes `initializeForTesting: true` in that case.
- With real ad units, register the phone as a *test device* (AdMob → Settings → Test devices, or copy the device id printed in logcat/Xcode console at first ad request) **before** testing, otherwise your clicks count as invalid traffic and the AdMob account can be suspended.
- Consent: the UMP form appears only in the EEA/UK (or when a debug geography is forced). Ads are shown only when `canRequestAds` is true after the consent step. Without a published consent message in AdMob (§8.2 step 7) UMP reports "not required" and the Settings "Privacy options" entry stays hidden.
- No iOS tracking prompt ever appears (§8.7). iOS test ads are therefore always non-personalised "Test Ad" creatives; that is expected, not a bug.
- To test the "Privacy options" entry outside the EEA: AdMob → Privacy & messaging → the message's *Test* tab lists the debug device id; or temporarily pass `{ debugGeography: AdmobConsentDebugGeography.EEA, testDeviceIdentifiers: [...] }` to `requestConsentInfo()` in `admob.ts` (never commit that).

### 8.6 Store paperwork changes caused by monetization

- **Privacy policy** must now mention: in-app purchases processed by Apple/Google, RevenueCat receiving purchase receipts and an anonymous app user id, Google AdMob showing ads and using the advertising identifier (IDFA/AAID) with consent, and no other personal data.
- **Google Play Data safety:** declare "Device or other IDs" (advertising id) and "Purchase history" as collected/shared with third parties (Google AdMob, RevenueCat). **Ads declaration:** "Contains ads" = yes.
- **App Store App Privacy:** "Purchases" (linked to identity: no), "Identifiers → Device ID" (used for third-party advertising), "Usage data → Advertising data" — all **Used for tracking: No** (the table in `docs/publishing/STORE_LISTING.md` §6.4 *option A*). App Store Connect → App Privacy → *Tracking*: **"No, we do not use data for tracking purposes."** When submitting, answer *Does this app use the Advertising Identifier (IDFA)?* with **Yes → "Serve advertisements within the app"** only (not "Attribute this app installation…", not "Attribute an action…"), and confirm *"This app respects the Limit Ad Tracking setting"* — Google's SDK does.
- **Age rating:** `maxAdContentRating` is pinned to **G** and the app is registered as not child-directed (`tagForChildDirectedTreatment: false`); `tagForUnderAgeOfConsent` is not enabled. If the store listing targets children (Play "Families"), that changes — ask before enabling.

### 8.7 No tracking on iOS (ECON-3 decision, option A)

Decision (Producer default, `docs/publishing/STORE_LISTING.md` §6.4 option A, launch checklist MZ9): Tower Clash does **not** track users. Concretely:

- `src/economy/providers/admob.ts` never calls `AdMob.requestTrackingAuthorization()` / `trackingAuthorizationStatus()`; a unit test (`tests/economy/ads.test.ts`, "no tracking") fails the build if either comes back.
- Every iOS ad request carries `npa: true` (Google's "non-personalised ads" extra), so the ads never use the IDFA even if the user has tracking allowed system-wide. On Android the UMP consent answer decides personalisation (the SDK reads the TCF string itself; outside the EEA/UK Google's defaults apply).
- `ios/App/App/Info.plist` has no `NSUserTrackingUsageDescription`; `SKAdNetworkItems` stay (they let Google report aggregated conversions to advertisers without any user-level data and are required by the Google Mobile Ads SDK).

What this means for the paperwork (non-developer steps):

1. App Store Connect → App Privacy → *Tracking* → **No**. Fill the data types from `STORE_LISTING.md` §6.4 option A. The store page must show only "Data Not Linked to You" (no "Data Used to Track You").
2. Privacy policy (`docs/publishing/PRIVACY_POLICY.md`, Publisher): Part B.2 currently says *"On iOS 14.5 and later, Apple's 'Allow tracking?' prompt appears once; if you decline, Google receives no IDFA…"* — replace with: *"On iOS the app never asks for tracking permission and always requests non-personalised ads; Google receives no IDFA."* The Azerbaijani half of the same paragraph needs the matching change. The bullet *"iOS: Settings → Privacy & Security → Tracking…"* can stay (it is still a valid system setting) or go.
3. `docs/publishing/STORE_LISTING.md`: §6.4 opening sentence ("option B is what the tree does today") and the App Review note ("requests App Tracking Transparency only if configured to") are stale — the tree now implements option A. `LAUNCH_CHECKLIST.md` MZ9 → done (option A), A14 → "tracking: No".
4. Google Play is unaffected (Data safety already says the advertising id is collected for advertising; the "Privacy options" entry satisfies Google's UMP requirement for EEA users).

Reverting to option B (personalised ads on iOS) would need: the ATT call back in `admob.ts`, `npa` off on iOS, `NSUserTrackingUsageDescription` back in `Info.plist`, the "no tracking" unit test removed, App Privacy *Tracking* = Yes, and privacy policy 2.x re-worded. Do not do it piecemeal.

### 8.8 Rating prompt (MM-9, switch MM-10) — built, switched off

**What it does.** After a **campaign** win with **3 stars** on **level 10 or later** the app asks the phone's own rating sheet to appear (Android: Google Play *In-App Review*; iOS: Apple's `SKStoreReviewController` / `AppStore.requestReview`). It asks **once per install** — the save remembers it (`reviewAsked`, kept even by "Reset progress"). Daily, weekly and Yesterday's-map results never ask; neither does a loss or a 1–2★ win. There is no "Do you like the game?" pre-question (both stores forbid steering players towards good ratings). Plugin: `@capacitor-community/in-app-review` **8.0.0** (exact pin), loaded only inside the native app, so the web/PWA download is unchanged; no permission, no Info.plist key, no network call of ours. Code: `tower-clash/src/native/review.ts`, one call in `ResultScreen.enter`. Two guards (REV-0r, 2026-12-04): the ask **waits** while the save cannot be written (a save from a newer build, storage blocked or failing — otherwise the phone would be asked again at the next launch and Apple allows only 3 prompts per 365 days; a refused write after an ask is logged as `[native] in-app review asked but the save could not be written`), and on the result where the sheet was asked for the level-break ad is **skipped** (the two must never overlap; the ad's counter and cooldown are untouched, so the next eligible result shows it; the ×2-gold video button stays as it is).

**The switch (MM-10, no code edit).** The GitHub repository **variable** `RATING_PROMPT` (§6). The release workflows copy it into the build as `VITE_RATING_PROMPT`; the code (`RATING_PROMPT_ENABLED` in `tower-clash/src/native/review.ts`) is on only when it is exactly `on`. It is not set in 1.0.x (Producer decision, 2026-10-07: turn on only once the organic store rating is **≥ 4.3**). While it is off nothing happens and the save is not touched. The value is fixed when a build is made: changing the variable affects the **next** release build, never an app already in the store. The run log of the release job shows `VITE_RATING_PROMPT: on` or `…: off` in the step *Write .env.production from repository secrets*. Browser check for the team: open the game with `?review=on` (e.g. `…/index.html?review=on`); a qualifying win then runs the whole path and ends in "unavailable" (browsers have no rating sheet). `?review=on` is ignored inside the apps.

**How to turn it on for 1.0.1 (no programming needed):**
1. Check the rating: Play Console → Tower Clash → *Ratings and reviews*, and App Store Connect → Tower Clash → *Ratings and Reviews*. Go on only if it is 4.3 or higher.
2. On GitHub: <https://github.com/pervincinal/InsiderTest> → **Settings** → **Secrets and variables** → **Actions** → tab **Variables** → **New repository variable** → *Name* `RATING_PROMPT` → *Value* `on` (lower case, nothing else) → **Add variable**. (On the iPhone, if *Settings* is missing, tap **aA** in Safari's address bar → **Request Desktop Website**.)
3. The team bumps the version/build number (§4); then run the release builds as usual (tag `tower-clash-v<version>` or *Run workflow*, §3, §6). In each run's log, the step *Write .env.production from repository secrets* must say `VITE_RATING_PROMPT: on`. Nothing else changes; no store paperwork changes (the rating sheet collects no data for us).
4. To turn it off again for a later version: same page → `RATING_PROMPT` → pencil → change the value to `off` (or delete the variable), then build that version. A version already in the store keeps what it was built with.

**What the stores do with it (and why a player may never see it):**
- **Apple:** the system shows the sheet **at most 3 times in 365 days** per app and may decide not to show it at all; the app is not told. Players can switch all such prompts off (Settings → App Store → *In-App Ratings & Reviews*). In **TestFlight builds the sheet never appears**; in builds run from Xcode it always appears but cannot be submitted.
- **Google:** Play enforces a **time-bound quota** per user (Google does not publish the number) and never shows the sheet again to someone who already rated; the app is not told whether it appeared. It only works for an app **installed from Google Play** — a debug APK copied to the phone shows nothing. To test: upload to *Internal app sharing* or the *internal testing* track and install from there.
- Because we ask only once per install, the store quotas are never the limiting factor; a failed request (plugin error) is not counted, so the next qualifying win tries again.

### 8.9 Save mirror (AUD-Q4) — a second copy of the progress inside the app

**Qısaca (AZ):** tətbiqdə irəliləyiş (ulduzlar, qızıl, kristal, alınmış şeylər, ayarlar) indi iki yerdə saxlanır: oyunun öz yaddaşında (WebView) və telefonun tətbiq ayarlarında (iPhone: `UserDefaults`, Android: `SharedPreferences`). Hər dəyişiklikdən ən gec 0,25 saniyə sonra, tətbiq arxa plana keçəndə isə dərhal ikinci nüsxə də yazılır. Açılışda oyunun yaddaşı boşdursa və ya pozulubsa, oyun irəliləyişi ikinci nüsxədən geri qaytarır. Veb / PWA versiyasında ikinci nüsxə yoxdur. Yoxlama: TestFlight planında TF-00 və TF-17b.

**What is stored where.** The whole save is one JSON text (`towerclash.save.v3`, `src/ui/save.ts`: stars, gold, crystals, purchases and entitlements, upgrades, skins, streaks, achievements, settings — about 2 kB for a full player).

| Copy | Where on the phone | Written |
|---|---|---|
| WebView copy (the one the game reads) | the WebView's `localStorage` of the app (iOS: WKWebView data under the app's `Library/`; Android: `app_webview/` in the app's data folder) | at once, on every change |
| Native copy (new, native app only) | `@capacitor/preferences` — iOS `UserDefaults` of the app (`Library/Preferences/com.pervincinal.towerclash.plist`, key `CapacitorStorage.towerclash.save.v3`); Android `shared_prefs/CapacitorStorage.xml`, key `towerclash.save.v3` | the same text, at most **250 ms** after a change (one write for a burst of changes, newest wins) and **at once** when the app goes to the background or the app switcher |
| Corrupt-save backup (frontend, AUD-Q2) | WebView `localStorage`, `towerclash.save.v3.bad.<time>` | when the game finds an unreadable WebView copy |

**Origin pin (AUD-Q14, 2026-11-03, QA).** The WebView copy belongs to the web origin the shell serves `dist/` from — `capacitor://localhost` on iOS (the implicit `server.iosScheme` / `server.hostname` of `capacitor.config.ts`) and `https://localhost` on Android (`server.androidScheme: 'https'`, hostname implicit) — and the native copy to `appId`; a change to `server.hostname`, `server.iosScheme`, `server.androidScheme`, `server.url` or `appId` moves the game to a new origin / store where the old copies are unreachable and orphans every installed save, so `tests/native/origin.test.ts` pins all five (such a change needs a migration first).

**At launch** (before the title appears, `startSaveMirror()` in `src/native/index.ts`, awaited in `boot()` of `src/main.ts`; the code is `src/native/saveMirror.ts`, a separate download chunk with the plugin, so the web/PWA build never loads either):
1. The WebView copy is readable → it is used. If the native copy is empty or unreadable (the first launch after the update that added the mirror) it is filled from the WebView copy.
2. The WebView copy is missing or unreadable and the native copy is readable → the native copy is put back into the WebView (an unreadable WebView text is first kept under `towerclash.save.v3.bad.<time>`, never deleted) and the game loads it as usual. The player sees the title with their progress; no message.
3. Neither is readable → a fresh game (or the old v1 / v2 save migration, or the frontend's corrupt-save notice).
4. The plugin does not answer within 1.5 s → the game starts from the WebView copy; the mirror is switched off for that launch only if switching it on could overwrite a good native copy with an empty game.
A save written by a newer version (read-only, AUD-Q3) is never mirrored over; "Reset progress" is mirrored, so a reset stays a reset.

**Writes the WebView refuses (AUD-Q10, 2026-11-02, Frontend; GDD §4 "Save").** `src/ui/save.ts` hands every committed save to the mirror *before* `localStorage.setItem`, once per write — so when the WebView copy cannot be written (quota, storage disabled) the native copy still carries the newest progress and the restore rule above brings it back at the next launch (case 2: the WebView copy is then older or unreadable; a *readable but older* WebView copy still wins — the known limit below). The game retries a refused write once after 100 ms, then shows "Progress could not be saved — free up space or check storage settings" on the title and the result footer until a write lands; a WebView whose `getItem` throws at boot plays read-only from a default and mirrors nothing, so a default can never overwrite the native copy. Tests: `tests/native/saveMirror.test.ts` ("mirrors a write that localStorage refused"), `tests/ui/saveFailing.test.ts`.

**What survives what** (expected; the "on device" column is what TF-00 / TF-17b and the open items below still have to confirm):

| Event | WebView copy | Native copy | Result | On device |
|---|---|---|---|---|
| App update (TestFlight, App Store, Play) | kept | kept | progress kept | TF-00 |
| Kill / swipe-away / crash right after a win | iOS may lose the last ~1 s (WebKit writes `localStorage` to disk later) | written ≤ 250 ms after the win and at once when the app switcher opens | kept if the WebView copy is *missing*; see the limit below | TF-17b |
| OS removes the app's web data, or it becomes unreadable | lost | kept | restored at the next launch | — |
| iOS *Offload App* (Settings → General → iPhone Storage) | kept | kept | kept | — |
| Android *Clear cache* | kept | kept | kept | — |
| Android *Clear storage* / iOS *Delete App* / uninstall | deleted | deleted | progress lost (as the About card says); store purchases come back with *Restore purchases* | — |
| Reinstall on Android with Google backup on | probably restored (`allowBackup="true"`, Auto Backup) | restored (`shared_prefs` are in Auto Backup by default) | progress back if a backup ran (Android backs up about once a day on Wi-Fi while charging) | not tested |
| New iPhone / restore from iCloud or computer backup | probably restored | restored (`UserDefaults` is part of the app backup) | progress back | not tested |
| Web / PWA | the only copy | none | unchanged | — |

**Known limit.** The native copy is used only when the WebView copy is missing or unreadable. If iOS kept an *older but readable* WebView copy (the kill landed between the two writes), that older copy is used and the next change overwrites the native one — the win is lost exactly as before. Choosing the newer of two readable copies needs a write counter inside the save (`writeSeq`, the audit's suggestion; a `src/ui/save.ts` change for the Frontend Engineer). TF-17b tells whether this happens on the stakeholder's phone.

**Checking it by hand (team):** Android — `adb shell run-as com.pervincinal.towerclash cat shared_prefs/CapacitorStorage.xml` on a debug APK shows the native copy. iOS simulator — `xcrun simctl get_app_container booted com.pervincinal.towerclash data`, then `plutil -p Library/Preferences/com.pervincinal.towerclash.plist`. Tests: `tests/native/saveMirror.test.ts` (fake Preferences).

### 8.10 Sound and vibration on the iPhone — what to listen for (build 27, MM-16)

The app sets no audio-session category of its own (no `AVAudioSession` code, no `navigator.audioSession`, no background-audio mode in `Info.plist`): the WebView's default applies, and the game's sound starts on the first tap (`unlockAudio()` on pointer-down). Build 27 adds a music "tension" layer, short win / loss stings and a medium vibration on the airstrike. On the phone, check:
1. **First tap.** Open the app with the sound on: silence until the first tap, then the click on that tap and the music within about a second. No crackle, no burst of queued sounds.
2. **Tension layer.** In a close match (the enemy near your towers) a soft extra rhythm joins the music on the beat and leaves on the beat when the match calms down — never a jump or a stutter.
3. **Stings.** On a win a short rising two-note chime right with the last capture; on a loss the low thud first, then a short falling sigh, both finished before the result chords.
4. **Interruption.** During a match: ask Siri something, or let an alarm ring, or call the phone. Afterwards the game is silent until the next tap; on that tap the sound returns, the music joins on a beat — no burst of the sounds missed meanwhile (TF-31).
5. **Background.** Press Home mid-match: the sound stops at once; back in the app it returns (at the latest on the first tap).
6. **Ring / Silent switch and other apps.** Note whether the game is heard with the switch on silent, and whether music from another app (Spotify, Apple Music) keeps playing or stops when the game starts — write it in the report; the team has not chosen a behaviour yet, this tells us what the WebView does.
7. **Vibration.** Settings → Vibration on: a light tick when you take a tower, a stronger one when you lose a tower and when an airstrike lands. Off: none of the three. (The Effects switch also silences the hit / lost-tower tick; the capture and airstrike ticks follow Vibration only.)

## 7. Open items

- Signed builds: **iOS** — `tower-clash-ios-release.yml` is in place (§3) and has never run: the first run with the four `APP_STORE_CONNECT_*` / `APPLE_TEAM_ID` secrets is the test (watch for the Admin-role certificate creation and for `xcrun altool` on the current Xcode; the fallback uploader is wired). **Android** — `tower-clash-android-release.yml` (signed `.aab` + `.apk`, signature check, optional Play draft upload) and `tower-clash-android-keystore.yml` (upload key without a computer) are in place (§6, 2026-10-02, MM-6) and have never run with real secrets: Gradle could not run in the development sandbox (no Android SDK), so the first run validates `bundleRelease` / `assembleRelease` (incl. `lintVitalRelease`) with the AdMob and RevenueCat modules. The first `.aab` must be uploaded by hand in Play Console; `PLAY_SERVICE_ACCOUNT_JSON` is optional after that.
- `workflow_dispatch` needs the workflow file on the default branch `main`, which has no workflows today, so GitHub shows no **Run workflow** button for any Tower Clash workflow (iOS release included). Workarounds in place: the iOS workflows start from the request files of §3.2 (MM-12), the Android keystore / release workflows from the request files of §6 (MM-13), tag pushes, and the Android keystore workflow also runs when its own file is pushed to the working branch (the stakeholder re-runs that run from Safari). Lasting fix (Producer / stakeholder decision): get the `.github/workflows/tower-clash-*.yml` files onto `main`.
- MM-12 store lane (§3.2) has never run against App Store Connect: the first `action=metadata` run after "iOS sirləri hazırdır" is the test (watch the price / availability step and the age-rating PATCH).
- The privacy manifest `ios/App/App/PrivacyInfo.xcprivacy` was added by hand to the Xcode project (`project.pbxproj`, Resources phase) without Xcode; the first release run also validates that edit (a broken pbxproj fails at `xcodebuild archive`). Keep it in sync with `LAUNCH_CHECKLIST.md` A14 whenever an SDK is added.
- `npm run version:check` should run in the CI workflow so a forgotten `version:sync` fails the build.
- Monetization (§8): create the RevenueCat / AdMob accounts and the products; add the In-App Purchase capability in Xcode; rewrite the privacy policy; the Android workflow has not yet been run with the AdMob (Kotlin) and RevenueCat modules — the next push validates the Gradle build on CI (no Android SDK in the development sandbox).
- ECON-2 UI side: the Settings "Privacy options" entry and the About "Support ID" row still have to be wired by the Frontend Engineer against the three methods in §8.1; the provider side is done.
- Privacy policy / store listing wording for "no tracking" (§8.7 steps 2–3) — Publisher.

## 9. Performance and memory on the device (MM-4 / PERF-3)

Since PERF-3 the game paints three full-screen `<canvas>` elements stacked on top of each other
(`#ground`, `#game`, `#hud`, see `src/render/layers.ts`). Each one holds a backing store of
`CSS width × CSS height × dpr² × 4` bytes, where `dpr` is the device pixel ratio the game decides
to use (`src/render/view.ts`, `resize()`), and the cached ground image of the current level
(`src/render/terrain.ts`, `getTerrain`) is a fourth canvas of `720 × 1280 × (dpr · scale)² × 4`
bytes (the last four levels stay cached). The canvases are the only large allocations in the
app: the JS heap is 3–5 MB, the DOM has ~50 nodes.

### 9.1 Measured (headless, 2026-09-19)

Chromium headless shell via Playwright + CDP (`Memory.getDOMCounters`, `performance.memory`
with `--enable-precise-memory-info`, canvas sizes read from the DOM), level 15 on screen.
No phone was available; the numbers below are the exact backing-store sizes the browser
allocates, the per-canvas cost on a device is the same (GPU-backed canvases may hold a second
copy for compositing, so budget up to 2× for the three layers).

| viewport (CSS px) | device DPR | uncapped canvas | 3 layers | + terrain cache | after cap (canvas) | 3 layers | + terrain |
|---|---|---|---|---|---|---|---|
| Pixel 5, 393 × 727 | 2.75 | 1081 × 1999 | 24.7 MB | + 7.8 MB | native 2 → 786 × 1454 | 13.1 MB | + 4.1 MB |
| Pixel 7 WebView, 412 × 839 | 2.625 | 1082 × 2202 | 27.3 MB | + 8.3 MB | native 2 → 824 × 1678 | 15.8 MB | + 4.8 MB |
| iPhone-class, 390 × 844 (1170 × 2532) | 3 | 1170 × 2532 | 33.9 MB | + 9.7 MB | native 2 → 780 × 1688 | 15.1 MB | + 4.3 MB |
| same, in a browser / PWA | 3 | 1170 × 2532 | 33.9 MB | + 9.7 MB | web 2.5 → 975 × 2110 | 23.5 MB | + 6.7 MB |

Uncapped, an iPhone 15 Pro Max class screen (430 × 932 @ 3) would be 3 × 14.4 = 43 MB for the
layers alone, plus 12 MB of terrain — above the 40 MB line the backlog set for MM-4, so the cap
below is on by default.

### 9.2 What the build does about it: a DPR cap

`src/render/view.ts` exports `DPR_CAP = { native: 2, web: 2.5, max: 3 }`:

- inside the Capacitor shell (iOS / Android) the canvases are allocated at most at 2× the CSS
  size; a 390 px wide phone still gets 1.08 device px per logical px of the 720 × 1280 map, so
  no artwork is downsampled;
- in a browser / PWA the cap is 2.5 (browsers manage canvas memory themselves, and DPR-3
  phones keep a sharper picture);
- `max` (3) is the hard ceiling either way; DPR 3.5 phones were already clamped to 3 before.

Look: at 1× the three variants are indistinguishable. Zoomed 3×, the native cap shows roughly
one device pixel of extra anti-alias fringe on HUD text and tower badges (the compositor
upscales 1.5×); the web cap (2.5, 1.2× upscale) is practically identical to uncapped. On a
460 ppi screen this is the "small softness" MM-4 accepted. Unit test: `tests/render/view.test.ts`.

### 9.3 Checking it on a real phone (for the MM-1 / QA-2 device pass)

1. Install the debug APK (section 2) or open the PWA and play level 15 and level 40 for two
   minutes each; note any stutter when many units clash.
2. Compare the look with the cap lifted: open the PWA URL with `?dprcap=3` appended (the shell
   cannot take a URL; on Android use Chrome on the same phone with the GitHub Pages URL). Text
   should look the same at arm's length; a difference visible only with the nose on the glass
   is fine.
3. Android memory: Android Studio → Profiler → Memory while the game runs, or
   `adb shell dumpsys meminfo com.pervincinal.towerclash` — look at *Graphics* and *Native*;
   the three layers at DPR 2 should add roughly 15 MB (up to 30 MB if double-buffered).
4. If a low-end phone still stutters (median frame > 33 ms in play, `chrome://inspect` →
   Performance on the WebView): first try `?dprcap=1.5` in Chrome on that phone. If that fixes
   it, lower `DPR_CAP.native`. If it does not, the fallback plan is **two layers**: merge the
   HUD into the game canvas (`paintHud` drawn every frame, drop `#hud` from `index.html` and
   `createLayers`), which saves one full-screen composite per frame and one backing store; the
   ground layer must stay because it is what made PERF-3 a −50 % win.

Overrides for testing: `?dprcap=N` in the page URL (1..3) or `setDprCap(N)` from
`src/render/view.ts` followed by `resize(view)` (console / tests).
Other web-only URL switches: `?spritecache=0` (draw buildings direct, PERF-4), `?store=off` (the store reports unavailable for the session — the no-IAP shop with two tabs and no pack-only skins, FE-6; `window.__towerclash.storeAvailable`; ignored natively).

