/**
 * Independent, deterministic 3-tier SQL safety classifier, exact-SQL approval
 * fingerprinting, and audit log storage for AI database actions.
 *
 * SECURITY PRINCIPLE: Never rely on the LLM's self-reported risk level.
 * Every SQL statement proposed or executed via AI tools MUST pass through
 * `classifySqlOperation()` and `verifyApprovedSqlExecution()`.
 */

export type SqlSafetyCategory =
  | 'CATEGORY_1_READ'
  | 'CATEGORY_2_MUTATE'
  | 'CATEGORY_3_DESTRUCTIVE';

export interface SqlSafetyClassification {
  category: SqlSafetyCategory;
  operationType: string;
  targetObject: string | null;
  requiresConfirmation: boolean;
  requiresTypedObjectName: boolean;
  isMultiStatement: boolean;
  statementCount: number;
  reasons: string[];
  impacts: string[];
  sqlFingerprint: string;
}

export type AiAuditStatus =
  | 'AUTO_EXECUTED'
  | 'APPROVED_EXECUTED'
  | 'CANCELLED'
  | 'BLOCKED'
  | 'FAILED';

export interface AiAuditEntry {
  id: string;
  timestamp: string;
  databaseId: string;
  databaseAlias: string;
  environment?: string;
  category: SqlSafetyCategory;
  operationType: string;
  targetObject: string | null;
  sql: string;
  sqlFingerprint: string;
  status: AiAuditStatus;
  summary?: string;
  rowCount?: number;
  durationMs?: number;
  error?: string;
}

export const AI_AUDIT_STORAGE_KEY = 'ibforge_ai_audit_log_v1';
const MAX_AUDIT_ENTRIES = 300;

/**
 * Deterministic 64-bit FNV-1a hex fingerprint (works identically in browser & Node
 * without requiring async SubtleCrypto) bound to the exact SQL text.
 */
export function computeSqlFingerprint(sql: string): string {
  const normalized = String(sql || '').trim();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + ((i & 0xff) << 3);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `sql_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}_${normalized.length}`;
}

/**
 * Strips SQL comments (`-- ...` and `/* ... *\/`) while preserving string literals
 * and quoted identifiers so keyword matching cannot be fooled by comments or text values.
 */
export function stripCommentsAndMaskStrings(sql: string): string {
  let out = '';
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];
    const next = i + 1 < len ? sql[i + 1] : '';

    // Single-line comment
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < len && sql[i] !== '\n') i++;
      out += ' ';
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }

    // Single-quoted string literal -> mask inner contents so keywords inside strings don't false-trigger
    if (ch === "'") {
      i++;
      while (i < len) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      out += "''";
      continue;
    }

    // Double-quoted identifier -> preserve identifier text
    if (ch === '"') {
      let ident = '"';
      i++;
      while (i < len) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            ident += '""';
            i += 2;
            continue;
          }
          ident += '"';
          i++;
          break;
        }
        ident += sql[i];
        i++;
      }
      out += ident;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

/**
 * Splits a Firebird SQL script into individual statements, honoring `SET TERM`
 * changes, comments, and single/double quotes.
 */
export function splitFirebirdStatements(sql: string): string[] {
  const statements: string[] = [];
  let term = ';';
  let current = '';
  let i = 0;
  const len = sql.length;

  const pushCurrent = () => {
    const trimmed = current.trim();
    if (trimmed) {
      // Ignore standalone SET TERM directives as executable statements
      if (!/^SET\s+TERM\b/i.test(trimmed)) {
        statements.push(trimmed);
      }
    }
    current = '';
  };

  while (i < len) {
    // Check SET TERM directive at statement boundary
    if (current.trim() === '') {
      const rest = sql.slice(i);
      const setTermMatch = rest.match(/^SET\s+TERM\s+(\S+)\s+(\S+)/i);
      if (setTermMatch) {
        term = setTermMatch[1];
        i += setTermMatch[0].length;
        continue;
      }
    }

    const ch = sql[i];
    const next = i + 1 < len ? sql[i + 1] : '';

    // Comments
    if (ch === '-' && next === '-') {
      current += '--';
      i += 2;
      while (i < len && sql[i] !== '\n') {
        current += sql[i];
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      current += '/*';
      i += 2;
      while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) {
        current += sql[i];
        i++;
      }
      if (i < len) {
        current += '*/';
        i += 2;
      }
      continue;
    }

    // String literal
    if (ch === "'") {
      current += ch;
      i++;
      while (i < len) {
        current += sql[i];
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            current += sql[i + 1];
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Quoted identifier
    if (ch === '"') {
      current += ch;
      i++;
      while (i < len) {
        current += sql[i];
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            current += sql[i + 1];
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Check active terminator
    if (term && sql.slice(i, i + term.length) === term) {
      pushCurrent();
      i += term.length;
      continue;
    }

    current += ch;
    i++;
  }

  pushCurrent();
  return statements;
}

function unquoteIdentifier(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  return trimmed.toUpperCase();
}

function hasEffectiveWhereClause(cleanedStmt: string): boolean {
  // Remove parenthesized subqueries at top level to find the statement's own WHERE
  let depth = 0;
  let topLevel = '';
  for (let i = 0; i < cleanedStmt.length; i++) {
    const ch = cleanedStmt[i];
    if (ch === '(') {
      depth++;
      topLevel += ' ';
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
      topLevel += ' ';
    } else if (depth === 0) {
      topLevel += ch;
    } else {
      topLevel += ' ';
    }
  }

  const whereMatch = topLevel.match(/\bWHERE\b([\s\S]*)$/i);
  if (!whereMatch) return false;
  const predicate = whereMatch[1]
    .replace(/\b(?:RETURNING|PLAN|ORDER\s+BY|ROWS|LIMIT)\b[\s\S]*$/i, '')
    .trim();
  if (!predicate) return false;

  // Detect tautologies like WHERE 1 = 1, WHERE TRUE, WHERE 0 = 0
  const compact = predicate.replace(/\s+/g, ' ').replace(/^\(+|\)+$/g, '').trim().toUpperCase();
  if (/^1\s*=\s*1$/.test(compact) || /^0\s*=\s*0$/.test(compact) || compact === 'TRUE') {
    return false;
  }
  return true;
}

/**
 * Unwraps leading Firebird CTE `WITH [RECURSIVE] ...` to identify the actual
 * terminal DML/query verb (SELECT vs INSERT vs UPDATE vs DELETE vs MERGE).
 */
function unwrapLeadingCte(cleanedStmt: string): string {
  const trimmed = cleanedStmt.trim();
  if (!/^WITH\b/i.test(trimmed)) return trimmed;

  // Walk tokens skipping parenthesized CTE bodies until top-level SELECT/INSERT/UPDATE/DELETE/MERGE
  let i = 4;
  let depth = 0;
  const len = trimmed.length;
  while (i < len) {
    const ch = trimmed[i];
    if (ch === '(') {
      depth++;
      i++;
      continue;
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    if (depth === 0) {
      const slice = trimmed.slice(i);
      const m = slice.match(/^\b(SELECT|INSERT|UPDATE|DELETE|MERGE)\b/i);
      if (m) {
        return slice.trim();
      }
    }
    i++;
  }
  return trimmed;
}

interface SingleStmtClass {
  category: SqlSafetyCategory;
  operationType: string;
  targetObject: string | null;
  reason: string;
  impact: string;
}

function classifySingleStatement(rawStmt: string): SingleStmtClass {
  const cleaned = stripCommentsAndMaskStrings(rawStmt).replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return {
      category: 'CATEGORY_1_READ',
      operationType: 'EMPTY',
      targetObject: null,
      reason: 'Comando vazio.',
      impact: 'Nenhum impacto.',
    };
  }

  const effective = unwrapLeadingCte(cleaned);
  const identPat = `(?:"(?:[^"]|"")+"|[A-Za-z_$][A-Za-z0-9_$.]*)`;

  // --- CATEGORY 3: DESTRUCTIVE OPERATIONS ---

  // DROP DATABASE
  if (/^DROP\s+DATABASE\b/i.test(effective)) {
    return {
      category: 'CATEGORY_3_DESTRUCTIVE',
      operationType: 'DROP DATABASE',
      targetObject: 'DATABASE',
      reason: 'Exclusão permanente do banco de dados inteiro.',
      impact: 'DESTRUIÇÃO IRREVERSÍVEL de todo o banco de dados e seus arquivos.',
    };
  }

  // DROP <OBJECT_TYPE> <NAME>
  const dropObjMatch = effective.match(
    new RegExp(
      `^DROP\\s+(TABLE|VIEW|PROCEDURE|TRIGGER|DOMAIN|INDEX|SEQUENCE|GENERATOR|PACKAGE(?:\\s+BODY)?|FUNCTION|EXTERNAL\\s+FUNCTION|EXCEPTION|ROLE|USER|SHADOW|FILTER)\\s+(?:IF\\s+EXISTS\\s+)?(${identPat})`,
      'i'
    )
  );
  if (dropObjMatch) {
    const kind = dropObjMatch[1].toUpperCase().replace(/\s+/g, ' ');
    const target = unquoteIdentifier(dropObjMatch[2]);
    return {
      category: 'CATEGORY_3_DESTRUCTIVE',
      operationType: `DROP ${kind}`,
      targetObject: target,
      reason: `Exclusão permanente do objeto ${kind} "${target}".`,
      impact: `Remove permanentemente ${kind} ${target}${kind === 'TABLE' ? ' e todos os seus registros' : ''}.`,
    };
  }

  // TRUNCATE
  const truncMatch = effective.match(new RegExp(`^TRUNCATE\\s+(?:TABLE\\s+)?(${identPat})`, 'i'));
  if (truncMatch) {
    const target = unquoteIdentifier(truncMatch[1]);
    return {
      category: 'CATEGORY_3_DESTRUCTIVE',
      operationType: 'TRUNCATE TABLE',
      targetObject: target,
      reason: `Limpeza total de registros da tabela "${target}".`,
      impact: `Remove TODOS os dados da tabela ${target} de forma irreversível.`,
    };
  }

  // DELETE without WHERE (or tautological WHERE)
  const deleteMatch = effective.match(new RegExp(`^DELETE\\s+FROM\\s+(${identPat})`, 'i'));
  if (deleteMatch) {
    const target = unquoteIdentifier(deleteMatch[1]);
    if (!hasEffectiveWhereClause(effective)) {
      return {
        category: 'CATEGORY_3_DESTRUCTIVE',
        operationType: 'DELETE SEM WHERE',
        targetObject: target,
        reason: `Exclusão em massa de TODOS os registros da tabela "${target}" sem cláusula WHERE restritiva.`,
        impact: `Todos os registros da tabela ${target} serão apagados.`,
      };
    }
    return {
      category: 'CATEGORY_2_MUTATE',
      operationType: 'DELETE',
      targetObject: target,
      reason: `Exclusão condicional de registros na tabela "${target}".`,
      impact: `Remove registros de ${target} que atendem ao filtro WHERE.`,
    };
  }

  // UPDATE OR INSERT (Category 2)
  const upsertMatch = effective.match(new RegExp(`^UPDATE\\s+OR\\s+INSERT\\s+INTO\\s+(${identPat})`, 'i'));
  if (upsertMatch) {
    const target = unquoteIdentifier(upsertMatch[1]);
    return {
      category: 'CATEGORY_2_MUTATE',
      operationType: 'UPDATE OR INSERT',
      targetObject: target,
      reason: `Inserção ou atualização condicional na tabela "${target}".`,
      impact: `Altera ou cria registros na tabela ${target}.`,
    };
  }

  // UPDATE without WHERE (Category 3) vs UPDATE with WHERE (Category 2)
  const updateMatch = effective.match(new RegExp(`^UPDATE\\s+(${identPat})\\b`, 'i'));
  if (updateMatch) {
    const target = unquoteIdentifier(updateMatch[1]);
    if (!hasEffectiveWhereClause(effective)) {
      return {
        category: 'CATEGORY_3_DESTRUCTIVE',
        operationType: 'UPDATE SEM WHERE',
        targetObject: target,
        reason: `Atualização em massa de TODOS os registros da tabela "${target}" sem cláusula WHERE restritiva.`,
        impact: `Todos os registros da tabela ${target} serão sobrescritos.`,
      };
    }
    return {
      category: 'CATEGORY_2_MUTATE',
      operationType: 'UPDATE',
      targetObject: target,
      reason: `Atualização de registros na tabela "${target}".`,
      impact: `Modifica valores na tabela ${target} para os registros filtrados pelo WHERE.`,
    };
  }

  // ALTER TABLE ... DROP <column/constraint> -> Destructive structural loss
  const alterDropMatch = effective.match(
    new RegExp(`^ALTER\\s+TABLE\\s+(${identPat})\\s+[\\s\\S]*?\\bDROP\\b`, 'i')
  );
  if (alterDropMatch) {
    const target = unquoteIdentifier(alterDropMatch[1]);
    return {
      category: 'CATEGORY_3_DESTRUCTIVE',
      operationType: 'ALTER TABLE DROP',
      targetObject: target,
      reason: `Remoção destrutiva de coluna ou constraint na tabela "${target}".`,
      impact: `Pode causar perda permanente de dados ou quebra de dependências na tabela ${target}.`,
    };
  }

  // --- CATEGORY 2: MUTATING DATA / STRUCTURE / EXECUTION ---

  const insertMatch = effective.match(new RegExp(`^INSERT\\s+INTO\\s+(${identPat})`, 'i'));
  if (insertMatch) {
    const target = unquoteIdentifier(insertMatch[1]);
    return {
      category: 'CATEGORY_2_MUTATE',
      operationType: 'INSERT',
      targetObject: target,
      reason: `Inserção de novos registros na tabela "${target}".`,
      impact: `Adiciona dados à tabela ${target} e dispara triggers de INSERT.`,
    };
  }

  const mergeMatch = effective.match(new RegExp(`^MERGE\\s+INTO\\s+(${identPat})`, 'i'));
  if (mergeMatch) {
    const target = unquoteIdentifier(mergeMatch[1]);
    return {
      category: 'CATEGORY_2_MUTATE',
      operationType: 'MERGE',
      targetObject: target,
      reason: `Operação MERGE (inserção/atualização/exclusão) na tabela "${target}".`,
      impact: `Modifica registros existentes ou insere novos registros em ${target}.`,
    };
  }

  const ddlMatch = effective.match(
    new RegExp(
      `^(CREATE\\s+OR\\s+ALTER|RECREATE|CREATE|ALTER|REPLACE)\\s+(?:GLOBAL\\s+TEMPORARY\\s+|UNIQUE\\s+|ASC(?:ENDING)?\\s+|DESC(?:ENDING)?\\s+)*(TABLE|VIEW|PROCEDURE|TRIGGER|DOMAIN|INDEX|SEQUENCE|GENERATOR|PACKAGE(?:\\s+BODY)?|FUNCTION|EXCEPTION|ROLE|USER|DATABASE)\\s+(${identPat})`,
      'i'
    )
  );
  if (ddlMatch) {
    const verb = ddlMatch[1].toUpperCase().replace(/\s+/g, ' ');
    const kind = ddlMatch[2].toUpperCase().replace(/\s+/g, ' ');
    const target = unquoteIdentifier(ddlMatch[3]);
    const isRecreateTable = verb === 'RECREATE' && kind === 'TABLE';
    if (isRecreateTable) {
      return {
        category: 'CATEGORY_3_DESTRUCTIVE',
        operationType: 'RECREATE TABLE',
        targetObject: target,
        reason: `RECREATE TABLE apaga a tabela existente "${target}" e todos os seus dados antes de recriá-la.`,
        impact: `Perda total dos dados atuais da tabela ${target}.`,
      };
    }
    return {
      category: 'CATEGORY_2_MUTATE',
      operationType: `${verb} ${kind}`,
      targetObject: target,
      reason: `Alteração estrutural (${verb} ${kind}) no objeto "${target}".`,
      impact: `Modifica metadados do banco para ${kind} ${target}.`,
    };
  }

  if (/^(?:EXECUTE\s+PROCEDURE|EXECUTE\s+BLOCK|EXECUTE\s+STATEMENT)\b/i.test(effective)) {
    const procMatch = effective.match(new RegExp(`^EXECUTE\\s+PROCEDURE\\s+(${identPat})`, 'i'));
    const target = procMatch ? unquoteIdentifier(procMatch[1]) : null;
    return {
      category: 'CATEGORY_2_MUTATE',
      operationType: target ? 'EXECUTE PROCEDURE' : 'EXECUTE BLOCK',
      targetObject: target,
      reason: target
        ? `Execução da stored procedure "${target}" (pode alterar dados).`
        : 'Execução de bloco PSQL anônimo (pode alterar dados).',
      impact: 'Pode inserir, alterar ou remover registros e acionar triggers no banco.',
    };
  }

  if (/^(?:GRANT|REVOKE)\b/i.test(effective)) {
    return {
      category: 'CATEGORY_2_MUTATE',
      operationType: effective.split(/\s+/)[0].toUpperCase(),
      targetObject: null,
      reason: 'Alteração de permissões/privilégios de segurança no banco.',
      impact: 'Modifica o controle de acesso de usuários ou roles.',
    };
  }

  if (/^(?:SET\s+GENERATOR|SET\s+STATISTICS|COMMENT\s+ON)\b/i.test(effective)) {
    return {
      category: 'CATEGORY_2_MUTATE',
      operationType: effective.split(/\s+/).slice(0, 2).join(' ').toUpperCase(),
      targetObject: null,
      reason: 'Alteração de metadados, sequência ou estatísticas do banco.',
      impact: 'Atualiza estado interno de generator, comentários ou seletividade de índices.',
    };
  }

  // --- CATEGORY 1: PURE READ-ONLY QUERIES ---
  if (/^(?:SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i.test(effective)) {
    return {
      category: 'CATEGORY_1_READ',
      operationType: effective.split(/\s+/)[0].toUpperCase(),
      targetObject: null,
      reason: 'Consulta somente leitura (não altera estrutura nem dados).',
      impact: 'Somente leitura — sem modificações no banco de dados.',
    };
  }

  // Fail-closed: unknown SQL commands MUST require explicit confirmation (Category 2)
  return {
    category: 'CATEGORY_2_MUTATE',
    operationType: effective.split(/\s+/)[0].toUpperCase() || 'UNKNOWN',
    targetObject: null,
    reason: 'Comando SQL não reconhecido como leitura segura — confirmação obrigatória.',
    impact: 'Pode produzir efeitos colaterais no banco de dados.',
  };
}

const CATEGORY_RANK: Record<SqlSafetyCategory, number> = {
  CATEGORY_1_READ: 1,
  CATEGORY_2_MUTATE: 2,
  CATEGORY_3_DESTRUCTIVE: 3,
};

/**
 * Classifies an entire SQL string or multi-statement script independently of
 * any LLM claim. Always uses the highest-severity category found across all
 * statements and fails closed on unrecognized statements.
 */
export function classifySqlOperation(sql: string, fallbackDbAlias?: string): SqlSafetyClassification {
  const fingerprint = computeSqlFingerprint(sql);
  const statements = splitFirebirdStatements(sql);

  if (statements.length === 0) {
    return {
      category: 'CATEGORY_2_MUTATE',
      operationType: 'EMPTY',
      targetObject: null,
      requiresConfirmation: true,
      requiresTypedObjectName: false,
      isMultiStatement: false,
      statementCount: 0,
      reasons: ['Comando SQL vazio ou inválido.'],
      impacts: ['Nenhuma instrução executável identificada.'],
      sqlFingerprint: fingerprint,
    };
  }

  const results = statements.map(classifySingleStatement);
  let highest = results[0];
  for (const res of results) {
    if (CATEGORY_RANK[res.category] > CATEGORY_RANK[highest.category]) {
      highest = res;
    }
  }

  const isMultiStatement = statements.length > 1;
  const reasons = Array.from(new Set(results.map((r) => r.reason)));
  const impacts = Array.from(new Set(results.map((r) => r.impact)));

  let finalCategory = highest.category;
  if (isMultiStatement) {
    reasons.push(`Script contém ${statements.length} instruções SQL em sequência.`);
    if (finalCategory === 'CATEGORY_1_READ') {
      // Multi-statement scripts are never silently auto-executed to prevent smuggling
      finalCategory = 'CATEGORY_2_MUTATE';
      impacts.push('Múltiplas instruções no mesmo bloco exigem revisão antes da execução.');
    }
  }

  let targetObject = highest.targetObject;
  if (finalCategory === 'CATEGORY_3_DESTRUCTIVE' && (!targetObject || targetObject === 'DATABASE')) {
    targetObject = fallbackDbAlias ? fallbackDbAlias.toUpperCase() : targetObject || 'CONFIRMAR';
  }

  return {
    category: finalCategory,
    operationType: isMultiStatement && finalCategory !== 'CATEGORY_3_DESTRUCTIVE'
      ? `SCRIPT (${statements.length} comandos · ${highest.operationType})`
      : highest.operationType,
    targetObject,
    requiresConfirmation: finalCategory !== 'CATEGORY_1_READ',
    requiresTypedObjectName: finalCategory === 'CATEGORY_3_DESTRUCTIVE',
    isMultiStatement,
    statementCount: statements.length,
    reasons,
    impacts,
    sqlFingerprint: fingerprint,
  };
}

export interface ApprovalVerificationInput {
  sqlToExecute: string;
  approvedFingerprint: string;
  classification: SqlSafetyClassification;
  typedConfirmation?: string;
}

export interface ApprovalVerificationResult {
  ok: boolean;
  error?: string;
}

/**
 * Verifies right before execution that:
 * 1. The SQL has not been altered since the user saw and approved it.
 * 2. For Category 3 destructive operations, the user typed the exact affected
 *    object name (case-insensitive trimmed comparison).
 */
export function verifyApprovedSqlExecution(
  input: ApprovalVerificationInput
): ApprovalVerificationResult {
  const actualFingerprint = computeSqlFingerprint(input.sqlToExecute);
  if (actualFingerprint !== input.approvedFingerprint) {
    return {
      ok: false,
      error:
        'O SQL foi alterado após a aprovação. Por segurança, a execução foi bloqueada — revise e aprove novamente o comando exato.',
    };
  }

  // Re-run independent classification on the exact SQL about to execute
  const freshClass = classifySqlOperation(input.sqlToExecute);
  if (freshClass.category === 'CATEGORY_3_DESTRUCTIVE') {
    const expected = (input.classification.targetObject || freshClass.targetObject || 'CONFIRMAR')
      .trim()
      .toUpperCase();
    const typed = String(input.typedConfirmation || '').trim().toUpperCase();
    if (!typed || typed !== expected) {
      return {
        ok: false,
        error: `Operação destrutiva bloqueada: digite exatamente "${expected}" para confirmar.`,
      };
    }
  }

  return { ok: true };
}

export function loadAiAuditLog(): AiAuditEntry[] {
  try {
    const raw = localStorage.getItem(AI_AUDIT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendAiAuditEntry(entry: AiAuditEntry): AiAuditEntry[] {
  const current = loadAiAuditLog();
  const next = [entry, ...current].slice(0, MAX_AUDIT_ENTRIES);
  try {
    localStorage.setItem(AI_AUDIT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function clearAiAuditLog(): void {
  try {
    localStorage.removeItem(AI_AUDIT_STORAGE_KEY);
  } catch {
    // ignore
  }
}
