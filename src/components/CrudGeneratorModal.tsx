import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  KeyRound,
  Play,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import { FirebirdDatabase } from '../engine/types';
import {
  CrudOperation,
  CrudValueMode,
  generateCrudForTables,
} from '../engine/crudGenerator';
import { AccessibleDialog } from './AccessibleDialog';

interface CrudGeneratorModalProps {
  db: FirebirdDatabase;
  initialTableName: string;
  initialOperation?: CrudOperation;
  onOpenInSql: (sql: string, autoRun?: boolean) => void;
  onClose: () => void;
}

const OPERATIONS: { id: CrudOperation; label: string }[] = [
  { id: 'SELECT', label: 'SELECT' },
  { id: 'INSERT', label: 'INSERT' },
  { id: 'UPDATE', label: 'UPDATE' },
  { id: 'DELETE', label: 'DELETE' },
  { id: 'ALL', label: 'CRUD Completo' },
];

export const CrudGeneratorModal: React.FC<CrudGeneratorModalProps> = ({
  db,
  initialTableName,
  initialOperation = 'SELECT',
  onOpenInSql,
  onClose,
}) => {
  const [selectedTables, setSelectedTables] = useState<string[]>([initialTableName]);
  const [operation, setOperation] = useState<CrudOperation>(initialOperation);
  const [mode, setMode] = useState<CrudValueMode>('PARAMS');
  const [limitRows, setLimitRows] = useState<number>(100);
  const [includeOrderBy, setIncludeOrderBy] = useState<boolean>(true);
  const [includeOptionalDefaults, setIncludeOptionalDefaults] = useState<boolean>(false);
  const [allowUnsafeKeyless, setAllowUnsafeKeyless] = useState<boolean>(false);
  const [manualEdit, setManualEdit] = useState<{ baseSql: string; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const tablesToGenerate = useMemo(
    () => db.tables.filter((t) => selectedTables.includes(t.name)),
    [db.tables, selectedTables]
  );

  const generated = useMemo(
    () =>
      generateCrudForTables(tablesToGenerate, operation, {
        mode,
        limitRows,
        includeOrderBy,
        includeOptionalDefaults,
        allowUnsafeKeyless,
      }),
    [
      tablesToGenerate,
      operation,
      mode,
      limitRows,
      includeOrderBy,
      includeOptionalDefaults,
      allowUnsafeKeyless,
    ]
  );

  const editedSql =
    manualEdit && manualEdit.baseSql === generated.sql ? manualEdit.text : generated.sql;
  const setEditedSql = (next: string) =>
    setManualEdit({ baseSql: generated.sql, text: next });

  const toggleTable = (name: string) => {
    setSelectedTables((prev) => {
      if (prev.includes(name)) {
        if (prev.length === 1) return prev;
        return prev.filter((n) => n !== name);
      }
      return [...prev, name];
    });
  };

  const handleCopy = () => {
    navigator.clipboard?.writeText(editedSql);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const canAutoRun =
    operation === 'SELECT' && tablesToGenerate.length === 1 && !generated.blockedUnsafeDml;

  return (
    <AccessibleDialog
      ariaLabel={`Gerador SQL CRUD — ${initialTableName}`}
      onClose={onClose}
    >
      <div className="w-full max-w-4xl max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl overflow-hidden text-xs">
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Code2 className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
            <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
              Gerador SQL CRUD — {db.alias}
            </h2>
            {generated.keyMode === 'PRIMARY_KEY' && generated.keyColumns.length > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded flex items-center gap-1 shrink-0">
                <KeyRound className="w-3 h-3" /> PK: {generated.keyColumns.join(', ')}
              </span>
            )}
            {generated.keyMode === 'UNIQUE_KEY' && generated.keyColumns.length > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300 border border-blue-200 dark:border-blue-800 rounded shrink-0">
                UNIQUE: {generated.keyColumns.join(', ')}
              </span>
            )}
            {generated.keyMode === 'NONE' && (
              <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded flex items-center gap-1 shrink-0">
                <ShieldAlert className="w-3 h-3" /> Sem PK / UNIQUE
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar gerador CRUD"
            className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left configuration rail */}
          <div className="w-full md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 p-3.5 space-y-3.5 overflow-y-auto bg-slate-50/60 dark:bg-slate-950/40">
            <div>
              <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Operação SQL
              </div>
              <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Tipo de operação CRUD">
                {OPERATIONS.map((op) => (
                  <button
                    key={op.id}
                    type="button"
                    role="radio"
                    aria-checked={operation === op.id}
                    onClick={() => setOperation(op.id)}
                    className={`px-2 py-1.5 rounded text-[11px] font-semibold border transition-colors ${
                      op.id === 'ALL' ? 'col-span-2' : ''
                    } ${
                      operation === op.id
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {op.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="crud-value-mode"
                className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Estilo dos valores
              </label>
              <select
                id="crud-value-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as CrudValueMode)}
                className="w-full px-2 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200"
              >
                <option value="PARAMS">Parâmetros nomeados (:COLUNA)</option>
                <option value="LITERALS">Valores de exemplo tipados</option>
              </select>
            </div>

            {(operation === 'SELECT' || operation === 'ALL') && (
              <div className="space-y-2">
                <div>
                  <label
                    htmlFor="crud-limit-rows"
                    className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Limite FIRST (0 = sem limite)
                  </label>
                  <input
                    id="crud-limit-rows"
                    type="number"
                    min={0}
                    max={100000}
                    value={limitRows}
                    onChange={(e) => setLimitRows(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2 py-1 font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                  />
                </div>
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={includeOrderBy}
                    onChange={(e) => setIncludeOrderBy(e.target.checked)}
                  />
                  <span>Incluir ORDER BY</span>
                </label>
              </div>
            )}

            {(operation === 'INSERT' || operation === 'ALL') && (
              <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={includeOptionalDefaults}
                  onChange={(e) => setIncludeOptionalDefaults(e.target.checked)}
                />
                <span>Incluir colunas com DEFAULT / Generator</span>
              </label>
            )}

            {db.tables.length > 1 && (
              <div>
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tabelas selecionadas ({selectedTables.length})
                </div>
                <div className="max-h-36 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                  {db.tables.map((t) => (
                    <label
                      key={t.name}
                      className="flex items-center gap-2 px-2 py-1 text-[11px] font-mono cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    >
                      <input
                        type="checkbox"
                        checked={selectedTables.includes(t.name)}
                        onChange={() => toggleTable(t.name)}
                      />
                      <span className="truncate">{t.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {generated.omittedColumns.length > 0 && (
              <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                  Colunas omitidas no INSERT
                </div>
                <ul className="space-y-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                  {generated.omittedColumns.map((o) => (
                    <li key={o.name} className="truncate" title={`${o.name}: ${o.reason}`}>
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {o.name}
                      </span>{' '}
                      — {o.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Right SQL preview */}
          <div className="flex-1 min-w-0 flex flex-col p-3.5 gap-2.5 overflow-hidden">
            {generated.warnings.length > 0 && (
              <div
                role="alert"
                className="p-2.5 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 space-y-1.5 shrink-0"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5 text-[11px]">
                    {generated.warnings.map((w, idx) => (
                      <div key={idx}>{w}</div>
                    ))}
                  </div>
                </div>
                {(generated.keyMode === 'NONE' || generated.blockedUnsafeDml) &&
                  (operation === 'UPDATE' || operation === 'DELETE' || operation === 'ALL') && (
                    <label className="flex items-center gap-2 pl-6 text-[11px] font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="crud-allow-unsafe-keyless"
                        checked={allowUnsafeKeyless}
                        onChange={(e) => setAllowUnsafeKeyless(e.target.checked)}
                      />
                      <span>Permitir template sem chave segura (vou revisar o WHERE manualmente)</span>
                    </label>
                  )}
              </div>
            )}

            <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 shrink-0">
              <span className="font-medium">Preview SQL editável (derivado dos metadados reais)</span>
              <button
                type="button"
                onClick={handleCopy}
                className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
              >
                {copied ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" /> Copiado
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" /> Copiar SQL
                  </>
                )}
              </button>
            </div>

            <textarea
              aria-label="Preview SQL gerado pelo Gerador CRUD"
              data-testid="crud-sql-preview"
              value={editedSql}
              onChange={(e) => setEditedSql(e.target.value)}
              spellCheck={false}
              className="flex-1 min-h-[260px] w-full p-3 font-mono text-xs leading-relaxed bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-md resize-none focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>
        </div>

        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Fechar
          </button>
          <button
            type="button"
            disabled={
              !editedSql.trim() ||
              ((operation === 'UPDATE' || operation === 'DELETE') && generated.blockedUnsafeDml)
            }
            onClick={() => {
              onOpenInSql(editedSql, false);
              onClose();
            }}
            className="px-3.5 py-1.5 font-semibold text-blue-800 dark:text-blue-200 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded flex items-center gap-1.5 disabled:opacity-50"
          >
            <Terminal className="w-3.5 h-3.5" /> Abrir no Editor SQL
          </button>
          {canAutoRun && (
            <button
              type="button"
              disabled={!editedSql.trim()}
              onClick={() => {
                onOpenInSql(editedSql, true);
                onClose();
              }}
              className="px-3.5 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5 disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" /> Abrir e Executar
            </button>
          )}
        </div>
      </div>
    </AccessibleDialog>
  );
};
