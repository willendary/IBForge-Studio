import React, { useMemo, useState } from 'react';
import {
  Plus,
  Trash2,
  Download,
  Copy,
  Check,
  Terminal,
  FileText,
  KeyRound,
  Save,
  X,
} from 'lucide-react';
import {
  ColumnDef,
  FirebirdDatabase,
  GrantDef,
  QueryResult,
  RowRecord,
  SqlValue,
  TableDef,
} from '../engine/types';
import { generateTableDDL, getTableDependencies } from '../engine/ddlGenerator';
import { quoteSqlName, sqlLiteral } from '../engine/sqlUtils';
import { SqlCodeEditor } from './SqlCodeEditor';
import { downloadTextFile, rowsToCsv, rowsToSqlInserts } from '../utils/exportUtils';

interface TableEditorTabProps {
  db: FirebirdDatabase;
  table: TableDef;
  onUpdateDb: (updater: (db: FirebirdDatabase) => FirebirdDatabase, traceMsg: string) => void;
  onOpenInSql: (sql: string) => void;
  onOpenBlob: (title: string, value: string, onSave?: (next: string) => void) => void;
  onRunSql: (sql: string) => Promise<QueryResult>;
}

type TableSubTab = 'FIELDS' | 'CONSTRAINTS' | 'INDICES' | 'TRIGGERS' | 'DATA' | 'DEPS' | 'GRANTS' | 'DDL';

export const TableEditorTab: React.FC<TableEditorTabProps> = ({
  db,
  table,
  onUpdateDb,
  onOpenInSql,
  onOpenBlob,
  onRunSql,
}) => {
  const [activeTab, setActiveTab] = useState<TableSubTab>('FIELDS');
  const [dataSearch, setDataSearch] = useState('');
  const [copiedDdl, setCopiedDdl] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const runSqlOrReport = async (sql: string): Promise<boolean> => {
    const result = await onRunSql(sql);
    if (!result.success) {
      setActionError(result.error || 'Falha ao executar o comando no Firebird.');
      return false;
    }
    setActionError(null);
    return true;
  };

  const primaryKeyColumns = table.columns.filter((column) => column.primaryKey);
  const rowWhere = (row: RowRecord): string | null => {
    if (primaryKeyColumns.length === 0) return null;
    return primaryKeyColumns
      .map((column) => `${quoteSqlName(column.name)} = ${sqlLiteral(row[column.name] ?? null)}`)
      .join(' AND ');
  };

  // Add Column form
  const [addingCol, setAddingCol] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState('VARCHAR(80)');
  const [newColDomain, setNewColDomain] = useState('');
  const [newColNotNull, setNewColNotNull] = useState(false);
  const [newColDefault, setNewColDefault] = useState('');

  // Add Index form
  const [addingIdx, setAddingIdx] = useState(false);
  const [newIdxName, setNewIdxName] = useState('');
  const [newIdxCol, setNewIdxCol] = useState(table.columns[0]?.name || '');
  const [newIdxUnique, setNewIdxUnique] = useState(false);
  const [newIdxDesc, setNewIdxDesc] = useState(false);

  // Insert Row form
  const [insertingRow, setInsertingRow] = useState(false);
  const [draftRow, setDraftRow] = useState<Record<string, string>>({});

  // Inline cell edit
  const [editingCell, setEditingCell] = useState<{ rowIndex: number; colName: string; value: string } | null>(null);

  const ddl = useMemo(() => generateTableDDL(table, db), [table, db]);
  const deps = useMemo(() => getTableDependencies(db, table.name), [db, table.name]);
  const tableTriggers = useMemo(
    () => db.triggers.filter((t) => t.tableName === table.name),
    [db.triggers, table.name]
  );

  const filteredRows = useMemo(() => {
    const q = dataSearch.trim().toLowerCase();
    return table.rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) =>
        !q || Object.values(row).some((v) => v !== null && String(v).toLowerCase().includes(q))
      );
  }, [table.rows, dataSearch]);

  const handleAddColumn = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newColName.trim().toUpperCase().replace(/\s+/g, '_');
    if (!name || table.columns.some((c) => c.name === name)) return;
    const dom = db.domains.find((d) => d.name === newColDomain);
    const col: ColumnDef = {
      name,
      domain: dom?.name,
      dataType: dom ? dom.dataType : newColType.trim().toUpperCase(),
      notNull: newColNotNull || Boolean(dom?.notNull),
      defaultValue: newColDefault.trim() || dom?.defaultValue,
    };
    const ddl = `ALTER TABLE ${quoteSqlName(table.name)} ADD ${quoteSqlName(name)} ${
      col.domain ? quoteSqlName(col.domain) : col.dataType
    }${col.notNull ? ' NOT NULL' : ''}${col.defaultValue ? ` DEFAULT ${col.defaultValue}` : ''}`;
    if (!(await runSqlOrReport(ddl))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((x) => x.name === table.name)!;
      t.columns.push(col);
      t.rows.forEach((r) => {
        r[name] = null;
      });
      return next;
    }, ddl);
    setNewColName('');
    setNewColDefault('');
    setAddingCol(false);
  };

  const handleDropColumn = async (colName: string) => {
    const ddl = `ALTER TABLE ${quoteSqlName(table.name)} DROP ${quoteSqlName(colName)}`;
    if (!(await runSqlOrReport(ddl))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((x) => x.name === table.name)!;
      t.columns = t.columns.filter((c) => c.name !== colName);
      t.rows.forEach((r) => {
        delete r[colName];
      });
      return next;
    }, ddl);
  };

  const handleAddIndex = async (e: React.FormEvent) => {
    e.preventDefault();
    const idxName = (newIdxName.trim() || `IDX_${table.name}_${newIdxCol}`).toUpperCase();
    if (!newIdxCol || table.indices.some((i) => i.name === idxName)) return;
    const ddl = `CREATE ${newIdxUnique ? 'UNIQUE ' : ''}${newIdxDesc ? 'DESCENDING ' : ''}INDEX ${quoteSqlName(idxName)} ON ${quoteSqlName(table.name)} (${quoteSqlName(newIdxCol)})`;
    if (!(await runSqlOrReport(ddl))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((x) => x.name === table.name)!;
      t.indices.push({
        name: idxName,
        tableName: table.name,
        columns: [newIdxCol],
        unique: newIdxUnique,
        descending: newIdxDesc,
        active: true,
        selectivity: Number((1 / Math.max(1, t.rows.length)).toFixed(4)),
      });
      return next;
    }, ddl);
    setNewIdxName('');
    setAddingIdx(false);
  };

  const handleToggleIndex = async (idxName: string) => {
    const ddl = `ALTER INDEX ${quoteSqlName(idxName)} TOGGLE ACTIVE`;
    if (!(await runSqlOrReport(ddl))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((x) => x.name === table.name)!;
      const idx = t.indices.find((i) => i.name === idxName);
      if (idx) idx.active = !idx.active;
      return next;
    }, ddl);
  };

  const handleInsertRow = async (e: React.FormEvent) => {
    e.preventDefault();
    const row: RowRecord = {};
    for (const col of table.columns) {
      const raw = draftRow[col.name] ?? '';
      if (raw === '' && col.primaryKey && col.dataType.includes('INT')) {
        const maxId = table.rows.reduce((m, r) => Math.max(m, Number(r[col.name] || 0)), 0);
        row[col.name] = maxId + 1;
      } else if (raw === '') {
        row[col.name] = col.defaultValue
          ? col.defaultValue.replace(/^'|'$/g, '')
          : null;
      } else if (col.dataType.includes('INT') || col.dataType.includes('NUMERIC')) {
        row[col.name] = Number(raw);
      } else {
        row[col.name] = raw;
      }
    }
    const targetColumns = table.columns.filter((column) => row[column.name] !== null);
    const ddl = `INSERT INTO ${quoteSqlName(table.name)} (${targetColumns
      .map((column) => quoteSqlName(column.name))
      .join(', ')}) VALUES (${targetColumns
      .map((column) => sqlLiteral(row[column.name]))
      .join(', ')})`;
    if (!(await runSqlOrReport(ddl))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((x) => x.name === table.name)!;
      t.rows.push(row);
      return next;
    }, ddl);
    setDraftRow({});
    setInsertingRow(false);
  };

  const handleCommitCellEdit = async () => {
    if (!editingCell) return;
    const { rowIndex, colName, value } = editingCell;
    const colDef = table.columns.find((c) => c.name === colName);
    const currentRow = table.rows[rowIndex];
    if (!currentRow) return;
    let parsed: SqlValue = value;
    if (value === '' || value.toUpperCase() === 'NULL') parsed = null;
    else if (colDef && (colDef.dataType.includes('INT') || colDef.dataType.includes('NUMERIC'))) {
      const num = Number(value);
      parsed = Number.isNaN(num) ? value : num;
    }
    const where = rowWhere(currentRow);
    if (!where) {
      setActionError('A tabela não possui chave primária. Use o Editor SQL com uma condição WHERE explícita.');
      return;
    }
    const ddl = `UPDATE ${quoteSqlName(table.name)} SET ${quoteSqlName(colName)} = ${sqlLiteral(parsed)} WHERE ${where}`;
    if (!(await runSqlOrReport(ddl))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((x) => x.name === table.name)!;
      if (t.rows[rowIndex]) t.rows[rowIndex][colName] = parsed;
      return next;
    }, ddl);
    setEditingCell(null);
  };

  const handleDeleteRow = async (rowIndex: number) => {
    const currentRow = table.rows[rowIndex];
    if (!currentRow) return;
    const where = rowWhere(currentRow);
    if (!where) {
      setActionError('A tabela não possui chave primária. Use o Editor SQL com uma condição WHERE explícita.');
      return;
    }
    const ddl = `DELETE FROM ${quoteSqlName(table.name)} WHERE ${where}`;
    if (!(await runSqlOrReport(ddl))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((x) => x.name === table.name)!;
      t.rows.splice(rowIndex, 1);
      return next;
    }, ddl);
  };

  const toggleGrantPrivilege = async (
    grantee: string,
    priv: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'REFERENCES'
  ) => {
    const existing = db.grants.find(
      (grant) =>
        grant.objectType === 'TABLE' &&
        grant.objectName === table.name &&
        grant.grantee === grantee
    );
    const hasPrivilege = Boolean(existing?.privileges.includes(priv));
    const ddl = `${hasPrivilege ? 'REVOKE' : 'GRANT'} ${priv} ON TABLE ${quoteSqlName(table.name)} ${
      hasPrivilege ? 'FROM' : 'TO'
    } ${quoteSqlName(grantee)}`;
    if (!(await runSqlOrReport(ddl))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      let g = next.grants.find((x) => x.objectType === 'TABLE' && x.objectName === table.name && x.grantee === grantee);
      if (!g) {
        g = {
          id: `g-${Date.now()}`,
          objectType: 'TABLE',
          objectName: table.name,
          grantee,
          privileges: [priv],
          withGrantOption: false,
        } as GrantDef;
        next.grants.push(g);
      } else if (g.privileges.includes(priv)) {
        g.privileges = g.privileges.filter((p) => p !== priv);
      } else {
        g.privileges.push(priv);
      }
      return next;
    }, ddl);
  };

  const grantees = [...db.roles.map((r) => r.name), ...db.users.map((u) => u.username)];

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Table Header */}
      <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 font-mono">
              {table.name}
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {table.columns.length} colunas · {table.rows.length} registros · {table.indices.length} índices
            </span>
          </div>
          {table.description && (
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">{table.description}</p>
          )}
        </div>
        <button
          type="button"
          onClick={() => onOpenInSql(`SELECT FIRST 100 * FROM ${table.name};`)}
          className="px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded flex items-center gap-1.5 whitespace-nowrap"
        >
          <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
          Consultar no Editor SQL
        </button>
      </div>

      {actionError && (
        <div role="alert" className="mx-4 mt-2 px-3 py-2 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded text-xs text-red-800 dark:text-red-200 flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="underline shrink-0">
            Fechar
          </button>
        </div>
      )}

      {/* IBExpert Classic Table Editor Tabs */}
      <div role="tablist" aria-label={`Abas da tabela ${table.name}`} className="px-4 flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-x-auto shrink-0">
        {(
          [
            { id: 'FIELDS', label: 'Campos', count: table.columns.length },
            { id: 'CONSTRAINTS', label: 'Restrições', count: table.constraints.length },
            { id: 'INDICES', label: 'Índices', count: table.indices.length },
            { id: 'TRIGGERS', label: 'Triggers', count: tableTriggers.length },
            { id: 'DATA', label: 'Dados', count: table.rows.length },
            { id: 'DEPS', label: 'Dependências', count: deps.dependsOn.length + deps.dependedBy.length },
            { id: 'GRANTS', label: 'Permissões' },
            { id: 'DDL', label: 'DDL' },
          ] as { id: TableSubTab; label: string; count?: number }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === tab.id
                ? 'border-blue-700 dark:border-blue-400 text-blue-800 dark:text-blue-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {tab.label}
            {tab.count !== undefined && (
              <>
                {' '}
                <span className="font-mono text-[11px] text-slate-400">({tab.count})</span>
              </>
            )}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="flex-1 min-h-0 overflow-auto p-4 bg-white dark:bg-slate-950">
        {activeTab === 'FIELDS' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Estrutura de Colunas e Domínios
              </span>
              <button
                type="button"
                onClick={() => setAddingCol(!addingCol)}
                className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Nova Coluna
              </button>
            </div>

            {addingCol && (
              <form
                onSubmit={handleAddColumn}
                className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md grid grid-cols-1 md:grid-cols-6 gap-2 items-end text-xs"
              >
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Nome da Coluna</label>
                  <input
                    required
                    value={newColName}
                    onChange={(e) => setNewColName(e.target.value)}
                    placeholder="EX: TELEFONE"
                    className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Domínio (opcional)</label>
                  <select
                    value={newColDomain}
                    onChange={(e) => setNewColDomain(e.target.value)}
                    className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                  >
                    <option value="">Tipo Direto</option>
                    {db.domains.map((d) => (
                      <option key={d.name} value={d.name}>
                        {d.name} ({d.dataType})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Tipo SQL</label>
                  <input
                    value={newColType}
                    disabled={Boolean(newColDomain)}
                    onChange={(e) => setNewColType(e.target.value)}
                    className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Default</label>
                  <input
                    value={newColDefault}
                    onChange={(e) => setNewColDefault(e.target.value)}
                    placeholder="Opcional"
                    className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                  />
                </div>
                <label className="flex items-center gap-1.5 py-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newColNotNull}
                    onChange={(e) => setNewColNotNull(e.target.checked)}
                  />
                  NOT NULL
                </label>
                <div className="flex gap-1.5 justify-end">
                  <button
                    type="submit"
                    className="px-3 py-1.5 bg-blue-700 text-white rounded font-medium hover:bg-blue-800"
                  >
                    Adicionar
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddingCol(false)}
                    className="px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}

            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300 w-10">PK</th>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">Coluna</th>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">Domínio</th>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">Tipo de Dados</th>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">Not Null</th>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">Default</th>
                    <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {table.columns.map((col) => (
                    <tr key={col.name} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                      <td className="px-3 py-2 text-amber-600 dark:text-amber-400">
                        {col.primaryKey ? <KeyRound className="w-3.5 h-3.5" aria-label="Chave primária" /> : ''}
                      </td>
                      <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">{col.name}</td>
                      <td className="px-3 py-2 text-blue-700 dark:text-blue-400">{col.domain || '—'}</td>
                      <td className="px-3 py-2 text-slate-700 dark:text-slate-300">{col.dataType}</td>
                      <td className="px-3 py-2 font-sans text-slate-600 dark:text-slate-400">{col.notNull ? 'Sim' : 'Não'}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-400">{col.defaultValue || '—'}</td>
                      <td className="px-3 py-2 text-right">
                        {!col.primaryKey && (
                          <button
                            type="button"
                            onClick={() => handleDropColumn(col.name)}
                            aria-label={`Remover coluna ${col.name}`}
                            className="p-1 text-slate-400 hover:text-red-600 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'CONSTRAINTS' && (
          <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-3 py-2 font-semibold">Nome da Restrição</th>
                  <th className="px-3 py-2 font-semibold">Tipo</th>
                  <th className="px-3 py-2 font-semibold">Colunas</th>
                  <th className="px-3 py-2 font-semibold">Referência / Expressão</th>
                  <th className="px-3 py-2 font-semibold">Regras FK</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                {table.constraints.map((c) => (
                  <tr key={c.name}>
                    <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">{c.name}</td>
                    <td className="px-3 py-2 text-blue-700 dark:text-blue-400">{c.type}</td>
                    <td className="px-3 py-2">{c.columns.join(', ')}</td>
                    <td className="px-3 py-2">
                      {c.refTable ? `${c.refTable} (${c.refColumns?.join(', ')})` : c.checkExpression || '—'}
                    </td>
                    <td className="px-3 py-2 font-sans text-slate-500">
                      {c.type === 'FOREIGN KEY'
                        ? `ON UPDATE ${c.onUpdate || 'NO ACTION'} · ON DELETE ${c.onDelete || 'NO ACTION'}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'INDICES' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Índices e Seletividade Firebird (RDB$INDICES)
              </span>
              <button
                type="button"
                onClick={() => setAddingIdx(!addingIdx)}
                className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Novo Índice
              </button>
            </div>

            {addingIdx && (
              <form
                onSubmit={handleAddIndex}
                className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-end gap-3 text-xs"
              >
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Nome do Índice</label>
                  <input
                    value={newIdxName}
                    onChange={(e) => setNewIdxName(e.target.value)}
                    placeholder={`IDX_${table.name}_${newIdxCol}`}
                    className="px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Coluna</label>
                  <select
                    value={newIdxCol}
                    onChange={(e) => setNewIdxCol(e.target.value)}
                    className="px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                  >
                    {table.columns.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-1.5 py-1.5">
                  <input type="checkbox" checked={newIdxUnique} onChange={(e) => setNewIdxUnique(e.target.checked)} />
                  UNIQUE
                </label>
                <label className="flex items-center gap-1.5 py-1.5">
                  <input type="checkbox" checked={newIdxDesc} onChange={(e) => setNewIdxDesc(e.target.checked)} />
                  DESCENDING
                </label>
                <button type="submit" className="px-3 py-1.5 bg-blue-700 text-white rounded font-medium">
                  Criar Índice
                </button>
              </form>
            )}

            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Índice</th>
                    <th className="px-3 py-2 font-semibold">Colunas</th>
                    <th className="px-3 py-2 font-semibold">Ordem</th>
                    <th className="px-3 py-2 font-semibold">Unique</th>
                    <th className="px-3 py-2 font-semibold text-right">Seletividade</th>
                    <th className="px-3 py-2 font-semibold">Estado</th>
                    <th className="px-3 py-2 font-semibold text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {table.indices.map((idx) => (
                    <tr key={idx.name}>
                      <td className="px-3 py-2 font-semibold">{idx.name}</td>
                      <td className="px-3 py-2">{idx.columns.join(', ')}</td>
                      <td className="px-3 py-2">{idx.descending ? 'DESC' : 'ASC'}</td>
                      <td className="px-3 py-2 font-sans">{idx.unique ? 'Sim' : 'Não'}</td>
                      <td className="px-3 py-2 text-right">{idx.selectivity.toFixed(6)}</td>
                      <td className={`px-3 py-2 font-sans font-medium ${idx.active ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                        {idx.active ? 'ACTIVE' : 'INACTIVE'}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleToggleIndex(idx.name)}
                          className="text-xs font-sans text-blue-700 dark:text-blue-400 hover:underline"
                        >
                          {idx.active ? 'Desativar' : 'Ativar'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'TRIGGERS' && (
          <div className="space-y-3">
            {tableTriggers.length === 0 ? (
              <p className="text-xs text-slate-500">Nenhuma trigger associada à tabela {table.name}.</p>
            ) : (
              tableTriggers.map((trg) => (
                <div key={trg.name} className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{trg.name}</span>
                      <span className="ml-2 text-slate-500">
                        {trg.timing} {trg.events.join(' OR ')} · Position {trg.position} · {trg.active ? 'ACTIVE' : 'INACTIVE'}
                      </span>
                    </div>
                  </div>
                  <pre className="p-3 font-mono text-xs text-slate-800 dark:text-slate-200 overflow-x-auto bg-white dark:bg-slate-950">
                    {trg.body}
                  </pre>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'DATA' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setInsertingRow(!insertingRow)}
                  className="px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Inserir Registro
                </button>
                <input
                  type="text"
                  value={dataSearch}
                  onChange={(e) => setDataSearch(e.target.value)}
                  placeholder="Filtrar registros..."
                  aria-label={`Filtrar registros de ${table.name}`}
                  className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded w-56"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      `${table.name.toLowerCase()}.csv`,
                      rowsToCsv(table.columns.map((c) => c.name), table.rows),
                      'text/csv;charset=utf-8'
                    )
                  }
                  className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const colTypes = Object.fromEntries(table.columns.map((c) => [c.name, c.dataType]));
                    downloadTextFile(
                      `${table.name.toLowerCase()}_inserts.sql`,
                      rowsToSqlInserts(table.name, table.columns.map((c) => c.name), table.rows, colTypes),
                      'text/plain;charset=utf-8'
                    );
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> SQL INSERTs
                </button>
              </div>
            </div>

            {insertingRow && (
              <form
                onSubmit={handleInsertRow}
                className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md space-y-3"
              >
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Novo Registro em {table.name}
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                  {table.columns.map((col) => (
                    <div key={col.name}>
                      <label className="block text-[11px] font-mono text-slate-600 dark:text-slate-400 mb-1">
                        {col.name} {col.primaryKey ? '(auto)' : col.notNull ? '*' : ''}
                      </label>
                      <input
                        value={draftRow[col.name] ?? ''}
                        onChange={(e) => setDraftRow((p) => ({ ...p, [col.name]: e.target.value }))}
                        placeholder={col.primaryKey ? 'Auto (Generator)' : col.defaultValue || col.dataType}
                        className="w-full px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                      />
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
                  >
                    <Save className="w-3.5 h-3.5" /> Salvar Registro
                  </button>
                  <button
                    type="button"
                    onClick={() => setInsertingRow(false)}
                    className="px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}

            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-2 py-2 font-mono text-[11px] text-slate-400 w-10 text-right border-r border-slate-200 dark:border-slate-800">#</th>
                    {table.columns.map((c) => (
                      <th key={c.name} className="px-3 py-2 font-mono font-semibold whitespace-nowrap border-r border-slate-200 dark:border-slate-800">
                        {c.name}
                      </th>
                    ))}
                    <th className="px-2 py-2 text-right w-14">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredRows.map(({ row, idx }) => (
                    <tr key={idx} className="hover:bg-blue-50/40 dark:hover:bg-blue-950/30">
                      <td className="px-2 py-1.5 font-mono text-[11px] text-slate-400 text-right border-r border-slate-100 dark:border-slate-800">
                        {idx + 1}
                      </td>
                      {table.columns.map((col) => {
                        const val = row[col.name];
                        const isEditing = editingCell?.rowIndex === idx && editingCell.colName === col.name;
                        const isBlob = col.dataType.includes('BLOB');

                        return (
                          <td
                            key={col.name}
                            onDoubleClick={() => {
                              if (!isBlob) {
                                setEditingCell({
                                  rowIndex: idx,
                                  colName: col.name,
                                  value: val === null || val === undefined ? '' : String(val),
                                });
                              }
                            }}
                            className="px-3 py-1.5 border-r border-slate-100 dark:border-slate-800 whitespace-nowrap"
                          >
                            {isEditing ? (
                              <div className="flex items-center gap-1">
                                <input
                                  autoFocus
                                  value={editingCell.value}
                                  onChange={(e) =>
                                    setEditingCell({ ...editingCell, value: e.target.value })
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleCommitCellEdit();
                                    if (e.key === 'Escape') setEditingCell(null);
                                  }}
                                  className="px-1.5 py-0.5 text-xs font-mono bg-white dark:bg-slate-900 border border-blue-600 rounded w-36"
                                />
                                <button type="button" onClick={handleCommitCellEdit} aria-label="Salvar célula" className="text-emerald-700">
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button type="button" onClick={() => setEditingCell(null)} aria-label="Cancelar edição" className="text-slate-400">
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : isBlob ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenBlob(`${table.name}.${col.name} [Linha ${idx + 1}]`, String(val ?? ''), (updatedText) => {
                                    onUpdateDb((prev) => {
                                      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
                                      next.tables.find((x) => x.name === table.name)!.rows[idx][col.name] = updatedText;
                                      return next;
                                    }, `UPDATE ${table.name} SET ${col.name} = <BLOB>;`);
                                  })
                                }
                                className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline font-mono text-xs"
                              >
                                <FileText className="w-3 h-3" />
                                <span className="truncate max-w-[180px]">{val ? String(val).replace(/\n/g, ' ') : '(BLOB vazio)'}</span>
                              </button>
                            ) : val === null || val === undefined ? (
                              <span className="italic text-slate-400 text-[11px]">NULL</span>
                            ) : typeof val === 'number' ? (
                              <span className="block text-right font-mono tabular-nums">{val}</span>
                            ) : (
                              <span className="truncate block max-w-[240px]" title="Duplo clique para editar">
                                {String(val)}
                              </span>
                            )}
                          </td>
                        );
                      })}
                      <td className="px-2 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(idx)}
                          aria-label={`Excluir registro ${idx + 1} de ${table.name}`}
                          className="p-1 text-slate-400 hover:text-red-600 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-slate-500">
              Dica: Dê duplo clique em qualquer célula para editar diretamente no grid, ou clique em campos BLOB para abrir o visualizador Texto/Hex.
            </p>
          </div>
        )}

        {activeTab === 'DEPS' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
            <div>
              <h3 className="font-display font-semibold text-slate-900 dark:text-slate-100 mb-2">
                {table.name} depende de ({deps.dependsOn.length})
              </h3>
              <div className="border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800">
                {deps.dependsOn.length === 0 ? (
                  <div className="p-4 text-slate-400">Sem dependências externas.</div>
                ) : (
                  deps.dependsOn.map((d, i) => (
                    <div key={i} className="px-3 py-2 flex items-center justify-between">
                      <span className="font-mono font-semibold">{d.name}</span>
                      <span className="text-slate-500">
                        {d.type} · {d.relation}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div>
              <h3 className="font-display font-semibold text-slate-900 dark:text-slate-100 mb-2">
                Objetos que dependem de {table.name} ({deps.dependedBy.length})
              </h3>
              <div className="border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800">
                {deps.dependedBy.length === 0 ? (
                  <div className="p-4 text-slate-400">Nenhum objeto dependente encontrado.</div>
                ) : (
                  deps.dependedBy.map((d, i) => (
                    <div key={i} className="px-3 py-2 flex items-center justify-between">
                      <span className="font-mono font-semibold">{d.name}</span>
                      <span className="text-slate-500">
                        {d.type} · {d.relation}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'GRANTS' && (
          <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-3 py-2 font-semibold">Role / Usuário</th>
                  {(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REFERENCES'] as const).map((p) => (
                    <th key={p} className="px-3 py-2 font-mono font-semibold text-center">
                      {p}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {grantees.map((grantee) => {
                  const grant = db.grants.find(
                    (g) => g.objectType === 'TABLE' && g.objectName === table.name && g.grantee === grantee
                  );
                  return (
                    <tr key={grantee} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                      <td className="px-3 py-2 font-mono font-semibold">{grantee}</td>
                      {(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REFERENCES'] as const).map((priv) => {
                        const checked = grant?.privileges.includes(priv) ?? false;
                        return (
                          <td key={priv} className="px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              aria-label={`${priv} em ${table.name} para ${grantee}`}
                              checked={checked}
                              onChange={() => toggleGrantPrivilege(grantee, priv)}
                              className="rounded border-slate-300 dark:border-slate-700 text-blue-700 focus:ring-blue-600"
                            />
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'DDL' && (
          <div className="flex flex-col h-full min-h-[340px] space-y-2">
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(ddl);
                  setCopiedDdl(true);
                  setTimeout(() => setCopiedDdl(false), 1800);
                }}
                className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
              >
                {copiedDdl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedDdl ? 'Copiado' : 'Copiar DDL'}
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile(`${table.name.toLowerCase()}.sql`, ddl)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> Baixar .SQL
              </button>
              <button
                type="button"
                onClick={() => onOpenInSql(ddl)}
                className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
              >
                <Terminal className="w-3.5 h-3.5" /> Abrir no Editor SQL
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <SqlCodeEditor value={ddl} readOnly ariaLabel={`DDL da tabela ${table.name}`} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
