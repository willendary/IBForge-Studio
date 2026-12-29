import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConversationScriptRegistry,
  computeCanonicalGroupKey,
  computeScriptDiff,
  deriveModifiedFilename,
  extractFallbackArtifactFromMarkdown,
  formatScriptForPrompt,
  MAX_ATTACHMENT_SIZE_BYTES,
  readScriptSlice,
  sanitizeFileName,
  validateAndBuildAttachment,
  validateAttachmentBatch,
} from './aiScripts';

describe('AI Scripts Engine — Attachments, Versioning, Large Scripts & Diff', () => {
  it('sanitizes local Windows and POSIX paths to basename only', () => {
    assert.equal(sanitizeFileName('C:\\Users\\admin\\Projetos\\OBTERTOTAISRECIBO.sql'), 'OBTERTOTAISRECIBO.sql');
    assert.equal(sanitizeFileName('/home/dev/firebird/triggers/RECIBOS_AU0.trg'), 'RECIBOS_AU0.trg');
    assert.equal(sanitizeFileName('  relatorio.psql\r\n'), 'relatorio.psql');
  });

  it('validates supported scripts and rejects unsupported extensions, binary content, empty, and oversized files', () => {
    const valid = validateAndBuildAttachment({
      name: 'C:\\tmp\\OBTERTOTAISRECIBO.sql',
      content: 'CREATE OR ALTER PROCEDURE OBTERTOTAISRECIBO\nAS\nBEGIN\n  SUSPEND;\nEND',
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.file.name, 'OBTERTOTAISRECIBO.sql');
      assert.equal(valid.file.detectedKind, 'PROCEDURE');
      assert.equal(valid.file.detectedObjectName, 'OBTERTOTAISRECIBO');
      assert.equal(valid.file.lineCount, 5);
    }

    const badExt = validateAndBuildAttachment({
      name: 'banco.fdb',
      content: 'some content',
    });
    assert.equal(badExt.ok, false);

    const binaryFile = validateAndBuildAttachment({
      name: 'corrompido.sql',
      content: 'SELECT 1\u0000\u0001\u0002FROM RDB$DATABASE',
    });
    assert.equal(binaryFile.ok, false);

    const emptyFile = validateAndBuildAttachment({
      name: 'vazio.sql',
      content: '   \n  ',
    });
    assert.equal(emptyFile.ok, false);

    const hugeFile = validateAndBuildAttachment({
      name: 'gigante.sql',
      content: 'SELECT 1;\n'.repeat(60000),
      sizeBytes: MAX_ATTACHMENT_SIZE_BYTES + 10,
    });
    assert.equal(hugeFile.ok, false);
  });

  it('enforces attachment batch limits cleanly', () => {
    const batch = validateAttachmentBatch([], [
      { name: 'a.sql', content: 'SELECT 1 FROM RDB$DATABASE;' },
      { name: 'b.exe', content: 'MZ' },
      { name: 'c.psql', content: 'EXECUTE BLOCK AS BEGIN END' },
    ]);
    assert.equal(batch.accepted.length, 2);
    assert.equal(batch.errors.length, 1);
  });

  it('derives coherent modified filenames without overwriting the original filename', () => {
    assert.equal(
      deriveModifiedFilename('OBTERTOTAISRECIBO.sql', 2, 'modified'),
      'OBTERTOTAISRECIBO_modificado.sql'
    );
    assert.equal(
      deriveModifiedFilename('OBTERTOTAISRECIBO_modificado.sql', 3, 'modified'),
      'OBTERTOTAISRECIBO_v3.sql'
    );
    assert.equal(
      deriveModifiedFilename(undefined, 1, 'created', 'CREATE OR ALTER PROCEDURE SP_NOVO AS BEGIN END'),
      'SP_NOVO.sql'
    );
    assert.equal(
      computeCanonicalGroupKey('OBTERTOTAISRECIBO.sql'),
      computeCanonicalGroupKey('OBTERTOTAISRECIBO_modificado.sql')
    );
    assert.equal(
      computeCanonicalGroupKey('OBTERTOTAISRECIBO.sql'),
      computeCanonicalGroupKey('OBTERTOTAISRECIBO_v3.sql')
    );
  });

  it('tracks multi-turn script versions and always resolves follow-ups to the latest revision', () => {
    const v1Res = validateAndBuildAttachment({
      id: 'att_v1',
      name: 'OBTERTOTAISRECIBO.sql',
      content: 'CREATE OR ALTER PROCEDURE OBTERTOTAISRECIBO\nAS\nBEGIN\n  /* v1 */\nEND',
    });
    assert.equal(v1Res.ok, true);
    if (!v1Res.ok) return;

    const registry = buildConversationScriptRegistry([
      { attachments: [v1Res.file] },
      {
        artifacts: [
          {
            id: 'art_v2',
            filename: 'OBTERTOTAISRECIBO_modificado.sql',
            language: 'psql',
            kind: 'modified',
            version: 2,
            groupKey: 'obtertotaisrecibo',
            content: 'CREATE OR ALTER PROCEDURE OBTERTOTAISRECIBO\nAS\nBEGIN\n  /* v2 */\nEND',
            lineCount: 5,
            charCount: 70,
            basedOnScriptId: 'att_v1',
            basedOnName: 'OBTERTOTAISRECIBO.sql',
            basedOnVersion: 1,
            originalContent: v1Res.file.content,
            createdAt: new Date().toISOString(),
          },
        ],
      },
    ]);

    const resolvedByOriginalName = registry.findScript('OBTERTOTAISRECIBO.sql');
    assert.equal(resolvedByOriginalName?.scriptId, 'art_v2');
    assert.equal(resolvedByOriginalName?.version, 2);
    assert.equal(resolvedByOriginalName?.isLatest, true);

    const resolvedV1Explicit = registry.findScript('att_v1');
    assert.equal(resolvedV1Explicit?.scriptId, 'att_v1');
    assert.equal(resolvedV1Explicit?.isLatest, false);

    assert.equal(registry.getNextVersion('obtertotaisrecibo'), 3);
  });

  it('slices large scripts deterministically and warns explicitly instead of silently truncating', () => {
    const lines = Array.from({ length: 400 }, (_, i) => `-- Linha ${i + 1}: SELECT ${i + 1} FROM RDB$DATABASE;`);
    const bigScript = lines.join('\n');

    const slice1 = readScriptSlice(bigScript, { startLine: 1, endLine: 100 });
    assert.equal(slice1.startLine, 1);
    assert.equal(slice1.endLine, 100);
    assert.equal(slice1.totalLines, 400);
    assert.equal(slice1.hasMoreAfter, true);
    assert.equal(slice1.nextStartLine, 101);

    const sliceMid = readScriptSlice(bigScript, { startLine: 150, endLine: 180 });
    assert.equal(sliceMid.startLine, 150);
    assert.equal(sliceMid.endLine, 180);
    assert.match(sliceMid.content, /-- Linha 150:/);
    assert.match(sliceMid.content, /-- Linha 180:/);

    const promptPreview = formatScriptForPrompt(
      {
        scriptId: 'att_big',
        groupKey: 'big_proc',
        name: 'BIG_PROC.sql',
        source: 'attachment',
        version: 1,
        isLatest: true,
        language: 'sql',
        lineCount: 400,
        charCount: bigScript.length,
        content: bigScript,
      },
      3000
    );
    assert.match(promptPreview, /SCRIPT GRANDE/);
    assert.match(promptPreview, /read_workspace_script\(script_id="att_big"/);
  });

  it('computes accurate line-by-line diffs between original and modified scripts', () => {
    const original = [
      'CREATE OR ALTER PROCEDURE SP_EXEMPLO',
      'AS',
      'BEGIN',
      '  TOTAL = VALOR1 + VALOR2;',
      '  SUSPEND;',
      'END',
    ].join('\n');

    const modified = [
      'CREATE OR ALTER PROCEDURE SP_EXEMPLO',
      'AS',
      'BEGIN',
      '  TOTAL = COALESCE(VALOR1, 0) + COALESCE(VALOR2, 0);',
      '  IF (TOTAL < 0) THEN TOTAL = 0;',
      '  SUSPEND;',
      'END',
    ].join('\n');

    const diff = computeScriptDiff(original, modified);
    assert.equal(diff.hasChanges, true);
    assert.equal(diff.removedCount, 1);
    assert.equal(diff.addedCount, 2);
    assert.equal(diff.unchangedCount, 5);
    assert.ok(diff.lines.some((l) => l.type === 'removed' && l.text.includes('VALOR1 + VALOR2')));
    assert.ok(diff.lines.some((l) => l.type === 'added' && l.text.includes('COALESCE(VALOR1, 0)')));
    assert.ok(diff.lines.some((l) => l.type === 'added' && l.text.includes('IF (TOTAL < 0)')));

    const identical = computeScriptDiff(original, original);
    assert.equal(identical.hasChanges, false);
    assert.equal(identical.addedCount, 0);
    assert.equal(identical.removedCount, 0);
  });

  it('promotes complete SQL markdown blocks into fallback artifacts when model omits deliver_script_artifact', () => {
    const v1 = validateAndBuildAttachment({
      id: 'att_1',
      name: 'SP_EX.sql',
      content: 'CREATE OR ALTER PROCEDURE SP_EX\nAS\nBEGIN\n  EXIT;\nEND',
    });
    assert.equal(v1.ok, true);
    if (!v1.ok) return;

    const registry = buildConversationScriptRegistry([], [v1.file]);
    const markdown = [
      'Ajustei a procedure conforme solicitado:',
      '```sql',
      'CREATE OR ALTER PROCEDURE SP_EX',
      'AS',
      'BEGIN',
      '  /* Ajuste aplicado */',
      '  SUSPEND;',
      'END',
      '```',
    ].join('\n');

    const artifact = extractFallbackArtifactFromMarkdown(
      markdown,
      'Modifique a procedure SP_EX adicionando SUSPEND',
      registry
    );
    assert.ok(artifact);
    assert.equal(artifact.kind, 'modified');
    assert.equal(artifact.filename, 'SP_EX_modificado.sql');
    assert.equal(artifact.originalContent, v1.file.content);
  });
});
