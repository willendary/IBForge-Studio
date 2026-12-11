import { ColumnDef, TableDef } from './types';
import { quoteSqlIdentifier } from './databaseProfile';

const RESERVED_FIREBIRD_WORDS = new Set([
  'ADD', 'ADMIN', 'ALL', 'ALTER', 'AND', 'ANY', 'AS', 'AT', 'AVG', 'BEGIN', 'BETWEEN',
  'BIGINT', 'BIT_LENGTH', 'BLOB', 'BOTH', 'BY', 'CASE', 'CAST', 'CHAR', 'CHAR_LENGTH',
  'CHARACTER', 'CHARACTER_LENGTH', 'CHECK', 'CLOSE', 'COLLATE', 'COLUMN', 'COMMIT',
  'CONNECT', 'CONSTRAINT', 'CORR', 'COUNT', 'COVAR_POP', 'COVAR_SAMP', 'CREATE', 'CROSS',
  'CURRENT', 'CURRENT_CONNECTION', 'CURRENT_DATE', 'CURRENT_ROLE', 'CURRENT_TIME',
  'CURRENT_TIMESTAMP', 'CURRENT_TRANSACTION', 'CURRENT_USER', 'CURSOR', 'DATE', 'DAY',
  'DEC', 'DECFLOAT', 'DECIMAL', 'DECLARE', 'DEFAULT', 'DELETE', 'DELETING', 'DETERMINISTIC',
  'DISCONNECT', 'DISTINCT', 'DOUBLE', 'DROP', 'ELSE', 'END', 'ESCAPE', 'EXECUTE', 'EXISTS',
  'EXTERNAL', 'EXTRACT', 'FALSE', 'FETCH', 'FILTER', 'FLOAT', 'FOR', 'FOREIGN', 'FROM',
  'FULL', 'FUNCTION', 'GDSCODE', 'GLOBAL', 'GRANT', 'GROUP', 'HAVING', 'HOUR', 'IN',
  'INDEX', 'INNER', 'INSENSITIVE', 'INSERT', 'INSERTING', 'INT', 'INT128', 'INTEGER',
  'INTO', 'IS', 'JOIN', 'LEADING', 'LEFT', 'LIKE', 'LOCAL', 'LOCALTIME', 'LOCALTIMESTAMP',
  'LONG', 'LOWER', 'MAX', 'MERGE', 'MIN', 'MINUTE', 'MONTH', 'NATIONAL', 'NATURAL',
  'NCHAR', 'NO', 'NOT', 'NULL', 'NUMERIC', 'OCTET_LENGTH', 'OF', 'OFFSET', 'ON', 'ONLY',
  'OPEN', 'OR', 'ORDER', 'OUTER', 'OVER', 'PARAMETER', 'PLAN', 'POSITION', 'POST_EVENT',
  'PRECISION', 'PRIMARY', 'PROCEDURE', 'RDB$DB_KEY', 'REAL', 'RECORD_VERSION', 'RECREATE',
  'RECURSIVE', 'REFERENCES', 'RELEASE', 'RETURNING_VALUES', 'RETURNS', 'REVOKE', 'RIGHT',
  'ROLLBACK', 'ROW', 'ROW_COUNT', 'ROWS', 'SAVEPOINT', 'SCROLL', 'SECOND', 'SELECT',
  'SENSITIVE', 'SET', 'SIMILAR', 'SMALLINT', 'SOME', 'SQLCODE', 'SQLSTATE', 'START',
  'SUM', 'TABLE', 'THEN', 'TIME', 'TIMESTAMP', 'TIMEZONE_HOUR', 'TIMEZONE_MINUTE', 'TO',
  'TRAILING', 'TRIGGER', 'TRIM', 'TRUE', 'UNION', 'UNIQUE', 'UNKNOWN', 'UPDATE',
  'UPDATING', 'UPPER', 'USER', 'USING', 'VALUE', 'VALUES', 'VARCHAR', 'VARIABLE',
  'VARYING', 'VIEW', 'WHEN', 'WHERE', 'WHILE', 'WITH', 'YEAR',
]);

export function formatCrudIdentifier(name: string): string {
  const trimmed = name.trim();
  if (/^[A-Z][A-Z0-9_$]*$/.test(trimmed) && !RESERVED_FIREBIRD_WORDS.has(trimmed)) {
    return trimmed;
  }
  return quoteSqlIdentifier(trimmed);
}

export type CrudOperation = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'ALL';
export type CrudValueMode = 'LITERALS' | 'PARAMS';

export interface CrudOptions {
  mode?: CrudValueMode;
  includeOrderBy?: boolean;
  limitRows?: number;
  includeOptionalDefaults?: boolean;
  allowUnsafeKeyless?: boolean;
}

export interface CrudOmittedColumn {
  name: string;
  reason: string;
}

export interface CrudGenerationResult {
  sql: string;
  warnings: string[];
  keyMode: 'PRIMARY_KEY' | 'UNIQUE_KEY' | 'NONE';
  keyColumns: string[];
  omittedColumns: CrudOmittedColumn[];
  blockedUnsafeDml: boolean;
}

export function resolveTableKeyColumns(table: TableDef): {
  keyMode: 'PRIMARY_KEY' | 'UNIQUE_KEY' | 'NONE';
  keyColumns: string[];
} {
  const pkConstraint = table.constraints.find((c) => c.type === 'PRIMARY KEY' && c.columns.length > 0);
  if (pkConstraint) {
    return { keyMode: 'PRIMARY_KEY', keyColumns: [...pkConstraint.columns] };
  }
  const pkCols = table.columns.filter((c) => c.primaryKey).map((c) => c.name);
  if (pkCols.length > 0) {
    return { keyMode: 'PRIMARY_KEY', keyColumns: pkCols };
  }
  const uniqueConstraint = table.constraints.find((c) => c.type === 'UNIQUE' && c.columns.length > 0);
  if (uniqueConstraint) {
    return { keyMode: 'UNIQUE_KEY', keyColumns: [...uniqueConstraint.columns] };
  }
  const uniqueIndex = table.indices.find((i) => i.unique && i.active && i.columns.length > 0);
  if (uniqueIndex) {
    return { keyMode: 'UNIQUE_KEY', keyColumns: [...uniqueIndex.columns] };
  }
  return { keyMode: 'NONE', keyColumns: [] };
}

function isBlobType(dataType: string): boolean {
  return /\bBLOB\b/i.test(dataType);
}

function isIdentityOrAutoPk(col: ColumnDef): boolean {
  const dt = (col.dataType || '').toUpperCase();
  const def = (col.defaultValue || '').toUpperCase();
  return def.includes('GEN_ID') || def.includes('NEXT VALUE FOR') || dt.includes('IDENTITY');
}

function sampleValueForColumn(col: ColumnDef, mode: CrudValueMode): string {
  if (mode === 'PARAMS') {
    const cleanParam = col.name.replace(/[^A-Za-z0-9_]/g, '_');
    return `:${cleanParam}`;
  }
  if (col.defaultValue && col.defaultValue.trim().length > 0) {
    return col.defaultValue.trim();
  }
  const dt = (col.dataType || '').toUpperCase();
  if (/\b(INT|SMALLINT|BIGINT|INTEGER|INT128)\b/.test(dt)) return '0';
  if (/\b(NUMERIC|DECIMAL|FLOAT|DOUBLE|DECFLOAT)\b/.test(dt)) return '0.00';
  if (/\bBOOLEAN\b/.test(dt)) return 'FALSE';
  if (/^DATE\b/.test(dt)) return 'CURRENT_DATE';
  if (/^TIME\b/.test(dt) && !/^TIMESTAMP\b/.test(dt)) return 'CURRENT_TIME';
  if (/^TIMESTAMP\b/.test(dt)) return 'CURRENT_TIMESTAMP';
  if (isBlobType(dt)) return col.notNull ? "'' /* BLOB */" : 'NULL /* BLOB */';
  if (/\b(CHAR|VARCHAR)\b/.test(dt)) return col.notNull ? "''" : 'NULL';
  return col.notNull ? "''" : 'NULL';
}

function columnComment(col: ColumnDef): string {
  const notes: string[] = [];
  if (col.primaryKey) notes.push('PK');
  if (col.notNull) notes.push('NOT NULL');
  if (col.defaultValue) notes.push(`DEFAULT ${col.defaultValue}`);
  if (isBlobType(col.dataType)) notes.push('BLOB');
  return notes.length > 0 ? ` -- ${col.dataType} (${notes.join(', ')})` : ` -- ${col.dataType}`;
}

export function generateCrudSql(
  table: TableDef,
  operation: CrudOperation,
  options: CrudOptions = {}
): CrudGenerationResult {
  const mode: CrudValueMode = options.mode ?? 'PARAMS';
  const includeOrderBy = options.includeOrderBy ?? true;
  const limitRows = options.limitRows ?? 100;
  const includeOptionalDefaults = options.includeOptionalDefaults ?? false;
  const allowUnsafeKeyless = options.allowUnsafeKeyless ?? false;

  const warnings: string[] = [];
  const omittedColumns: CrudOmittedColumn[] = [];
  let blockedUnsafeDml = false;

  const qTable = formatCrudIdentifier(table.name);
  const { keyMode, keyColumns } = resolveTableKeyColumns(table);
  const keySet = new Set(keyColumns.map((k) => k.toUpperCase()));

  const buildSelect = (): string => {
    const firstClause = limitRows > 0 ? `FIRST ${Math.floor(limitRows)} ` : '';
    const colList =
      table.columns.length > 0
        ? table.columns.map((c) => `  ${formatCrudIdentifier(c.name)}`).join(',\n')
        : '  *';
    const lines: string[] = [`SELECT ${firstClause}`, colList, `FROM ${qTable}`];
    if (keyColumns.length > 0) {
      const sampleWhere = keyColumns
        .map((k) => {
          const col = table.columns.find((c) => c.name.toUpperCase() === k.toUpperCase());
          const val = col ? sampleValueForColumn(col, mode) : mode === 'PARAMS' ? `:${k}` : '0';
          return `${formatCrudIdentifier(k)} = ${val}`;
        })
        .join(' AND ');
      lines.push(`-- WHERE ${sampleWhere}`);
    } else if (table.columns.length > 0) {
      const firstCol = table.columns[0];
      lines.push(
        `-- WHERE ${formatCrudIdentifier(firstCol.name)} = ${sampleValueForColumn(firstCol, mode)}`
      );
    }
    if (includeOrderBy) {
      const orderCols =
        keyColumns.length > 0
          ? keyColumns.map((k) => formatCrudIdentifier(k)).join(', ')
          : table.columns[0]
            ? formatCrudIdentifier(table.columns[0].name)
            : '';
      if (orderCols) lines.push(`ORDER BY ${orderCols}`);
    }
    return `${lines.join('\n')};`;
  };

  const buildInsert = (): string => {
    const insertCols: ColumnDef[] = [];
    for (const col of table.columns) {
      if (col.computedBy) {
        omittedColumns.push({ name: col.name, reason: 'Coluna calculada (COMPUTED BY)' });
        continue;
      }
      if (isIdentityOrAutoPk(col) && !includeOptionalDefaults) {
        omittedColumns.push({ name: col.name, reason: 'Autoincremento / Generator' });
        continue;
      }
      if (col.defaultValue && !col.primaryKey && !includeOptionalDefaults) {
        omittedColumns.push({
          name: col.name,
          reason: `Possui valor padrão (${col.defaultValue})`,
        });
        continue;
      }
      insertCols.push(col);
    }

    if (insertCols.length === 0) {
      warnings.push(
        `Nenhuma coluna gravável disponível para INSERT em ${table.name}. Marque "Incluir colunas com DEFAULT" para incluir todas.`
      );
      return `-- Nenhuma coluna gravável selecionada para INSERT em ${qTable}.`;
    }

    const colLines = insertCols
      .map((c, idx) => `  ${formatCrudIdentifier(c.name)}${idx < insertCols.length - 1 ? ',' : ''}`)
      .join('\n');
    const valLines = insertCols
      .map(
        (c, idx) =>
          `  ${sampleValueForColumn(c, mode)}${idx < insertCols.length - 1 ? ',' : ''}${columnComment(c)}`
      )
      .join('\n');

    return `INSERT INTO ${qTable} (\n${colLines}\n)\nVALUES (\n${valLines}\n);`;
  };

  const buildWhereForDml = (opName: 'UPDATE' | 'DELETE'): string | null => {
    if (keyMode !== 'NONE' && keyColumns.length > 0) {
      return keyColumns
        .map((k) => {
          const col = table.columns.find((c) => c.name.toUpperCase() === k.toUpperCase());
          const val = col ? sampleValueForColumn(col, mode) : mode === 'PARAMS' ? `:${k}` : '0';
          return `  ${formatCrudIdentifier(k)} = ${val}`;
        })
        .join('\n  AND ');
    }

    warnings.push(
      `Tabela ${table.name} não possui Chave Primária nem índice/restrição UNIQUE ativa. ${opName} sem chave segura foi bloqueado por segurança.`
    );
    if (!allowUnsafeKeyless) {
      blockedUnsafeDml = true;
      return null;
    }

    const candidate = table.columns.find((c) => !c.computedBy && !isBlobType(c.dataType));
    if (!candidate) {
      blockedUnsafeDml = true;
      return null;
    }
    return `  ${formatCrudIdentifier(candidate.name)} = ${sampleValueForColumn(candidate, mode)} /* CONFIRME O FILTRO MANUALMENTE — TABELA SEM PK */`;
  };

  const buildUpdate = (): string => {
    const whereClause = buildWhereForDml('UPDATE');
    if (!whereClause) {
      return `-- [BLOQUEADO POR SEGURANÇA] UPDATE em ${qTable}\n-- A tabela não possui Chave Primária ou chave UNIQUE confiável.\n-- Marque "Permitir template sem chave segura" para gerar um modelo com filtro manual.`;
    }

    const updatable = table.columns.filter(
      (c) => !c.computedBy && !keySet.has(c.name.toUpperCase())
    );
    const setCols = updatable.length > 0 ? updatable : table.columns.filter((c) => !c.computedBy);
    if (setCols.length === 0) {
      warnings.push(`Tabela ${table.name} não possui colunas atualizáveis.`);
      return `-- Nenhuma coluna atualizável em ${qTable}.`;
    }

    const setLines = setCols
      .map(
        (c, idx) =>
          `  ${formatCrudIdentifier(c.name)} = ${sampleValueForColumn(c, mode)}${
            idx < setCols.length - 1 ? ',' : ''
          }${columnComment(c)}`
      )
      .join('\n');

    return `UPDATE ${qTable}\nSET\n${setLines}\nWHERE\n${whereClause};`;
  };

  const buildDelete = (): string => {
    const whereClause = buildWhereForDml('DELETE');
    if (!whereClause) {
      return `-- [BLOQUEADO POR SEGURANÇA] DELETE em ${qTable}\n-- A tabela não possui Chave Primária ou chave UNIQUE confiável.\n-- Marque "Permitir template sem chave segura" para gerar um modelo com filtro manual.`;
    }
    return `DELETE FROM ${qTable}\nWHERE\n${whereClause};`;
  };

  let sql = '';
  if (operation === 'SELECT') {
    sql = buildSelect();
  } else if (operation === 'INSERT') {
    sql = buildInsert();
  } else if (operation === 'UPDATE') {
    sql = buildUpdate();
  } else if (operation === 'DELETE') {
    sql = buildDelete();
  } else {
    const parts = [
      `/* === SELECT: ${table.name} === */\n${buildSelect()}`,
      `/* === INSERT: ${table.name} === */\n${buildInsert()}`,
      `/* === UPDATE: ${table.name} === */\n${buildUpdate()}`,
      `/* === DELETE: ${table.name} === */\n${buildDelete()}`,
    ];
    sql = parts.join('\n\n');
  }

  // Deduplicate warnings and omittedColumns
  const uniqueWarnings = Array.from(new Set(warnings));
  const seenOmitted = new Set<string>();
  const uniqueOmitted = omittedColumns.filter((o) => {
    if (seenOmitted.has(o.name)) return false;
    seenOmitted.add(o.name);
    return true;
  });

  return {
    sql,
    warnings: uniqueWarnings,
    keyMode,
    keyColumns,
    omittedColumns: uniqueOmitted,
    blockedUnsafeDml,
  };
}

export function generateCrudForTables(
  tables: TableDef[],
  operation: CrudOperation,
  options: CrudOptions = {}
): CrudGenerationResult {
  if (tables.length === 0) {
    return {
      sql: '',
      warnings: ['Nenhuma tabela selecionada.'],
      keyMode: 'NONE',
      keyColumns: [],
      omittedColumns: [],
      blockedUnsafeDml: false,
    };
  }
  if (tables.length === 1) {
    return generateCrudSql(tables[0], operation, options);
  }

  const results = tables.map((t) => ({
    table: t,
    res: generateCrudSql(t, operation, options),
  }));

  const sql = results
    .map(({ table, res }) => `/* ==================== ${table.name} ==================== */\n${res.sql}`)
    .join('\n\n');

  const warnings = Array.from(new Set(results.flatMap((r) => r.res.warnings)));
  const omittedColumns = results.flatMap(({ table, res }) =>
    res.omittedColumns.map((o) => ({ name: `${table.name}.${o.name}`, reason: o.reason }))
  );

  return {
    sql,
    warnings,
    keyMode: results.every((r) => r.res.keyMode === 'PRIMARY_KEY')
      ? 'PRIMARY_KEY'
      : results.some((r) => r.res.keyMode !== 'NONE')
        ? 'UNIQUE_KEY'
        : 'NONE',
    keyColumns: [],
    omittedColumns,
    blockedUnsafeDml: results.some((r) => r.res.blockedUnsafeDml),
  };
}
