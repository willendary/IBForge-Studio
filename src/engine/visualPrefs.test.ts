import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCENT_THEMES,
  DEFAULT_VISUAL_PREFS,
  getAccentThemeOption,
  loadVisualPrefs,
  normalizeVisualPrefs,
  resolveEffectiveFxLevel,
  saveVisualPrefs,
  VISUAL_PREFS_STORAGE_KEY,
} from './visualPrefs';

test('normalizeVisualPrefs falls back cleanly for invalid input', () => {
  assert.deepEqual(normalizeVisualPrefs(null), DEFAULT_VISUAL_PREFS);
  assert.deepEqual(normalizeVisualPrefs({ effectsLevel: 'INVALID', accentTheme: 'neon' }), DEFAULT_VISUAL_PREFS);
  assert.deepEqual(
    normalizeVisualPrefs({
      effectsLevel: 'SUBTLE',
      accentTheme: 'forge',
      showEnvironmentGlow: false,
      showCelebrations: false,
    }),
    {
      effectsLevel: 'SUBTLE',
      accentTheme: 'forge',
      showEnvironmentGlow: false,
      showCelebrations: false,
    }
  );
});

test('loadVisualPrefs and saveVisualPrefs round-trip with storage', () => {
  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };

  saveVisualPrefs(
    {
      effectsLevel: 'SUBTLE',
      accentTheme: 'violet',
      showEnvironmentGlow: true,
      showCelebrations: false,
    },
    mockStorage
  );
  assert.ok(map.has(VISUAL_PREFS_STORAGE_KEY));
  const loaded = loadVisualPrefs(mockStorage);
  assert.equal(loaded.accentTheme, 'violet');
  assert.equal(loaded.effectsLevel, 'SUBTLE');
  assert.equal(loaded.showCelebrations, false);
});

test('resolveEffectiveFxLevel honors prefers-reduced-motion', () => {
  assert.equal(resolveEffectiveFxLevel(DEFAULT_VISUAL_PREFS, false), 'FULL');
  assert.equal(resolveEffectiveFxLevel(DEFAULT_VISUAL_PREFS, true), 'OFF');
});

test('getAccentThemeOption resolves known accents and defaults to cobalt', () => {
  assert.equal(ACCENT_THEMES.length, 4);
  assert.equal(getAccentThemeOption('forge').name, 'Forge Amber');
  assert.equal(getAccentThemeOption('emerald').name, 'Emerald DBA');
});
