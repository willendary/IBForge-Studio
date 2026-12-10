import {
  base64ToBytes,
  bytesToBase64,
  decodeSqlBytes,
  encodeSqlText,
  extractFileNameFromPath,
  SqlFileEncoding,
} from './sqlFileEncoding';

export interface OpenedSqlFileResult {
  ok: boolean;
  canceled?: boolean;
  filePath?: string;
  fileName?: string;
  content?: string;
  encoding?: SqlFileEncoding;
  rawBase64?: string;
  error?: string;
}

export interface SaveSqlFileResult {
  ok: boolean;
  canceled?: boolean;
  filePath?: string;
  fileName?: string;
  error?: string;
}

function triggerBrowserFilePicker(accept = '.sql,.ddl,.psql,.txt'): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    let settled = false;
    const done = (file: File | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(file);
    };
    input.addEventListener('change', () => done(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => done(null));
    document.body.appendChild(input);
    input.click();
  });
}

export async function readDroppedSqlFile(
  file: File,
  preferredEncoding: SqlFileEncoding | 'AUTO' = 'AUTO'
): Promise<OpenedSqlFileResult> {
  try {
    const maybePath = (file as File & { path?: string }).path;
    const filesBridge = typeof window !== 'undefined' ? window.ibforgeDesktop?.files : undefined;
    if (maybePath && filesBridge?.readSql) {
      const res = await filesBridge.readSql(maybePath);
      if (res.ok && res.base64 !== undefined) {
        const bytes = base64ToBytes(res.base64);
        const decoded = decodeSqlBytes(bytes, preferredEncoding);
        return {
          ok: true,
          canceled: false,
          filePath: res.filePath || maybePath,
          fileName: res.fileName || extractFileNameFromPath(maybePath),
          content: decoded.text,
          encoding: decoded.encoding,
          rawBase64: res.base64,
        };
      }
    }

    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const decoded = decodeSqlBytes(bytes, preferredEncoding);
    return {
      ok: true,
      canceled: false,
      filePath: maybePath || undefined,
      fileName: file.name || 'script.sql',
      content: decoded.text,
      encoding: decoded.encoding,
      rawBase64: bytesToBase64(bytes),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao ler arquivo SQL.',
    };
  }
}

export async function openLocalSqlFile(
  preferredEncoding: SqlFileEncoding | 'AUTO' = 'AUTO',
  defaultPath?: string
): Promise<OpenedSqlFileResult> {
  const filesBridge = typeof window !== 'undefined' ? window.ibforgeDesktop?.files : undefined;
  if (filesBridge?.openSql) {
    try {
      const res = await filesBridge.openSql(defaultPath);
      if (!res.ok) return { ok: false, error: res.error || 'Erro ao abrir arquivo SQL.' };
      if (res.canceled) return { ok: true, canceled: true };
      const rawBase64 = res.base64 || '';
      const bytes = base64ToBytes(rawBase64);
      const decoded = decodeSqlBytes(bytes, preferredEncoding);
      return {
        ok: true,
        canceled: false,
        filePath: res.filePath,
        fileName: res.fileName || (res.filePath ? extractFileNameFromPath(res.filePath) : 'consulta.sql'),
        content: decoded.text,
        encoding: decoded.encoding,
        rawBase64,
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  // Browser fallback
  const file = await triggerBrowserFilePicker();
  if (!file) return { ok: true, canceled: true };
  return readDroppedSqlFile(file, preferredEncoding);
}

export async function saveLocalSqlFile(params: {
  filePath?: string;
  suggestedName: string;
  content: string;
  encoding: SqlFileEncoding;
  forceSaveAs?: boolean;
}): Promise<SaveSqlFileResult> {
  const bytes = encodeSqlText(params.content, params.encoding);
  const base64 = bytesToBase64(bytes);
  const filesBridge = typeof window !== 'undefined' ? window.ibforgeDesktop?.files : undefined;

  if (filesBridge) {
    try {
      if (params.filePath && !params.forceSaveAs && filesBridge.saveSql) {
        const res = await filesBridge.saveSql(params.filePath, base64);
        if (!res.ok) return { ok: false, error: res.error || 'Falha ao salvar arquivo SQL.' };
        return {
          ok: true,
          canceled: false,
          filePath: res.filePath || params.filePath,
          fileName: res.fileName || extractFileNameFromPath(params.filePath),
        };
      }
      if (filesBridge.saveSqlAs) {
        const defaultName = params.filePath || params.suggestedName || 'consulta.sql';
        const res = await filesBridge.saveSqlAs(defaultName, base64);
        if (!res.ok) return { ok: false, error: res.error || 'Falha ao salvar arquivo SQL.' };
        if (res.canceled) return { ok: true, canceled: true };
        return {
          ok: true,
          canceled: false,
          filePath: res.filePath,
          fileName: res.fileName || (res.filePath ? extractFileNameFromPath(res.filePath) : defaultName),
        };
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  // Browser fallback: download encoded bytes cleanly
  try {
    const safeName = params.suggestedName.toLowerCase().endsWith('.sql')
      ? params.suggestedName
      : `${params.suggestedName}.sql`;
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], {
      type: params.encoding === 'WIN1252' ? 'text/plain;charset=windows-1252' : 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return { ok: true, canceled: false, fileName: safeName };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
