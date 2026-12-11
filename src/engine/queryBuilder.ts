import { FirebirdDatabase } from './types';

export type JoinKind = 'INNER JOIN' | 'LEFT JOIN' | 'RIGHT JOIN' | 'FULL OUTER JOIN';

export type FilterOperator =
  | '='
  | '<>'
  | '>'
  | '>='
  | '<'
  | '<='
  | 'CONTAINING'
  | 'STARTING WITH'
  | 'LIKE'
  | 'IN'
  | 'BETWEEN'
  | 'IS NULL'
  | 'IS NOT NULL';

export type AggregateFn = 'NONE' | 'COUNT' | 'SUM' | 'AVG' | 'MIN' | 'MAX';

export interface QueryJoinSpec {
  id: string;
  table: string;
  joinType: JoinKind;
  leftColumn: string;  // e.g. PEDIDOS.CLIENTE_ID
  rightColumn: string; // e.g. CLIENTES.ID
  autoDetected?: boolean;
}

export interface QuerySelectColumn {
  column: string; // e.g. CLIENTES.NOME
  aggregate: AggregateFn;
  alias?: string;
}

export interface QueryFilterSpec {
  id: string;
  combinator: 'AND' | 'OR';
  column: string;
  operator: FilterOperator;
  value: string;
  valueEnd?: string; // used for BETWEEN
}

export interface QueryOrderSpec {
  id: string;
  column: string;
  direction: 'ASC' | 'DESC';
}

export interface QueryBuilderState {
  baseTable: string;
  joins: QueryJoinSpec[];
  selectColumns: QuerySelectColumn[];
  distinct: boolean;
  filters: QueryFilterSpec[];
  havingClause: string;
  orderBy: QueryOrderSpec[];
  firstLimit: string;
  skipOffset: string;
}

export function detectJoinBetweenTables(
  db: FirebirdDatabase,
  existingTables: string[],
  newTableName: string,
  defaultJoinType: JoinKind = 'LEFT JOIN'
): QueryJoinSpec {
  const newTable = db.tables.find((t) => t.name === newTableName);
  for (const prevName of existingTables) {
    const prevTable = db.tables.find((t) => t.name === prevName);
    const fkNew = newTable?.constraints.find((c) => c.type === 'FOREIGN KEY' && c.refTable === prevName);
    if (fkNew) {
      return {
        id: `join-${newTableName}-${prevName}`,
        table: newTableName,
        joinType: defaultJoinType,
        leftColumn: `${newTableName}.${fkNew.columns[0]}`,
        rightColumn: `${prevName}.${fkNew.refColumns?.[0] || 'ID'}`,
        autoDetected: true,
      };
    }
    const fkPrev = prevTable?.constraints.find((c) => c.type === 'FOREIGN KEY' && c.refTable === newTableName);
    if (fkPrev) {
      return {
        id: `join-${newTableName}-${prevName}`,
        table: newTableName,
        joinType: defaultJoinType,
        leftColumn: `${prevName}.${fkPrev.columns[0]}`,
        rightColumn: `${newTableName}.${fkPrev.refColumns?.[0] || 'ID'}`,
        autoDetected: true,
      };
    }
  }

  const baseName = existingTables[0] || newTableName;
  const newPk = newTable?.columns.find((c) => c.primaryKey)?.name || newTable?.columns[0]?.name || 'ID';
  const baseTableObj = db.tables.find((t) => t.name === baseName);
  const basePk = baseTableObj?.columns.find((c) => c.primaryKey)?.name || baseTableObj?.columns[0]?.name || 'ID';

  return {
    id: `join-${newTableName}-${baseName}`,
    table: newTableName,
    joinType: defaultJoinType,
    leftColumn: `${newTableName}.${newPk}`,
    rightColumn: `${baseName}.${basePk}`,
    autoDetected: false,
  };
}

function formatFilterPredicate(f: QueryFilterSpec): string | null {
  if (!f.column.trim()) return null;
  if (f.operator === 'IS NULL' || f.operator === 'IS NOT NULL') {
    return `${f.column} ${f.operator}`;
  }
  const val = f.value.trim();
  if (!val) return null;

  if (f.operator === 'BETWEEN') {
    const valEnd = (f.valueEnd || '').trim();
    if (!valEnd) return null;
    return `${f.column} BETWEEN ${val} AND ${valEnd}`;
  }

  if (f.operator === 'IN') {
    const cleaned = val.startsWith('(') && val.endsWith(')') ? val : `(${val})`;
    return `${f.column} IN ${cleaned}`;
  }

  return `${f.column} ${f.operator} ${val}`;
}

export function buildFirebirdQuerySql(state: QueryBuilderState): string {
  if (!state.baseTable) {
    return '-- Selecione ao menos uma tabela para montar a consulta SQL.';
  }

  const firstNum = Number(state.firstLimit);
  const skipNum = Number(state.skipOffset);
  const paginationParts: string[] = [];
  if (state.firstLimit.trim() !== '' && Number.isFinite(firstNum) && firstNum > 0) {
    paginationParts.push(`FIRST ${Math.floor(firstNum)}`);
  }
  if (state.skipOffset.trim() !== '' && Number.isFinite(skipNum) && skipNum > 0) {
    paginationParts.push(`SKIP ${Math.floor(skipNum)}`);
  }
  if (state.distinct) {
    paginationParts.push('DISTINCT');
  }
  const selectModifier = paginationParts.length > 0 ? ` ${paginationParts.join(' ')}` : '';

  const hasAggregates = state.selectColumns.some((c) => c.aggregate !== 'NONE');
  const groupByCols: string[] = [];

  const projectionLines =
    state.selectColumns.length > 0
      ? state.selectColumns.map((col) => {
          const cleanAlias = col.alias?.trim();
          if (col.aggregate !== 'NONE') {
            const expr = `${col.aggregate}(${col.column})`;
            const fallbackAlias = `${col.aggregate}_${col.column.split('.').pop() || 'VAL'}`;
            return `${expr} AS ${cleanAlias || fallbackAlias}`;
          }
          if (hasAggregates) {
            groupByCols.push(col.column);
          }
          return cleanAlias ? `${col.column} AS ${cleanAlias}` : col.column;
        })
      : ['*'];

  const fromLines: string[] = [`FROM ${state.baseTable}`];
  for (const j of state.joins) {
    const left = j.leftColumn.trim() || `${j.table}.ID`;
    const right = j.rightColumn.trim() || `${state.baseTable}.ID`;
    fromLines.push(`${j.joinType} ${j.table} ON ${left} = ${right}`);
  }

  const validPredicates: { combinator: 'AND' | 'OR'; sql: string }[] = [];
  for (const f of state.filters) {
    const pred = formatFilterPredicate(f);
    if (pred) {
      validPredicates.push({ combinator: f.combinator, sql: pred });
    }
  }

  let wherePart = '';
  if (validPredicates.length > 0) {
    const clauses = validPredicates.map((p, idx) =>
      idx === 0 ? p.sql : `  ${p.combinator} ${p.sql}`
    );
    wherePart = `\nWHERE ${clauses.join('\n')}`;
  }

  const groupByPart =
    hasAggregates && groupByCols.length > 0
      ? `\nGROUP BY ${Array.from(new Set(groupByCols)).join(', ')}`
      : '';

  const havingPart =
    hasAggregates && state.havingClause.trim()
      ? `\nHAVING ${state.havingClause.trim()}`
      : '';

  const validOrders = state.orderBy.filter((o) => o.column.trim() !== '');
  const orderPart =
    validOrders.length > 0
      ? `\nORDER BY ${validOrders.map((o) => `${o.column} ${o.direction}`).join(', ')}`
      : '';

  return `SELECT${selectModifier}\n  ${projectionLines.join(',\n  ')}\n${fromLines.join('\n')}${wherePart}${groupByPart}${havingPart}${orderPart};`;
}
