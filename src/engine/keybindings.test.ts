import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_KEYBINDINGS,
  normalizeCombo,
  matchesKeybinding,
  findKeybindingConflicts,
} from './keybindings';

describe('keybindings — customizable shortcuts & conflict detection (#69)', () => {
  it('normalizes and matches keyboard events consistently', () => {
    assert.equal(normalizeCombo('ctrl + shift + f'), 'Ctrl+Shift+F');
    assert.equal(
      matchesKeybinding({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: true, key: 'f' }, 'Ctrl+Shift+F'),
      true
    );
    assert.equal(
      matchesKeybinding({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, key: 'F9' }, 'F9'),
      true
    );
  });

  it('detects conflicting shortcut assignments', () => {
    assert.deepEqual(findKeybindingConflicts(DEFAULT_KEYBINDINGS), {});
    const modified = DEFAULT_KEYBINDINGS.map((k) =>
      k.id === 'format_sql' ? { ...k, combo: 'F9' } : k
    );
    const conflicts = findKeybindingConflicts(modified);
    assert.ok(conflicts['F9']);
    assert.equal(conflicts['F9'].length, 2);
  });
});
