import React, { useMemo, useState } from 'react';
import {
  Database,
  Search,
  History,
  Wrench,
  BookOpen,
  CalendarClock,
  Play,
  Download,
  CheckCircle2,
  GitBranch,
  Plus,
  Copy,
  Loader2,
  ShieldAlert,
  FolderOutput,
} from 'lucide-react';
import { FirebirdDatabase, MetadataVersionEntry, QueryResult, ScheduledTask } from '../engine/types';
import {
  computeLineDiff,
  generateDatabaseDocHtml,
  generateDatabaseDocMarkdown,
  generateGitObjectBundle,
  generateTestRows,
  GlobalDataMatch,
  planColumnRename,
  searchDatabaseData,
} from '../engine/proFeatures';
import { quoteSqlIdentifier } from '../engine/databaseProfile';
import { resolveDomainDataType, toFirebirdSqlLiteral } from '../engine/gridEditEngine';
import { sqlLiteral } from '../engine/sqlUtils';
import { downloadTextFile } from '../utils/exportUtils';

export type EngineeringSubTab = 'TEST_DATA' | 'GLOBAL_DATA' | 'VERSION_HISTORY' | 'REFACTOR' | 'DOCS_GIT' | 'SCHEDULER';

interface DataEngineeringTabProps {
  db: FirebirdDatabase;
  versions: MetadataVersionEntry[];
  tasks: ScheduledTask[];
  initialSubTab?: EngineeringSubTab;
  onUpdateDb: (updater: (db: FirebirdDatabase) => FirebirdDatabase, traceMsg: string) => void;
  onOpenTable: (tableName: string) => void;
  onSendToScript: (script: string) => void;
  onUpdateTasks: (next: ScheduledTask[]) => void;
  onRunTask: (task: ScheduledTask) => void;
  onRunSql?: (sql: string) => Promise<QueryResult>;
}

export const DataEngineeringTab: React.FC<DataEngineeringTabProps> = ({
  db,
  versions,
  tasks,
  initialSubTab = 'TEST_DATA',
  onUpdateDb,
  onOpenTable,
  onSendToScript,
  onUpdateTasks,
  onRunTask,
  onRunSql,
}) => {
  const [subTab, setSubTab] = useState<EngineeringSubTab>(initialSubTab);

  // 1. Test Data Generator (real INSERT SQL execution when connected, #54)
  const [genTable, setGenTable] = useState(db.tables[0]?.name || '');
  const [genCount, setGenCount] = useState(15);
  const [genStatus, setGenStatus] = useState('');
  const [genError, setGenError] = useState('');
  const [genBusy, setGenBusy] = useState(false);
  const [confirmProdInsert, setConfirmProdInsert] = useState(false);

  // 2. Global Data Search (live SQL search across Firebird tables + local fallback)
  const [searchQuery, setSearchQuery] = useState('');
  const [liveMatches, setLiveMatches] = useState<GlobalDataMatch[] | null>(null);
  const [liveSearching, setLiveSearching] = useState(false);
  const [liveSearchProgress, setLiveSearchProgress] = useState('');
  const localMatches = useMemo(() => searchDatabaseData(db, searchQuery, 150), [db, searchQuery]);
  const displayMatches = liveMatches ?? localMatches;

  // 3. Version History & Diff
  const dbVersions = useMemo(() => versions.filter((v) => v.databaseId === db.id), [versions, db.id]);
  const [selectedVerA, setSelectedVerA] = useState<string>(dbVersions[1]?.id || dbVersions[0]?.id || '');
  const [selectedVerB, setSelectedVerB] = useState<string>(dbVersions[0]?.id || '');

  const diffLines = useMemo(() => {
    const vA = dbVersions.find((v) => v.id === selectedVerA);
    const vB = dbVersions.find((v) => v.id === selectedVerB);
    if (!vA || !vB) return [];
    return computeLineDiff(vA.ddl, vB.ddl);
  }, [dbVersions, selectedVerA, selectedVerB]);

  // 4. Safe Column Refactoring
  const [refTable, setRefTable] = useState(db.tables[1]?.name || db.tables[0]?.name || '');
  const activeRefTableObj = db.tables.find((t) => t.name === refTable) || db.tables[0];
  const [refOldCol, setRefOldCol] = useState(activeRefTableObj?.columns[1]?.name || 'NOME');
  const [refNewCol, setRefNewCol] = useState('RAZAO_SOCIAL');
  const refactorPlan = useMemo(
    () => (activeRefTableObj ? planColumnRename(db, activeRefTableObj.name, refOldCol, refNewCol) : { impacts: [], migrationSql: '' }),
    [db, activeRefTableObj, refOldCol, refNewCol]
  );

  // 5. Docs & Git-per-object
  const gitBundle = useMemo(() => generateGitObjectBundle(db), [db]);
  const [selectedGitFile, setSelectedGitFile] = useState<string>(gitBundle[0]?.path || '');
  const [gitExportMsg, setGitExportMsg] = useState('');

  // 6. Scheduler form
  const [newTaskName, setNewTaskName] = useState('Backup Noturno Automático');
  const [newTaskType, setNewTaskType] = useState<ScheduledTask['taskType']>('GBAK_BACKUP');
  const [newTaskCron, setNewTaskCron] = useState('Todo dia às 23:00');
  const [copiedTaskId, setCopiedTaskId] = useState<string | null>(null);

  const buildCliCommandForTask = (task: ScheduledTask): string => {
    const dbSpec = `${db.server}/${db.port}:${db.filePath}`;
    if (task.taskType === 'GBAK_BACKUP') {
      return `gbak -b -v -user SYSDBA -pas "<SENHA>" "${dbSpec}" "${db.alias.toLowerCase()}.fbk"`;
    }
    if (task.taskType === 'NBACKUP_INC') {
      return `nbackup -U SYSDBA -P "<SENHA>" -B 0 "${dbSpec}" "${db.alias.toLowerCase()}_lvl0.nbk"`;
    }
    if (task.taskType === 'GFIX_SWEEP') {
      return `gfix -sweep -user SYSDBA -password "<SENHA>" "${dbSpec}"`;
    }
    return `-- Abrir no painel IBEBlock e executar o script associado a "${task.name}"`;
  };

  const handleGenerateRows = async (confirmedProd = false) => {
    setGenError('');
    setGenStatus('');
    if (db.environment === 'PRODUCAO' && !confirmedProd) {
      setConfirmProdInsert(true);
      return;
    }
    setConfirmProdInsert(false);
    const targetTable = db.tables.find((t) => t.name === genTable);
    if (!targetTable) return;
    const newRows = generateTestRows(db, genTable, genCount);
    if (newRows.length === 0) return;

    const writableCols = targetTable.columns.filter((c) => !c.computedBy);
    if (onRunSql && db.connected) {
      setGenBusy(true);
      let inserted = 0;
      try {
        for (const row of newRows) {
          const colsSql = writableCols.map((c) => quoteSqlIdentifier(c.name)).join(', ');
          const valsSql = writableCols
            .map((c) => toFirebirdSqlLiteral(row[c.name] ?? null, resolveDomainDataType(c.dataType, db)))
            .join(', ');
          const sql = `INSERT INTO ${quoteSqlIdentifier(genTable)} (${colsSql}) VALUES (${valsSql})`;
          const res = await onRunSql(sql);
          if (!res.success) {
            setGenError(
              `Erro após ${inserted} inserção(ões): ${res.error || 'Falha no Firebird'}`
            );
            break;
          }
          inserted++;
        }
        if (inserted > 0) {
          setGenStatus(
            `${inserted} registro(s) reais inseridos via SQL INSERT em ${genTable}. Lembre-se de dar COMMIT se AutoCommit estiver desligado.`
          );
        }
      } finally {
        setGenBusy(false);
      }
      return;
    }

    // Offline preview: send INSERT script to Script Executive instead of fake local push
    const script = newRows
      .map((row) => {
        const colsSql = writableCols.map((c) => quoteSqlIdentifier(c.name)).join(', ');
        const valsSql = writableCols
            .map((c) => toFirebirdSqlLiteral(row[c.name] ?? null, resolveDomainDataType(c.dataType, db)))
            .join(', ');
        return `INSERT INTO ${quoteSqlIdentifier(genTable)} (${colsSql}) VALUES (${valsSql});`;
      })
      .join('\n');
    onSendToScript(script);
    setGenStatus(
      `Banco offline: ${newRows.length} comandos INSERT gerados e enviados ao Script Executive para revisão.`
    );
  };

  const handleLiveGlobalSearch = async () => {
    const q = searchQuery.trim();
    if (!q || !onRunSql || !db.connected) return;
    setLiveSearching(true);
    setLiveMatches([]);
    const found: GlobalDataMatch[] = [];
    const safeLit = sqlLiteral(q);

    try {
      for (let i = 0; i < db.tables.length; i++) {
        const t = db.tables[i];
        setLiveSearchProgress(`Consultando ${t.name} (${i + 1}/${db.tables.length})...`);
        const searchableCols = t.columns.filter(
          (c) => !c.dataType.toUpperCase().includes('BLOB')
        );
        if (searchableCols.length === 0) continue;
        const pkCols = t.columns.filter((c) => c.primaryKey).map((c) => c.name);
        const whereClause = searchableCols
          .map((c) => `CAST(${quoteSqlIdentifier(c.name)} AS VARCHAR(500)) CONTAINING ${safeLit}`)
          .join(' OR ');
        const sql = `SELECT FIRST 25 * FROM ${quoteSqlIdentifier(t.name)} WHERE ${whereClause}`;
        const res = await onRunSql(sql);
        if (!res.success || !res.rows.length) continue;
        const qLower = q.toLowerCase();
        for (let rIdx = 0; rIdx < res.rows.length; rIdx++) {
          const row = res.rows[rIdx];
          const pkSummary =
            pkCols.length > 0
              ? pkCols.map((k) => `${k}=${row[k]}`).join(', ')
              : `Linha #${rIdx + 1}`;
          for (const col of searchableCols) {
            const val = row[col.name];
            if (val !== null && val !== undefined && String(val).toLowerCase().includes(qLower)) {
              found.push({
                tableName: t.name,
                columnName: col.name,
                pkSummary,
                value: String(val),
                rowIndex: rIdx,
              });
              if (found.length >= 200) break;
            }
          }
          if (found.length >= 200) break;
        }
        setLiveMatches([...found]);
        if (found.length >= 200) break;
      }
    } finally {
      setLiveSearching(false);
      setLiveSearchProgress('');
    }
  };

  const handleExportGitFolder = async () => {
    setGitExportMsg('');
    const exportFn = window.ibforgeDesktop?.files?.exportGitBundle;
    if (exportFn) {
      const files = gitBundle.map((f) => ({ path: f.path, content: f.content }));
      const readme = generateDatabaseDocMarkdown(db);
      const res = await exportFn(files, readme);
      if (res.ok && !res.canceled) {
        setGitExportMsg(
          `${res.written ?? files.length} arquivo(s) .sql + README.md exportados em ${res.directory}`
        );
      } else if (res.error) {
        setGitExportMsg(`Erro: ${res.error}`);
      }
      return;
    }
    const manifest = gitBundle.map((f) => `-- === FILE: ${f.path} ===\n${f.content}\n`).join('\n');
    downloadTextFile(`git_metadata_${db.alias}.sql`, manifest, 'text/plain;charset=utf-8');
    setGitExportMsg('Pacote consolidado .sql baixado (exportação de pastas individuais disponível no aplicativo desktop).');
  };

  // Preserve unused onUpdateDb reference cleanly if needed by callers
  void onUpdateDb;

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Sub-navigation */}
      <div className="px-3 pt-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 overflow-x-auto shrink-0">
        {(
          [
            { id: 'TEST_DATA', label: 'Gerador de Massa', icon: <Database className="w-3.5 h-3.5" /> },
            { id: 'GLOBAL_DATA', label: 'Pesquisa nos Dados', icon: <Search className="w-3.5 h-3.5" /> },
            { id: 'VERSION_HISTORY', label: `Histórico DDL (${dbVersions.length})`, icon: <History className="w-3.5 h-3.5" /> },
            { id: 'REFACTOR', label: 'Refatoração Segura', icon: <Wrench className="w-3.5 h-3.5" /> },
            { id: 'DOCS_GIT', label: 'Docs & Git Objetos', icon: <BookOpen className="w-3.5 h-3.5" /> },
            { id: 'SCHEDULER', label: `Agendador CLI (${tasks.length})`, icon: <CalendarClock className="w-3.5 h-3.5" /> },
          ] as { id: EngineeringSubTab; label: string; icon: React.ReactNode }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`px-3 py-1.5 text-xs font-medium border-b-2 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              subTab === t.id
                ? 'border-blue-700 dark:border-blue-400 text-blue-800 dark:text-blue-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-auto p-4 text-xs">
        {/* 1. TEST DATA GENERATOR */}
        {subTab === 'TEST_DATA' && (
          <div className="max-w-3xl space-y-4">
            <div>
              <h2 className="font-display font-bold text-sm">Gerador de Massa de Dados (Test Data Generator)</h2>
              <p className="text-slate-500">
                Gera e executa comandos reais <code className="font-mono">INSERT INTO</code> com dados brasileiros realistas respeitando PKs e FKs.
              </p>
            </div>
            <div className="p-4 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-950 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-400">Tabela de Destino</span>
                  <select
                    value={genTable}
                    onChange={(e) => {
                      setGenTable(e.target.value);
                      setGenStatus('');
                      setGenError('');
                    }}
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
                  >
                    {db.tables.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-400">Quantidade de Registros</span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={genCount}
                    onChange={(e) => setGenCount(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
                  />
                </label>
                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={genBusy || !genTable}
                    onClick={() => void handleGenerateRows(false)}
                    className="w-full px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded flex items-center justify-center gap-1.5"
                  >
                    {genBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                    {db.connected && onRunSql ? 'Executar INSERTs Reais' : 'Gerar Script INSERT'}
                  </button>
                </div>
              </div>

              {confirmProdInsert && (
                <div role="alert" className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-800 rounded flex flex-wrap items-center justify-between gap-2 text-red-900 dark:text-red-200">
                  <span className="flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                    Banco marcado como <b>PRODUÇÃO</b>! Confirmar inserção de massa de teste em <code className="font-mono">{genTable}</code>?
                  </span>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setConfirmProdInsert(false)} className="px-2.5 py-1 border border-red-300 rounded">
                      Cancelar
                    </button>
                    <button type="button" onClick={() => void handleGenerateRows(true)} className="px-2.5 py-1 bg-red-700 text-white rounded font-semibold">
                      Confirmar Inserção
                    </button>
                  </div>
                </div>
              )}

              {genError && (
                <div role="alert" className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded text-red-800 dark:text-red-200 font-mono">
                  {genError}
                </div>
              )}

              {genStatus && (
                <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded flex items-center justify-between text-emerald-800 dark:text-emerald-300">
                  <span className="flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" /> {genStatus}</span>
                  <button type="button" onClick={() => onOpenTable(genTable)} className="underline font-semibold">
                    Abrir Tabela
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 2. GLOBAL DATA SEARCH */}
        {subTab === 'GLOBAL_DATA' && (
          <div className="space-y-4 max-w-5xl">
            <div>
              <h2 className="font-display font-bold text-sm">Pesquisa Global nos Dados de Todas as Tabelas</h2>
              <p className="text-slate-500">
                Executa <code className="font-mono">CONTAINING</code> via SQL real em todas as tabelas de {db.alias} (até 25 ocorrências por tabela) ou filtra o cache carregado.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setLiveMatches(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && db.connected && onRunSql) {
                    void handleLiveGlobalSearch();
                  }
                }}
                placeholder="Digite um termo para procurar nos dados (ex: Curitiba, SP, FATURADO, 15400)..."
                className="flex-1 min-w-[240px] px-3 py-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
              {db.connected && onRunSql && (
                <button
                  type="button"
                  disabled={liveSearching || !searchQuery.trim()}
                  onClick={() => void handleLiveGlobalSearch()}
                  className="px-3.5 py-2 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded inline-flex items-center gap-1.5"
                >
                  {liveSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  Buscar no Banco Real (SQL)
                </button>
              )}
            </div>
            {liveSearchProgress && (
              <div className="text-[11px] font-mono text-blue-700 dark:text-blue-300">{liveSearchProgress}</div>
            )}
            <div className="border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2">Tabela</th>
                    <th className="px-3 py-2">Chave / Linha</th>
                    <th className="px-3 py-2">Coluna</th>
                    <th className="px-3 py-2">Valor Encontrado</th>
                    <th className="px-3 py-2 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {!searchQuery.trim() ? (
                    <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400 font-sans">Digite qualquer termo acima para varrer todas as tabelas.</td></tr>
                  ) : displayMatches.length === 0 ? (
                    <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400 font-sans">Nenhuma ocorrência encontrada para "{searchQuery}".</td></tr>
                  ) : (
                    displayMatches.map((m, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-1.5 font-semibold text-blue-700 dark:text-blue-400">{m.tableName}</td>
                        <td className="px-3 py-1.5 text-slate-500">{m.pkSummary}</td>
                        <td className="px-3 py-1.5">{m.columnName}</td>
                        <td className="px-3 py-1.5 max-w-md truncate">{m.value}</td>
                        <td className="px-3 py-1.5 text-right">
                          <button type="button" onClick={() => onOpenTable(m.tableName)} className="text-blue-700 dark:text-blue-400 hover:underline font-sans">
                            Abrir Tabela
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 3. VERSION HISTORY & DIFF */}
        {subTab === 'VERSION_HISTORY' && (
          <div className="space-y-4 max-w-5xl">
            <div>
              <h2 className="font-display font-bold text-sm">Histórico de Versões de Metadados (Version History & Diff)</h2>
              <p className="text-slate-500">Cada alteração DDL/PSQL gera um snapshot versionado com comparação visual linha a linha.</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-medium text-slate-500">Versão Anterior (Base)</span>
                <select value={selectedVerA} onChange={(e) => setSelectedVerA(e.target.value)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
                  {dbVersions.map((v) => (
                    <option key={v.id} value={v.id}>[{v.timestamp}] {v.objectType} {v.objectName} — {v.comment}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-500">Versão Comparada (Atual)</span>
                <select value={selectedVerB} onChange={(e) => setSelectedVerB(e.target.value)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
                  {dbVersions.map((v) => (
                    <option key={v.id} value={v.id}>[{v.timestamp}] {v.objectType} {v.objectName} — {v.comment}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="border border-slate-200 dark:border-slate-800 rounded overflow-hidden font-mono text-[11px] bg-white dark:bg-slate-950">
              {diffLines.length === 0 ? (
                <div className="p-6 text-center text-slate-400 font-sans">Selecione duas versões acima para comparar diferenças de DDL/PSQL.</div>
              ) : (
                diffLines.map((ln, idx) => (
                  <div
                    key={idx}
                    className={`px-3 py-0.5 whitespace-pre-wrap ${
                      ln.type === 'added'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300'
                        : ln.type === 'removed'
                        ? 'bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-300'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="inline-block w-5 select-none opacity-60">{ln.type === 'added' ? '+' : ln.type === 'removed' ? '-' : ' '}</span>
                    {ln.text}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 4. SAFE REFACTORING */}
        {subTab === 'REFACTOR' && (
          <div className="space-y-4 max-w-4xl">
            <div>
              <h2 className="font-display font-bold text-sm">Refatoração Segura de Colunas & Análise de Impacto</h2>
              <p className="text-slate-500">Identifica todas as constraints, índices, views, triggers e procedures impactadas antes de renomear.</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-950">
              <label className="space-y-1">
                <span className="font-medium text-slate-500">Tabela</span>
                <select
                  value={refTable}
                  onChange={(e) => {
                    setRefTable(e.target.value);
                    const t = db.tables.find((tb) => tb.name === e.target.value);
                    if (t?.columns[0]) setRefOldCol(t.columns[0].name);
                  }}
                  className="w-full px-2 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
                >
                  {db.tables.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-500">Coluna Atual</span>
                <select value={refOldCol} onChange={(e) => setRefOldCol(e.target.value)} className="w-full px-2 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900">
                  {activeRefTableObj?.columns.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-500">Novo Nome</span>
                <input value={refNewCol} onChange={(e) => setRefNewCol(e.target.value.toUpperCase())} className="w-full px-2 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900" />
              </label>
            </div>
            <div className="space-y-2">
              <div className="font-semibold">Objetos Impactados ({refactorPlan.impacts.length})</div>
              {refactorPlan.impacts.length === 0 ? (
                <div className="text-slate-400">Nenhum objeto dependente direto encontrado.</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {refactorPlan.impacts.map((im, i) => (
                    <div key={i} className="p-2.5 border border-slate-200 dark:border-slate-800 rounded bg-slate-50 dark:bg-slate-900">
                      <div className="font-mono font-semibold text-blue-700 dark:text-blue-400">{im.objectType}: {im.objectName}</div>
                      <div className="text-slate-500">{im.detail}</div>
                    </div>
                  ))}
                </div>
              )}
              <pre className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded font-mono text-[11px] whitespace-pre-wrap">
                {refactorPlan.migrationSql}
              </pre>
              <button
                type="button"
                onClick={() => onSendToScript(refactorPlan.migrationSql)}
                className="px-3.5 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
              >
                Abrir Script de Migração no Script Executive
              </button>
            </div>
          </div>
        )}

        {/* 5. DOCS & GIT-PER-OBJECT (#70) */}
        {subTab === 'DOCS_GIT' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display font-bold text-sm">Documentação Técnica do Banco & Versionamento Git por Objeto</h2>
                <p className="text-slate-500">
                  Manual completo com diagrama Mermaid ER, FKs, índices, generators e exceptions, ou pasta real de arquivos .sql para Git.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadTextFile(`documentacao_${db.alias}.html`, generateDatabaseDocHtml(db), 'text/html;charset=utf-8')}
                  className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Baixar Manual HTML
                </button>
                <button
                  type="button"
                  onClick={() => downloadTextFile(`documentacao_${db.alias}.md`, generateDatabaseDocMarkdown(db), 'text/markdown;charset=utf-8')}
                  className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Baixar Markdown (Mermaid ER)
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportGitFolder()}
                  className="px-3 py-1.5 font-semibold text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-800 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/50 flex items-center gap-1.5"
                >
                  {window.ibforgeDesktop?.files?.exportGitBundle ? (
                    <FolderOutput className="w-3.5 h-3.5" />
                  ) : (
                    <GitBranch className="w-3.5 h-3.5" />
                  )}
                  Exportar Pasta Git ({gitBundle.length} arquivos)
                </button>
              </div>
            </div>

            {gitExportMsg && (
              <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded text-emerald-800 dark:text-emerald-200">
                {gitExportMsg}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 min-h-[340px]">
              <div className="border border-slate-200 dark:border-slate-800 rounded overflow-auto max-h-[420px] divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-950">
                {gitBundle.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => setSelectedGitFile(f.path)}
                    className={`w-full px-3 py-2 text-left font-mono text-[11px] flex items-center justify-between ${
                      selectedGitFile === f.path
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300 font-semibold'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900'
                    }`}
                  >
                    <span className="truncate">{f.path}</span>
                  </button>
                ))}
              </div>
              <div className="lg:col-span-2 border border-slate-200 dark:border-slate-800 rounded bg-slate-50 dark:bg-slate-900 p-3 flex flex-col">
                {(() => {
                  const activeFile = gitBundle.find((f) => f.path === selectedGitFile) || gitBundle[0];
                  if (!activeFile) return null;
                  return (
                    <>
                      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200 dark:border-slate-800">
                        <span className="font-mono font-semibold">{activeFile.path}</span>
                        <button
                          type="button"
                          onClick={() => downloadTextFile(`${activeFile.objectName}.sql`, activeFile.content)}
                          className="text-blue-700 dark:text-blue-400 hover:underline flex items-center gap-1"
                        >
                          <Download className="w-3 h-3" /> Baixar .sql
                        </button>
                      </div>
                      <pre className="font-mono text-[11px] whitespace-pre-wrap overflow-auto flex-1">{activeFile.content}</pre>
                    </>
                  );
                })()}
              </div>
            </div>
          </div>
        )}

        {/* 6. TASK SCHEDULER (Real CLI Command Generator for Windows Task Scheduler / cron, #54) */}
        {subTab === 'SCHEDULER' && (
          <div className="space-y-4 max-w-4xl">
            <div>
              <h2 className="font-display font-bold text-sm">Rotinas Agendáveis (Comandos Oficiais Firebird CLI)</h2>
              <p className="text-slate-500">
                Organize suas rotinas de manutenção (<code className="font-mono">gbak</code>, <code className="font-mono">nbackup</code>, <code className="font-mono">gfix</code>) e copie o comando pronto para o Agendador de Tarefas do Windows ou cron do servidor.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2 p-3 border border-slate-200 dark:border-slate-800 rounded bg-slate-50 dark:bg-slate-900">
              <input value={newTaskName} onChange={(e) => setNewTaskName(e.target.value)} placeholder="Nome da rotina" className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
              <select value={newTaskType} onChange={(e) => setNewTaskType(e.target.value as ScheduledTask['taskType'])} className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
                <option value="GBAK_BACKUP">Backup Completo (gbak)</option>
                <option value="NBACKUP_INC">Incremental (nbackup)</option>
                <option value="GFIX_SWEEP">Sweep & Validação (gfix)</option>
                <option value="IBEBLOCK_SCRIPT">Script IBEBlock</option>
              </select>
              <input value={newTaskCron} onChange={(e) => setNewTaskCron(e.target.value)} placeholder="Frequência" className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
              <button
                type="button"
                onClick={() => {
                  if (!newTaskName.trim()) return;
                  onUpdateTasks([
                    ...tasks,
                    {
                      id: `task-${Date.now()}`,
                      name: newTaskName.trim(),
                      databaseId: db.id,
                      taskType: newTaskType,
                      cronLabel: newTaskCron.trim() || 'Diário',
                      enabled: true,
                    },
                  ]);
                }}
                className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center justify-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Registrar Rotina
              </button>
            </div>
            <div className="space-y-2">
              {tasks.map((task) => {
                const cliCmd = buildCliCommandForTask(task);
                return (
                  <div key={task.id} className="p-3 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-950 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {task.name} <span className="font-mono text-[11px] text-slate-400">({task.taskType} · {task.cronLabel})</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(cliCmd).catch(() => {});
                            setCopiedTaskId(task.id);
                            onRunTask(task);
                            window.setTimeout(() => setCopiedTaskId((c) => (c === task.id ? null : c)), 1600);
                          }}
                          className="px-2.5 py-1 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
                        >
                          <Copy className="w-3 h-3" />
                          {copiedTaskId === task.id ? 'Comando Copiado' : 'Copiar Comando CLI'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateTasks(tasks.filter((t) => t.id !== task.id))}
                          className="px-2 py-1 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded"
                        >
                          Remover
                        </button>
                      </div>
                    </div>
                    <pre className="p-2 bg-slate-950 text-emerald-300 rounded font-mono text-[11px] overflow-x-auto">
                      {cliCmd}
                    </pre>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
