import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPlatform, isNative } from '../../src/native/index';

/*
 * REV-128: `isNative()` is the gate for every native-only path (plugins, the service-worker opt-out, the
 * save mirror, AdMob). A `window.Capacitor` object WITHOUT `isNativePlatform` — a stray global, a partial
 * stub, a web-only helper — is not a shell: the answer must be false, never a default true.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isNative()', () => {
  it('no window → false', () => {
    expect(typeof window).toBe('undefined');
    expect(isNative()).toBe(false);
  });

  it('a window without Capacitor → false, platform web', () => {
    vi.stubGlobal('window', {});
    expect(isNative()).toBe(false);
    expect(getPlatform()).toBe('web');
  });

  it('a Capacitor object without isNativePlatform → false (REV-128), even with getPlatform', () => {
    vi.stubGlobal('window', { Capacitor: {} });
    expect(isNative()).toBe(false);
    vi.stubGlobal('window', { Capacitor: { getPlatform: () => 'android' } });
    expect(isNative()).toBe(false);
    expect(getPlatform()).toBe('web');
  });

  it('isNativePlatform() must return exactly true', () => {
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' } });
    expect(isNative()).toBe(false);
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => 'yes', getPlatform: () => 'ios' } });
    expect(isNative()).toBe(false);
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' } });
    expect(isNative()).toBe(true);
    expect(getPlatform()).toBe('ios');
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } });
    expect(getPlatform()).toBe('android');
  });
});
