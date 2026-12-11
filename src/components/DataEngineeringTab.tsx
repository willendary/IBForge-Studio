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
} from 'lucide-react';
import { FirebirdDatabase, MetadataVersionEntry, ScheduledTask } from '../engine/types';
import {
  computeLineDiff,
  generateDatabaseDocHtml,
  generateDatabaseDocMarkdown,
  generateGitObjectBundle,
  generateTestRows,
  planColumnRename,
  searchDatabaseData,
} from '../engine/proFeatures';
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
}) => {
  const [subTab, setSubTab] = useState<EngineeringSubTab>(initialSubTab);

  // 1. Test Data Generator
  const [genTable, setGenTable] = useState(db.tables[0]?.name || '');
  const [genCount, setGenCount] = useState(15);
  const [genStatus, setGenStatus] = useState('');

  // 2. Global Data Search
  const [searchQuery, setSearchQuery] = useState('');
  const globalMatches = useMemo(() => searchDatabaseData(db, searchQuery, 150), [db, searchQuery]);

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

  // 6. Scheduler form
  const [newTaskName, setNewTaskName] = useState('Backup Noturno Automático');
  const [newTaskType, setNewTaskType] = useState<ScheduledTask['taskType']>('GBAK_BACKUP');
  const [newTaskCron, setNewTaskCron] = useState('Todo dia às 23:00');

  const handleGenerateRows = () => {
    const newRows = generateTestRows(db, genTable, genCount);
    if (newRows.length === 0) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((tb) => tb.name === genTable);
      if (t) t.rows.push(...newRows);
      return next;
    }, `Test Data Generator: ${newRows.length} registros inseridos em ${genTable}`);
    setGenStatus(`${newRows.length} registros realistas inseridos em ${genTable} respeitando PKs e FKs!`);
  };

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
            { id: 'SCHEDULER', label: `Agendador (${tasks.length})`, icon: <CalendarClock className="w-3.5 h-3.5" /> },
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
              <p className="text-slate-500">Popula tabelas com dados brasileiros realistas (CNPJs, cidades, valores, datas) respeitando chaves estrangeiras existentes.</p>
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
                    }}
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
                  >
                    {db.tables.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name} ({t.rows.length} atuais)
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
                    onClick={handleGenerateRows}
                    className="w-full px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center justify-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" /> Gerar & Inserir
                  </button>
                </div>
              </div>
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
              <p className="text-slate-500">Busca um texto, CNPJ, cidade ou valor em todas as tabelas e colunas de {db.alias} simultaneamente.</p>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Digite um termo para procurar nos dados (ex: Curitiba, SP, FATURADO, 15400)..."
                className="flex-1 px-3 py-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
            </div>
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
                  ) : globalMatches.length === 0 ? (
                    <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400 font-sans">Nenhuma ocorrência encontrada para "{searchQuery}".</td></tr>
                  ) : (
                    globalMatches.map((m, idx) => (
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

        {/* 5. DOCS & GIT-PER-OBJECT */}
        {subTab === 'DOCS_GIT' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display font-bold text-sm">Documentação Técnica do Banco & Versionamento Git por Objeto</h2>
                <p className="text-slate-500">Exporte manual completo (HTML/Markdown) ou arquivos .sql individuais organizados para Git.</p>
              </div>
              <div className="flex items-center gap-2">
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
                  <Download className="w-3.5 h-3.5" /> Baixar Markdown
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const manifest = gitBundle.map((f) => `-- === FILE: ${f.path} ===\n${f.content}\n`).join('\n');
                    downloadTextFile(`git_metadata_${db.alias}.sql`, manifest, 'text/plain;charset=utf-8');
                  }}
                  className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
                >
                  <GitBranch className="w-3.5 h-3.5" /> Exportar Pacote Git ({gitBundle.length} arquivos)
                </button>
              </div>
            </div>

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

        {/* 6. TASK SCHEDULER */}
        {subTab === 'SCHEDULER' && (
          <div className="space-y-4 max-w-4xl">
            <div>
              <h2 className="font-display font-bold text-sm">Agendador de Rotinas (gbak / nbackup / gfix / IBEBlock)</h2>
              <p className="text-slate-500">Agende rotinas de manutenção e backup. A execução real depende da integração com a CLI Firebird (#5); por enquanto o botão apenas registra uma simulação.</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2 p-3 border border-slate-200 dark:border-slate-800 rounded bg-slate-50 dark:bg-slate-900">
              <input value={newTaskName} onChange={(e) => setNewTaskName(e.target.value)} placeholder="Nome da rotina" className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
              <select value={newTaskType} onChange={(e) => setNewTaskType(e.target.value as ScheduledTask['taskType'])} className="px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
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
                <Plus className="w-3.5 h-3.5" /> Agendar
              </button>
            </div>
            <div className="space-y-2">
              {tasks.map((task) => (
                <div key={task.id} className="p-3 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-950 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {task.name} <span className="font-mono text-[11px] text-slate-400">({task.taskType} · {task.cronLabel})</span>
                    </div>
                    {task.lastLog && (
                      <div
                        className={`font-mono text-[11px] ${
                          task.lastStatus === 'SUCESSO'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        [{task.lastRunAt}] {task.lastLog}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onRunTask(task)}
                      title="Registra apenas uma simulação até a integração real com a CLI Firebird (#5)"
                      className="px-2.5 py-1 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
                    >
                      <Play className="w-3 h-3 fill-current" /> Simular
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
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
