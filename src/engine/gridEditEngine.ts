import { FirebirdDatabase, QueryResult, RowRecord, SqlValue, TableDef } from './types';
import { quoteSqlIdentifier } from './databaseProfile';

export type EditableKeyMode = 'PRIMARY_KEY' | 'UNIQUE_KEY' | 'ALL_COLUMNS';

export interface EditableGridTarget {
  tableName: string;
  tableDef: TableDef;
  keyMode: EditableKeyMode;
  keyColumns: string[];
  editableColumns: Set<string>;
  computedColumns: Set<string>;
  columnTypes: Record<string, string>;
}

export interface GridDmlStatement {
  kind: 'UPDATE' | 'INSERT' | 'DELETE';
  sql: string;
  rowLabel: string;
}

export interface InsertedDraftRow {
  tempId: string;
  values: Record<string, SqlValue>;
  touched: Set<string>;
}

function stripSqlComments(sql: string): string {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (!inDouble && ch === "'") {
      out += ch;
      if (inSingle && next === "'") {
        out += "'";
        i += 2;
        continue;
      }
      inSingle = !inSingle;
      i++;
      continue;
    }
    if (!inSingle && ch === '"') {
      out += ch;
      if (inDouble && next === '"') {
        out += '"';
        i += 2;
        continue;
      }
      inDouble = !inDouble;
      i++;
      continue;
    }
    if (!inSingle && !inDouble && ch === '-' && next === '-') {
      i += 2;
      while (i < sql.length && sql[i] !== '\n') i++;
      out += ' ';
      continue;
    }
    if (!inSingle && !inDouble && ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Masks parenthesized subqueries and string literals so top-level SQL clauses (FROM, JOIN, GROUP BY, UNION)
 * can be inspected reliably without false positives from subqueries or strings.
 */
function maskNestedSql(sql: string): string {
  let out = '';
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (!inDouble && ch === "'") {
      if (inSingle && next === "'") {
        out += '  ';
        i++;
        continue;
      }
      inSingle = !inSingle;
      out += ' ';
      continue;
    }
    if (!inSingle && ch === '"') {
      out += depth === 0 ? ch : ' ';
      if (inDouble && next === '"') {
        out += depth === 0 ? '"' : ' ';
        i++;
        continue;
      }
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) {
      out += depth === 0 && inDouble ? ch : ' ';
      continue;
    }
    if (ch === '(') {
      depth++;
      out += ' ';
      continue;
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      out += ' ';
      continue;
    }
    out += depth === 0 ? ch : ' ';
  }
  return out;
}

/**
 * Inspects a SELECT statement and database metadata to determine whether the result grid
 * represents a single real editable table and resolves its PK / Unique / fallback key columns.
 */
export function detectEditableGridTarget(
  sql: string,
  db: FirebirdDatabase,
  resultColumns: QueryResult['columns']
): EditableGridTarget | null {
  if (!sql || !db || resultColumns.length === 0) return null;

  const noComments = stripSqlComments(sql).trim().replace(/;\s*$/, '');
  if (!/^SELECT\b/i.test(noComments)) return null;

  const topLevel = maskNestedSql(noComments);

  // Disallow multi-table, aggregate, or set-operation queries
  if (/\b(JOIN|UNION|GROUP\s+BY|HAVING|DISTINCT)\b/i.test(topLevel)) return null;

  // Extract FROM <tableName> [alias] and ensure no comma-join (FROM A, B)
  const fromMatch = topLevel.match(
    /\bFROM\s+("(?:""|[^"])+"|[A-Za-z_][A-Za-z0-9_$]*)(?:\s+(?:AS\s+)?(?!(?:WHERE|ORDER|GROUP|HAVING|ROWS|PLAN|FETCH|FOR)\b)("(?:""|[^"])+"|[A-Za-z_][A-Za-z0-9_$]*))?(?:\s*(,))?/i
  );
  if (!fromMatch) return null;
  if (fromMatch[3] === ',') return null; // comma-join: FROM T1, T2

  const rawTable = fromMatch[1].replace(/^"|"$/g, '').replace(/""/g, '"');
  const upperTable = rawTable.toUpperCase();
  if (upperTable.startsWith('RDB$') || upperTable.startsWith('MON$') || upperTable.startsWith('SEC$')) {
    return null;
  }

  const tableDef = db.tables.find((t) => t.name.toUpperCase() === upperTable);
  if (!tableDef) return null;

  const resultColByUpper = new Map<string, QueryResult['columns'][number]>();
  for (const col of resultColumns) {
    resultColByUpper.set(col.name.toUpperCase(), col);
  }

  const editableColumns = new Set<string>();
  const computedColumns = new Set<string>();
  const columnTypes: Record<string, string> = {};

  for (const tCol of tableDef.columns) {
    const up = tCol.name.toUpperCase();
    const resCol = resultColByUpper.get(up);
    if (!resCol) continue;
    columnTypes[resCol.name] = tCol.dataType || resCol.dataType;
    if (tCol.computedBy) {
      computedColumns.add(resCol.name);
    } else {
      editableColumns.add(resCol.name);
    }
  }

  if (editableColumns.size === 0) return null;

  // 1. Prefer Primary Key when all PK columns are present in the result set
  const pkConstraint = tableDef.constraints.find((c) => c.type === 'PRIMARY KEY');
  const pkColsRaw =
    pkConstraint && pkConstraint.columns.length > 0
      ? pkConstraint.columns
      : tableDef.columns.filter((c) => c.primaryKey).map((c) => c.name);

  if (pkColsRaw.length > 0 && pkColsRaw.every((c) => resultColByUpper.has(c.toUpperCase()))) {
    return {
      tableName: tableDef.name,
      tableDef,
      keyMode: 'PRIMARY_KEY',
      keyColumns: pkColsRaw.map((c) => resultColByUpper.get(c.toUpperCase())!.name),
      editableColumns,
      computedColumns,
      columnTypes,
    };
  }

  // 2. Fallback to UNIQUE constraint or UNIQUE index if all columns are present
  const uniqueCandidates: string[][] = [
    ...tableDef.constraints.filter((c) => c.type === 'UNIQUE').map((c) => c.columns),
    ...tableDef.indices.filter((idx) => idx.unique && idx.active).map((idx) => idx.columns),
  ];
  for (const uCols of uniqueCandidates) {
    if (uCols.length > 0 && uCols.every((c) => resultColByUpper.has(c.toUpperCase()))) {
      return {
        tableName: tableDef.name,
        tableDef,
        keyMode: 'UNIQUE_KEY',
        keyColumns: uCols.map((c) => resultColByUpper.get(c.toUpperCase())!.name),
        editableColumns,
        computedColumns,
        columnTypes,
      };
    }
  }

  // 3. Last-resort fallback: match all non-BLOB editable table columns + ROWS 1
  const fallbackKeys = Array.from(editableColumns).filter((colName) => {
    const dt = (columnTypes[colName] || '').toUpperCase();
    return !dt.includes('BLOB');
  });
  if (fallbackKeys.length === 0) return null;

  return {
    tableName: tableDef.name,
    tableDef,
    keyMode: 'ALL_COLUMNS',
    keyColumns: fallbackKeys,
    editableColumns,
    computedColumns,
    columnTypes,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

const ISO_UTC_REGEX =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})$/;
const FB_DATE_REGEX = /^(\d{4}-\d{2}-\d{2})$/;
const FB_TIME_REGEX = /^(\d{2}:\d{2}:\d{2})(?:\.(\d+))?$/;
const FB_TIMESTAMP_REGEX = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d+))?$/;

function trimZeroFraction(frac?: string): string {
  if (!frac) return '';
  const trimmed = frac.replace(/0+$/, '');
  return trimmed ? `.${trimmed}` : '';
}

export function isDateType(dataType: string): boolean {
  return /^DATE$/i.test(dataType.trim());
}

export function isTimestampType(dataType: string): boolean {
  return /^TIMESTAMP/i.test(dataType.trim());
}

export function isTimeType(dataType: string): boolean {
  return /^TIME(\s|$)/i.test(dataType.trim()) && !isTimestampType(dataType);
}

export function isNumericType(dataType: string): boolean {
  return /^(SMALLINT|SHORT|INTEGER|INT|LONG|BIGINT|INT64|INT128|NUMERIC|DECIMAL|DECFLOAT|FLOAT|DOUBLE|REAL)\b/i.test(
    dataType.trim()
  );
}

export function isBooleanType(dataType: string): boolean {
  return /^BOOLEAN$/i.test(dataType.trim());
}

function isStringType(dataType: string): boolean {
  return /^(VAR)?CHAR|CSTRING|BLOB/i.test(dataType.trim());
}

/**
 * Formats a temporal cell value cleanly for display, editing, and Firebird SQL literals.
 * Handles direct node-firebird `dateStrings` (`YYYY-MM-DD`, `HH:MM:SS.ffff`, `YYYY-MM-DD HH:MM:SS.ffff`)
 * as well as legacy ISO 8601 UTC strings (`2027-01-01T03:00:00.000Z`) without shifting DATE days.
 */
export function formatTemporalValue(val: SqlValue, dataType: string): string {
  if (val === null || val === undefined) return '';
  const str = String(val).trim();

  const directTs = FB_TIMESTAMP_REGEX.exec(str);
  if (directTs) {
    const ymd = directTs[1];
    const hms = `${directTs[2]}${trimZeroFraction(directTs[3])}`;
    if (isDateType(dataType)) return ymd;
    if (isTimeType(dataType)) return hms;
    return `${ymd} ${hms}`;
  }

  const directDate = FB_DATE_REGEX.exec(str);
  if (directDate) {
    return directDate[1];
  }

  const directTime = FB_TIME_REGEX.exec(str);
  if (directTime) {
    return `${directTime[1]}${trimZeroFraction(directTime[2])}`;
  }

  const isoMatch = ISO_UTC_REGEX.exec(str);
  if (isoMatch) {
    const [, isoYmd, isoHms, isoFrac, tz] = isoMatch;
    if (tz === 'Z') {
      // Preserve calendar date & wall clock cleanly without local-TZ day shift bugs
      if (isDateType(dataType)) return isoYmd;
      const frac = trimZeroFraction(isoFrac);
      if (isTimeType(dataType)) return `${isoHms}${frac}`;
      return `${isoYmd} ${isoHms}${frac}`;
    }
    const d = new Date(str);
    if (!Number.isNaN(d.getTime())) {
      const ymd = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      const hms = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
      if (isDateType(dataType)) return ymd;
      if (isTimeType(dataType)) return hms;
      return `${ymd} ${hms}`;
    }
  }
  return str;
}

export function formatCellForInput(val: SqlValue, dataType: string): string {
  if (val === null || val === undefined) return '';
  if (isDateType(dataType) || isTimestampType(dataType) || isTimeType(dataType)) {
    return formatTemporalValue(val, dataType);
  }
  return String(val);
}

/**
 * Parses a user-typed input string according to the column's Firebird SQL data type.
 */
export function parseEditedCellInput(
  rawInput: string,
  dataType: string
): { value: SqlValue; error?: string } {
  const dt = dataType.trim();

  if (isNumericType(dt)) {
    const trimmed = rawInput.trim();
    if (trimmed === '') return { value: null };
    let normalized = trimmed;
    if (normalized.includes(',') && normalized.includes('.')) {
      // Brazilian format 1.234,56 -> 1234.56
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else if (normalized.includes(',')) {
      normalized = normalized.replace(',', '.');
    }
    const num = Number(normalized);
    if (!Number.isFinite(num)) {
      return { value: rawInput, error: `Valor numérico inválido para ${dt}: "${rawInput}"` };
    }
    return { value: num };
  }

  if (isBooleanType(dt)) {
    const up = rawInput.trim().toUpperCase();
    if (up === '') return { value: null };
    if (['TRUE', '1', 'T', 'S', 'SIM'].includes(up)) return { value: true };
    if (['FALSE', '0', 'F', 'N', 'NAO', 'NÃO'].includes(up)) return { value: false };
    return { value: rawInput, error: `Valor booleano inválido: "${rawInput}" (use TRUE ou FALSE)` };
  }

  if (isDateType(dt)) {
    const trimmed = rawInput.trim();
    if (trimmed === '') return { value: null };
    const br = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (br) return { value: `${br[3]}-${br[2]}-${br[1]}` };
    const iso = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    if (iso) return { value: iso[1] };
    return { value: rawInput, error: `Data inválida: "${rawInput}" (use AAAA-MM-DD ou DD/MM/AAAA)` };
  }

  if (isTimestampType(dt)) {
    const trimmed = rawInput.trim();
    if (trimmed === '') return { value: null };
    const brTs = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2}(?::\d{2})?))?$/);
    if (brTs) {
      const timePart = brTs[4] ? (brTs[4].length === 5 ? `${brTs[4]}:00` : brTs[4]) : '00:00:00';
      return { value: `${brTs[3]}-${brTs[2]}-${brTs[1]} ${timePart}` };
    }
    const isoTs = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s]+(\d{2}:\d{2}(?::\d{2})?))?/);
    if (isoTs) {
      const timePart = isoTs[2] ? (isoTs[2].length === 5 ? `${isoTs[2]}:00` : isoTs[2]) : '00:00:00';
      return { value: `${isoTs[1]} ${timePart}` };
    }
    return { value: rawInput, error: `Timestamp inválido: "${rawInput}" (use AAAA-MM-DD HH:MM:SS)` };
  }

  if (isTimeType(dt)) {
    const trimmed = rawInput.trim();
    if (trimmed === '') return { value: null };
    const tm = trimmed.match(/^(\d{2}:\d{2})(?::(\d{2}))?$/);
    if (tm) return { value: `${tm[1]}:${tm[2] || '00'}` };
    return { value: rawInput, error: `Hora inválida: "${rawInput}" (use HH:MM:SS)` };
  }

  return { value: rawInput };
}

export function toFirebirdSqlLiteral(val: SqlValue, dataType = ''): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';

  if (isDateType(dataType)) {
    const formatted = formatTemporalValue(val, 'DATE');
    if (FB_DATE_REGEX.test(formatted)) {
      return `DATE '${formatted}'`;
    }
    return `'${formatted.replace(/'/g, "''")}'`;
  }
  if (isTimeType(dataType)) {
    const formatted = formatTemporalValue(val, 'TIME');
    if (FB_TIME_REGEX.test(formatted)) {
      return `TIME '${formatted}'`;
    }
    return `'${formatted.replace(/'/g, "''")}'`;
  }
  if (isTimestampType(dataType)) {
    const formatted = formatTemporalValue(val, 'TIMESTAMP');
    if (FB_TIMESTAMP_REGEX.test(formatted)) {
      return `TIMESTAMP '${formatted}'`;
    }
    return `'${formatted.replace(/'/g, "''")}'`;
  }

  // Fallback when column metadata type is unavailable (e.g. ad-hoc expression / empty type):
  // never emit raw ISO UTC `YYYY-MM-DDTHH:MM:SS.000Z` which fails Firebird conversion (ISC 335544334).
  const raw = String(val);
  if (!isStringType(dataType) && ISO_UTC_REGEX.test(raw.trim())) {
    const formatted = formatTemporalValue(raw, 'TIMESTAMP');
    if (FB_TIMESTAMP_REGEX.test(formatted)) {
      return `TIMESTAMP '${formatted}'`;
    }
  }
  return `'${raw.replace(/'/g, "''")}'`;
}

function buildWhereClause(target: EditableGridTarget, originalRow: RowRecord): string {
  const parts = target.keyColumns.map((colName) => {
    const qCol = quoteSqlIdentifier(colName);
    const val = originalRow[colName];
    if (val === null || val === undefined) return `${qCol} IS NULL`;
    const dt = target.columnTypes[colName] || '';
    return `${qCol} = ${toFirebirdSqlLiteral(val, dt)}`;
  });
  return parts.join(' AND ');
}

export function valuesAreEquivalent(a: SqlValue, b: SqlValue, dataType: string): boolean {
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (isDateType(dataType) || isTimestampType(dataType) || isTimeType(dataType)) {
    return formatTemporalValue(a, dataType) === formatTemporalValue(b, dataType);
  }
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  return String(a) === String(b);
}

export function buildGridUpdateSql(
  target: EditableGridTarget,
  originalRow: RowRecord,
  modifiedFields: Record<string, SqlValue>
): string | null {
  const entries = Object.entries(modifiedFields).filter(([colName]) =>
    target.editableColumns.has(colName)
  );
  if (entries.length === 0) return null;

  const setClause = entries
    .map(([colName, val]) => {
      const dt = target.columnTypes[colName] || '';
      return `${quoteSqlIdentifier(colName)} = ${toFirebirdSqlLiteral(val, dt)}`;
    })
    .join(', ');
  const whereClause = buildWhereClause(target, originalRow);
  const limitSuffix = target.keyMode === 'ALL_COLUMNS' ? ' ROWS 1' : '';
  return `UPDATE ${quoteSqlIdentifier(target.tableName)} SET ${setClause} WHERE ${whereClause}${limitSuffix};`;
}

export function buildGridInsertSql(
  target: EditableGridTarget,
  draft: InsertedDraftRow
): string | null {
  const cols = Array.from(draft.touched).filter((colName) =>
    target.editableColumns.has(colName)
  );
  if (cols.length === 0) return null;

  const colList = cols.map((c) => quoteSqlIdentifier(c)).join(', ');
  const valList = cols
    .map((c) => toFirebirdSqlLiteral(draft.values[c] ?? null, target.columnTypes[c] || ''))
    .join(', ');
  return `INSERT INTO ${quoteSqlIdentifier(target.tableName)} (${colList}) VALUES (${valList});`;
}

export function buildGridDeleteSql(
  target: EditableGridTarget,
  originalRow: RowRecord
): string {
  const whereClause = buildWhereClause(target, originalRow);
  const limitSuffix = target.keyMode === 'ALL_COLUMNS' ? ' ROWS 1' : '';
  return `DELETE FROM ${quoteSqlIdentifier(target.tableName)} WHERE ${whereClause}${limitSuffix};`;
}

export function buildAllGridDmlStatements(
  target: EditableGridTarget,
  originalRows: RowRecord[],
  stagedUpdates: Record<number, Record<string, SqlValue>>,
  insertedRows: InsertedDraftRow[],
  deletedRowIndices: Set<number>
): GridDmlStatement[] {
  const statements: GridDmlStatement[] = [];

  // 1. Deletes first (ordered descending for clarity)
  const deletedSorted = Array.from(deletedRowIndices).sort((a, b) => a - b);
  for (const rIdx of deletedSorted) {
    const orig = originalRows[rIdx];
    if (!orig) continue;
    statements.push({
      kind: 'DELETE',
      sql: buildGridDeleteSql(target, orig),
      rowLabel: `Linha #${rIdx + 1}`,
    });
  }

  // 2. Updates (skip rows marked for deletion)
  const updateIndices = Object.keys(stagedUpdates)
    .map(Number)
    .filter((rIdx) => !deletedRowIndices.has(rIdx))
    .sort((a, b) => a - b);
  for (const rIdx of updateIndices) {
    const orig = originalRows[rIdx];
    const mods = stagedUpdates[rIdx];
    if (!orig || !mods) continue;
    const sql = buildGridUpdateSql(target, orig, mods);
    if (sql) {
      statements.push({
        kind: 'UPDATE',
        sql,
        rowLabel: `Linha #${rIdx + 1}`,
      });
    }
  }

  // 3. Inserts
  insertedRows.forEach((draft, idx) => {
    const sql = buildGridInsertSql(target, draft);
    if (sql) {
      statements.push({
        kind: 'INSERT',
        sql,
        rowLabel: `Nova linha #${idx + 1}`,
      });
    }
  });

  return statements;
}
