export interface HistorySnapshot {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface HistoryPushOptions {
  forceNewStep?: boolean;
  now?: number;
}

export interface EditorHistoryOptions {
  maxSteps?: number;
  coalesceMs?: number;
}

type LastEditKind = 'insert' | 'delete' | 'other';

const DEFAULT_MAX_STEPS = 250;
const DEFAULT_COALESCE_MS = 450;
const MAX_DOCUMENTS_IN_CACHE = 40;

function isWordBoundaryChar(ch: string): boolean {
  return /\s/.test(ch);
}

/**
 * Per-document Undo/Redo stack for controlled SQL & Script editors.
 * Supports contiguous single-character typing/backspace coalescing,
 * explicit atomic steps (Format SQL, autocomplete, snippets, Replace),
 * and full selection restoration on undo/redo.
 */
export class EditorHistoryStack {
  private entries: HistorySnapshot[];
  private index: number;
  private readonly maxSteps: number;
  private readonly coalesceMs: number;
  private lastEditAt = 0;
  private lastEditKind: LastEditKind = 'other';
  private lastCharWasWhitespace = false;

  constructor(
    initialValue: string,
    initialSelectionStart = initialValue.length,
    initialSelectionEnd = initialValue.length,
    options?: EditorHistoryOptions
  ) {
    this.maxSteps = Math.max(10, options?.maxSteps ?? DEFAULT_MAX_STEPS);
    this.coalesceMs = Math.max(0, options?.coalesceMs ?? DEFAULT_COALESCE_MS);
    this.entries = [
      {
        value: initialValue,
        selectionStart: initialSelectionStart,
        selectionEnd: initialSelectionEnd,
      },
    ];
    this.index = 0;
  }

  current(): HistorySnapshot {
    return this.entries[this.index];
  }

  size(): number {
    return this.entries.length;
  }

  canUndo(): boolean {
    return this.index > 0;
  }

  canRedo(): boolean {
    return this.index < this.entries.length - 1;
  }

  updateSelection(selectionStart: number, selectionEnd: number): void {
    const cur = this.entries[this.index];
    if (!cur) return;
    cur.selectionStart = selectionStart;
    cur.selectionEnd = selectionEnd;
  }

  push(
    value: string,
    selectionStart: number,
    selectionEnd: number,
    options?: HistoryPushOptions
  ): boolean {
    const cur = this.entries[this.index];
    if (cur.value === value) {
      cur.selectionStart = selectionStart;
      cur.selectionEnd = selectionEnd;
      return false;
    }

    const now = options?.now ?? Date.now();
    const forceNewStep = Boolean(options?.forceNewStep);

    // Drop any redo branch when a new edit occurs
    if (this.index < this.entries.length - 1) {
      this.entries.length = this.index + 1;
      this.lastEditKind = 'other';
    }

    const diffLen = value.length - cur.value.length;
    let editKind: LastEditKind = 'other';
    let insertedOrDeletedChar = '';

    if (
      !forceNewStep &&
      selectionStart === selectionEnd &&
      cur.selectionStart === cur.selectionEnd
    ) {
      if (
        diffLen === 1 &&
        selectionStart === cur.selectionStart + 1 &&
        cur.value.slice(0, cur.selectionStart) === value.slice(0, cur.selectionStart) &&
        cur.value.slice(cur.selectionStart) === value.slice(selectionStart)
      ) {
        insertedOrDeletedChar = value[cur.selectionStart];
        if (insertedOrDeletedChar !== '\n') {
          editKind = 'insert';
        }
      } else if (
        diffLen === -1 &&
        selectionStart === cur.selectionStart - 1 &&
        cur.value.slice(0, selectionStart) === value.slice(0, selectionStart) &&
        cur.value.slice(cur.selectionStart) === value.slice(selectionStart)
      ) {
        insertedOrDeletedChar = cur.value[selectionStart];
        if (insertedOrDeletedChar !== '\n') {
          editKind = 'delete';
        }
      }
    }

    const charIsWhitespace = insertedOrDeletedChar ? isWordBoundaryChar(insertedOrDeletedChar) : false;

    const withinWindow = now - this.lastEditAt <= this.coalesceMs;
    const shouldCoalesce =
      !forceNewStep &&
      this.index > 0 &&
      editKind !== 'other' &&
      editKind === this.lastEditKind &&
      withinWindow &&
      // Start a fresh undo step when transitioning from whitespace back into a new word
      !(editKind === 'insert' && this.lastCharWasWhitespace && !charIsWhitespace);

    if (shouldCoalesce) {
      this.entries[this.index] = {
        value,
        selectionStart,
        selectionEnd,
      };
    } else {
      this.entries.push({
        value,
        selectionStart,
        selectionEnd,
      });
      this.index = this.entries.length - 1;
      if (this.entries.length > this.maxSteps) {
        const overflow = this.entries.length - this.maxSteps;
        this.entries.splice(0, overflow);
        this.index = Math.max(0, this.index - overflow);
      }
    }

    this.lastEditAt = now;
    this.lastEditKind = editKind;
    this.lastCharWasWhitespace = charIsWhitespace;
    return true;
  }

  /**
   * Synchronizes a programmatic external value update (e.g. Format SQL, Load Snippet,
   * Open Query from Explorer) as a discrete undoable step so Ctrl+Z cleanly restores
   * the previous document text.
   */
  syncExternalValue(
    value: string,
    selectionStart = value.length,
    selectionEnd = value.length,
    now?: number
  ): boolean {
    if (this.entries[this.index].value === value) {
      return false;
    }
    return this.push(value, selectionStart, selectionEnd, {
      forceNewStep: true,
      now,
    });
  }

  undo(): HistorySnapshot | null {
    if (!this.canUndo()) return null;
    this.index -= 1;
    this.lastEditKind = 'other';
    this.lastEditAt = 0;
    return { ...this.entries[this.index] };
  }

  redo(): HistorySnapshot | null {
    if (!this.canRedo()) return null;
    this.index += 1;
    this.lastEditKind = 'other';
    this.lastEditAt = 0;
    return { ...this.entries[this.index] };
  }
}

const documentHistoryCache = new Map<string, EditorHistoryStack>();

/**
 * Returns the persistent history stack for a document key (e.g. `sql:<tabId>`),
 * preserving Ctrl+Z / Ctrl+Y history across tab switches. Uses an LRU cap to keep memory bounded.
 */
export function getOrCreateDocumentHistory(
  documentKey: string,
  initialValue: string
): EditorHistoryStack {
  const existing = documentHistoryCache.get(documentKey);
  if (existing) {
    // Refresh LRU order
    documentHistoryCache.delete(documentKey);
    documentHistoryCache.set(documentKey, existing);
    return existing;
  }

  const stack = new EditorHistoryStack(initialValue);
  documentHistoryCache.set(documentKey, stack);

  while (documentHistoryCache.size > MAX_DOCUMENTS_IN_CACHE) {
    const oldestKey = documentHistoryCache.keys().next().value;
    if (oldestKey === undefined) break;
    documentHistoryCache.delete(oldestKey);
  }

  return stack;
}

export function clearDocumentHistory(documentKey?: string): void {
  if (documentKey === undefined) {
    documentHistoryCache.clear();
  } else {
    documentHistoryCache.delete(documentKey);
  }
}
