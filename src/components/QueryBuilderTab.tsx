import React, { useMemo, useState } from 'react';
import { Play, Terminal, Plus, Trash2 } from 'lucide-react';
import { FirebirdDatabase, QueryResult } from '../engine/types';
import { SqlCodeEditor } from './SqlCodeEditor';

interface QueryBuilderTabProps {
  db: FirebirdDatabase;
  onOpenInSql: (sql: string) => void;
  onExecuteQuery: (sql: string) => Promise<QueryResult>;
}

interface FilterRow {
  id: string;
  column: string;
  operator: string;
  value: string;
}

export const QueryBuilderTab: React.FC<QueryBuilderTabProps> = ({ db, onOpenInSql, onExecuteQuery }) => {
  const [selectedTables, setSelectedTables] = useState<string[]>(['CLIENTES', 'PEDIDOS']);
  const [selectedCols, setSelectedCols] = useState<string[]>([
    'CLIENTES.NOME',
    'CLIENTES.UF',
    'PEDIDOS.DATA_PEDIDO',
    'PEDIDOS.STATUS',
    'PEDIDOS.VALOR_TOTAL',
  ]);
  const [joinType, setJoinType] = useState<'INNER JOIN' | 'LEFT JOIN' | 'RIGHT JOIN'>('LEFT JOIN');
  const [filters, setFilters] = useState<FilterRow[]>([
    { id: 'f-1', column: 'CLIENTES.ATIVO', operator: '=', value: "'S'" },
  ]);
  const [orderByCol, setOrderByCol] = useState('PEDIDOS.VALOR_TOTAL');
  const [orderDir, setOrderDir] = useState<'ASC' | 'DESC'>('DESC');
  const [limitFirst, setLimitFirst] = useState('50');
  const [previewRes, setPreviewRes] = useState<QueryResult | null>(null);

  const toggleTable = (tName: string) => {
    setSelectedTables((prev) => {
      if (prev.includes(tName)) {
        setSelectedCols((cols) => cols.filter((c) => !c.startsWith(`${tName}.`)));
        return prev.filter((x) => x !== tName);
      }
      return [...prev, tName];
    });
  };

  const toggleCol = (qualified: string) => {
    setSelectedCols((prev) =>
      prev.includes(qualified) ? prev.filter((x) => x !== qualified) : [...prev, qualified]
    );
  };

  const allAvailableCols = useMemo(() => {
    return selectedTables.flatMap((tName) => {
      const t = db.tables.find((x) => x.name === tName);
      return t ? t.columns.map((c) => `${t.name}.${c.name}`) : [];
    });
  }, [db.tables, selectedTables]);

  const generatedSql = useMemo(() => {
    if (selectedTables.length === 0) return '-- Selecione ao menos uma tabela acima.';
    const colsPart = selectedCols.length > 0 ? selectedCols.join(',\n  ') : '*';
    const firstPart = limitFirst && Number(limitFirst) > 0 ? `FIRST ${limitFirst} ` : '';

    const fromLines: string[] = [`FROM ${selectedTables[0]}`];
    for (let i = 1; i < selectedTables.length; i++) {
      const curName = selectedTables[i];
      const curTable = db.tables.find((t) => t.name === curName);
      // Try finding FK link with any previously joined table
      let onCond = '';
      for (let j = 0; j < i; j++) {
        const prevName = selectedTables[j];
        const prevTable = db.tables.find((t) => t.name === prevName);
        const fkCur = curTable?.constraints.find((c) => c.type === 'FOREIGN KEY' && c.refTable === prevName);
        if (fkCur) {
          onCond = `${curName}.${fkCur.columns[0]} = ${prevName}.${fkCur.refColumns?.[0] || 'ID'}`;
          break;
        }
        const fkPrev = prevTable?.constraints.find((c) => c.type === 'FOREIGN KEY' && c.refTable === curName);
        if (fkPrev) {
          onCond = `${prevName}.${fkPrev.columns[0]} = ${curName}.${fkPrev.refColumns?.[0] || 'ID'}`;
          break;
        }
      }
      if (!onCond) onCond = `${curName}.ID = ${selectedTables[0]}.ID`;
      fromLines.push(`${joinType} ${curName} ON ${onCond}`);
    }

    const activeFilters = filters.filter((f) => f.column && f.value.trim() !== '');
    const wherePart =
      activeFilters.length > 0
        ? `\nWHERE ${activeFilters.map((f) => `${f.column} ${f.operator} ${f.value}`).join('\n  AND ')}`
        : '';

    const orderPart = orderByCol && allAvailableCols.includes(orderByCol) ? `\nORDER BY ${orderByCol} ${orderDir}` : '';

    return `SELECT ${firstPart}\n  ${colsPart}\n${fromLines.join('\n')}${wherePart}${orderPart};`;
  }, [db.tables, selectedTables, selectedCols, joinType, filters, orderByCol, orderDir, limitFirst, allAvailableCols]);

  const handleRun = async () => {
    setPreviewRes(await onExecuteQuery(generatedSql));
  };

  return (
    <div className="flex flex-col h-full min-h-0 p-4 gap-3 overflow-auto">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
            Construtor Visual de Consultas (Query Builder)
          </h2>
          <p className="text-xs text-slate-500">
            Selecione tabelas, campos, joins automáticos via FK e filtros WHERE para gerar Firebird SQL.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRun}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5 fill-current" /> Executar Consulta
          </button>
          <button
            type="button"
            onClick={() => onOpenInSql(generatedSql)}
            className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <Terminal className="w-3.5 h-3.5" /> Abrir no Editor SQL
          </button>
        </div>
      </div>

      {/* Table Selector & Visual Columns Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-3 text-xs">
        <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 space-y-2 bg-slate-50 dark:bg-slate-900">
          <div className="font-semibold text-slate-800 dark:text-slate-200">Tabelas Disponíveis</div>
          <div className="space-y-1">
            {db.tables.map((t) => (
              <label key={t.name} className="flex items-center gap-2 cursor-pointer font-mono">
                <input
                  type="checkbox"
                  checked={selectedTables.includes(t.name)}
                  onChange={() => toggleTable(t.name)}
                />
                <span>{t.name}</span>
              </label>
            ))}
          </div>
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Tipo de JOIN</label>
              <select
                value={joinType}
                onChange={(e) => setJoinType(e.target.value as 'INNER JOIN' | 'LEFT JOIN' | 'RIGHT JOIN')}
                className="w-full px-2 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
              >
                <option value="INNER JOIN">INNER JOIN</option>
                <option value="LEFT JOIN">LEFT JOIN</option>
                <option value="RIGHT JOIN">RIGHT JOIN</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">FIRST (Limite de linhas)</label>
              <input
                type="number"
                value={limitFirst}
                onChange={(e) => setLimitFirst(e.target.value)}
                className="w-full px-2 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
              />
            </div>
          </div>
        </div>

        <div className="lg:col-span-3 space-y-3">
          {/* Selected Table Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {selectedTables.map((tName) => {
              const t = db.tables.find((x) => x.name === tName);
              if (!t) return null;
              return (
                <div key={t.name} className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                  <div className="px-3 py-1.5 bg-slate-800 text-white font-mono font-semibold text-xs">
                    {t.name}
                  </div>
                  <div className="p-2 max-h-44 overflow-auto space-y-1">
                    {t.columns.map((c) => {
                      const qName = `${t.name}.${c.name}`;
                      return (
                        <label key={c.name} className="flex items-center gap-2 font-mono text-[11px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedCols.includes(qName)}
                            onChange={() => toggleCol(qName)}
                          />
                          <span className="truncate">{c.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* WHERE & ORDER BY */}
          <div className="p-3 border border-slate-200 dark:border-slate-800 rounded-md space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Filtros (WHERE) &amp; Ordenação</span>
              <button
                type="button"
                onClick={() =>
                  setFilters((p) => [
                    ...p,
                    { id: `f-${Date.now()}`, column: allAvailableCols[0] || '', operator: '=', value: '' },
                  ])
                }
                className="text-blue-700 dark:text-blue-400 hover:underline flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> Adicionar Critério
              </button>
            </div>
            {filters.map((f) => (
              <div key={f.id} className="flex flex-wrap items-center gap-2">
                <select
                  value={f.column}
                  onChange={(e) =>
                    setFilters((p) => p.map((x) => (x.id === f.id ? { ...x, column: e.target.value } : x)))
                  }
                  className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
                >
                  {allAvailableCols.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  value={f.operator}
                  onChange={(e) =>
                    setFilters((p) => p.map((x) => (x.id === f.id ? { ...x, operator: e.target.value } : x)))
                  }
                  className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
                >
                  <option value="=">=</option>
                  <option value="<>">&lt;&gt;</option>
                  <option value=">">&gt;</option>
                  <option value="<">&lt;</option>
                  <option value="CONTAINING">CONTAINING</option>
                  <option value="LIKE">LIKE</option>
                </select>
                <input
                  value={f.value}
                  onChange={(e) =>
                    setFilters((p) => p.map((x) => (x.id === f.id ? { ...x, value: e.target.value } : x)))
                  }
                  placeholder="'valor' ou número"
                  className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950 flex-1 min-w-[120px]"
                />
                <button
                  type="button"
                  onClick={() => setFilters((p) => p.filter((x) => x.id !== f.id))}
                  aria-label="Remover critério"
                  className="p-1 text-slate-400 hover:text-red-600"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
              <span className="text-slate-500">ORDER BY:</span>
              <select
                value={orderByCol}
                onChange={(e) => setOrderByCol(e.target.value)}
                className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
              >
                <option value="">Sem ordenação</option>
                {allAvailableCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select
                value={orderDir}
                onChange={(e) => setOrderDir(e.target.value as 'ASC' | 'DESC')}
                className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
              >
                <option value="ASC">ASC</option>
                <option value="DESC">DESC</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Live SQL Preview */}
      <div className="h-40 shrink-0">
        <SqlCodeEditor value={generatedSql} readOnly ariaLabel="SQL gerado pelo Query Builder" minHeight="140px" />
      </div>

      {/* Live Preview Table */}
      {previewRes && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-auto max-h-60">
          {!previewRes.success ? (
            <div className="p-3 text-xs text-red-700 font-mono">{previewRes.error}</div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 font-mono sticky top-0">
                <tr>
                  {previewRes.columns.map((c) => (
                    <th key={c.name} className="px-3 py-1.5 font-semibold whitespace-nowrap">{c.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                {previewRes.rows.map((r, i) => (
                  <tr key={i}>
                    {previewRes.columns.map((c) => (
                      <td key={c.name} className="px-3 py-1.5 whitespace-nowrap">
                        {r[c.name] === null ? <i className="text-slate-400">NULL</i> : String(r[c.name])}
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
