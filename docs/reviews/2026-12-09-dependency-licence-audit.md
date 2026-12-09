# QA-57 — pre-release dependency and licence audit (2026-12-09, Day 82)

Scope: `tower-clash/` at version 1.0.0 / build 26 (HEAD aec65c6). Read-only: no install, no fix. A throw-away build went to the session scratchpad (`qa57-dist`), not to `dist/`. The npm registry was reachable, so both audits ran. Advisory data is as of today.

## 1. Runtime vs dev — what ships

Method: `npx vite build --outDir <scratch> --emptyOutDir`, then read each chunk's sourcemap `sources` for `node_modules/` paths. `scripts/checkBundle.mjs --no-build --dist <scratch>` also passes (eager chunk 81.6 kB gzip against the 82 kB budget, no forbidden package names).

The eager chunk (`index-BDn3fb3b.js`, the only script `index.html` loads) contains **no `node_modules` code at all**. Every package is a lazy chunk, loaded by a dynamic `import()` from `src/native/*` or `src/economy/providers/*`. On the web the plugin chunks are not requested at all.

| `dependencies` entry | In web bundle | Where | Native plugin (ios / android) |
|---|---|---|---|
| @capacitor/core 8.5.2 | lazy chunk `index-DR7DT0hQ` | shared by the plugin chunks | yes (Capacitor runtime) |
| @capacitor/android 8.5.2 | no (native code only) | none | android shell |
| @capacitor/ios 8.5.2 | no (native code only) | none | ios shell (`capacitor-swift-pm` exact 8.5.2) |
| @capacitor/app 8.1.1 | lazy (`web-D3lrUlqA`, `index-CQc3aeEc`) | `native/index.ts` | yes, both |
| @capacitor/haptics 8.0.2 | lazy | `native/index.ts` | yes, both |
| @capacitor/status-bar 8.0.3 | lazy | `native/index.ts` | yes, both |
| @capacitor/screen-orientation 8.0.1 | lazy | `native/index.ts` | yes, both |
| @capacitor/preferences 8.0.1 | lazy | `native/saveMirror.ts` | yes, both |
| @capacitor/filesystem 8.1.4 | lazy (plus transitive @capacitor/synapse 1.0.4) | `native/share.ts` | yes, both |
| @capacitor/share 8.0.3 | lazy | `native/share.ts` | yes, both |
| @capacitor-community/in-app-review 8.0.0 | lazy | `native/review.ts` | yes, both (Android: Play Core `com.google.android.play:review` 2.0.2) |
| @capacitor-community/admob 8.1.0 | lazy (`admob-*`, `web-EVLDwxmr`) | `economy/providers/admob.ts` | yes, both |
| @revenuecat/purchases-capacitor 13.5.1 | lazy (`purchases-*`, `index-BtK_jRmF`, `web-aXlSej3D`), plus @revenuecat/purchases-typescript-internal-esm 18.36.1 | `economy/providers/revenueCat.ts` | yes, both |

Findings:
- All 13 `dependencies` are runtime-relevant: either bundled JS or native. None is dev-only mis-filed. All dev tooling (vite, vitest, playwright, eslint, tsx, typescript, `@capacitor/cli`, `@capacitor/assets`) is correctly in `devDependencies`.
- `@capacitor/android` and `@capacitor/ios` contribute no JS. They are the native shell sources.
- Transitive runtime packages that ship in JS: `@capacitor/synapse` (via filesystem) and `@revenuecat/purchases-typescript-internal-esm`. `tslib` 2.6.2 is a runtime-tree dependency of `@capacitor/core` but no `tslib` path was found in any sourcemap.
- `@capacitor-community/admob` pulls `@rdlabo/capacitor-docgen` (MIT) and its `typescript@4.2.4` into the production tree. It is a docs generator and not in any chunk or native build. It matters only for the audit noise and install size.
- Native SDK dependencies (from the plugins' own build files):
  - Android: `com.google.android.gms:play-services-ads:25.4.+` (dynamic version, see section 4), `com.google.android.ump:user-messaging-platform:4.0.0`, `com.google.android.play:review:2.0.2`, `com.revenuecat.purchases:purchases-hybrid-common:18.36.1`, androidx appcompat / coordinatorlayout / core-ktx, Kotlin stdlib.
  - iOS: `Google-Mobile-Ads-SDK` 13.6.0 exact, `GoogleUserMessagingPlatform` `~> 3.1` (pod) or up-to-next-minor from 3.1.0 (SPM), `PurchasesHybridCommon` 18.36.1 exact, `capacitor-swift-pm` 8.5.2 exact.
- The Android side of the admob plugin and the Android app (`android/app/capacitor.build.gradle`) include all plugins except `@capacitor/android` itself (that is the core project). The iOS `CapApp-SPM/Package.swift` lists all plugins.

## 2. Known vulnerabilities (`npm audit`)

**`npm audit --omit=dev --json`: 0 vulnerabilities** (22 production packages scanned). **Nothing in the shipped app has a known advisory.**

`npm audit --json` (all 464 packages): 29 advisory-bearing packages: 4 critical, 8 high, 15 moderate, 2 low. All of them sit in the dev tooling tree (build, test, lint, icon generation). None reaches the shipped bundle or the native shells at runtime. Summary, grouped by the direct dev dependency that carries them:

| Package (direct dev dep that pulls it) | Severity | Advisory (short) | Runtime path to the shipped app? | Fix version |
|---|---|---|---|---|
| vitest 2.1.2 (direct) | critical | GHSA-9crc-q9x8-hgqq RCE while the Vitest API server listens and a malicious site is visited; GHSA-5xrq-8626-4rwp file read / execute when the Vitest UI server listens; @vitest/mocker path traversal and mock-registration code injection (moderate) | No. Test runner only. `vitest run` does not start the API / UI server | vitest 2.1.9 (non-major) fixes the first; the mocker and UI ones need a newer major (>=3.2.6 / >=4.1.12) |
| tinypool (via vitest) | critical | GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr prototype pollution gadget, RCE | No. Test workers | tinypool >2.1.1 via vitest 2.1.9 |
| tar (via @capacitor/cli 8.5.2 and @capacitor/assets' nested cli) | critical (about 40 advisories, mostly high: symlink / hardlink path traversal, PAX header handling, DoS; one critical decompression DoS GHSA-23hp-3jrh-7fpw) | Only when the CLI extracts a malicious tarball | No. CLI tool run on the build machine; the app does not contain tar | `@capacitor/cli` 8.6.3 (non-major); tar >=8.0.2 |
| cross-spawn 7.0.0 to 7.1.0 | critical (GHSA-ghv9-86vm-4v8m, plus two high) | Windows-only command / argument injection | No. Transitive dev dependency, Windows only | cross-spawn >=7.1.1 (`fixAvailable: true`) |
| vite 5.4.8 (direct) | high (rollup of 17 advisories: dev-server `server.fs.deny` bypasses, cross-origin dev server reads, launch-editor Windows injection, path traversal in optimised deps `.map`) | Only while `vite` dev server runs (`npm run dev`) | No. The production build outputs static files; the dev-server issues need a developer machine with the server listening | vite 5.4.21 (non-major) closes the 5.x ones; some listed ranges (`<=6.4.3`) need a newer major |
| esbuild (via vite, tsx) | moderate (GHSA-67mh-4wv8-2f99, any website can query the dev server) | Dev server only | No | esbuild >0.24.2; tsx 4.23.15 / vite 5.4.21 |
| @playwright/test 1.47.2 / playwright | high (GHSA-7mvr-c777-76hp: browser download without SSL certificate verification) | When `playwright install` runs | No. Not used here (Chromium is preinstalled) | @playwright/test 1.65.2 |
| @capacitor/assets 3.0.5 / sharp | high (libvips, libheif, librsvg CVEs in the image library) | Only when `icons:generate` processes untrusted images; ours are repo files | No. Icon generation tool | @capacitor/assets 4.0.0 (major); sharp >=0.35.5 |
| @capacitor/cli 8.5.2 (xcode, uuid, rimraf, glob, minimatch, @trapezedev/project) | high / moderate | Build-machine tooling advisories | No | @capacitor/cli 8.6.3 |
| brace-expansion | high (3 DoS advisories on nested brace groups) | Glob handling in dev tooling | No | patched 1.1.20+ / 2.1.6+ / 5.0.11+ (`fixAvailable: true`) |
| source-map-js 1.0.0 to 1.2.1 | high (GHSA-68fv-2mgg-jv7q: event-loop DoS on crafted source maps) | PostCSS / vite build input only | No (build input is our own source) | 1.2.2 |
| minimatch, glob, rimraf, uuid, xcode | moderate | ReDoS, ignore-pattern bypass, buffer bounds | No (dev tooling) | via typescript-eslint 8.75.0 or @capacitor/cli 8.6.3 |
| eslint 9.12.0, @eslint/plugin-kit | low | ReDoS in ConfigCommentParser | No | eslint 9.39.5 |
| typescript-eslint 8.8.0 and its sub-packages | moderate | inherited from minimatch | No | typescript-eslint 8.75.0 |
| tsx 4.19.1 | moderate | inherited from esbuild | No | tsx 4.23.15 |

Notes:
- Most fixes are non-major bumps (vitest 2.1.9, vite 5.4.21, `@capacitor/cli` 8.6.3, eslint 9.39.5, typescript-eslint 8.75.0, tsx 4.23.15, `@playwright/test` 1.65.2). Two are not (`@capacitor/assets` 4.0.0, and the newer vitest majors for the UI-server and mocker advisories). Not applied: this audit does not change `package.json` or the lock file.
- Build-machine exposure is real but narrow: CI runs `@capacitor/cli` (tar) on trusted repo content and the dev server is not exposed. Worth a post-release dependency refresh (a backlog item for the producer to route), not a release gate.
- One caveat on "not shipped": the `tar`, `vite` and `esbuild` packages run in the release lane that builds the signed AAB / IPA, so a compromised dev dependency would still be a supply-chain risk to the artefact. The advisories above do not describe such a compromise.

## 3. Licences of what ships

Source: `license` field in `node_modules/<pkg>/package.json`, plus the LICENSE file in the package where one exists. Native SDK licences are not present in `node_modules` (only the Gradle / pod / SPM coordinates), so those rows are marked "not in package metadata".

| Package / SDK | Version | `license` field | LICENSE file | Notes |
|---|---|---|---|---|
| @capacitor/core, android, ios, app, filesystem, haptics, preferences, screen-orientation, share, status-bar | 8.5.2 / 8.1.1 / 8.1.4 / 8.0.2 / 8.0.1 / 8.0.1 / 8.0.3 / 8.0.3 | MIT | LICENSE (each) | Ionic copyright |
| @capacitor/synapse (transitive, bundled in JS) | 1.0.4 | ISC | LICENSE.md | The file text reads "MIT License" (Copyright 2025 Ionic). The `license` field and the file disagree; both are permissive |
| @capacitor-community/admob | 8.1.0 | MIT | LICENSE | |
| @capacitor-community/in-app-review | 8.0.0 | MIT | LICENSE.md | |
| @revenuecat/purchases-capacitor | 13.5.1 | MIT | LICENSE | |
| @revenuecat/purchases-typescript-internal-esm (bundled in JS) | 18.36.1 | MIT | none in the package | MIT declared in metadata only; no copyright text shipped |
| tslib (runtime tree, not in the bundle) | 2.6.2 | 0BSD | LICENSE.txt | No attribution needed |
| @rdlabo/capacitor-docgen (not shipped) | 0.4.1 | MIT | LICENSE | |
| Google Mobile Ads SDK (Android `play-services-ads` 25.4.+, iOS `Google-Mobile-Ads-SDK` 13.6.0) | n/a | not in package metadata | none | Closed-source Google binary; terms are Google's Mobile Ads / AdMob terms, not MIT / Apache. Verify the exact terms from Google's published SDK terms |
| Google User Messaging Platform (Android 4.0.0, iOS ~> 3.1) | n/a | not in package metadata | none | Same, Google terms |
| Google Play Core review (`com.google.android.play:review` 2.0.2) | n/a | not in package metadata | none | Android SDK / Play terms (Google proprietary) |
| RevenueCat `purchases-hybrid-common` 18.36.1 (and the Android / iOS Purchases SDKs it wraps) | n/a | not in package metadata | none | Published by RevenueCat as MIT as far as I know; not verifiable from the installed packages, confirm on the repo before relying on it |
| androidx appcompat 1.7.1, coordinatorlayout 1.3.0, core-ktx 1.17.0; Kotlin stdlib | n/a | not in package metadata | none | Apache-2.0 (Android Open Source Project / JetBrains), known from the publishers; includes NOTICE files |
| Fredoka and Nunito fonts (bundled in `public/fonts`, not npm) | n/a | n/a | `public/fonts/LICENSE.txt` | SIL OFL 1.1. The OFL permits bundling and requires the copyright notice and licence text to travel with the fonts |

Flags:
- **No GPL / LGPL / AGPL / copyleft package ships.** Every npm package that ships is MIT, ISC or 0BSD.
- Non-MIT / Apache / BSD / ISC: the Google ad / consent / Play Core SDKs (proprietary, under Google's terms) and the OFL fonts. Neither blocks release. The Google SDKs are the normal AdMob arrangement. The OFL needs its notice to ship with the fonts.
- Attribution actually required:
  - MIT and ISC (all the npm plugins, `purchases-typescript-internal-esm`, synapse): the notice "shall be included in all copies or substantial portions". Vite's minified bundle drops the per-file licence comments, and the lazy chunks carry no copyright text. In the strict reading, a third-party notices file or screen is needed.
  - Apache-2.0 Android libraries (androidx, Kotlin, possibly others in the Gradle graph): the licence and any NOTICE text must be reproduced. The Play Store listing alone does not do this.
  - BSD binary-attribution clauses: none found in the npm packages. Not checkable for the native SDKs from here.
  - OFL fonts: copyright and licence must accompany the fonts. This is already met (see below).

### What the app already credits

| Place | Credits third-party code or fonts? |
|---|---|
| In-app Settings → About (`src/ui/settings.ts`, `src/render/menusSettings.ts`) | No. The card shows version, support id and the ads privacy-options row. No licences, credits or open-source entry anywhere in `src/` or the locales |
| `public/privacy.html`, `public/support.html` | Names Google AdMob and the Mobile Ads SDK in the privacy text (B.2). No licence or open-source section |
| `public/fonts/LICENSE.txt` | Yes: Fredoka and Nunito copyright and OFL 1.1 notice. It ships in `dist/fonts/LICENSE.txt` (confirmed in the scratch build) but nothing links to it |
| `docs/publishing/*` | No licence / attribution section. `APP_STORE_CONNECT_SHEET.md` sets Apple's standard EULA and Content Rights "No third-party content"; `PLAY_CONSOLE_SHEET.md` and `STORE_LISTING.md` have none |

Missing:
1. No third-party notices for the MIT / ISC npm packages (bundled JS and native plugin sources).
2. No Apache-2.0 / NOTICE text for the Android libraries, no pointer to the Google and RevenueCat SDK terms.
3. The font licence file exists but is not reachable from the app or the privacy / support pages.
4. Inconsistency to resolve: `docs/publishing/PRIVACY_POLICY.md` line 26 ("does not use ... any third-party SDK") is the Part A (web) statement and is scoped to the web version. The public `privacy.html` repeats it at line 147 under the web part. This is consistent as long as Part B governs the store apps. No change proposed, flagged only so nobody quotes it for the store build.

## 4. Pins

| Check | Result |
|---|---|
| Runtime `dependencies` with `^` / `~` / range | **None.** All 13 are exact versions in `package.json` (and so are all `devDependencies`) |
| Lock file (`package-lock.json`, lockfileVersion 3) agrees | Yes. Root `packages[""].dependencies` equal `package.json`; each of the 13 resolves to the identical version with `resolved` and `integrity` hashes |
| Transitive runtime packages | `@capacitor/core` -> `tslib ^2.1.0` and `@capacitor/filesystem` -> `@capacitor/synapse ^1.0.4` are ranges upstream, pinned in the lock file (tslib 2.6.2, synapse 1.0.4, both with integrity). `purchases-capacitor` pins `purchases-typescript-internal-esm` exactly. `admob` -> `@rdlabo/capacitor-docgen ^0.4.1` is a range, pinned in the lock (0.4.1) |
| Native dependency pins (not covered by `package-lock.json`) | iOS: Google-Mobile-Ads-SDK 13.6.0 exact, PurchasesHybridCommon 18.36.1 exact, capacitor-swift-pm 8.5.2 exact (SPM); UMP is `~> 3.1` / up-to-next-minor from 3.1.0 (range). Android: `purchases-hybrid-common` 18.36.1 and `user-messaging-platform` 4.0.0 exact, `play-services-ads` **`25.4.+`** (dynamic range), `play:review` 2.0.2, androidx versions from `android/variables.gradle` |

Risk: the Android Google Mobile Ads version is `25.4.+` and the project has no Gradle lock (`gradle.lockfile`) or `playServicesAdsVersion` override in `android/variables.gradle`. Two Android builds of the same commit can ship different ad SDK versions. The UMP iOS pin is minor-range too. Not a regression and not a release blocker, but a reproducibility gap. Proposed: set `playServicesAdsVersion` in `android/variables.gradle` to the exact version the release build resolves, owner mobile engineer.

## Verdict

**Not blocking for the release, with two documentation actions that should be done before the store submission (or in 1.0.1 at the latest).**

- Vulnerabilities: 0 in production dependencies. The 29 dev-tooling advisories (4 critical, 8 high) do not reach the shipped app. Not a release gate; schedule a non-major tooling bump (vitest 2.1.9, vite 5.4.21, `@capacitor/cli` 8.6.3, eslint, typescript-eslint, tsx, `@playwright/test`) after launch.
- Licences: no copyleft, nothing incompatible with a closed-source app. The Google ad SDKs are proprietary but standard for AdMob.
- Attribution gap: the app has no in-app or published third-party notices page. MIT, ISC, Apache-2.0 and OFL all ask for the notice to be reproduced. Apple and Google do not check this and it does not stop review, but it is a real compliance gap that is cheap to close. Treat it as "should fix before submission", not a blocker.
- Pins: runtime versions are exact and locked; the one loose point is Android `play-services-ads:25.4.+`.

## Proposed attribution changes (none made)

1. **In-app screen, owner frontend-engineer** (`src/ui/settings.ts` and `src/render/menusSettings.ts`, strings in `src/ui/locales/*.ts`): add a "Licences" row to Settings → About that opens a plain text page, or links to `./licenses.html`. Text:
   > Tower Clash uses open-source software: Capacitor (MIT, Ionic), Capacitor Community AdMob and In-App Review plugins (MIT), RevenueCat Purchases (MIT), @capacitor/synapse (ISC), Android libraries under the Apache License 2.0, and the Fredoka and Nunito fonts under the SIL Open Font License 1.1. Google Mobile Ads and User Messaging Platform are provided by Google under Google's terms. Full texts: tower-clash.example/licenses.
2. **Public notices page, owner frontend-engineer for the file, publisher for the link**: add `tower-clash/public/licenses.html` (shipped to `dist/`, same place as `privacy.html`) containing the MIT / ISC / Apache-2.0 / OFL full texts with the copyright lines from each package (Ionic for Capacitor and synapse, plus each plugin author), and a copy of `public/fonts/LICENSE.txt`. Needs a `public/sw.js` precache decision (optional).
3. **Store docs, owner publisher** (`docs/publishing/STORE_LISTING.md`, a new short "Third-party software" section, and a line in `docs/publishing/LAUNCH_CHECKLIST.md`): record that the notices page is the answer for "open source notices", link it from `public/support.html`, and keep "Content Rights = No third-party content" (the fonts and SDKs are not content).
4. **Reproducibility, owner mobile-engineer**: pin `playServicesAdsVersion` in `android/variables.gradle` (see section 4).
5. **Verification before relying on this table, owner publisher or mobile-engineer**: read the Google Mobile Ads SDK, UMP, Play Core and RevenueCat native SDK licences from their published sources and fill the "not in package metadata" rows. They could not be read from `node_modules`.
