export interface TypeAheadState {
  buffer: string;
  lastKeyAt: number;
}

function normalize(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
}

export function resolveTypeAheadTarget(
  names: readonly string[],
  currentIndex: number,
  key: string,
  state: TypeAheadState,
  nowMs: number,
  windowMs = 800
) {
  const char = normalize(key);
  const restart = !state.buffer || nowMs - state.lastKeyAt > windowMs || state.buffer === char;
  const nextBuffer = restart ? char : state.buffer + char;
  const start = Math.max(0, currentIndex + (restart ? 1 : 0));
  for (let offset = 0; offset < names.length; offset++) {
    const nextIndex = (start + offset) % names.length;
    if (normalize(names[nextIndex]).startsWith(nextBuffer)) {
      return { nextIndex, nextBuffer, matched: true };
    }
  }
  return { nextIndex: currentIndex, nextBuffer, matched: false };
}
