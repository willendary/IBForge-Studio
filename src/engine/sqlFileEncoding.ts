export type SqlFileEncoding = 'UTF-8' | 'WIN1252';

/**
 * Official Windows-1252 mapping for bytes 0x80..0x9F.
 * Bytes 0x00..0x7F and 0xA0..0xFF map 1:1 to Unicode code points.
 */
const WIN1252_EXTRA_MAP: Record<number, number> = {
  0x80: 0x20ac, // €
  0x82: 0x201a, // ‚
  0x83: 0x0192, // ƒ
  0x84: 0x201e, // „
  0x85: 0x2026, // …
  0x86: 0x2020, // †
  0x87: 0x2021, // ‡
  0x88: 0x02c6, // ˆ
  0x89: 0x2030, // ‰
  0x8a: 0x0160, // Š
  0x8b: 0x2039, // ‹
  0x8c: 0x0152, // Œ
  0x8e: 0x017d, // Ž
  0x91: 0x2018, // ‘
  0x92: 0x2019, // ’
  0x93: 0x201c, // “
  0x94: 0x201d, // ”
  0x95: 0x2022, // •
  0x96: 0x2013, // –
  0x97: 0x2014, // —
  0x98: 0x02dc, // ˜
  0x99: 0x2122, // ™
  0x9a: 0x0161, // š
  0x9b: 0x203a, // ›
  0x9c: 0x0153, // œ
  0x9e: 0x017e, // ž
  0x9f: 0x0178, // Ÿ
};

const UNICODE_TO_WIN1252 = new Map<number, number>();
for (const [byteStr, codePoint] of Object.entries(WIN1252_EXTRA_MAP)) {
  UNICODE_TO_WIN1252.set(codePoint, Number(byteStr));
}

export function decodeWin1252Bytes(bytes: Uint8Array): string {
  const chars: string[] = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b >= 0x80 && b <= 0x9f && b in WIN1252_EXTRA_MAP) {
      chars[i] = String.fromCharCode(WIN1252_EXTRA_MAP[b]);
    } else {
      chars[i] = String.fromCharCode(b);
    }
  }
  return chars.join('');
}

export function encodeWin1252Text(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const cp = text.charCodeAt(i);
    if (cp <= 0x7f || (cp >= 0xa0 && cp <= 0xff)) {
      out[i] = cp;
    } else {
      const mapped = UNICODE_TO_WIN1252.get(cp);
      out[i] = mapped !== undefined ? mapped : 0x3f; // '?'
    }
  }
  return out;
}

export function decodeSqlBytes(
  bytes: Uint8Array,
  preferredEncoding: SqlFileEncoding | 'AUTO' = 'AUTO'
): { text: string; encoding: SqlFileEncoding } {
  // Strip UTF-8 BOM if present
  const hasUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const payload = hasUtf8Bom ? bytes.subarray(3) : bytes;

  if (preferredEncoding === 'WIN1252') {
    return {
      text: decodeWin1252Bytes(payload),
      encoding: 'WIN1252',
    };
  }

  if (preferredEncoding === 'UTF-8') {
    return {
      text: new TextDecoder('utf-8', { fatal: false }).decode(payload),
      encoding: 'UTF-8',
    };
  }

  // AUTO: strict UTF-8 validation; legacy Delphi/Firebird ANSI files fall back to WIN1252
  if (hasUtf8Bom) {
    return {
      text: new TextDecoder('utf-8', { fatal: false }).decode(payload),
      encoding: 'UTF-8',
    };
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(payload);
    return { text, encoding: 'UTF-8' };
  } catch {
    return {
      text: decodeWin1252Bytes(payload),
      encoding: 'WIN1252',
    };
  }
}

export function encodeSqlText(text: string, encoding: SqlFileEncoding): Uint8Array {
  if (encoding === 'WIN1252') {
    return encodeWin1252Text(text);
  }
  return new TextEncoder().encode(text);
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function extractFileNameFromPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const parts = normalized.split('/');
  return parts[parts.length - 1] || filePath;
}
