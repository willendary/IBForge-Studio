export type KeybindingActionId =
  | 'execute_sql'
  | 'execute_all'
  | 'explain_plan'
  | 'commit_tx'
  | 'rollback_tx'
  | 'format_sql'
  | 'new_sql_tab'
  | 'open_command_palette'
  | 'open_snippets'
  | 'save_sql';

export interface KeybindingEntry {
  id: KeybindingActionId;
  label: string;
  category: 'SQL Editor' | 'Transação' | 'Navegação';
  defaultCombo: string;
  combo: string;
}

const STORAGE_KEY = 'ibforge_keybindings_v1';

export const DEFAULT_KEYBINDINGS: KeybindingEntry[] = [
  { id: 'execute_sql', label: 'Executar consulta / instrução atual', category: 'SQL Editor', defaultCombo: 'F9', combo: 'F9' },
  { id: 'execute_all', label: 'Executar todas as instruções (multi-resultado)', category: 'SQL Editor', defaultCombo: 'Ctrl+Shift+F9', combo: 'Ctrl+Shift+F9' },
  { id: 'explain_plan', label: 'Analisar Plano de Execução', category: 'SQL Editor', defaultCombo: 'Shift+F9', combo: 'Shift+F9' },
  { id: 'format_sql', label: 'Formatar SQL / PSQL', category: 'SQL Editor', defaultCombo: 'Ctrl+Shift+F', combo: 'Ctrl+Shift+F' },
  { id: 'save_sql', label: 'Salvar arquivo SQL', category: 'SQL Editor', defaultCombo: 'Ctrl+S', combo: 'Ctrl+S' },
  { id: 'commit_tx', label: 'Confirmar transação (COMMIT)', category: 'Transação', defaultCombo: 'Ctrl+Alt+C', combo: 'Ctrl+Alt+C' },
  { id: 'rollback_tx', label: 'Reverter transação (ROLLBACK)', category: 'Transação', defaultCombo: 'Ctrl+Alt+R', combo: 'Ctrl+Alt+R' },
  { id: 'new_sql_tab', label: 'Nova aba SQL Editor', category: 'Navegação', defaultCombo: 'F12', combo: 'F12' },
  { id: 'open_command_palette', label: 'Abrir Paleta de Comandos', category: 'Navegação', defaultCombo: 'Ctrl+K', combo: 'Ctrl+K' },
  { id: 'open_snippets', label: 'Abrir Biblioteca de Snippets', category: 'Navegação', defaultCombo: 'Ctrl+Shift+S', combo: 'Ctrl+Shift+S' },
];

export function normalizeCombo(combo: string): string {
  const parts = String(combo || '')
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  const mods: string[] = [];
  let key = '';
  for (const p of parts) {
    const up = p.toUpperCase();
    if (up === 'CTRL' || up === 'CONTROL' || up === 'META' || up === 'CMD') {
      if (!mods.includes('Ctrl')) mods.push('Ctrl');
    } else if (up === 'ALT' || up === 'OPTION') {
      if (!mods.includes('Alt')) mods.push('Alt');
    } else if (up === 'SHIFT') {
      if (!mods.includes('Shift')) mods.push('Shift');
    } else {
      key = up.length === 1 ? up : up.startsWith('F') && /^F\d{1,2}$/.test(up) ? up : p;
    }
  }
  return [...mods, key].filter(Boolean).join('+');
}

export function eventToCombo(e: { ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; key: string }): string {
  const keyName = e.key;
  if (!keyName || ['Control', 'Shift', 'Alt', 'Meta'].includes(keyName)) return '';
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  const normKey = keyName.length === 1 ? keyName.toUpperCase() : keyName;
  parts.push(normKey);
  return normalizeCombo(parts.join('+'));
}

export function matchesKeybinding(
  e: { ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; key: string },
  combo: string
): boolean {
  const pressed = eventToCombo(e);
  if (!pressed) return false;
  return pressed.toUpperCase() === normalizeCombo(combo).toUpperCase();
}

export function findKeybindingConflicts(entries: KeybindingEntry[]): Record<string, KeybindingActionId[]> {
  const byCombo = new Map<string, KeybindingActionId[]>();
  for (const entry of entries) {
    const norm = normalizeCombo(entry.combo).toUpperCase();
    if (!norm) continue;
    const list = byCombo.get(norm) || [];
    list.push(entry.id);
    byCombo.set(norm, list);
  }
  const conflicts: Record<string, KeybindingActionId[]> = {};
  for (const [combo, ids] of byCombo.entries()) {
    if (ids.length > 1) conflicts[combo] = ids;
  }
  return conflicts;
}

export function loadKeybindings(): KeybindingEntry[] {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_KEYBINDINGS.map((k) => ({ ...k }));
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_KEYBINDINGS.map((k) => ({ ...k }));
    const saved = JSON.parse(raw) as Record<string, string>;
    return DEFAULT_KEYBINDINGS.map((def) => ({
      ...def,
      combo: saved[def.id] ? normalizeCombo(saved[def.id]) : def.defaultCombo,
    }));
  } catch {
    return DEFAULT_KEYBINDINGS.map((k) => ({ ...k }));
  }
}

export function saveKeybindings(entries: KeybindingEntry[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const map: Record<string, string> = {};
    for (const e of entries) map[e.id] = normalizeCombo(e.combo);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}
