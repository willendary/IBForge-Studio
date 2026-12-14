import { DataDiffRow, QueryResult, RowRecord, TableDef } from './types';
import { quoteSqlIdentifier } from './comparer';
import { toFirebirdSqlLiteral } from './gridEditEngine';

export type DataSyncMode = 'INSERT_ONLY' | 'UPSERT' | 'FULL';

export interface LiveDataCompareOptions {
  whereClause?: string;
  syncMode?: DataSyncMode;
  pageSize?: number;
  maxRows?: number;
  signal?: AbortSignal;
  onProgress?: (info: { sourceRows: number; targetRows: number; phase: string }) => void;
}

export interface LiveDataCompareResult {
  diffs: DataDiffRow[];
  sourceRowsScanned: number;
  targetRowsScanned: number;
  truncated: boolean;
  cancelled: boolean;
  keyColumns: string[];
  comparedColumns: string[];
  error?: string;
}

function getRowField(row: RowRecord, colName: string) {
  if (colName in row) return row[colName];
  const up = colName.toUpperCase();
  for (const [k, v] of Object.entries(row)) {
    if (k.toUpperCase() === up) return v;
  }
  return null;
}

async function fetchPaginatedRows(
  runSql: (sql: string) => Promise<QueryResult>,
  tableName: string,
  columns: string[],
  orderByCols: string[],
  whereClause: string | undefined,
  pageSize: number,
  maxRows: number,
  signal: AbortSignal | undefined,
  onBatch: (total: number) => void
): Promise<{ rows: RowRecord[]; truncated: boolean; cancelled: boolean; error?: string }> {
  const tbl = quoteSqlIdentifier(tableName);
  const colList = columns.map(quoteSqlIdentifier).join(', ');
  const orderSql = orderByCols.map(quoteSqlIdentifier).join(', ');
  const whereSql = whereClause && whereClause.trim() ? ` WHERE ${whereClause.trim()}` : '';

  const allRows: RowRecord[] = [];
  let skip = 0;
  let truncated = false;

  while (allRows.length < maxRows) {
    if (signal?.aborted) {
      return { rows: allRows, truncated: false, cancelled: true };
    }
    const batchSize = Math.min(pageSize, maxRows - allRows.length);
    const sql = `SELECT FIRST ${batchSize} SKIP ${skip} ${colList} FROM ${tbl}${whereSql} ORDER BY ${orderSql}`;
    const res = await runSql(sql);
    if (!res.success) {
      return {
        rows: allRows,
        truncated: false,
        cancelled: false,
        error: res.error || `Erro ao ler lote de ${tableName}`,
      };
    }
    allRows.push(...res.rows);
    onBatch(allRows.length);
    if (res.rows.length < batchSize) break;
    skip += res.rows.length;
    if (allRows.length >= maxRows) {
      truncated = true;
      break;
    }
  }

  return { rows: allRows, truncated, cancelled: false };
}

/**
 * Paginated, real-SQL table data comparer for Firebird (#62).
 * Queries both databases via SELECT FIRST/SKIP ORDER BY <PK>, skips COMPUTED BY columns,
 * uses collision-free composite keys, distinguishes NULL from '', and emits typed Firebird DML.
 */
export async function compareTableDataLive(
  sourceRunSql: (sql: string) => Promise<QueryResult>,
  targetRunSql: (sql: string) => Promise<QueryResult>,
  sourceTable: TableDef,
  targetTable: TableDef,
  options: LiveDataCompareOptions = {}
): Promise<LiveDataCompareResult> {
  const pageSize = Math.max(50, Math.min(2000, options.pageSize ?? 500));
  const maxRows = Math.max(100, options.maxRows ?? 20000);
  const syncMode: DataSyncMode = options.syncMode ?? 'FULL';

  const pkCols =
    sourceTable.constraints.find((c) => c.type === 'PRIMARY KEY')?.columns ||
    sourceTable.columns.filter((c) => c.primaryKey).map((c) => c.name);
  const keyCols = pkCols.length > 0 ? pkCols : [sourceTable.columns[0]?.name].filter(Boolean);

  const commonColDefs = sourceTable.columns.filter(
    (sc) =>
      !sc.computedBy &&
      targetTable.columns.some(
        (tc) => tc.name.toUpperCase() === sc.name.toUpperCase() && !tc.computedBy
      )
  );
  const commonCols = commonColDefs.map((c) => c.name);
  const colTypeMap = new Map(commonColDefs.map((c) => [c.name, c.dataType]));

  if (keyCols.length === 0 || commonCols.length === 0) {
    return {
      diffs: [],
      sourceRowsScanned: 0,
      targetRowsScanned: 0,
      truncated: false,
      cancelled: false,
      keyColumns: keyCols,
      comparedColumns: commonCols,
      error: 'A tabela não possui colunas comuns comparáveis (não-computadas).',
    };
  }

  let sourceScanned = 0;
  let targetScanned = 0;

  options.onProgress?.({ sourceRows: 0, targetRows: 0, phase: 'Lendo origem...' });
  const srcBatch = await fetchPaginatedRows(
    sourceRunSql,
    sourceTable.name,
    commonCols,
    keyCols,
    options.whereClause,
    pageSize,
    maxRows,
    options.signal,
    (n) => {
      sourceScanned = n;
      options.onProgress?.({ sourceRows: sourceScanned, targetRows: targetScanned, phase: 'Lendo origem...' });
    }
  );
  if (srcBatch.error || srcBatch.cancelled) {
    return {
      diffs: [],
      sourceRowsScanned: sourceScanned,
      targetRowsScanned: 0,
      truncated: srcBatch.truncated,
      cancelled: srcBatch.cancelled,
      keyColumns: keyCols,
      comparedColumns: commonCols,
      error: srcBatch.error,
    };
  }

  options.onProgress?.({ sourceRows: sourceScanned, targetRows: 0, phase: 'Lendo destino...' });
  const tgtBatch = await fetchPaginatedRows(
    targetRunSql,
    targetTable.name,
    commonCols,
    keyCols,
    options.whereClause,
    pageSize,
    maxRows,
    options.signal,
    (n) => {
      targetScanned = n;
      options.onProgress?.({ sourceRows: sourceScanned, targetRows: targetScanned, phase: 'Lendo destino...' });
    }
  );
  if (tgtBatch.error || tgtBatch.cancelled) {
    return {
      diffs: [],
      sourceRowsScanned: sourceScanned,
      targetRowsScanned: targetScanned,
      truncated: srcBatch.truncated || tgtBatch.truncated,
      cancelled: tgtBatch.cancelled,
      keyColumns: keyCols,
      comparedColumns: commonCols,
      error: tgtBatch.error,
    };
  }

  options.onProgress?.({ sourceRows: sourceScanned, targetRows: targetScanned, phase: 'Comparando registros...' });

  const makeKey = (row: RowRecord) => JSON.stringify(keyCols.map((k) => getRowField(row, k) ?? null));
  const displayKey = (row: RowRecord) =>
    keyCols.length === 1
      ? String(getRowField(row, keyCols[0]) ?? 'NULL')
      : keyCols.map((k) => `${k}=${getRowField(row, k) ?? 'NULL'}`).join(', ');

  const sourceMap = new Map(srcBatch.rows.map((r) => [makeKey(r), r]));
  const targetMap = new Map(tgtBatch.rows.map((r) => [makeKey(r), r]));

  const tblIdent = quoteSqlIdentifier(sourceTable.name);
  const diffs: DataDiffRow[] = [];

  for (const [k, sRow] of sourceMap.entries()) {
    const tRow = targetMap.get(k);
    if (!tRow) {
      const vals = commonCols.map((c) => toFirebirdSqlLiteral(getRowField(sRow, c), colTypeMap.get(c)));
      diffs.push({
        pkKey: displayKey(sRow),
        status: 'INSERT',
        sourceRow: sRow,
        syncSql: `INSERT INTO ${tblIdent} (${commonCols.map(quoteSqlIdentifier).join(', ')}) VALUES (${vals.join(', ')});`,
      });
    } else if (syncMode !== 'INSERT_ONLY') {
      const changed = commonCols.filter((c) => {
        const sv = getRowField(sRow, c);
        const tv = getRowField(tRow, c);
        return (sv === undefined ? null : sv) !== (tv === undefined ? null : tv);
      });
      if (changed.length > 0) {
        const sets = changed
          .map((c) => `${quoteSqlIdentifier(c)} = ${toFirebirdSqlLiteral(getRowField(sRow, c), colTypeMap.get(c))}`)
          .join(', ');
        const where = keyCols
          .map((kc) => `${quoteSqlIdentifier(kc)} = ${toFirebirdSqlLiteral(getRowField(sRow, kc), colTypeMap.get(kc))}`)
          .join(' AND ');
        diffs.push({
          pkKey: displayKey(sRow),
          status: 'UPDATE',
          sourceRow: sRow,
          targetRow: tRow,
          changedColumns: changed,
          syncSql: `UPDATE ${tblIdent} SET ${sets} WHERE ${where};`,
        });
      }
    }
  }

  if (syncMode === 'FULL') {
    for (const [k, tRow] of targetMap.entries()) {
      if (!sourceMap.has(k)) {
        const where = keyCols
          .map((kc) => `${quoteSqlIdentifier(kc)} = ${toFirebirdSqlLiteral(getRowField(tRow, kc), colTypeMap.get(kc))}`)
          .join(' AND ');
        diffs.push({
          pkKey: displayKey(tRow),
          status: 'DELETE',
          targetRow: tRow,
          syncSql: `DELETE FROM ${tblIdent} WHERE ${where};`,
        });
      }
    }
  }

  return {
    diffs,
    sourceRowsScanned: sourceScanned,
    targetRowsScanned: targetScanned,
    truncated: srcBatch.truncated || tgtBatch.truncated,
    cancelled: false,
    keyColumns: keyCols,
    comparedColumns: commonCols,
  };
}
