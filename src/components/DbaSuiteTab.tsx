import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Sparkles,
  BarChart3,
  GitCompare,
  FileWarning,
  HardDrive,
  Shield,
  Play,
  Trash2,
  CheckCircle2,
  Lock,
  Unlock,
  Download,
  RefreshCw,
  HeartPulse,
} from 'lucide-react';
import { DbEnvironment, FirebirdDatabase, QueryResult, SqlHistoryItem } from '../engine/types';
import { analyzeIndexRecommendations, computeTableFragmentation } from '../engine/proFeatures';
import { downloadTextFile } from '../utils/exportUtils';
import { ConnectionHealthPanel } from './ConnectionHealthPanel';
import { AnimatedCounter } from './VisualEffects';

export type DbaSubTab = 'HEALTH' | 'TRANSACTIONS' | 'INDEX_ADVISOR' | 'FRAGMENTATION' | 'PLAN_COMPARE' | 'FIREBIRD_LOG' | 'NBACKUP_REPL' | 'CONN_PROFILE';

interface DbaSuiteTabProps {
  db: FirebirdDatabase;
  history: SqlHistoryItem[];
  initialSubTab?: DbaSubTab;
  onUpdateDb: (updater: (db: FirebirdDatabase) => FirebirdDatabase, traceMsg: string) => void;
  onExecuteQuery: (sql: string) => Promise<QueryResult>;
  onOpenSql?: (sql: string, autoRun?: boolean) => void;
  onCelebrate?: (label: string) => void;
}

interface MonSession {
  attachmentId: number;
  user: string;
  remoteAddress: string;
  process: string;
  state: 'ACTIVE' | 'IDLE';
  txId: number;
  txAge: number;
}

const DEFAULT_FIREBIRD_LOG = `SRV-ERP-01  Fri Dec 04 08:12:04 2026
\tINET/inet_error: read errno = 10054, client host = 10.0.10.44, address = 10.0.10.44/51204, user = OPERADOR_CAIXA

SRV-ERP-01  Fri Dec 04 09:05:19 2026
\tDeadlock detected during concurrent update on table PEDIDOS (transaction 14829 conflicted with 14825)

SRV-ERP-01  Fri Dec 04 09:42:11 2026
\tSweep is started by SYSDBA — Database "C:\\Firebird\\Dados\\ERP_PRODUCAO.FDB" (OIT 14790, OAT 14830)

SRV-ERP-01  Fri Dec 04 09:42:14 2026
\tSweep is finished — 142 backversions collected, 0 pages corrupted

SRV-ERP-01  Fri Dec 04 10:15:33 2026
\tReplication Journal: Segment #412 archived successfully (ASYNC mode, lag 120ms)

SRV-ERP-01  Fri Dec 04 11:02:48 2026
\tWARNING: Transaction gap approaching threshold (Next - OAT = 22). Check long-running report session.`;

export const DbaSuiteTab: React.FC<DbaSuiteTabProps> = ({
  db,
  history,
  initialSubTab = 'HEALTH',
  onUpdateDb,
  onExecuteQuery,
  onOpenSql,
  onCelebrate,
}) => {
  const [subTab, setSubTab] = useState<DbaSubTab>(initialSubTab);

  const handleRunSweep = () => {
    onUpdateDb(
      (prev) => ({
        ...prev,
        oldestTransaction: prev.nextTransaction - 2,
        oldestActive: prev.nextTransaction - 1,
      }),
      'gfix -sweep (Coleta de lixo e avanço de OIT)'
    );
    onCelebrate?.(`Sweep concluído em ${db.alias}!`);
  };

  // 1. Live MON$ Sessions
  const [sessions, setSessions] = useState<MonSession[]>([]);
  useEffect(() => {
    if (!db.connected) {
      setSessions([]);
      return;
    }
    let active = true;
    void onExecuteQuery(
      `SELECT MON$ATTACHMENT_ID, MON$USER, MON$REMOTE_ADDRESS, MON$REMOTE_PROCESS,
              MON$STATE
       FROM MON$ATTACHMENTS`
    ).then((result) => {
      if (!active || !result.success) return;
      setSessions(
        result.rows.map((row) => ({
          attachmentId: Number(row['MON$ATTACHMENT_ID'] || 0),
          user: String(row['MON$USER'] || ''),
          remoteAddress: String(row['MON$REMOTE_ADDRESS'] || 'local'),
          process: String(row['MON$REMOTE_PROCESS'] || ''),
          state: Number(row['MON$STATE']) === 1 ? 'ACTIVE' : 'IDLE',
          txId: 0,
          txAge: 0,
        }))
      );
    });
    return () => {
      active = false;
    };
  }, [db.connected, db.id, onExecuteQuery]);

  // 2. Plan Comparator A vs B
  const [sqlA, setSqlA] = useState(`SELECT * FROM PEDIDOS WHERE STATUS = 'FATURADO' ORDER BY VALOR_TOTAL DESC;`);
  const [sqlB, setSqlB] = useState(`SELECT ID, CLIENTE_ID, VALOR_TOTAL FROM PEDIDOS WHERE CLIENTE_ID = 1;`);
  const [resA, setResA] = useState<QueryResult | null>(null);
  const [resB, setResB] = useState<QueryResult | null>(null);

  // 3. Firebird Log Analyzer
  const [logText, setLogText] = useState(DEFAULT_FIREBIRD_LOG);
  const [logFilter, setLogFilter] = useState<'ALL' | 'ERROR' | 'DEADLOCK' | 'SWEEP'>('ALL');

  // 4. nbackup & Replication output log
  const [nbackupLog, setNbackupLog] = useState<string[]>([
    `[${new Date().toLocaleTimeString('pt-BR')}] nbackup pronto para ${db.alias} (Estado atual: ${db.nbackupState || 'NORMAL'}).`,
  ]);

  // 5. Connection & Environment Profile form
  const [envVal, setEnvVal] = useState<DbEnvironment>(db.environment || 'DESENVOLVIMENTO');
  const [fbClientPath, setFbClientPath] = useState(db.fbClientPath || 'C:\\Program Files\\Firebird\\Firebird_5_0\\fbclient.dll');
  const [wireCrypt, setWireCrypt] = useState<'Required' | 'Enabled' | 'Disabled'>(db.wireCrypt || 'Required');
  const [sshEnabled, setSshEnabled] = useState(db.sshTunnel?.enabled ?? false);
  const [sshHost, setSshHost] = useState(db.sshTunnel?.host || '10.0.10.25');
  const [sshPort, setSshPort] = useState(db.sshTunnel?.port || 22);
  const [sshUser, setSshUser] = useState(db.sshTunnel?.user || 'firebird');
  const [profileSaved, setProfileSaved] = useState(false);

  const indexRecs = useMemo(() => analyzeIndexRecommendations(db, history), [db, history]);
  const fragStats = useMemo(() => computeTableFragmentation(db), [db]);

  const txGap = Math.max(0, db.oldestActive - db.oldestTransaction);
  const nextDelta = Math.max(1, db.nextTransaction - db.oldestTransaction);

  const parsedLogEntries = useMemo(() => {
    const blocks = logText.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
    return blocks
      .map((raw, i) => {
        const up = raw.toUpperCase();
        const kind: 'ERROR' | 'DEADLOCK' | 'SWEEP' | 'INFO' = up.includes('DEADLOCK')
          ? 'DEADLOCK'
          : up.includes('ERROR') || up.includes('ERRNO') || up.includes('WARNING')
          ? 'ERROR'
          : up.includes('SWEEP')
          ? 'SWEEP'
          : 'INFO';
        return { id: i, raw, kind };
      })
      .filter((e) => logFilter === 'ALL' || e.kind === logFilter);
  }, [logText, logFilter]);

  const handleApplyRecommendedIndex = (tableName: string, columnName: string, ddl: string) => {
    const idxName = `IDX_${tableName}_${columnName}`;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const tbl = next.tables.find((t) => t.name === tableName);
      if (tbl && !tbl.indices.some((i) => i.name === idxName)) {
        tbl.indices.push({
          name: idxName,
          tableName,
          columns: [columnName],
          unique: false,
          descending: false,
          active: true,
          selectivity: 0.05,
        });
      }
      return next;
    }, ddl);
  };

  const handleNbackupAction = (action: 'LOCK' | 'UNLOCK' | 'BACKUP_0' | 'BACKUP_1') => {
    const clock = new Date().toLocaleTimeString('pt-BR');
    if (action === 'LOCK') {
      onUpdateDb((prev) => ({ ...prev, nbackupState: 'STALLED' }), 'ALTER DATABASE BEGIN BACKUP;');
      setNbackupLog((prev) => [`[${clock}] nbackup -L: Banco congelado (STALLED). Delta file ativo para cópia segura do .FDB.`, ...prev]);
    } else if (action === 'UNLOCK') {
      onUpdateDb((prev) => ({ ...prev, nbackupState: 'NORMAL' }), 'ALTER DATABASE END BACKUP;');
      setNbackupLog((prev) => [`[${clock}] nbackup -N: Delta mesclado ao .FDB principal. Estado retornado para NORMAL.`, ...prev]);
    } else {
      const level = action === 'BACKUP_0' ? 0 : 1;
      onUpdateDb((prev) => ({ ...prev, nbackupLevel: level }), `nbackup -B ${level} ${db.alias}`);
      const nbkContent = JSON.stringify({ tool: 'nbackup', level, database: db.alias, timestamp: new Date().toISOString(), tables: db.tables.length }, null, 2);
      downloadTextFile(`${db.alias.replace(/\.fdb$/i, '')}_nivel${level}.nbk`, nbkContent, 'application/octet-stream');
      setNbackupLog((prev) => [`[${clock}] nbackup -B ${level} concluído — arquivo .nbk incremental baixado.`, ...prev]);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Sub-navigation */}
      <div className="px-3 pt-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 overflow-x-auto shrink-0">
        {(
          [
            { id: 'HEALTH', label: 'Saúde & Diagnóstico', icon: <HeartPulse className="w-3.5 h-3.5" /> },
            { id: 'TRANSACTIONS', label: 'Transações & MON$', icon: <Activity className="w-3.5 h-3.5" /> },
            { id: 'INDEX_ADVISOR', label: `Consultor de Índices (${indexRecs.length})`, icon: <Sparkles className="w-3.5 h-3.5" /> },
            { id: 'FRAGMENTATION', label: 'Fragmentação (gstat)', icon: <BarChart3 className="w-3.5 h-3.5" /> },
            { id: 'PLAN_COMPARE', label: 'Comparar Planos', icon: <GitCompare className="w-3.5 h-3.5" /> },
            { id: 'FIREBIRD_LOG', label: 'firebird.log', icon: <FileWarning className="w-3.5 h-3.5" /> },
            { id: 'NBACKUP_REPL', label: 'nbackup & Replicação', icon: <HardDrive className="w-3.5 h-3.5" /> },
            { id: 'CONN_PROFILE', label: 'Perfil, DLL & SSH', icon: <Shield className="w-3.5 h-3.5" /> },
          ] as { id: DbaSubTab; label: string; icon: React.ReactNode }[]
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

      {/* Content Area */}
      <div className="flex-1 min-h-0 overflow-auto p-4 text-xs">
        {/* 0. CONNECTION HEALTH & DIAGNOSTICS (#31) */}
        {subTab === 'HEALTH' && (
          <ConnectionHealthPanel
            db={db}
            history={history}
            activeSessionsCount={sessions.length}
            onExecuteQuery={onExecuteQuery}
            onRunSweep={handleRunSweep}
            onOpenSql={onOpenSql}
          />
        )}

        {/* 1. TRANSACTIONS & MON$ */}
        {subTab === 'TRANSACTIONS' && (
          <div className="space-y-5 max-w-5xl">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display font-bold text-sm">Monitor Gráfico de Transações (OIT / OAT / OST) & Sessões</h2>
                <p className="text-slate-500">Detecte Transaction Gap (transações presas) e encerre conexões ociosas via MON$ATTACHMENTS.</p>
              </div>
              <button
                type="button"
                onClick={handleRunSweep}
                className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Executar Sweep Agora
              </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { label: 'Oldest Transaction (OIT)', val: db.oldestTransaction, sub: 'Limite inferior de GC' },
                { label: 'Oldest Active (OAT)', val: db.oldestActive, sub: 'Transação mais antiga ativa' },
                { label: 'Next Transaction', val: db.nextTransaction, sub: 'Próximo ID disponível' },
                { label: 'Transaction Gap (OAT - OIT)', val: txGap, sub: txGap > 1000 ? 'Atenção: Gap elevado' : 'Saudável (< 20.000)' },
              ].map((m) => (
                <div key={m.label} className="p-3 border border-slate-200 dark:border-slate-800 rounded bg-slate-50/70 dark:bg-slate-900">
                  <div className="text-slate-500 text-[11px]">{m.label}</div>
                  <div className="text-lg font-bold mt-0.5 text-slate-900 dark:text-slate-100">
                    <AnimatedCounter value={m.val} />
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{m.sub}</div>
                </div>
              ))}
            </div>

            {/* Visual Timeline Bar */}
            <div className="p-4 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-950 space-y-2">
              <div className="flex justify-between text-[11px] font-mono text-slate-500">
                <span>OIT #{db.oldestTransaction}</span>
                <span>OAT #{db.oldestActive}</span>
                <span>NEXT #{db.nextTransaction}</span>
              </div>
              <div className="h-4 w-full bg-slate-100 dark:bg-slate-800 rounded overflow-hidden flex">
                <div
                  className="bg-amber-500 h-full"
                  style={{ width: `${Math.max(10, Math.min(80, Math.round((txGap / nextDelta) * 100)))}%` }}
                  title="Intervalo OIT -> OAT (Garbage Collection pendente)"
                />
                <div className="bg-blue-600 h-full flex-1" title="Transações Ativas Recentes (OAT -> NEXT)" />
              </div>
              <div className="flex items-center gap-4 text-[11px] text-slate-500">
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-amber-500 inline-block rounded-xs" /> Gap OIT→OAT ({txGap})</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-blue-600 inline-block rounded-xs" /> Janela Ativa OAT→NEXT ({Math.max(0, db.nextTransaction - db.oldestActive)})</span>
              </div>
            </div>

            {/* Active Sessions */}
            <div className="border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2">MON$ATTACHMENT_ID</th>
                    <th className="px-3 py-2">Usuário</th>
                    <th className="px-3 py-2">IP Remoto</th>
                    <th className="px-3 py-2">Processo</th>
                    <th className="px-3 py-2">Transação</th>
                    <th className="px-3 py-2">Estado</th>
                    <th className="px-3 py-2 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {sessions.map((s) => (
                    <tr key={s.attachmentId}>
                      <td className="px-3 py-2">{s.attachmentId}</td>
                      <td className="px-3 py-2 font-semibold">{s.user}</td>
                      <td className="px-3 py-2">{s.remoteAddress}</td>
                      <td className="px-3 py-2">{s.process}</td>
                      <td className="px-3 py-2">#{s.txId} ({s.txAge} min)</td>
                      <td className="px-3 py-2">{s.state}</td>
                      <td className="px-3 py-2 text-right">
                        {s.attachmentId !== 101 ? (
                          <button
                            type="button"
                            onClick={() => setSessions((prev) => prev.filter((item) => item.attachmentId !== s.attachmentId))}
                            className="px-2 py-1 text-[11px] font-sans font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" /> Encerrar Sessão
                          </button>
                        ) : (
                          <span className="text-slate-400 font-sans">Sessão atual</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 2. INDEX ADVISOR */}
        {subTab === 'INDEX_ADVISOR' && (
          <div className="space-y-4 max-w-5xl">
            <div>
              <h2 className="font-display font-bold text-sm">Consultor Automático de Índices (Anti-PLAN NATURAL)</h2>
              <p className="text-slate-500">Analisa o esquema de {db.alias} e o histórico SQL para recomendar índices de alta seletividade.</p>
            </div>
            {indexRecs.length === 0 ? (
              <div className="p-6 border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 rounded flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4" />
                Todas as colunas críticas de filtro e chaves estrangeiras já possuem índices ativos!
              </div>
            ) : (
              <div className="space-y-2.5">
                {indexRecs.map((rec) => (
                  <div key={rec.id} className="p-3.5 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-950 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {rec.tableName}.{rec.columnName}{' '}
                        <span className="text-slate-400 font-normal">· seletividade estimada {rec.estimatedSelectivity}</span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-400">{rec.reason}</div>
                      <pre className="font-mono text-[11px] text-blue-700 dark:text-blue-400 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 rounded">
                        {rec.ddl}
                      </pre>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleApplyRecommendedIndex(rec.tableName, rec.columnName, rec.ddl)}
                      className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded whitespace-nowrap"
                    >
                      Criar Índice Agora
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3. FRAGMENTATION MAP */}
        {subTab === 'FRAGMENTATION' && (
          <div className="space-y-4 max-w-5xl">
            <div>
              <h2 className="font-display font-bold text-sm">Mapa de Fragmentação & Densidade de Páginas (gstat -d -r)</h2>
              <p className="text-slate-500">Page Size: {db.pageSize} bytes · Profundidade B-Tree e acúmulo de backversions por tabela.</p>
            </div>
            <div className="border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2">Tabela</th>
                    <th className="px-3 py-2 text-right">Registros</th>
                    <th className="px-3 py-2 text-right">Páginas</th>
                    <th className="px-3 py-2">Preenchimento de Página</th>
                    <th className="px-3 py-2 text-right">Backversions</th>
                    <th className="px-3 py-2 text-right">B-Tree</th>
                    <th className="px-3 py-2">Saúde</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {fragStats.map((st) => (
                    <tr key={st.tableName}>
                      <td className="px-3 py-2 font-semibold">{st.tableName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{st.rowCount}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{st.dataPages}</td>
                      <td className="px-3 py-2 w-52">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 bg-slate-200 dark:bg-slate-800 rounded overflow-hidden">
                            <div
                              className={st.fillPercent >= 70 ? 'h-full bg-emerald-600' : 'h-full bg-amber-500'}
                              style={{ width: `${st.fillPercent}%` }}
                            />
                          </div>
                          <span className="w-9 text-right tabular-nums">{st.fillPercent}%</span>
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{st.backversions}</td>
                      <td className="px-3 py-2 text-right tabular-nums">Nível {st.maxBtreeDepth}</td>
                      <td className={`px-3 py-2 font-sans font-semibold ${st.healthStatus === 'SAUDAVEL' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                        {st.healthStatus}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 4. PLAN COMPARATOR A vs B */}
        {subTab === 'PLAN_COMPARE' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display font-bold text-sm">Comparador de Planos de Execução (Consulta A vs Consulta B)</h2>
                <p className="text-slate-500">Compare custo do otimizador, leituras indexadas vs NATURAL e tempo de execução lado a lado.</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  void onExecuteQuery(sqlA).then(setResA);
                  void onExecuteQuery(sqlB).then(setResB);
                }}
                className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" /> Comparar Planos Agora
              </button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {[
                { label: 'Consulta A (Original)', sql: sqlA, setSql: setSqlA, res: resA },
                { label: 'Consulta B (Otimizada)', sql: sqlB, setSql: setSqlB, res: resB },
              ].map((pane) => (
                <div key={pane.label} className="border border-slate-200 dark:border-slate-800 rounded p-3 space-y-2.5 bg-white dark:bg-slate-950">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">{pane.label}</div>
                  <textarea
                    value={pane.sql}
                    onChange={(e) => pane.setSql(e.target.value)}
                    rows={4}
                    className="w-full p-2.5 font-mono text-xs border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-900"
                  />
                  {pane.res && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                        <div className="p-2 bg-slate-50 dark:bg-slate-900 rounded">
                          <div className="text-slate-400">Custo</div>
                          <div className="font-bold text-sm">{pane.res.plan?.estimatedCost ?? '-'}</div>
                        </div>
                        <div className="p-2 bg-slate-50 dark:bg-slate-900 rounded">
                          <div className="text-slate-400">Tempo</div>
                          <div className="font-bold text-sm">{pane.res.durationMs} ms</div>
                        </div>
                        <div className="p-2 bg-slate-50 dark:bg-slate-900 rounded">
                          <div className="text-slate-400">Linhas</div>
                          <div className="font-bold text-sm">{pane.res.rows.length}</div>
                        </div>
                      </div>
                      <pre className="p-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded font-mono text-[11px] text-blue-800 dark:text-blue-300 whitespace-pre-wrap">
                        {pane.res.plan?.planText || pane.res.error || pane.res.message}
                      </pre>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 5. FIREBIRD.LOG ANALYZER */}
        {subTab === 'FIREBIRD_LOG' && (
          <div className="space-y-4 max-w-5xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display font-bold text-sm">Analisador de firebird.log</h2>
                <p className="text-slate-500">Destaca deadlocks, quedas de rede (errno 10054), sweeps e avisos de replicação.</p>
              </div>
              <div className="flex items-center gap-1.5">
                {(['ALL', 'ERROR', 'DEADLOCK', 'SWEEP'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setLogFilter(f)}
                    className={`px-2.5 py-1 rounded border text-[11px] font-medium ${
                      logFilter === f
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {f === 'ALL' ? 'Todos' : f}
                  </button>
                ))}
                <label className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">
                  Carregar .log
                  <input
                    type="file"
                    accept=".log,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => setLogText(String(reader.result || ''));
                      reader.readAsText(file);
                    }}
                  />
                </label>
              </div>
            </div>
            <div className="space-y-2">
              {parsedLogEntries.map((entry) => (
                <pre
                  key={entry.id}
                  className={`p-3 rounded border font-mono text-[11px] whitespace-pre-wrap ${
                    entry.kind === 'DEADLOCK'
                      ? 'bg-red-50 dark:bg-red-950/35 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
                      : entry.kind === 'ERROR'
                      ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                      : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {entry.raw}
                </pre>
              ))}
            </div>
          </div>
        )}

        {/* 6. NBACKUP & REPLICATION */}
        {subTab === 'NBACKUP_REPL' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-5xl">
            <div className="p-4 border border-slate-200 dark:border-slate-800 rounded space-y-3 bg-white dark:bg-slate-950">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm">Gerenciador de nbackup (Incremental & Lock)</h3>
                <span className="font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                  Estado: {db.nbackupState || 'NORMAL'}
                </span>
              </div>
              <p className="text-slate-500">
                Execute backups incrementais por nível sem parar a produção ou congele o arquivo .FDB (BEGIN BACKUP / END BACKUP).
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => handleNbackupAction('LOCK')} className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded flex items-center gap-1">
                  <Lock className="w-3.5 h-3.5" /> Lock (-L)
                </button>
                <button type="button" onClick={() => handleNbackupAction('UNLOCK')} className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded flex items-center gap-1">
                  <Unlock className="w-3.5 h-3.5" /> Unlock (-N)
                </button>
                <button type="button" onClick={() => handleNbackupAction('BACKUP_0')} className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded flex items-center gap-1">
                  <Download className="w-3.5 h-3.5" /> Backup Nível 0
                </button>
                <button type="button" onClick={() => handleNbackupAction('BACKUP_1')} className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
                  Incremental Nível 1
                </button>
              </div>
              <div className="p-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded font-mono text-[11px] space-y-1 max-h-40 overflow-auto">
                {nbackupLog.map((l, idx) => (
                  <div key={idx}>{l}</div>
                ))}
              </div>
            </div>

            <div className="p-4 border border-slate-200 dark:border-slate-800 rounded space-y-3 bg-white dark:bg-slate-950">
              <h3 className="font-display font-bold text-sm">Replicação Nativa Firebird 4.0 / 5.0</h3>
              <p className="text-slate-500">
                Controle o modo de replicação (Síncrona / Assíncrona) e a sequência de segmentos do Journal.
              </p>
              <div className="grid grid-cols-2 gap-3 font-mono">
                <div className="p-2.5 bg-slate-50 dark:bg-slate-900 rounded border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-400 text-[11px]">Modo Atual</div>
                  <div className="font-bold text-sm mt-0.5">{db.replicationMode || 'NONE'}</div>
                </div>
                <div className="p-2.5 bg-slate-50 dark:bg-slate-900 rounded border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-400 text-[11px]">Journal Sequence</div>
                  <div className="font-bold text-sm mt-0.5">#{db.replicationJournalSeq || 0}</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {(['NONE', 'ASYNC', 'SYNC'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() =>
                      onUpdateDb(
                        (prev) => ({
                          ...prev,
                          replicationMode: mode,
                          replicationJournalSeq: (prev.replicationJournalSeq || 400) + 1,
                        }),
                        `ALTER DATABASE ${mode === 'NONE' ? 'DISABLE' : 'ENABLE'} PUBLICATION (${mode});`
                      )
                    }
                    className={`px-3 py-1.5 rounded border font-medium ${
                      (db.replicationMode || 'NONE') === mode
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    Modo {mode}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 7. PROFILE, FBCLIENT.DLL & SSH */}
        {subTab === 'CONN_PROFILE' && (
          <div className="max-w-2xl space-y-4 p-4 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-950">
            <div>
              <h2 className="font-display font-bold text-sm">Perfil de Ambiente, fbclient.dll, WireCrypt & Túnel SSH</h2>
              <p className="text-slate-500">
                Defina o perfil visual do banco (trava contra DROP/DELETE sem WHERE em Produção) e a biblioteca cliente Firebird dedicada.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-medium text-slate-600 dark:text-slate-400">Perfil de Ambiente</span>
                <select
                  value={envVal}
                  onChange={(e) => setEnvVal(e.target.value as DbEnvironment)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
                >
                  <option value="PRODUCAO">PRODUÇÃO (Faixa Vermelha + Trava de Segurança)</option>
                  <option value="HOMOLOGACAO">HOMOLOGAÇÃO (Faixa Âmbar)</option>
                  <option value="DESENVOLVIMENTO">DESENVOLVIMENTO (Faixa Azul)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-600 dark:text-slate-400">Criptografia WireCrypt</span>
                <select
                  value={wireCrypt}
                  onChange={(e) => setWireCrypt(e.target.value as 'Required' | 'Enabled' | 'Disabled')}
                  className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
                >
                  <option value="Required">Required (ChaCha20 Obrigatório)</option>
                  <option value="Enabled">Enabled (Compatível FB 3.0+)</option>
                  <option value="Disabled">Disabled (Legado FB 2.5)</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="font-medium text-slate-600 dark:text-slate-400">Caminho dedicado do fbclient.dll (permite FB 2.5 e FB 5.0 juntos)</span>
              <input
                type="text"
                value={fbClientPath}
                onChange={(e) => setFbClientPath(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
              />
            </label>

            <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded space-y-2.5">
              <label className="flex items-center gap-2 font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={sshEnabled}
                  onChange={(e) => setSshEnabled(e.target.checked)}
                  className="rounded text-blue-700"
                />
                Ativar Túnel SSH (encapsular porta 3050 via SSH)
              </label>
              {sshEnabled && (
                <div className="grid grid-cols-3 gap-2">
                  <input value={sshHost} onChange={(e) => setSshHost(e.target.value)} placeholder="Host SSH" className="px-2 py-1 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                  <input type="number" value={sshPort} onChange={(e) => setSshPort(Number(e.target.value))} placeholder="Porta 22" className="px-2 py-1 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                  <input value={sshUser} onChange={(e) => setSshUser(e.target.value)} placeholder="Usuário SSH" className="px-2 py-1 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                </div>
              )}
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  onUpdateDb(
                    (prev) => ({
                      ...prev,
                      environment: envVal,
                      fbClientPath,
                      wireCrypt,
                      sshTunnel: { enabled: sshEnabled, host: sshHost, port: sshPort, user: sshUser },
                    }),
                    `Perfil atualizado: ${envVal} · WireCrypt=${wireCrypt}`
                  );
                  setProfileSaved(true);
                  setTimeout(() => setProfileSaved(false), 2500);
                }}
                className="px-4 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
              >
                Salvar Configurações do Banco
              </button>
              {profileSaved && (
                <span className="text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Perfil salvo!
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
