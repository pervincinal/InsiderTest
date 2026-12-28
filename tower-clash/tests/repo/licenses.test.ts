import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/*
 * QA-57-1: public/licenses.html is the app's third-party notices page (Settings → About → Licences,
 * the support page's footer). Every package the app ships must be listed there with the version
 * the lock file pins, so a new runtime dependency cannot ship without its notice: add its row (name,
 * version, the copyright line of its LICENSE file) under its licence's section, and the licence
 * text once if the section is new.
 */
const read = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const PAGE = read('public/licenses.html');
const PKG = JSON.parse(read('package.json')) as { dependencies: Record<string, string> };
const LOCK = JSON.parse(read('package-lock.json')) as { packages: Record<string, { version?: string; license?: string; dev?: boolean; devOptional?: boolean }> };

/**
 * Production-tree packages that are in no chunk and no native build: `@capacitor-community/admob`'s
 * documentation generator and its own dependencies (QA-57 audit §1). Everything else outside `dev`
 * ships, as JS in a lazy chunk or as a native plugin's sources.
 */
const BUILD_TIME_ONLY = new Set(['@rdlabo/capacitor-docgen', 'typescript', 'colorette', 'github-slugger', 'minimist']);

const nameOf = (key: string): string => key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);

/** The lock's production packages (not dev), as name → { version, licence }. */
const shipped = Object.entries(LOCK.packages)
  .filter(([key, v]) => key !== '' && !v.dev && !v.devOptional && !BUILD_TIME_ONLY.has(nameOf(key)))
  .map(([key, v]) => ({ name: nameOf(key), version: v.version ?? '', license: v.license ?? '' }));

/** The page's package rows: `<tr><td><code>name</code></td><td>version</td>…`, with the section (licence) they sit in. */
const rows = (() => {
  const out = new Map<string, { version: string; section: string }>();
  for (const section of PAGE.split(/<article\b/).slice(1)) {
    const id = /^[^>]*\bid="([^"]+)"/.exec(section)?.[1] ?? '';
    for (const m of section.matchAll(/<tr><td><code>([^<]+)<\/code><\/td><td>([^<]+)<\/td>/g)) out.set(m[1]!, { version: m[2]!, section: id });
  }
  return out;
})();

const SECTION_OF: Record<string, string> = { MIT: 'mit', ISC: 'isc', '0BSD': 'bsd0' };

describe('public/licenses.html lists every shipped package (QA-57-1)', () => {
  it('every runtime dependency of package.json has a row with the version the lock file pins', () => {
    const deps = Object.keys(PKG.dependencies);
    expect(deps.length).toBeGreaterThan(0);
    for (const name of deps) {
      const locked = LOCK.packages[`node_modules/${name}`]?.version;
      expect(locked, `${name} is in the lock`).toBeDefined();
      expect(rows.get(name)?.version, `${name} ${locked} has a row in public/licenses.html`).toBe(locked);
    }
  });

  it('so does every transitive production package (synapse, purchases-typescript-internal-esm, tslib …), under its licence’s section', () => {
    expect(shipped.length).toBeGreaterThanOrEqual(Object.keys(PKG.dependencies).length);
    for (const p of shipped) {
      const row = rows.get(p.name);
      expect(row?.version, `${p.name} ${p.version} has a row`).toBe(p.version);
      expect(SECTION_OF[p.license], `${p.name}: a section for its licence "${p.license}" (add one with the full text)`).toBeDefined();
      expect(row?.section, `${p.name} sits under ${p.license}`).toBe(SECTION_OF[p.license]);
    }
  });

  it('lists no package the app does not ship (a removed dependency takes its row along)', () => {
    const names = new Set(shipped.map((p) => p.name));
    for (const name of rows.keys()) expect(names.has(name), `${name} is no longer a production package`).toBe(true);
  });

  it('carries each licence text in full: MIT, ISC, 0BSD, the OFL 1.1 with the font notice, Apache 2.0 with the NOTICE', () => {
    expect(PAGE).toContain('Permission is hereby granted, free of charge, to any person obtaining a copy');
    expect(PAGE).toContain('provided that the above\ncopyright notice and this permission notice appear in all copies.'); // ISC
    expect(PAGE).toContain('Permission to use, copy, modify, and/or distribute this software for any\npurpose with or without fee is hereby granted.\n'); // 0BSD
    expect(PAGE).toContain('SIL OPEN FONT LICENSE');
    expect(PAGE).toContain('5) The Font Software, modified or unmodified');
    for (const line of read('public/fonts/LICENSE.txt').split('\n').filter((l) => l.trim())) expect(PAGE, 'the font notice, line by line').toContain(line.replace(/&/g, '&amp;'));
    expect(PAGE).toContain('TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION');
    expect(PAGE).toContain('END OF TERMS AND CONDITIONS');
    expect(PAGE).toContain('4. Redistribution.');
    expect(PAGE).toMatch(/<h3>NOTICE<\/h3>/);
    expect(PAGE).toMatch(/Google Mobile Ads[\s\S]*User Messaging Platform[\s\S]*Play In-App Review/);
  });

  it('is self-contained: no script, stylesheet, image or frame from another origin (the Google terms URLs are plain text)', () => {
    expect(PAGE).not.toMatch(/<script\b/i);
    expect(PAGE).not.toMatch(/<(?:iframe|img|link)\b[^>]*\b(?:src|href)="(?:https?:)?\/\//i);
    expect(PAGE).not.toMatch(/@import|url\(/i);
    for (const m of PAGE.matchAll(/\bhref="([^"]+)"/g)) expect(m[1], 'links stay on the site').toMatch(/^(?:\.\/|#)/);
  });

  it('REV-0w: names the Apache-2.0 code inside the Capacitor shells — iOS Cordova (CapacitorCordova) and the Apache files of @capacitor/android', () => {
    const apache = /<article class="card" id="android"[\s\S]*?<\/article>/.exec(PAGE)?.[0] ?? '';
    expect(apache).toContain('Apache License, Version 2.0');
    // the iOS app links capacitor-swift-pm's `Cordova` product, built from @capacitor/ios's CapacitorCordova (cordova-ios, ASF headers)
    expect(read('ios/App/CapApp-SPM/Package.swift')).toMatch(/\.product\(name: "Cordova"/);
    const cordova = 'node_modules/@capacitor/ios/CapacitorCordova/CapacitorCordova/Classes/Public/CDVViewController.m';
    expect(read(cordova)).toContain('under the Apache License, Version 2.0');
    expect(apache, 'the iOS Cordova framework has its line').toMatch(/<code>CapacitorCordova<\/code>[^<]*\(iOS/);
    // every Apache-licensed source file of the Android shell is named, with its own copyright line
    const src = new URL('../../node_modules/@capacitor/android/capacitor/src/main/java/', import.meta.url);
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.java') && readFileSync(new URL(f, src), 'utf8').includes('Apache License, Version 2.0'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const name = f.slice(f.lastIndexOf('/') + 1, -'.java'.length);
      const copyright = /Copyright[^\n]*/.exec(readFileSync(new URL(f, src), 'utf8'))![0].replace(/\s*All rights reserved\.?/, '').trim();
      expect(apache, `${name} (@capacitor/android) is named`).toContain(`<code>${name}</code>`);
      expect(apache, `${name}: its copyright line`).toContain(copyright);
    }
  });

  it('REV-0w-2: names the native filesystem library of each store app under MIT, with its copyright line', () => {
    // iOS: pulled by @capacitor/filesystem's Package.swift; Android: by its build.gradle
    expect(read('node_modules/@capacitor/filesystem/Package.swift')).toContain('ion-ios-filesystem');
    const mit = /<article class="card" id="mit"[\s\S]*?<\/article>/.exec(PAGE)?.[0] ?? '';
    for (const lib of ['ion-ios-filesystem</code> 2.0.1 (iOS)', 'io.ionic.libs:ionfilesystem-android</code> 1.1.1 (Android)']) {
      expect(mit).toContain(`<code>${lib}</td><td><code>@capacitor/filesystem</code></td><td>Copyright (c) 2025 Ionic</td>`);
    }
  });

  it('is linked from the support page', () => {
    expect(read('public/support.html')).toContain('href="./licenses.html"');
  });
});
