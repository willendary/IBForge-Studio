export type AiScriptSourceKind = 'attachment' | 'active_editor' | 'db_object' | 'artifact';

export interface AiAttachedFile {
  id: string;
  name: string;
  extension: string;
  language: string;
  sizeBytes: number;
  lineCount: number;
  charCount: number;
  content: string;
  detectedKind?: string;
  detectedObjectName?: string;
  addedAt: string;
}

export interface AiScriptArtifact {
  id: string;
  filename: string;
  language: string;
  kind: 'modified' | 'created';
  version: number;
  groupKey: string;
  content: string;
  lineCount: number;
  charCount: number;
  summary?: string;
  changesSummary?: string;
  basedOnScriptId?: string;
  basedOnName?: string;
  basedOnVersion?: number;
  originalContent?: string;
  savedToDisk?: boolean;
  savedFileName?: string;
  createdAt: string;
}

export interface AiScriptRegistryEntry {
  scriptId: string;
  groupKey: string;
  name: string;
  source: AiScriptSourceKind;
  version: number;
  isLatest: boolean;
  language: string;
  detectedKind?: string;
  detectedObjectName?: string;
  lineCount: number;
  charCount: number;
  content: string;
  basedOnScriptId?: string;
  summary?: string;
}

export interface AiDiffLine {
  type: 'unchanged' | 'added' | 'removed';
  oldLineNumber: number | null;
  newLineNumber: number | null;
  text: string;
}

export interface AiScriptDiffResult {
  lines: AiDiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
  hasChanges: boolean;
  truncated?: boolean;
}

export const SUPPORTED_SCRIPT_EXTENSIONS = [
  '.sql',
  '.psql',
  '.txt',
  '.prc',
  '.trg',
  '.vw',
  '.ddl',
  '.fn',
  '.pkg',
  '.ibeblock',
  '.json',
  '.csv',
  '.md',
  '.log',
  '.xml',
  '.ini',
  '.conf',
  '.yaml',
  '.yml',
] as const;

export const MAX_ATTACHMENT_SIZE_BYTES = 512 * 1024; // 512 KB per file
export const MAX_ATTACHMENTS_PER_MESSAGE = 8;
export const MAX_TOTAL_ATTACHMENTS_BYTES = 1536 * 1024; // 1.5 MB per message
export const DEFAULT_INLINE_SCRIPT_BUDGET = 16000;
export const DEFAULT_READ_SLICE_MAX_CHARS = 24000;

function genScriptId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Strips any Windows or POSIX directory prefix and unsafe control chars so local paths
 * are never leaked to the model or saved as broken filenames.
 */
export function sanitizeFileName(rawName: string): string {
  const cleaned = String(rawName || '')
    .replace(/[\r\n\t\0]/g, '')
    .trim();
  const base = cleaned.split(/[\\/]/).pop() || '';
  const safe = base.replace(/[<>:"|?*]/g, '_').replace(/^\.+$/, '').trim();
  return safe || 'script.sql';
}

export function extractFileExtension(fileName: string): string {
  const safe = sanitizeFileName(fileName);
  const idx = safe.lastIndexOf('.');
  if (idx <= 0 || idx === safe.length - 1) return '';
  return safe.slice(idx).toLowerCase();
}

export function inferScriptLanguage(fileName: string, content?: string): string {
  const ext = extractFileExtension(fileName);
  if (['.sql', '.ddl', '.vw', '.ibeblock'].includes(ext)) return 'sql';
  if (['.psql', '.prc', '.trg', '.fn', '.pkg'].includes(ext)) return 'psql';
  if (ext === '.json') return 'json';
  if (ext === '.csv') return 'csv';
  if (ext === '.md') return 'markdown';
  if (ext === '.xml') return 'xml';
  if (ext === '.yaml' || ext === '.yml') return 'yaml';

  if (content) {
    const sample = content.slice(0, 1200);
    if (/\b(?:CREATE|ALTER|RECREATE)\s+(?:OR\s+ALTER\s+)?(?:PROCEDURE|TRIGGER|FUNCTION|PACKAGE)\b/i.test(sample)) {
      return 'psql';
    }
    if (/\b(?:SELECT|INSERT|UPDATE|DELETE|EXECUTE\s+BLOCK|CREATE\s+TABLE|ALTER\s+TABLE)\b/i.test(sample)) {
      return 'sql';
    }
  }
  return 'text';
}

export function detectFirebirdScriptInfo(content: string): {
  detectedKind?: string;
  detectedObjectName?: string;
} {
  const normalized = content
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .trim();

  const procMatch = normalized.match(
    /\b(?:CREATE\s+OR\s+ALTER|RECREATE|CREATE|ALTER)\s+PROCEDURE\s+("?[\w$]+"?)/i
  );
  if (procMatch) {
    return { detectedKind: 'PROCEDURE', detectedObjectName: procMatch[1].replace(/"/g, '') };
  }

  const trigMatch = normalized.match(
    /\b(?:CREATE\s+OR\s+ALTER|RECREATE|CREATE|ALTER)\s+TRIGGER\s+("?[\w$]+"?)/i
  );
  if (trigMatch) {
    return { detectedKind: 'TRIGGER', detectedObjectName: trigMatch[1].replace(/"/g, '') };
  }

  const viewMatch = normalized.match(
    /\b(?:CREATE\s+OR\s+ALTER|RECREATE|CREATE|ALTER)\s+VIEW\s+("?[\w$]+"?)/i
  );
  if (viewMatch) {
    return { detectedKind: 'VIEW', detectedObjectName: viewMatch[1].replace(/"/g, '') };
  }

  const funcMatch = normalized.match(
    /\b(?:CREATE\s+OR\s+ALTER|RECREATE|CREATE|ALTER)\s+FUNCTION\s+("?[\w$]+"?)/i
  );
  if (funcMatch) {
    return { detectedKind: 'FUNCTION', detectedObjectName: funcMatch[1].replace(/"/g, '') };
  }

  const pkgMatch = normalized.match(
    /\b(?:CREATE\s+OR\s+ALTER|RECREATE|CREATE|ALTER)\s+PACKAGE(?:\s+BODY)?\s+("?[\w$]+"?)/i
  );
  if (pkgMatch) {
    return { detectedKind: 'PACKAGE', detectedObjectName: pkgMatch[1].replace(/"/g, '') };
  }

  if (/\bEXECUTE\s+BLOCK\b/i.test(normalized)) {
    return { detectedKind: 'EXECUTE BLOCK' };
  }

  const tableMatch = normalized.match(
    /\b(?:RECREATE|CREATE|ALTER)\s+TABLE\s+("?[\w$]+"?)/i
  );
  if (tableMatch) {
    return { detectedKind: 'DDL', detectedObjectName: tableMatch[1].replace(/"/g, '') };
  }

  if (/^\s*(?:SELECT|WITH)\b/i.test(normalized)) {
    return { detectedKind: 'SELECT' };
  }
  if (/^\s*(?:INSERT|UPDATE|DELETE|MERGE)\b/i.test(normalized)) {
    return { detectedKind: 'DML' };
  }
  if (/\b(?:CREATE|ALTER|DROP|GRANT|REVOKE)\b/i.test(normalized)) {
    return { detectedKind: 'DDL' };
  }
  return {};
}

export function isLikelyBinaryText(content: string): boolean {
  if (!content) return false;
  if (content.includes('\u0000')) return true;
  const sampleLen = Math.min(content.length, 4000);
  let controlCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    const code = content.charCodeAt(i);
    if (code < 9 || (code > 13 && code < 32)) {
      controlCount++;
    }
  }
  return sampleLen > 0 && controlCount / sampleLen > 0.08;
}

export function normalizeLineEndings(text: string): string {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function countLines(text: string): number {
  if (!text) return 0;
  return normalizeLineEndings(text).split('\n').length;
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateAndBuildAttachment(input: {
  name: string;
  content: string;
  sizeBytes?: number;
  id?: string;
}): { ok: true; file: AiAttachedFile } | { ok: false; error: string } {
  const safeName = sanitizeFileName(input.name);
  const ext = extractFileExtension(safeName);

  if (
    ext &&
    !(SUPPORTED_SCRIPT_EXTENSIONS as readonly string[]).includes(ext)
  ) {
    return {
      ok: false,
      error: `Tipo de arquivo não suportado (${ext}) em "${safeName}". Use scripts de texto como .sql, .psql, .prc, .trg, .ddl, .txt, .json ou .csv.`,
    };
  }

  const normalizedContent = normalizeLineEndings(input.content);
  const byteSize =
    typeof input.sizeBytes === 'number' && Number.isFinite(input.sizeBytes) && input.sizeBytes >= 0
      ? input.sizeBytes
      : new TextEncoder().encode(normalizedContent).length;

  if (byteSize > MAX_ATTACHMENT_SIZE_BYTES) {
    return {
      ok: false,
      error: `O arquivo "${safeName}" (${formatBytesCompact(byteSize)}) excede o limite de ${formatBytesCompact(MAX_ATTACHMENT_SIZE_BYTES)} por anexo.`,
    };
  }

  if (isLikelyBinaryText(normalizedContent)) {
    return {
      ok: false,
      error: `O arquivo "${safeName}" parece conter dados binários e não pode ser analisado como script de texto.`,
    };
  }

  if (!normalizedContent.trim()) {
    return {
      ok: false,
      error: `O arquivo "${safeName}" está vazio.`,
    };
  }

  const info = detectFirebirdScriptInfo(normalizedContent);
  const language = inferScriptLanguage(safeName, normalizedContent);

  return {
    ok: true,
    file: {
      id: input.id || genScriptId('att'),
      name: safeName,
      extension: ext || '.txt',
      language,
      sizeBytes: byteSize,
      lineCount: countLines(normalizedContent),
      charCount: normalizedContent.length,
      content: normalizedContent,
      detectedKind: info.detectedKind,
      detectedObjectName: info.detectedObjectName,
      addedAt: new Date().toISOString(),
    },
  };
}

export function validateAttachmentBatch(
  existing: AiAttachedFile[],
  incoming: Array<{ name: string; content: string; sizeBytes?: number }>
): { accepted: AiAttachedFile[]; errors: string[] } {
  const accepted: AiAttachedFile[] = [];
  const errors: string[] = [];

  let totalCount = existing.length;
  let totalBytes = existing.reduce((sum, f) => sum + f.sizeBytes, 0);

  for (const item of incoming) {
    if (totalCount >= MAX_ATTACHMENTS_PER_MESSAGE) {
      errors.push(
        `Limite de ${MAX_ATTACHMENTS_PER_MESSAGE} arquivos por mensagem atingido. "${sanitizeFileName(item.name)}" não foi adicionado.`
      );
      continue;
    }

    const res = validateAndBuildAttachment(item);
    if (!res.ok) {
      errors.push(res.error);
      continue;
    }

    if (totalBytes + res.file.sizeBytes > MAX_TOTAL_ATTACHMENTS_BYTES) {
      errors.push(
        `Tamanho total dos anexos excederia ${formatBytesCompact(MAX_TOTAL_ATTACHMENTS_BYTES)}. "${res.file.name}" não foi adicionado.`
      );
      continue;
    }

    totalCount++;
    totalBytes += res.file.sizeBytes;
    accepted.push(res.file);
  }

  return { accepted, errors };
}

/**
 * Normalizes filenames like "OBTERTOTAISRECIBO.sql", "OBTERTOTAISRECIBO_modificada.sql",
 * or "OBTERTOTAISRECIBO_v3.sql" into a single logical group key so revisions stay linked.
 */
export function computeCanonicalGroupKey(name: string, content?: string): string {
  const safe = sanitizeFileName(name);
  const ext = extractFileExtension(safe);
  const stem = ext ? safe.slice(0, -ext.length) : safe;
  const cleanedStem = stem
    .replace(/(?:[_-](?:modificad[ao]|corrigid[ao]|ajustad[ao]|atualizad[ao]|otimizad[ao]|novo|nova|rev\d+|v\d+))+$/i, '')
    .trim();

  if (cleanedStem && cleanedStem.toLowerCase() !== 'script' && cleanedStem.toLowerCase() !== 'consulta') {
    return cleanedStem.toLowerCase().replace(/[^a-z0-9_$]+/g, '_');
  }

  if (content) {
    const info = detectFirebirdScriptInfo(content);
    if (info.detectedObjectName) {
      return info.detectedObjectName.toLowerCase().replace(/[^a-z0-9_$]+/g, '_');
    }
  }

  return (cleanedStem || 'script').toLowerCase().replace(/[^a-z0-9_$]+/g, '_');
}

/**
 * Derives a clear, coherent output filename for modified/generated scripts
 * without silently reusing the exact original filename.
 */
export function deriveModifiedFilename(
  originalName: string | undefined,
  version: number,
  kind: 'modified' | 'created',
  content?: string,
  suggestedName?: string
): string {
  const info = content ? detectFirebirdScriptInfo(content) : {};
  const fallbackExt = originalName ? extractFileExtension(originalName) || '.sql' : '.sql';

  if (suggestedName && suggestedName.trim()) {
    const safeSuggested = sanitizeFileName(suggestedName);
    const sugExt = extractFileExtension(safeSuggested);
    const finalSug = sugExt ? safeSuggested : `${safeSuggested}${fallbackExt}`;
    if (
      kind === 'created' ||
      !originalName ||
      finalSug.toLowerCase() !== sanitizeFileName(originalName).toLowerCase()
    ) {
      return finalSug;
    }
  }

  const baseSource = originalName
    ? sanitizeFileName(originalName)
    : info.detectedObjectName
      ? `${info.detectedObjectName}.sql`
      : 'script_gerado.sql';

  const ext = extractFileExtension(baseSource) || '.sql';
  const rawStem = ext ? baseSource.slice(0, -ext.length) : baseSource;
  const cleanStem =
    rawStem.replace(/(?:[_-](?:modificad[ao]|v\d+|rev\d+))+$/i, '').trim() || rawStem || 'script';

  if (kind === 'created') {
    return version <= 1 ? `${cleanStem}${ext}` : `${cleanStem}_v${version}${ext}`;
  }

  if (version <= 2) {
    return `${cleanStem}_modificado${ext}`;
  }
  return `${cleanStem}_v${version}${ext}`;
}

export interface ConversationScriptRegistry {
  entries: AiScriptRegistryEntry[];
  latestByGroup: Map<string, AiScriptRegistryEntry>;
  findScript: (idOrName: string) => AiScriptRegistryEntry | undefined;
  getLatestForGroup: (groupKey: string) => AiScriptRegistryEntry | undefined;
  getLatestModifiedOrAttached: () => AiScriptRegistryEntry | undefined;
  getNextVersion: (groupKey: string) => number;
}

export interface HistoryMessageLike {
  attachments?: AiAttachedFile[];
  artifacts?: AiScriptArtifact[];
}

export interface ActiveEditorLike {
  tabId: string;
  title: string;
  kind: string;
  objectCategory?: string;
  objectName?: string;
  code?: string;
}

/**
 * Builds a deterministic, version-aware registry of every script in the conversation
 * (historical attachments, historical generated artifacts, current turn attachments,
 * and active editor code). Follow-ups always resolve to the LATEST revision by default.
 */
export function buildConversationScriptRegistry(
  history: HistoryMessageLike[],
  currentAttachments: AiAttachedFile[] = [],
  activeEditor?: ActiveEditorLike | null
): ConversationScriptRegistry {
  const entries: AiScriptRegistryEntry[] = [];
  const versionCounter = new Map<string, number>();

  const nextVer = (groupKey: string): number => {
    const next = (versionCounter.get(groupKey) || 0) + 1;
    versionCounter.set(groupKey, next);
    return next;
  };

  const registerAttachment = (att: AiAttachedFile) => {
    const groupKey = computeCanonicalGroupKey(att.name, att.content);
    const version = nextVer(groupKey);
    entries.push({
      scriptId: att.id,
      groupKey,
      name: att.name,
      source: 'attachment',
      version,
      isLatest: false,
      language: att.language,
      detectedKind: att.detectedKind,
      detectedObjectName: att.detectedObjectName,
      lineCount: att.lineCount,
      charCount: att.charCount,
      content: att.content,
    });
  };

  const registerArtifact = (art: AiScriptArtifact) => {
    const groupKey = art.groupKey || computeCanonicalGroupKey(art.filename, art.content);
    const prevCount = versionCounter.get(groupKey) || 0;
    const version = Math.max(prevCount + 1, art.version || 1);
    versionCounter.set(groupKey, version);
    const info = detectFirebirdScriptInfo(art.content);
    entries.push({
      scriptId: art.id,
      groupKey,
      name: art.filename,
      source: 'artifact',
      version,
      isLatest: false,
      language: art.language || inferScriptLanguage(art.filename, art.content),
      detectedKind: info.detectedKind,
      detectedObjectName: info.detectedObjectName,
      lineCount: art.lineCount || countLines(art.content),
      charCount: art.charCount || art.content.length,
      content: art.content,
      basedOnScriptId: art.basedOnScriptId,
      summary: art.summary,
    });
  };

  for (const msg of history) {
    if (msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        registerAttachment(att);
      }
    }
    if (msg.artifacts && msg.artifacts.length > 0) {
      for (const art of msg.artifacts) {
        registerArtifact(art);
      }
    }
  }

  for (const att of currentAttachments) {
    registerAttachment(att);
  }

  // Register active editor separately (never overwrites an artifact/attachment group unless requested by ID)
  if (activeEditor && activeEditor.code && activeEditor.code.trim()) {
    const normalized = normalizeLineEndings(activeEditor.code);
    const info = detectFirebirdScriptInfo(normalized);
    const editorName = sanitizeFileName(activeEditor.objectName || activeEditor.title || 'editor_ativo.sql');
    const editorGroupKey = `active_editor_${computeCanonicalGroupKey(editorName, normalized)}`;
    entries.push({
      scriptId: 'active_editor',
      groupKey: editorGroupKey,
      name: activeEditor.title || editorName,
      source: 'active_editor',
      version: 1,
      isLatest: true,
      language: inferScriptLanguage(editorName, normalized),
      detectedKind: activeEditor.objectCategory || info.detectedKind,
      detectedObjectName: activeEditor.objectName || info.detectedObjectName,
      lineCount: countLines(normalized),
      charCount: normalized.length,
      content: normalized,
    });
  }

  // Compute latestByGroup (excluding active_editor from shadowing attachment/artifact groups)
  const latestByGroup = new Map<string, AiScriptRegistryEntry>();
  for (const entry of entries) {
    latestByGroup.set(entry.groupKey, entry);
  }
  for (const entry of entries) {
    entry.isLatest = latestByGroup.get(entry.groupKey)?.scriptId === entry.scriptId;
  }

  const findScript = (idOrName: string): AiScriptRegistryEntry | undefined => {
    const query = String(idOrName || '').trim();
    if (!query) return undefined;
    const upper = query.toUpperCase();

    // 1. Exact scriptId match
    const byId = entries.find((e) => e.scriptId.toUpperCase() === upper);
    if (byId) return byId;

    // 2. Canonical group match -> always return LATEST version of that logical script!
    const queryGroup = computeCanonicalGroupKey(query);
    if (latestByGroup.has(queryGroup)) {
      return latestByGroup.get(queryGroup);
    }

    // 3. Exact filename or object name match (prefer latest entry)
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i];
      if (
        e.name.toUpperCase() === upper ||
        (e.detectedObjectName && e.detectedObjectName.toUpperCase() === upper)
      ) {
        return latestByGroup.get(e.groupKey) || e;
      }
    }

    // 4. Partial substring match (prefer latest entry)
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i];
      if (
        e.name.toUpperCase().includes(upper) ||
        (e.detectedObjectName && e.detectedObjectName.toUpperCase().includes(upper))
      ) {
        return latestByGroup.get(e.groupKey) || e;
      }
    }

    return undefined;
  };

  const getLatestForGroup = (groupKey: string) => latestByGroup.get(groupKey);

  const getLatestModifiedOrAttached = (): AiScriptRegistryEntry | undefined => {
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].source === 'artifact' || entries[i].source === 'attachment') {
        return latestByGroup.get(entries[i].groupKey) || entries[i];
      }
    }
    return entries.find((e) => e.source === 'active_editor');
  };

  const getNextVersion = (groupKey: string): number => {
    return (versionCounter.get(groupKey) || 0) + 1;
  };

  return {
    entries,
    latestByGroup,
    findScript,
    getLatestForGroup,
    getLatestModifiedOrAttached,
    getNextVersion,
  };
}

export interface ScriptSliceResult {
  content: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  totalChars: number;
  truncated: boolean;
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  nextStartLine: number | null;
}

/**
 * Safely slices a script by 1-indexed line range while capping character size so
 * huge scripts are inspectable deterministically without silent loss.
 */
export function readScriptSlice(
  rawContent: string,
  options: { startLine?: number; endLine?: number; maxChars?: number } = {}
): ScriptSliceResult {
  const normalized = normalizeLineEndings(rawContent);
  const allLines = normalized.split('\n');
  const totalLines = allLines.length;
  const totalChars = normalized.length;
  const maxChars = Math.max(1000, options.maxChars ?? DEFAULT_READ_SLICE_MAX_CHARS);

  const startLine = Math.max(1, Math.min(totalLines, Math.floor(options.startLine || 1)));
  const requestedEnd = options.endLine
    ? Math.max(startLine, Math.min(totalLines, Math.floor(options.endLine)))
    : totalLines;

  const selected: string[] = [];
  let charCount = 0;
  let actualEnd = startLine - 1;
  let truncatedByBudget = false;

  for (let lineNum = startLine; lineNum <= requestedEnd; lineNum++) {
    const lineText = allLines[lineNum - 1];
    const addition = lineText.length + (selected.length > 0 ? 1 : 0);
    if (selected.length > 0 && charCount + addition > maxChars) {
      truncatedByBudget = true;
      break;
    }
    selected.push(lineText);
    charCount += addition;
    actualEnd = lineNum;
  }

  const hasMoreBefore = startLine > 1;
  const hasMoreAfter = actualEnd < totalLines;

  return {
    content: selected.join('\n'),
    startLine,
    endLine: Math.max(startLine, actualEnd),
    totalLines,
    totalChars,
    truncated: truncatedByBudget || hasMoreBefore || hasMoreAfter,
    hasMoreBefore,
    hasMoreAfter,
    nextStartLine: hasMoreAfter ? actualEnd + 1 : null,
  };
}

/**
 * Formats an attached file or active editor entry for the LLM prompt.
 * Never silently truncates: when larger than inlineBudgetChars, explicitly informs
 * total lines/chars and provides the exact `read_workspace_script` pagination command.
 */
export function formatScriptForPrompt(
  entry: AiScriptRegistryEntry,
  inlineBudgetChars = DEFAULT_INLINE_SCRIPT_BUDGET
): string {
  const sourceBadge =
    entry.source === 'attachment'
      ? 'ARQUIVO ANEXADO'
      : entry.source === 'active_editor'
        ? 'EDITOR ATIVO'
        : entry.source === 'artifact'
          ? `ARTEFATO GERADO v${entry.version}`
          : 'OBJETO DO BANCO';

  const header = `[${sourceBadge}] id="${entry.scriptId}" · arquivo="${entry.name}" · versão=v${entry.version}${
    entry.isLatest ? ' (VERSÃO MAIS RECENTE)' : ' (versão anterior)'
  } · ${entry.lineCount} linhas · ${entry.charCount} chars${
    entry.detectedKind ? ` · tipo=${entry.detectedKind}` : ''
  }`;

  if (entry.charCount <= inlineBudgetChars) {
    return `${header}\n\`\`\`${entry.language}\n${entry.content}\n\`\`\``;
  }

  // Large script: include clear head + tail preview + explicit instruction to read middle via tool
  const allLines = normalizeLineEndings(entry.content).split('\n');
  const headBudget = Math.floor(inlineBudgetChars * 0.65);
  const tailBudget = Math.floor(inlineBudgetChars * 0.25);

  const headLines: string[] = [];
  let headChars = 0;
  for (let i = 0; i < allLines.length; i++) {
    if (headLines.length > 0 && headChars + allLines[i].length + 1 > headBudget) break;
    headLines.push(allLines[i]);
    headChars += allLines[i].length + 1;
  }

  const tailLines: string[] = [];
  let tailChars = 0;
  for (let i = allLines.length - 1; i >= headLines.length; i--) {
    if (tailLines.length > 0 && tailChars + allLines[i].length + 1 > tailBudget) break;
    tailLines.unshift(allLines[i]);
    tailChars += allLines[i].length + 1;
  }

  const omittedStart = headLines.length + 1;
  const omittedEnd = allLines.length - tailLines.length;

  return [
    header,
    `ATENÇÃO — SCRIPT GRANDE (${entry.lineCount} linhas, ${entry.charCount} caracteres).`,
    `As linhas ${omittedStart} a ${omittedEnd} foram omitidas do prompt inicial para economizar contexto.`,
    `NÃO presuma o conteúdo omitido: use \`read_workspace_script(script_id="${entry.scriptId}", start_line=${omittedStart}, end_line=${Math.min(omittedEnd, omittedStart + 250)})\` para inspecionar o restante antes de concluir ou modificar.`,
    `Início (linhas 1 a ${headLines.length}):`,
    `\`\`\`${entry.language}\n${headLines.join('\n')}\n\`\`\``,
    tailLines.length > 0
      ? `Final (linhas ${omittedEnd + 1} a ${allLines.length}):\n\`\`\`${entry.language}\n${tailLines.join('\n')}\n\`\`\``
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Computes a clean line-by-line diff between original and modified scripts.
 * Uses prefix/suffix trimming + Myers-friendly LCS DP on the changed core.
 */
export function computeScriptDiff(originalText: string, modifiedText: string): AiScriptDiffResult {
  const oldLines = originalText === '' ? [] : normalizeLineEndings(originalText).split('\n');
  const newLines = modifiedText === '' ? [] : normalizeLineEndings(modifiedText).split('\n');

  let prefixLen = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefixLen < minLen && oldLines[prefixLen] === newLines[prefixLen]) {
    prefixLen++;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    oldLines[oldLines.length - 1 - suffixLen] === newLines[newLines.length - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const oldMid = oldLines.slice(prefixLen, oldLines.length - suffixLen);
  const newMid = newLines.slice(prefixLen, newLines.length - suffixLen);

  const result: AiDiffLine[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;

  // Prefix unchanged
  for (let i = 0; i < prefixLen; i++) {
    result.push({
      type: 'unchanged',
      oldLineNumber: i + 1,
      newLineNumber: i + 1,
      text: oldLines[i],
    });
    unchangedCount++;
  }

  // Guard against extreme DP table memory (> ~1.2M cells)
  const MAX_LCS_CELLS = 1_200_000;
  let truncated = false;

  if (oldMid.length === 0 && newMid.length === 0) {
    // identical
  } else if (oldMid.length * newMid.length > MAX_LCS_CELLS) {
    truncated = true;
    for (let i = 0; i < oldMid.length; i++) {
      result.push({
        type: 'removed',
        oldLineNumber: prefixLen + i + 1,
        newLineNumber: null,
        text: oldMid[i],
      });
      removedCount++;
    }
    for (let j = 0; j < newMid.length; j++) {
      result.push({
        type: 'added',
        oldLineNumber: null,
        newLineNumber: prefixLen + j + 1,
        text: newMid[j],
      });
      addedCount++;
    }
  } else {
    const m = oldMid.length;
    const n = newMid.length;
    const dp = new Int32Array((m + 1) * (n + 1));
    const stride = n + 1;

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (oldMid[i] === newMid[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldMid[i] === newMid[j]) {
        result.push({
          type: 'unchanged',
          oldLineNumber: prefixLen + i + 1,
          newLineNumber: prefixLen + j + 1,
          text: oldMid[i],
        });
        unchangedCount++;
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        result.push({
          type: 'removed',
          oldLineNumber: prefixLen + i + 1,
          newLineNumber: null,
          text: oldMid[i],
        });
        removedCount++;
        i++;
      } else {
        result.push({
          type: 'added',
          oldLineNumber: null,
          newLineNumber: prefixLen + j + 1,
          text: newMid[j],
        });
        addedCount++;
        j++;
      }
    }
    while (i < m) {
      result.push({
        type: 'removed',
        oldLineNumber: prefixLen + i + 1,
        newLineNumber: null,
        text: oldMid[i],
      });
      removedCount++;
      i++;
    }
    while (j < n) {
      result.push({
        type: 'added',
        oldLineNumber: null,
        newLineNumber: prefixLen + j + 1,
        text: newMid[j],
      });
      addedCount++;
      j++;
    }
  }

  // Suffix unchanged
  const oldSuffixStart = oldLines.length - suffixLen;
  const newSuffixStart = newLines.length - suffixLen;
  for (let s = 0; s < suffixLen; s++) {
    result.push({
      type: 'unchanged',
      oldLineNumber: oldSuffixStart + s + 1,
      newLineNumber: newSuffixStart + s + 1,
      text: oldLines[oldSuffixStart + s],
    });
    unchangedCount++;
  }

  return {
    lines: result,
    addedCount,
    removedCount,
    unchangedCount,
    hasChanges: addedCount > 0 || removedCount > 0,
    truncated,
  };
}

/**
 * Fallback extractor: if the user requested script creation/modification and the model
 * returned a full SQL/PSQL code block in markdown instead of calling `deliver_script_artifact`,
 * promotes the largest complete code block into an AiScriptArtifact so the user ALWAYS gets
 * Copy / Save / Open in Editor / Diff controls.
 */
export function extractFallbackArtifactFromMarkdown(
  markdown: string,
  userPrompt: string,
  registry: ConversationScriptRegistry
): AiScriptArtifact | null {
  if (!markdown) return null;

  const isScriptIntent =
    /\b(modifiq|alter|ajust|corrig|refator|reescrev|adicione|inclua|crie|gere|otimiz|atualiz|devolva|retorne|script|procedure|trigger|view|arquivo|bloco)\b/i.test(
      userPrompt
    );
  if (!isScriptIntent) return null;

  const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let bestBlock: { lang: string; body: string } | null = null;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(markdown)) !== null) {
    const lang = (match[1] || 'sql').toLowerCase();
    const body = normalizeLineEndings(match[2]).trim();
    if (!body) continue;
    const isSqlLike = !lang || ['sql', 'psql', 'firebird', 'ddl', 'plsql'].includes(lang);
    if (!isSqlLike) continue;
    if (countLines(body) < 4 && body.length < 140) continue;
    if (!bestBlock || body.length > bestBlock.body.length) {
      bestBlock = { lang: lang === 'psql' ? 'psql' : 'sql', body };
    }
  }

  if (!bestBlock) return null;

  const latestBase = registry.getLatestModifiedOrAttached();
  const isModification = Boolean(latestBase);
  const groupKey = latestBase
    ? latestBase.groupKey
    : computeCanonicalGroupKey('script.sql', bestBlock.body);
  const version = latestBase ? registry.getNextVersion(groupKey) : 1;
  const filename = deriveModifiedFilename(
    latestBase?.name,
    version,
    isModification ? 'modified' : 'created',
    bestBlock.body
  );

  return {
    id: genScriptId('art'),
    filename,
    language: bestBlock.lang,
    kind: isModification ? 'modified' : 'created',
    version,
    groupKey,
    content: bestBlock.body,
    lineCount: countLines(bestBlock.body),
    charCount: bestBlock.body.length,
    summary: isModification
      ? `Script modificado com base em ${latestBase?.name}`
      : 'Script SQL gerado pelo assistente',
    basedOnScriptId: latestBase?.scriptId,
    basedOnName: latestBase?.name,
    basedOnVersion: latestBase?.version,
    originalContent: latestBase?.content,
    createdAt: new Date().toISOString(),
  };
}
