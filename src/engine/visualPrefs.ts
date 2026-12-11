export type VisualEffectsLevel = 'FULL' | 'SUBTLE' | 'OFF';

export type AccentThemeId = 'cobalt' | 'forge' | 'emerald' | 'violet';

export interface AccentThemeOption {
  id: AccentThemeId;
  name: string;
  description: string;
  swatchHex: string;
  ringHex: string;
}

export interface VisualPrefs {
  effectsLevel: VisualEffectsLevel;
  accentTheme: AccentThemeId;
  showEnvironmentGlow: boolean;
  showCelebrations: boolean;
}

export const VISUAL_PREFS_STORAGE_KEY = 'ibforge_visual_prefs_v1';

export const ACCENT_THEMES: AccentThemeOption[] = [
  {
    id: 'cobalt',
    name: 'Cobalt SQL',
    description: 'Azul técnico clássico de alta legibilidade',
    swatchHex: '#1d4ed8',
    ringHex: '#3b82f6',
  },
  {
    id: 'forge',
    name: 'Forge Amber',
    description: 'Âmbar forjado inspirado no Firebird',
    swatchHex: '#ea580c',
    ringHex: '#f97316',
  },
  {
    id: 'emerald',
    name: 'Emerald DBA',
    description: 'Verde esmeralda focado em precisão operacional',
    swatchHex: '#047857',
    ringHex: '#10b981',
  },
  {
    id: 'violet',
    name: 'Cyber Violet',
    description: 'Violeta editorial moderno estilo Linear',
    swatchHex: '#6d28d9',
    ringHex: '#8b5cf6',
  },
];

export const DEFAULT_VISUAL_PREFS: VisualPrefs = {
  effectsLevel: 'FULL',
  accentTheme: 'cobalt',
  showEnvironmentGlow: true,
  showCelebrations: true,
};

function isValidEffectsLevel(v: unknown): v is VisualEffectsLevel {
  return v === 'FULL' || v === 'SUBTLE' || v === 'OFF';
}

function isValidAccentTheme(v: unknown): v is AccentThemeId {
  return v === 'cobalt' || v === 'forge' || v === 'emerald' || v === 'violet';
}

export function normalizeVisualPrefs(raw: unknown): VisualPrefs {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_VISUAL_PREFS };
  const obj = raw as Record<string, unknown>;
  return {
    effectsLevel: isValidEffectsLevel(obj.effectsLevel) ? obj.effectsLevel : DEFAULT_VISUAL_PREFS.effectsLevel,
    accentTheme: isValidAccentTheme(obj.accentTheme) ? obj.accentTheme : DEFAULT_VISUAL_PREFS.accentTheme,
    showEnvironmentGlow:
      typeof obj.showEnvironmentGlow === 'boolean'
        ? obj.showEnvironmentGlow
        : DEFAULT_VISUAL_PREFS.showEnvironmentGlow,
    showCelebrations:
      typeof obj.showCelebrations === 'boolean'
        ? obj.showCelebrations
        : DEFAULT_VISUAL_PREFS.showCelebrations,
  };
}

export function loadVisualPrefs(storage?: Pick<Storage, 'getItem'>): VisualPrefs {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return { ...DEFAULT_VISUAL_PREFS };
    const raw = store.getItem(VISUAL_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_VISUAL_PREFS };
    return normalizeVisualPrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_VISUAL_PREFS };
  }
}

export function saveVisualPrefs(prefs: VisualPrefs, storage?: Pick<Storage, 'setItem'>): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return;
    store.setItem(VISUAL_PREFS_STORAGE_KEY, JSON.stringify(normalizeVisualPrefs(prefs)));
  } catch {
    // ignore storage quota errors
  }
}

export function resolveEffectiveFxLevel(
  prefs: VisualPrefs,
  prefersReducedMotion = false
): VisualEffectsLevel {
  if (prefersReducedMotion) return 'OFF';
  return prefs.effectsLevel;
}

export function getAccentThemeOption(id: AccentThemeId): AccentThemeOption {
  return ACCENT_THEMES.find((t) => t.id === id) || ACCENT_THEMES[0];
}
