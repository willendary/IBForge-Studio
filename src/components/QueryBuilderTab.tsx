import React, { useMemo, useState } from 'react';
import {
  Play,
  Terminal,
  Plus,
  Trash2,
  Link2,
  Search,
  Sparkles,
  ArrowUpDown,
  Filter,
} from 'lucide-react';
import { FirebirdDatabase, QueryResult } from '../engine/types';
import {
  AggregateFn,
  buildFirebirdQuerySql,
  detectJoinBetweenTables,
  FilterOperator,
  JoinKind,
  QueryFilterSpec,
  QueryJoinSpec,
  QueryOrderSpec,
  QuerySelectColumn,
} from '../engine/queryBuilder';
import { SqlCodeEditor } from './SqlCodeEditor';
import { handleSimpleGridScrollKeyDown } from '../engine/dataGridNavigation';

interface QueryBuilderTabProps {
  db: FirebirdDatabase;
  onOpenInSql: (sql: string) => void;
  onExecuteQuery: (sql: string) => Promise<QueryResult>;
}

const FILTER_OPERATORS: FilterOperator[] = [
  '=',
  '<>',
  '>',
  '>=',
  '<',
  '<=',
  'CONTAINING',
  'STARTING WITH',
  'LIKE',
  'IN',
  'BETWEEN',
  'IS NULL',
  'IS NOT NULL',
];

const AGGREGATE_OPTIONS: AggregateFn[] = ['NONE', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX'];
const JOIN_KINDS: JoinKind[] = ['INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL OUTER JOIN'];

export const QueryBuilderTab: React.FC<QueryBuilderTabProps> = ({
  db,
  onOpenInSql,
  onExecuteQuery,
}) => {
  const defaultBase = db.tables[0]?.name || '';
  const defaultSecond = db.tables[1]?.name || '';

  const [tableSearch, setTableSearch] = useState('');
  const [baseTable, setBaseTable] = useState<string>(defaultBase);
  const [joins, setJoins] = useState<QueryJoinSpec[]>(() =>
    defaultBase && defaultSecond
      ? [detectJoinBetweenTables(db, [defaultBase], defaultSecond, 'LEFT JOIN')]
      : []
  );

  const [selectColumns, setSelectColumns] = useState<QuerySelectColumn[]>(() => {
    const initial: QuerySelectColumn[] = [];
    const t0 = db.tables[0];
    const t1 = db.tables[1];
    if (t0) {
      t0.columns.slice(0, 3).forEach((c) => {
        initial.push({ column: `${t0.name}.${c.name}`, aggregate: 'NONE' });
      });
    }
    if (t1) {
      t1.columns.slice(0, 2).forEach((c) => {
        initial.push({ column: `${t1.name}.${c.name}`, aggregate: 'NONE' });
      });
    }
    return initial;
  });

  const [distinct, setDistinct] = useState(false);
  const [firstLimit, setFirstLimit] = useState('50');
  const [skipOffset, setSkipOffset] = useState('');
  const [filters, setFilters] = useState<QueryFilterSpec[]>(() => {
    const t0 = db.tables[0];
    const ativoCol = t0?.columns.find((c) => c.name === 'ATIVO');
    if (t0 && ativoCol) {
      return [
        {
          id: 'f-1',
          combinator: 'AND',
          column: `${t0.name}.ATIVO`,
          operator: '=',
          value: "'S'",
        },
      ];
    }
    return [];
  });
  const [havingClause, setHavingClause] = useState('');
  const [orderBy, setOrderBy] = useState<QueryOrderSpec[]>(() => {
    const t0 = db.tables[0];
    return t0 && t0.columns[0]
      ? [{ id: 'o-1', column: `${t0.name}.${t0.columns[0].name}`, direction: 'DESC' }]
      : [];
  });
  const [previewRes, setPreviewRes] = useState<QueryResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);

  const activeTables = useMemo(
    () => (baseTable ? [baseTable, ...joins.map((j) => j.table)] : []),
    [baseTable, joins]
  );

  const filteredTableList = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return q ? db.tables.filter((t) => t.name.toLowerCase().includes(q)) : db.tables;
  }, [db.tables, tableSearch]);

  const allAvailableCols = useMemo(() => {
    return activeTables.flatMap((tName) => {
      const t = db.tables.find((x) => x.name === tName);
      return t ? t.columns.map((c) => `${t.name}.${c.name}`) : [];
    });
  }, [db.tables, activeTables]);

  const tableColsMap = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const t of db.tables) {
      map[t.name] = t.columns.map((c) => `${t.name}.${c.name}`);
    }
    return map;
  }, [db.tables]);

  const hasAggregates = useMemo(
    () => selectColumns.some((c) => c.aggregate !== 'NONE'),
    [selectColumns]
  );

  const toggleTable = (tName: string) => {
    if (tName === baseTable) {
      const nextBase = joins[0]?.table || '';
      const nextJoins = joins.slice(1);
      setBaseTable(nextBase);
      setJoins(nextJoins);
      setSelectColumns((cols) => cols.filter((c) => !c.column.startsWith(`${tName}.`)));
      return;
    }

    if (joins.some((j) => j.table === tName)) {
      setJoins((prev) => prev.filter((j) => j.table !== tName));
      setSelectColumns((cols) => cols.filter((c) => !c.column.startsWith(`${tName}.`)));
      return;
    }

    if (!baseTable) {
      setBaseTable(tName);
      const t = db.tables.find((x) => x.name === tName);
      if (t) {
        setSelectColumns(
          t.columns.slice(0, 4).map((c) => ({ column: `${t.name}.${c.name}`, aggregate: 'NONE' }))
        );
      }
      return;
    }

    const newJoin = detectJoinBetweenTables(db, activeTables, tName, 'LEFT JOIN');
    setJoins((prev) => [...prev, newJoin]);
  };

  const toggleColumn = (qualified: string) => {
    setSelectColumns((prev) => {
      if (prev.some((c) => c.column === qualified)) {
        return prev.filter((c) => c.column !== qualified);
      }
      return [...prev, { column: qualified, aggregate: 'NONE' }];
    });
  };

  const updateColumnAggregate = (qualified: string, aggregate: AggregateFn) => {
    setSelectColumns((prev) =>
      prev.map((c) => (c.column === qualified ? { ...c, aggregate } : c))
    );
  };

  const updateColumnAlias = (qualified: string, alias: string) => {
    setSelectColumns((prev) =>
      prev.map((c) => (c.column === qualified ? { ...c, alias } : c))
    );
  };

  const generatedSql = useMemo(
    () =>
      buildFirebirdQuerySql({
        baseTable,
        joins,
        selectColumns,
        distinct,
        filters,
        havingClause,
        orderBy,
        firstLimit,
        skipOffset,
      }),
    [baseTable, joins, selectColumns, distinct, filters, havingClause, orderBy, firstLimit, skipOffset]
  );

  const handleRun = async () => {
    setIsRunning(true);
    try {
      setPreviewRes(await onExecuteQuery(generatedSql));
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div data-testid="query-builder-tab" className="flex flex-col h-full min-h-0 p-4 gap-3 overflow-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
            Construtor Visual de Consultas (Query Builder)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Monte consultas com JOINs editáveis via FK, filtros compostos (AND/OR, IN, BETWEEN, NULL), agregações e GROUP BY automático.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isRunning || !baseTable}
            onClick={() => void handleRun()}
            className="px-3 py-1.5 text-xs font-semibold rounded ibf-accent-btn disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            {isRunning ? 'Executando...' : 'Executar Consulta'}
          </button>
          <button
            type="button"
            disabled={!baseTable}
            onClick={() => onOpenInSql(generatedSql)}
            className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Terminal className="w-3.5 h-3.5" /> Abrir no Editor SQL
          </button>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
        {/* Left column: Tables & Pagination/Options */}
        <div className="lg:col-span-3 border border-slate-200 dark:border-slate-800 rounded-md p-3 space-y-3 bg-slate-50/70 dark:bg-slate-900/80">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Tabelas ({activeTables.length}/{db.tables.length})
            </span>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Filtrar tabelas..."
              aria-label="Filtrar tabelas no Query Builder"
              className="w-full pl-7 pr-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
            />
          </div>

          <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
            {filteredTableList.length === 0 ? (
              <div className="text-[11px] text-slate-400 py-2">Nenhuma tabela encontrada.</div>
            ) : (
              filteredTableList.map((t) => {
                const isSelected = activeTables.includes(t.name);
                const isBase = t.name === baseTable;
                return (
                  <label
                    key={t.name}
                    className={`flex items-center justify-between gap-2 px-2 py-1 rounded cursor-pointer font-mono transition-colors ${
                      isSelected
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-slate-900 dark:text-slate-100'
                        : 'hover:bg-slate-200/60 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleTable(t.name)}
                      />
                      <span className="truncate">{t.name}</span>
                    </span>
                    {isBase && (
                      <span className="text-[10px] font-sans font-semibold text-blue-700 dark:text-blue-300 shrink-0">
                        FROM
                      </span>
                    )}
                  </label>
                );
              })
            )}
          </div>

          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={distinct}
                onChange={(e) => setDistinct(e.target.checked)}
              />
              <span>SELECT DISTINCT (sem duplicatas)</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">FIRST (Limite)</label>
                <input
                  type="number"
                  min={0}
                  value={firstLimit}
                  onChange={(e) => setFirstLimit(e.target.value)}
                  placeholder="Ex: 50"
                  aria-label="Limite FIRST"
                  className="w-full px-2 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">SKIP (Offset)</label>
                <input
                  type="number"
                  min={0}
                  value={skipOffset}
                  onChange={(e) => setSkipOffset(e.target.value)}
                  placeholder="Ex: 0"
                  aria-label="Offset SKIP"
                  className="w-full px-2 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono tabular-nums"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right column: Selected Tables/Columns, JOINs, WHERE/HAVING, ORDER BY */}
        <div className="lg:col-span-9 space-y-3">
          {/* Selected Table Column Pickers with Aggregate support */}
          {activeTables.length === 0 ? (
            <div className="p-6 border border-dashed border-slate-300 dark:border-slate-700 rounded-md text-center text-slate-500">
              Marque uma ou mais tabelas à esquerda para começar a montar sua consulta visualmente.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {activeTables.map((tName) => {
                const t = db.tables.find((x) => x.name === tName);
                if (!t) return null;
                return (
                  <div
                    key={t.name}
                    className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden bg-white dark:bg-slate-950"
                  >
                    <div className="px-3 py-1.5 bg-slate-800 text-white font-mono font-semibold text-xs flex items-center justify-between">
                      <span className="truncate">{t.name}</span>
                      <span className="text-[10px] font-sans text-slate-300">
                        {t.name === baseTable ? 'Principal' : 'JOIN'}
                      </span>
                    </div>
                    <div className="p-2 max-h-48 overflow-y-auto space-y-1">
                      {t.columns.map((c) => {
                        const qName = `${t.name}.${c.name}`;
                        const selectedSpec = selectColumns.find((sc) => sc.column === qName);
                        return (
                          <div
                            key={c.name}
                            className="flex items-center justify-between gap-1.5 text-[11px] font-mono"
                          >
                            <label className="flex items-center gap-1.5 cursor-pointer min-w-0 flex-1">
                              <input
                                type="checkbox"
                                checked={Boolean(selectedSpec)}
                                onChange={() => toggleColumn(qName)}
                              />
                              <span className="truncate">{c.name}</span>
                            </label>
                            {selectedSpec && (
                              <select
                                aria-label={`Agregação para ${qName}`}
                                value={selectedSpec.aggregate}
                                onChange={(e) =>
                                  updateColumnAggregate(qName, e.target.value as AggregateFn)
                                }
                                className="px-1 py-0.5 text-[10px] border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-900 shrink-0"
                              >
                                {AGGREGATE_OPTIONS.map((agg) => (
                                  <option key={agg} value={agg}>
                                    {agg === 'NONE' ? 'Coluna' : agg}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Visual Per-Table JOIN Configuration */}
          {joins.length > 0 && (
            <div className="p-3 border border-slate-200 dark:border-slate-800 rounded-md space-y-2 bg-white dark:bg-slate-950">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                <Link2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Relacionamentos (JOINs)</span>
              </div>
              <div className="space-y-2">
                {joins.map((j, idx) => {
                  const prevTables = [baseTable, ...joins.slice(0, idx).map((x) => x.table)];
                  const prevCols = prevTables.flatMap((tn) => tableColsMap[tn] || []);
                  const curCols = tableColsMap[j.table] || [];
                  return (
                    <div
                      key={j.id}
                      data-testid={`qb-join-row-${j.table}`}
                      className="flex flex-wrap items-center gap-2 p-2 rounded bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800"
                    >
                      <select
                        aria-label={`Tipo de JOIN para ${j.table}`}
                        value={j.joinType}
                        onChange={(e) =>
                          setJoins((prev) =>
                            prev.map((x) =>
                              x.id === j.id ? { ...x, joinType: e.target.value as JoinKind } : x
                            )
                          )
                        }
                        className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
                      >
                        {JOIN_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {kind}
                          </option>
                        ))}
                      </select>
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {j.table}
                      </span>
                      <span className="text-slate-400 font-mono">ON</span>
                      <select
                        aria-label={`Coluna esquerda do JOIN ${j.table}`}
                        value={j.leftColumn}
                        onChange={(e) =>
                          setJoins((prev) =>
                            prev.map((x) => (x.id === j.id ? { ...x, leftColumn: e.target.value } : x))
                          )
                        }
                        className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
                      >
                        {Array.from(new Set([j.leftColumn, ...curCols, ...prevCols])).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <span className="font-mono text-slate-500">=</span>
                      <select
                        aria-label={`Coluna direita do JOIN ${j.table}`}
                        value={j.rightColumn}
                        onChange={(e) =>
                          setJoins((prev) =>
                            prev.map((x) =>
                              x.id === j.id ? { ...x, rightColumn: e.target.value } : x
                            )
                          )
                        }
                        className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
                      >
                        {Array.from(new Set([j.rightColumn, ...prevCols, ...curCols])).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      {j.autoDetected && (
                        <span className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1 ml-auto">
                          <Sparkles className="w-3 h-3" /> FK detectada
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Aggregates / Aliases & HAVING when active */}
          {hasAggregates && (
            <div className="p-3 border border-slate-200 dark:border-slate-800 rounded-md space-y-2 bg-white dark:bg-slate-950">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Agregações, GROUP BY Automático &amp; HAVING
                </span>
                <span className="text-[11px] text-slate-500">
                  Colunas sem agregação entram automaticamente no GROUP BY
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {selectColumns
                  .filter((c) => c.aggregate !== 'NONE')
                  .map((c) => (
                    <div
                      key={c.column}
                      className="flex items-center gap-1.5 px-2 py-1 rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px]"
                    >
                      <span>
                        {c.aggregate}({c.column}) AS
                      </span>
                      <input
                        type="text"
                        value={c.alias || ''}
                        onChange={(e) => updateColumnAlias(c.column, e.target.value)}
                        placeholder={`${c.aggregate}_${c.column.split('.').pop()}`}
                        aria-label={`Alias para ${c.aggregate} de ${c.column}`}
                        className="w-28 px-1.5 py-0.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                      />
                    </div>
                  ))}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <span className="font-mono text-slate-500">HAVING</span>
                <input
                  type="text"
                  value={havingClause}
                  onChange={(e) => setHavingClause(e.target.value)}
                  placeholder="Ex: SUM(PEDIDOS.VALOR_TOTAL) > 1000"
                  aria-label="Cláusula HAVING"
                  className="flex-1 px-2 py-1 font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
            </div>
          )}

          {/* Advanced WHERE Filters & Multi-column ORDER BY */}
          <div className="p-3 border border-slate-200 dark:border-slate-800 rounded-md space-y-2.5 bg-white dark:bg-slate-950">
            <div className="flex items-center justify-between">
              <span className="font-semibold flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-slate-500" />
                Filtros Avançados (WHERE)
              </span>
              <button
                type="button"
                onClick={() =>
                  setFilters((p) => [
                    ...p,
                    {
                      id: `f-${Date.now()}`,
                      combinator: 'AND',
                      column: allAvailableCols[0] || '',
                      operator: '=',
                      value: '',
                    },
                  ])
                }
                className="text-blue-700 dark:text-blue-400 hover:underline flex items-center gap-1 font-medium"
              >
                <Plus className="w-3 h-3" /> Adicionar Critério
              </button>
            </div>

            {filters.length === 0 ? (
              <div className="text-[11px] text-slate-400">
                Nenhum filtro WHERE ativo. Clique em "Adicionar Critério" para filtrar resultados.
              </div>
            ) : (
              filters.map((f, idx) => {
                const isNullOp = f.operator === 'IS NULL' || f.operator === 'IS NOT NULL';
                const isBetween = f.operator === 'BETWEEN';
                return (
                  <div key={f.id} className="flex flex-wrap items-center gap-2">
                    {idx === 0 ? (
                      <span className="w-14 text-center font-mono text-[11px] text-slate-400">
                        WHERE
                      </span>
                    ) : (
                      <select
                        aria-label={`Operador lógico do filtro ${idx + 1}`}
                        value={f.combinator}
                        onChange={(e) =>
                          setFilters((p) =>
                            p.map((x) =>
                              x.id === f.id ? { ...x, combinator: e.target.value as 'AND' | 'OR' } : x
                            )
                          )
                        }
                        className="w-14 px-1.5 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-slate-50 dark:bg-slate-900"
                      >
                        <option value="AND">AND</option>
                        <option value="OR">OR</option>
                      </select>
                    )}

                    <select
                      aria-label={`Coluna do filtro ${idx + 1}`}
                      value={f.column}
                      onChange={(e) =>
                        setFilters((p) =>
                          p.map((x) => (x.id === f.id ? { ...x, column: e.target.value } : x))
                        )
                      }
                      className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
                    >
                      {allAvailableCols.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label={`Operador do filtro ${idx + 1}`}
                      value={f.operator}
                      onChange={(e) =>
                        setFilters((p) =>
                          p.map((x) =>
                            x.id === f.id ? { ...x, operator: e.target.value as FilterOperator } : x
                          )
                        )
                      }
                      className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
                    >
                      {FILTER_OPERATORS.map((op) => (
                        <option key={op} value={op}>
                          {op}
                        </option>
                      ))}
                    </select>

                    {!isNullOp && (
                      <input
                        value={f.value}
                        onChange={(e) =>
                          setFilters((p) =>
                            p.map((x) => (x.id === f.id ? { ...x, value: e.target.value } : x))
                          )
                        }
                        placeholder={
                          f.operator === 'IN'
                            ? "'SP', 'RJ', 'MG'"
                            : isBetween
                              ? 'Valor inicial'
                              : "'valor' ou número"
                        }
                        aria-label={`Valor do filtro ${idx + 1}`}
                        className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950 flex-1 min-w-[120px]"
                      />
                    )}

                    {isBetween && (
                      <>
                        <span className="font-mono text-slate-400">AND</span>
                        <input
                          value={f.valueEnd || ''}
                          onChange={(e) =>
                            setFilters((p) =>
                              p.map((x) => (x.id === f.id ? { ...x, valueEnd: e.target.value } : x))
                            )
                          }
                          placeholder="Valor final"
                          aria-label={`Valor final do filtro ${idx + 1}`}
                          className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950 w-36"
                        />
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => setFilters((p) => p.filter((x) => x.id !== f.id))}
                      aria-label={`Remover critério ${idx + 1}`}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}

            {/* Multi-column ORDER BY */}
            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                  <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
                  Ordenação (ORDER BY)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setOrderBy((p) => [
                      ...p,
                      { id: `o-${Date.now()}`, column: allAvailableCols[0] || '', direction: 'ASC' },
                    ])
                  }
                  className="text-blue-700 dark:text-blue-400 hover:underline flex items-center gap-1 font-medium"
                >
                  <Plus className="w-3 h-3" /> Adicionar Ordenação
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {orderBy.map((o, idx) => (
                  <div
                    key={o.id}
                    className="flex items-center gap-1.5 p-1 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                  >
                    <select
                      aria-label={`Coluna de ordenação ${idx + 1}`}
                      value={o.column}
                      onChange={(e) =>
                        setOrderBy((p) =>
                          p.map((x) => (x.id === o.id ? { ...x, column: e.target.value } : x))
                        )
                      }
                      className="px-1.5 py-0.5 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
                    >
                      <option value="">(nenhuma)</option>
                      {allAvailableCols.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`Direção de ordenação ${idx + 1}`}
                      value={o.direction}
                      onChange={(e) =>
                        setOrderBy((p) =>
                          p.map((x) =>
                            x.id === o.id ? { ...x, direction: e.target.value as 'ASC' | 'DESC' } : x
                          )
                        )
                      }
                      className="px-1.5 py-0.5 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
                    >
                      <option value="ASC">ASC</option>
                      <option value="DESC">DESC</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setOrderBy((p) => p.filter((x) => x.id !== o.id))}
                      aria-label={`Remover ordenação ${idx + 1}`}
                      className="p-0.5 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live SQL Preview */}
      <div className="h-44 shrink-0">
        <SqlCodeEditor
          value={generatedSql}
          readOnly
          ariaLabel="SQL gerado pelo Query Builder"
          minHeight="160px"
        />
      </div>

      {/* Live Preview Table */}
      {previewRes && (
        <div
          tabIndex={0}
          onKeyDown={(e) => handleSimpleGridScrollKeyDown(e, e.currentTarget)}
          className="border border-slate-200 dark:border-slate-800 rounded-md overflow-auto max-h-60 focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-500/50"
        >
          {!previewRes.success ? (
            <div role="alert" className="p-3 text-xs text-red-700 dark:text-red-300 font-mono ibf-shake-error">
              {previewRes.error}
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 font-mono sticky top-0">
                <tr>
                  {previewRes.columns.map((c) => (
                    <th key={c.name} className="px-3 py-1.5 font-semibold whitespace-nowrap">
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                {previewRes.rows.map((r, i) => (
                  <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                    {previewRes.columns.map((c) => (
                      <td key={c.name} className="px-3 py-1.5 whitespace-nowrap">
                        {r[c.name] === null ? (
                          <i className="text-slate-400">NULL</i>
                        ) : (
                          String(r[c.name])
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
};
