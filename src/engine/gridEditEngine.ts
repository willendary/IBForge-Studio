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

function pad4(n: number): string {
  return String(n).padStart(4, '0');
}

const ISO_UTC_REGEX =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})$/;
const FB_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const FB_TIME_REGEX = /^(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/;
const FB_TIMESTAMP_REGEX = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/;

function trimZeroFraction(frac?: string): string {
  if (!frac) return '';
  const trimmed = frac.replace(/0+$/, '');
  return trimmed ? `.${trimmed}` : '';
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= maxDay;
}

export function isValidWallTime(hour: number, minute: number, second: number): boolean {
  return (
    Number.isInteger(hour) &&
    Number.isInteger(minute) &&
    Number.isInteger(second) &&
    hour >= 0 &&
    hour <= 23 &&
    minute >= 0 &&
    minute <= 59 &&
    second >= 0 &&
    second <= 59
  );
}

export function getLocalFirebirdDate(offsetDays = 0, now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays);
  return `${pad4(d.getFullYear())}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function getLocalFirebirdTime(now: Date = new Date()): string {
  return `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
}

export function getLocalFirebirdTimestamp(now: Date = new Date()): string {
  return `${getLocalFirebirdDate(0, now)} ${getLocalFirebirdTime(now)}`;
}

export function stripFirebirdTypeQualifiers(dataType: string | undefined): string {
  return String(dataType || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s+COLLATE\s+[A-Za-z0-9_$"]+/gi, '')
    .replace(/\s+CHARACTER\s+SET\s+[A-Za-z0-9_$"]+/gi, '')
    .replace(/\s+NOT\s+NULL\b/gi, '')
    .trim();
}

export function resolveDomainDataType(
  dataType: string | undefined,
  db?: Pick<FirebirdDatabase, 'domains'> & { tables?: FirebirdDatabase['tables'] }
): string {
  const cleaned = stripFirebirdTypeQualifiers(dataType);
  if (!cleaned) return '';

  // TYPE OF COLUMN <TABLE>.<COLUMN>
  const typeOfCol = cleaned.match(/^TYPE\s+OF\s+COLUMN\s+([A-Za-z0-9_$"]+)\.([A-Za-z0-9_$"]+)$/i);
  if (typeOfCol && db?.tables?.length) {
    const tblName = typeOfCol[1].replace(/^"|"$/g, '').toUpperCase();
    const colName = typeOfCol[2].replace(/^"|"$/g, '').toUpperCase();
    const tbl = db.tables.find((t) => t.name.toUpperCase() === tblName);
    const col = tbl?.columns.find((c) => c.name.toUpperCase() === colName);
    if (col) {
      const colType = col.dataType || col.domain;
      return colType ? resolveDomainDataType(colType, db) : cleaned;
    }
  }

  // TYPE OF <DOMAIN>
  const typeOfDom = cleaned.match(/^TYPE\s+OF\s+([A-Za-z0-9_$"]+)$/i);
  if (typeOfDom) {
    const domName = typeOfDom[1].replace(/^"|"$/g, '').toUpperCase();
    const domain = db?.domains?.find((d) => d.name.toUpperCase() === domName);
    return domain?.dataType ? stripFirebirdTypeQualifiers(domain.dataType) : cleaned;
  }

  if (!db?.domains?.length) return cleaned;
  const upper = cleaned.replace(/^"|"$/g, '').toUpperCase();
  const domain = db.domains.find((d) => d.name.toUpperCase() === upper);
  return domain?.dataType ? stripFirebirdTypeQualifiers(domain.dataType) : cleaned;
}

export function isDateType(dataType: string): boolean {
  return /^DATE$/i.test(stripFirebirdTypeQualifiers(dataType));
}

export function isTimestampType(dataType: string): boolean {
  return /^TIMESTAMP\b/i.test(stripFirebirdTypeQualifiers(dataType));
}

export function isTimeType(dataType: string): boolean {
  const clean = stripFirebirdTypeQualifiers(dataType);
  return /^TIME\b/i.test(clean) && !isTimestampType(clean);
}

export function isTemporalType(dataType: string): boolean {
  return isDateType(dataType) || isTimestampType(dataType) || isTimeType(dataType);
}

export function isNumericType(dataType: string): boolean {
  return /^(SMALLINT|SHORT|INTEGER|INT|LONG|BIGINT|INT64|INT128|NUMERIC|DECIMAL|DECFLOAT|FLOAT|DOUBLE|REAL)\b/i.test(
    stripFirebirdTypeQualifiers(dataType)
  );
}

export function isIntegerType(dataType: string): boolean {
  return /^(SMALLINT|SHORT|INTEGER|INT|LONG|BIGINT|INT64|INT128)$/i.test(
    stripFirebirdTypeQualifiers(dataType)
  );
}

export function getNumericTypeScale(dataType: string | undefined): number | null {
  const clean = stripFirebirdTypeQualifiers(dataType);
  if (!clean) return null;
  if (isIntegerType(clean)) return 0;
  const numMatch = clean.match(/^(?:NUMERIC|DECIMAL)\s*\(\s*\d+(?:\s*,\s*(\d+))?\s*\)$/i);
  if (numMatch) {
    return numMatch[1] !== undefined ? Number(numMatch[1]) : 0;
  }
  return null;
}

export function roundFirebirdHalfAwayFromZero(value: number, scale: number): number {
  if (!Number.isFinite(value)) return value;
  const s = Math.max(0, Math.min(10, Math.floor(scale)));
  const factor = Math.pow(10, s);
  const absScaled = Math.abs(value) * factor;
  // Tiny epsilon compensates for binary float representation (e.g. 1.005 * 100 = 100.49999999999999)
  const rounded = Math.floor(absScaled + 0.5 + 1e-12) / factor;
  const signed = value < 0 ? -rounded : rounded;
  return Object.is(signed, -0) ? 0 : signed;
}

export function cleanFloatNoise(value: number): number {
  if (!Number.isFinite(value)) return value;
  if (Number.isInteger(value)) return Object.is(value, -0) ? 0 : value;
  const cleaned = Number(value.toPrecision(14));
  return Object.is(cleaned, -0) ? 0 : cleaned;
}

export function coerceValueToFirebirdType(val: SqlValue, dataType?: string): SqlValue {
  if (val === null || val === undefined) return null;
  const cleanType = stripFirebirdTypeQualifiers(dataType);
  if (!cleanType) {
    return typeof val === 'number' ? cleanFloatNoise(val) : val;
  }

  if (isTemporalType(cleanType)) {
    const formatted = formatTemporalValue(val, cleanType);
    return formatted || val;
  }

  if (isNumericType(cleanType)) {
    let num: number;
    if (typeof val === 'number') {
      num = val;
    } else if (typeof val === 'boolean') {
      num = val ? 1 : 0;
    } else {
      const s = String(val).trim();
      if (!s) return null;
      num = Number(s.includes(',') && !s.includes('.') ? s.replace(',', '.') : s);
    }
    if (!Number.isFinite(num)) return val;
    const scale = getNumericTypeScale(cleanType);
    if (scale !== null) {
      return roundFirebirdHalfAwayFromZero(num, scale);
    }
    return cleanFloatNoise(num);
  }

  if (isBooleanType(cleanType)) {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val !== 0;
    const up = String(val).trim().toUpperCase();
    if (up === 'TRUE' || up === '1' || up === 'T') return true;
    if (up === 'FALSE' || up === '0' || up === 'F') return false;
  }

  return val;
}

export function formatDebugVariableDisplay(val: SqlValue, dataType?: string): string | null {
  if (val === null || val === undefined) return null;
  const cleanType = stripFirebirdTypeQualifiers(dataType);
  if (cleanType && isTemporalType(cleanType)) {
    return formatTemporalDisplay(val, cleanType);
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    const scale = getNumericTypeScale(cleanType);
    if (scale !== null && scale > 0) {
      return roundFirebirdHalfAwayFromZero(val, scale).toFixed(scale);
    }
    return String(cleanFloatNoise(val));
  }
  return String(val);
}

export function isBooleanType(dataType: string): boolean {
  return /^BOOLEAN$/i.test(stripFirebirdTypeQualifiers(dataType));
}

function isStringType(dataType: string): boolean {
  return /^(VAR)?CHAR|CSTRING|BLOB/i.test(stripFirebirdTypeQualifiers(dataType));
}

function parseTimePart(rawTime: string): { value: string } | { error: string } {
  const m = rawTime.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,4}))?)?$/);
  if (!m) {
    return { error: `Hora inválida: "${rawTime}" (use HH:MM ou HH:MM:SS)` };
  }
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = m[3] !== undefined ? Number(m[3]) : 0;
  if (!isValidWallTime(hh, mm, ss)) {
    return { error: `Hora fora do intervalo válido: "${rawTime}"` };
  }
  return { value: `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}${trimZeroFraction(m[4])}` };
}

function parseDatePart(rawDate: string): { ymd: string } | { error: string } {
  const trimmed = rawDate.trim();
  // DD/MM/YYYY or DD.MM.YYYY (Brazilian / IBExpert Firebird standard)
  const dmy = trimmed.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return { error: `Data inexistente no calendário: "${trimmed}"` };
    }
    return { ymd: `${pad4(year)}-${pad2(month)}-${pad2(day)}` };
  }
  // ISO YYYY-MM-DD
  const ymd = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return { error: `Data inexistente no calendário: "${trimmed}"` };
    }
    return { ymd: `${pad4(year)}-${pad2(month)}-${pad2(day)}` };
  }
  return { error: `Data inválida: "${trimmed}" (use DD/MM/AAAA, DD.MM.AAAA ou AAAA-MM-DD)` };
}

/**
 * Parses a user-typed Firebird temporal input following IBExpert conventions:
 * accepts DD/MM/YYYY, DD.MM.YYYY, YYYY-MM-DD, optional HH:MM[:SS[.ffff]],
 * and Firebird keywords TODAY, YESTERDAY, TOMORROW, NOW, CURRENT_DATE, CURRENT_TIME, CURRENT_TIMESTAMP.
 * Always returns canonical Firebird format (`YYYY-MM-DD`, `HH:MM:SS[.fff]`, `YYYY-MM-DD HH:MM:SS[.fff]`).
 */
export function parseFirebirdTemporalInput(
  rawInput: string,
  dataType: string,
  now: Date = new Date()
): { value: SqlValue; error?: string } {
  const trimmed = String(rawInput ?? '').trim();
  if (trimmed === '' || trimmed.toUpperCase() === 'NULL') return { value: null };

  // Strip optional surrounding single quotes (users sometimes paste '15.12.2026' or 'TODAY')
  const unwrapped =
    trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  const kw = unwrapped.toUpperCase();

  if (isDateType(dataType)) {
    if (kw === 'TODAY' || kw === 'CURRENT_DATE' || kw === 'NOW' || kw === 'CURRENT_TIMESTAMP') {
      return { value: getLocalFirebirdDate(0, now) };
    }
    if (kw === 'YESTERDAY') return { value: getLocalFirebirdDate(-1, now) };
    if (kw === 'TOMORROW') return { value: getLocalFirebirdDate(1, now) };
    // Allow pasting full timestamp or ISO UTC into a DATE field by extracting the date part
    const isoUtc = ISO_UTC_REGEX.exec(unwrapped);
    if (isoUtc) {
      const parsed = parseDatePart(isoUtc[1]);
      return 'ymd' in parsed ? { value: parsed.ymd } : { value: rawInput, error: parsed.error };
    }
    const dateToken = unwrapped.split(/[T\s]+/)[0];
    const parsed = parseDatePart(dateToken);
    return 'ymd' in parsed ? { value: parsed.ymd } : { value: rawInput, error: parsed.error };
  }

  if (isTimestampType(dataType)) {
    if (kw === 'NOW' || kw === 'CURRENT_TIMESTAMP') {
      return { value: getLocalFirebirdTimestamp(now) };
    }
    if (kw === 'TODAY' || kw === 'CURRENT_DATE') {
      return { value: `${getLocalFirebirdDate(0, now)} 00:00:00` };
    }
    if (kw === 'YESTERDAY') return { value: `${getLocalFirebirdDate(-1, now)} 00:00:00` };
    if (kw === 'TOMORROW') return { value: `${getLocalFirebirdDate(1, now)} 00:00:00` };

    const isoUtc = ISO_UTC_REGEX.exec(unwrapped);
    if (isoUtc) {
      return { value: formatTemporalValue(unwrapped, 'TIMESTAMP') };
    }

    const split = unwrapped.match(/^(\S+)(?:[T\s]+(\S+))?$/);
    if (!split) {
      return {
        value: rawInput,
        error: `Timestamp inválido: "${rawInput}" (use DD/MM/AAAA HH:MM:SS, DD.MM.AAAA HH:MM:SS ou AAAA-MM-DD HH:MM:SS)`,
      };
    }
    const dRes = parseDatePart(split[1]);
    if ('error' in dRes) return { value: rawInput, error: dRes.error };
    if (!split[2]) return { value: `${dRes.ymd} 00:00:00` };
    const tRes = parseTimePart(split[2]);
    if ('error' in tRes) return { value: rawInput, error: tRes.error };
    return { value: `${dRes.ymd} ${tRes.value}` };
  }

  if (isTimeType(dataType)) {
    if (kw === 'NOW' || kw === 'CURRENT_TIME' || kw === 'CURRENT_TIMESTAMP') {
      return { value: getLocalFirebirdTime(now) };
    }
    const isoUtc = ISO_UTC_REGEX.exec(unwrapped);
    if (isoUtc) {
      return { value: formatTemporalValue(unwrapped, 'TIME') };
    }
    const fullTs = FB_TIMESTAMP_REGEX.exec(unwrapped);
    if (fullTs) {
      return { value: `${fullTs[4]}:${fullTs[5]}:${fullTs[6]}${trimZeroFraction(fullTs[7])}` };
    }
    const tRes = parseTimePart(unwrapped);
    return 'value' in tRes ? { value: tRes.value } : { value: rawInput, error: tRes.error };
  }

  return { value: rawInput };
}

/**
 * Formats a temporal value into canonical Firebird SQL format:
 * - DATE: `YYYY-MM-DD`
 * - TIME: `HH:MM:SS[.fff]`
 * - TIMESTAMP: `YYYY-MM-DD HH:MM:SS[.fff]`
 * Handles Firebird strings, Brazilian/IBExpert `DD/MM/YYYY` & `DD.MM.YYYY`,
 * Firebird keywords (`TODAY`, `NOW`, ...), and legacy ISO UTC strings.
 */
export function formatTemporalValue(val: SqlValue, dataType: string): string {
  if (val === null || val === undefined) return '';
  const str = String(val).trim();
  if (!str) return '';

  const directTs = FB_TIMESTAMP_REGEX.exec(str);
  if (directTs) {
    const ymd = `${directTs[1]}-${directTs[2]}-${directTs[3]}`;
    const hms = `${directTs[4]}:${directTs[5]}:${directTs[6]}${trimZeroFraction(directTs[7])}`;
    if (isDateType(dataType)) return ymd;
    if (isTimeType(dataType)) return hms;
    return `${ymd} ${hms}`;
  }

  const directDate = FB_DATE_REGEX.exec(str);
  if (directDate) {
    const ymd = `${directDate[1]}-${directDate[2]}-${directDate[3]}`;
    if (isTimestampType(dataType)) return `${ymd} 00:00:00`;
    return ymd;
  }

  const directTime = FB_TIME_REGEX.exec(str);
  if (directTime) {
    return `${directTime[1]}:${directTime[2]}:${directTime[3]}${trimZeroFraction(directTime[4])}`;
  }

  const isoMatch = ISO_UTC_REGEX.exec(str);
  if (isoMatch) {
    const [, isoYmd, isoHms, isoFrac, tz] = isoMatch;
    if (tz === 'Z') {
      if (isDateType(dataType)) return isoYmd;
      const frac = trimZeroFraction(isoFrac);
      if (isTimeType(dataType)) return `${isoHms}${frac}`;
      return `${isoYmd} ${isoHms}${frac}`;
    }
    const d = new Date(str);
    if (!Number.isNaN(d.getTime())) {
      const ymd = `${pad4(d.getFullYear())}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      const hms = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
      if (isDateType(dataType)) return ymd;
      if (isTimeType(dataType)) return hms;
      return `${ymd} ${hms}`;
    }
  }

  // Also normalize IBExpert/Brazilian DD/MM/YYYY, DD.MM.YYYY, or TODAY/NOW keywords
  if (isTemporalType(dataType)) {
    const parsed = parseFirebirdTemporalInput(str, dataType);
    if (!parsed.error && typeof parsed.value === 'string') {
      return parsed.value;
    }
  }
  return str;
}

/**
 * Formats a temporal value for UI display following IBExpert (PT-BR / Windows) conventions:
 * - DATE: `DD/MM/YYYY`
 * - TIMESTAMP: `DD/MM/YYYY HH:MM:SS[.fff]`
 * - TIME: `HH:MM:SS[.fff]`
 */
export function formatTemporalDisplay(val: SqlValue, dataType: string): string {
  if (val === null || val === undefined) return '';
  const canonical = formatTemporalValue(val, dataType);
  if (!canonical) return '';

  if (isDateType(dataType)) {
    const m = FB_DATE_REGEX.exec(canonical);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    return canonical;
  }
  if (isTimestampType(dataType)) {
    const m = FB_TIMESTAMP_REGEX.exec(canonical);
    if (m) {
      const frac = trimZeroFraction(m[7]);
      return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}:${m[6]}${frac}`;
    }
    const dm = FB_DATE_REGEX.exec(canonical);
    if (dm) return `${dm[3]}/${dm[2]}/${dm[1]} 00:00:00`;
    return canonical;
  }
  if (isTimeType(dataType)) {
    const m = FB_TIME_REGEX.exec(canonical);
    if (m) return `${m[1]}:${m[2]}:${m[3]}${trimZeroFraction(m[4])}`;
    return canonical;
  }
  return canonical;
}

export function formatCellForInput(val: SqlValue, dataType: string): string {
  if (val === null || val === undefined) return '';
  if (isTemporalType(dataType)) {
    return formatTemporalDisplay(val, dataType);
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
    if (trimmed === '' || trimmed.toUpperCase() === 'NULL') return { value: null };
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
    if (up === '' || up === 'NULL') return { value: null };
    if (['TRUE', '1', 'T', 'S', 'SIM'].includes(up)) return { value: true };
    if (['FALSE', '0', 'F', 'N', 'NAO', 'NÃO'].includes(up)) return { value: false };
    return { value: rawInput, error: `Valor booleano inválido: "${rawInput}" (use TRUE ou FALSE)` };
  }

  if (isTemporalType(dt)) {
    return parseFirebirdTemporalInput(rawInput, dt);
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
