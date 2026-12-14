import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  FileWarning,
  GitCompare,
  HardDrive,
  HeartPulse,
  Lock,
  Play,
  RefreshCw,
  Shield,
  Sparkles,
  Square,
  Trash2,
  Unlock,
} from 'lucide-react';
import { DbEnvironment, FirebirdDatabase, QueryResult, SqlHistoryItem } from '../engine/types';
import { analyzeIndexRecommendations, computeTableFragmentation } from '../engine/proFeatures';
import {
  buildMonActiveStatementsSql,
  buildMonIoAndMemorySql,
  buildMonSessionsSql,
  buildMonTransactionsSql,
  computeMonMetrics,
  MonHealthSnapshot,
} from '../engine/monQueries';
import { ConnectionHealthPanel } from './ConnectionHealthPanel';
import { AnimatedCounter } from './VisualEffects';

export type DbaSubTab =
  | 'HEALTH'
  | 'TRANSACTIONS'
  | 'INDEX_ADVISOR'
  | 'FRAGMENTATION'
  | 'PLAN_COMPARE'
  | 'FIREBIRD_LOG'
  | 'NBACKUP_REPL'
  | 'CONN_PROFILE';

interface DbaSuiteTabProps {
  db: FirebirdDatabase;
  history: SqlHistoryItem[];
  initialSubTab?: DbaSubTab;
  onUpdateDb: (updater: (db: FirebirdDatabase) => FirebirdDatabase, traceMsg: string) => void;
  onExecuteQuery: (sql: string) => Promise<QueryResult>;
  onRefreshStats?: () => Promise<void>;
  onOpenSql?: (sql: string, autoRun?: boolean) => void;
  onCelebrate?: (label: string) => void;
}

interface MonSession {
  attachmentId: number;
  user: string;
  remoteAddress: string;
  process: string;
  state: 'ACTIVE' | 'IDLE';
  timestamp: string;
  isCurrent: boolean;
}

interface MonTxRow {
  txId: number;
  attachmentId: number;
  state: number;
  isolation: number;
  timestamp: string;
  user: string;
  remoteAddress: string;
}

interface MonStmtRow {
  stmtId: number;
  attachmentId: number;
  txId: number;
  state: number;
  timestamp: string;
  sqlText: string;
  user: string;
}

export const DbaSuiteTab: React.FC<DbaSuiteTabProps> = ({
  db,
  history,
  initialSubTab = 'HEALTH',
  onUpdateDb,
  onExecuteQuery,
  onRefreshStats,
  onOpenSql,
  onCelebrate,
}) => {
  const [subTab, setSubTab] = useState<DbaSubTab>(initialSubTab);

  // Live MON$ monitoring state (#56, #57)
  const [monView, setMonView] = useState<'SESSIONS' | 'TX' | 'STATEMENTS' | 'IO'>('SESSIONS');
  const [pollSec, setPollSec] = useState<0 | 2 | 5 | 10 | 30>(0);
  const [monBusy, setMonBusy] = useState(false);
  const [monMsg, setMonMsg] = useState<string | null>(null);
  const [sessions, setSessions] = useState<MonSession[]>([]);
  const [monTxs, setMonTxs] = useState<MonTxRow[]>([]);
  const [monStmts, setMonStmts] = useState<MonStmtRow[]>([]);
  const [monHistory, setMonHistory] = useState<MonHealthSnapshot[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmKillAttachment, setConfirmKillAttachment] = useState<number | null>(null);

  const gfixSweepCmd = `gfix -sweep -user ${db.username} -pas <SENHA> "${db.server}/${db.port}:${db.filePath}"`;
  const nbackupLevel0Cmd = `nbackup -B 0 -user ${db.username} -pas <SENHA> "${db.server}/${db.port}:${db.filePath}" "${db.filePath.replace(/\.fdb$/i, '_lvl0.nbk')}"`;
  const nbackupLevel1Cmd = `nbackup -B 1 -user ${db.username} -pas <SENHA> "${db.server}/${db.port}:${db.filePath}" "${db.filePath.replace(/\.fdb$/i, '_lvl1.nbk')}"`;

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const refreshMonLive = useCallback(async () => {
    if (!db.connected) {
      setSessions([]);
      setMonTxs([]);
      setMonStmts([]);
      return;
    }
    setMonBusy(true);
    try {
      if (onRefreshStats) await onRefreshStats();

      const attRes = await onExecuteQuery(buildMonSessionsSql(db.serverVersion));
      if (attRes.success) {
        setSessions(
          attRes.rows.map((row) => {
            const attId = Number(row['ATTACHMENT_ID'] ?? row['MON$ATTACHMENT_ID'] ?? 0);
            const currentId = Number(row['CURRENT_CONN_ID'] ?? db.currentConnectionId ?? 0);
            const isCur = currentId > 0 && attId === currentId;
            return {
              attachmentId: attId,
              user: String(row['USERNAME'] ?? row['MON$USER'] ?? ''),
              remoteAddress: String(row['REMOTE_ADDRESS'] ?? row['MON$REMOTE_ADDRESS'] ?? 'local'),
              process: String(row['REMOTE_PROCESS'] ?? row['MON$REMOTE_PROCESS'] ?? ''),
              state: Number(row['STATE'] ?? row['MON$STATE'] ?? 0) === 1 ? 'ACTIVE' : 'IDLE',
              timestamp: String(row['CONNECTED_AT'] ?? row['MON$TIMESTAMP'] ?? ''),
              isCurrent: isCur,
            };
          })
        );
      }

      const txRes = await onExecuteQuery(buildMonTransactionsSql());
      if (txRes.success) {
        setMonTxs(
          txRes.rows.map((r) => ({
            txId: Number(r['TX_ID'] ?? r['MON$TRANSACTION_ID'] ?? 0),
            attachmentId: Number(r['ATTACHMENT_ID'] ?? r['MON$ATTACHMENT_ID'] ?? 0),
            state: Number(r['STATE'] ?? r['MON$STATE'] ?? 0),
            isolation: Number(r['ISOLATION_MODE'] ?? r['MON$ISOLATION_MODE'] ?? 0),
            timestamp: String(r['STARTED_AT'] ?? r['MON$TIMESTAMP'] ?? ''),
            user: String(r['USERNAME'] ?? r['MON$USER'] ?? ''),
            remoteAddress: String(r['REMOTE_ADDRESS'] ?? 'local'),
          }))
        );
      }

      const stmtRes = await onExecuteQuery(buildMonActiveStatementsSql());
      if (stmtRes.success) {
        setMonStmts(
          stmtRes.rows.map((r) => ({
            stmtId: Number(r['STATEMENT_ID'] ?? r['MON$STATEMENT_ID'] ?? 0),
            attachmentId: Number(r['ATTACHMENT_ID'] ?? r['MON$ATTACHMENT_ID'] ?? 0),
            txId: Number(r['TX_ID'] ?? r['MON$TRANSACTION_ID'] ?? 0),
            state: Number(r['STATE'] ?? r['MON$STATE'] ?? 0),
            timestamp: String(r['STARTED_AT'] ?? r['MON$TIMESTAMP'] ?? ''),
            sqlText: String(r['SQL_TEXT'] ?? r['MON$SQL_TEXT'] ?? '').trim(),
            user: String(r['USERNAME'] ?? r['MON$USER'] ?? ''),
          }))
        );
      }

      const ioRes = await onExecuteQuery(buildMonIoAndMemorySql());
      if (ioRes.success && ioRes.rows[0]) {
        const row = ioRes.rows[0];
        const snap: MonHealthSnapshot = {
          timestamp: new Date().toISOString(),
          oldestTransaction: db.oldestTransaction,
          oldestActive: db.oldestActive,
          oldestSnapshot: db.oldestSnapshot ?? db.oldestActive,
          nextTransaction: db.nextTransaction,
          sweepInterval: db.sweepInterval,
          pageBuffers: db.pageBuffers,
          pageSize: db.pageSize,
          forcedWrites: Boolean(db.forcedWrites),
          readOnly: Boolean(db.readOnly),
          backupState: db.nbackupState || 'NORMAL',
          pages: db.pages ?? 0,
          currentConnectionId: db.currentConnectionId ?? 0,
          pageReads: Number(row['PAGE_READS'] || 0),
          pageWrites: Number(row['PAGE_WRITES'] || 0),
          pageFetches: Number(row['PAGE_FETCHES'] || 0),
          pageMarks: Number(row['PAGE_MARKS'] || 0),
          memoryUsedBytes: Number(row['MEMORY_USED'] || 0),
          memoryAllocatedBytes: Number(row['MEMORY_ALLOCATED'] || 0),
          activeSessions: attRes.success ? attRes.rows.length : sessions.length,
          activeTransactions: txRes.success ? txRes.rows.length : monTxs.length,
          runningStatements: stmtRes.success ? stmtRes.rows.length : 0,
        };
        setMonHistory((prev) => [...prev.slice(-23), snap]);
      }
    } finally {
      setMonBusy(false);
    }
  }, [
    db.connected,
    db.currentConnectionId,
    db.forcedWrites,
    db.nbackupState,
    db.nextTransaction,
    db.oldestActive,
    db.oldestSnapshot,
    db.oldestTransaction,
    db.pageBuffers,
    db.pageSize,
    db.pages,
    db.readOnly,
    db.serverVersion,
    db.sweepInterval,
    monTxs.length,
    onExecuteQuery,
    onRefreshStats,
    sessions.length,
  ]);

  useEffect(() => {
    void refreshMonLive();
  }, [db.connected, db.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-polling with automatic pause when tab/window is hidden (#57)
  useEffect(() => {
    if (!db.connected || pollSec === 0) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshMonLive();
    }, pollSec * 1000);
    return () => window.clearInterval(timer);
  }, [db.connected, pollSec, refreshMonLive]);

  const latestSnap = monHistory[monHistory.length - 1];
  const prevSnap = monHistory.length >= 2 ? monHistory[monHistory.length - 2] : undefined;
  const monMetrics = useMemo(() => {
    const fallbackSnap: MonHealthSnapshot = {
      timestamp: new Date().toISOString(),
      oldestTransaction: db.oldestTransaction,
      oldestActive: db.oldestActive,
      oldestSnapshot: db.oldestSnapshot ?? db.oldestActive,
      nextTransaction: db.nextTransaction,
      sweepInterval: db.sweepInterval,
      pageBuffers: db.pageBuffers,
      pageSize: db.pageSize,
      forcedWrites: Boolean(db.forcedWrites),
      readOnly: Boolean(db.readOnly),
      backupState: db.nbackupState || 'NORMAL',
      pages: db.pages ?? 0,
      currentConnectionId: db.currentConnectionId ?? 0,
      pageReads: 0,
      pageWrites: 0,
      pageFetches: 0,
      pageMarks: 0,
      memoryUsedBytes: 0,
      memoryAllocatedBytes: 0,
      activeSessions: sessions.length,
      activeTransactions: monTxs.length,
      runningStatements: monStmts.length,
    };
    const elapsedSec =
      latestSnap && prevSnap
        ? Math.max(0.5, (Date.parse(latestSnap.timestamp) - Date.parse(prevSnap.timestamp)) / 1000)
        : Math.max(1, pollSec || 5);
    return computeMonMetrics(latestSnap || fallbackSnap, prevSnap, elapsedSec);
  }, [
    db.currentConnectionId,
    db.forcedWrites,
    db.nbackupState,
    db.nextTransaction,
    db.oldestActive,
    db.oldestSnapshot,
    db.oldestTransaction,
    db.pageBuffers,
    db.pageSize,
    db.pages,
    db.readOnly,
    db.sweepInterval,
    latestSnap,
    monStmts.length,
    monTxs.length,
    pollSec,
    prevSnap,
    sessions.length,
  ]);
  const memoryAllocatedMb = Number(((latestSnap?.memoryAllocatedBytes || 0) / (1024 * 1024)).toFixed(2));

  const handleKillAttachmentReal = async (attachmentId: number) => {
    setConfirmKillAttachment(null);
    if (!db.connected) return;
    const res = await onExecuteQuery(
      `DELETE FROM MON$ATTACHMENTS WHERE MON$ATTACHMENT_ID = ${Number(attachmentId)};`
    );
    if (res.success) {
      setMonMsg(`Sessão MON$ATTACHMENT_ID = ${attachmentId} encerrada no servidor Firebird.`);
      await refreshMonLive();
    } else {
      setMonMsg(`Erro ao encerrar sessão #${attachmentId}: ${res.error || res.message}`);
    }
  };

  const handleCancelStatementReal = async (stmtId: number) => {
    if (!db.connected) return;
    const res = await onExecuteQuery(
      `DELETE FROM MON$STATEMENTS WHERE MON$STATEMENT_ID = ${Number(stmtId)};`
    );
    if (res.success) {
      setMonMsg(`Consulta MON$STATEMENT_ID = ${stmtId} cancelada no Firebird.`);
      await refreshMonLive();
    } else {
      setMonMsg(`Erro ao cancelar consulta #${stmtId}: ${res.error || res.message}`);
    }
  };

  // 2. Plan Comparator A vs B
  const [sqlA, setSqlA] = useState(`SELECT FIRST 50 * FROM RDB$RELATIONS ORDER BY RDB$RELATION_NAME;`);
  const [sqlB, setSqlB] = useState(`SELECT FIRST 50 RDB$RELATION_NAME FROM RDB$RELATIONS WHERE RDB$SYSTEM_FLAG = 0;`);
  const [resA, setResA] = useState<QueryResult | null>(null);
  const [resB, setResB] = useState<QueryResult | null>(null);

  // 3. Firebird Log Analyzer (empty by default until user loads a real firebird.log)
  const [logText, setLogText] = useState('');
  const [logFilter, setLogFilter] = useState<'ALL' | 'ERROR' | 'DEADLOCK' | 'SWEEP'>('ALL');

  // 4. nbackup & Replication output log
  const [nbackupLog, setNbackupLog] = useState<string[]>([
    `[${new Date().toLocaleTimeString('pt-BR')}] Estado atual de backup em ${db.alias}: ${db.nbackupState || 'NORMAL'}.`,
  ]);

  // 5. Connection & Environment Profile form
  const [envVal, setEnvVal] = useState<DbEnvironment>(db.environment || 'DESENVOLVIMENTO');
  const [fbClientPath, setFbClientPath] = useState(
    db.fbClientPath || 'C:\\Program Files\\Firebird\\Firebird_5_0\\fbclient.dll'
  );
  const [wireCrypt, setWireCrypt] = useState<'Required' | 'Enabled' | 'Disabled'>(
    db.wireCrypt || 'Required'
  );
  const [sshEnabled, setSshEnabled] = useState(db.sshTunnel?.enabled ?? false);
  const [sshHost, setSshHost] = useState(db.sshTunnel?.host || '');
  const [sshPort, setSshPort] = useState(db.sshTunnel?.port || 22);
  const [sshUser, setSshUser] = useState(db.sshTunnel?.user || 'firebird');
  const [profileSaved, setProfileSaved] = useState(false);

  const indexRecs = useMemo(() => analyzeIndexRecommendations(db, history), [db, history]);
  const fragStats = useMemo(() => computeTableFragmentation(db), [db]);

  const txGap = Math.max(0, db.oldestActive - db.oldestTransaction);
  const nextDelta = Math.max(1, db.nextTransaction - db.oldestTransaction);

  const parsedLogEntries = useMemo(() => {
    if (!logText.trim()) return [];
    const blocks = logText
      .split(/\n\s*\n/)
      .map((b) => b.trim())
      .filter(Boolean);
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

  const [idxFeedback, setIdxFeedback] = useState<string | null>(null);
  const handleApplyRecommendedIndex = async (ddl: string) => {
    if (!db.connected) {
      setIdxFeedback('Conecte-se ao Firebird real para criar o índice via SQL.');
      return;
    }
    const res = await onExecuteQuery(ddl);
    if (res.success) {
      setIdxFeedback(`Índice criado com sucesso no servidor: ${ddl}`);
      onCelebrate?.('Índice criado no Firebird!');
    } else {
      setIdxFeedback(`Erro ao criar índice: ${res.error || res.message}`);
    }
  };

  const handleNbackupSql = async (action: 'LOCK' | 'UNLOCK') => {
    const clock = new Date().toLocaleTimeString('pt-BR');
    if (!db.connected) {
      setNbackupLog((prev) => [`[${clock}] Banco desconectado — conecte-se para executar ALTER DATABASE.`, ...prev]);
      return;
    }
    const sql =
      action === 'LOCK' ? 'ALTER DATABASE BEGIN BACKUP;' : 'ALTER DATABASE END BACKUP;';
    const res = await onExecuteQuery(sql);
    if (res.success) {
      onUpdateDb(
        (prev) => ({ ...prev, nbackupState: action === 'LOCK' ? 'STALLED' : 'NORMAL' }),
        sql
      );
      setNbackupLog((prev) => [`[${clock}] OK: ${sql}`, ...prev]);
    } else {
      setNbackupLog((prev) => [`[${clock}] ERRO em ${sql}: ${res.error || res.message}`, ...prev]);
    }
  };

  const handleReplicationSql = async (enable: boolean) => {
    if (!db.connected) return;
    const sql = enable
      ? 'ALTER DATABASE ENABLE PUBLICATION;'
      : 'ALTER DATABASE DISABLE PUBLICATION;';
    const res = await onExecuteQuery(sql);
    const clock = new Date().toLocaleTimeString('pt-BR');
    if (res.success) {
      onUpdateDb(
        (prev) => ({ ...prev, replicationMode: enable ? 'ASYNC' : 'NONE' }),
        sql
      );
      setNbackupLog((prev) => [`[${clock}] OK: ${sql}`, ...prev]);
    } else {
      setNbackupLog((prev) => [
        `[${clock}] ERRO (${sql}): ${res.error || 'Replicação requer Firebird 4.0+ configurado.'}`,
        ...prev,
      ]);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-3 pt-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 overflow-x-auto shrink-0">
        {(
          [
            { id: 'HEALTH', label: 'Saúde & Diagnóstico', icon: <HeartPulse className="w-3.5 h-3.5" /> },
            { id: 'TRANSACTIONS', label: 'Performance & MON$', icon: <Activity className="w-3.5 h-3.5" /> },
            { id: 'INDEX_ADVISOR', label: `Consultor de Índices (${indexRecs.length})`, icon: <Sparkles className="w-3.5 h-3.5" /> },
            { id: 'FRAGMENTATION', label: 'Estrutura & Densidade', icon: <BarChart3 className="w-3.5 h-3.5" /> },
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

      <div className="flex-1 min-h-0 overflow-auto p-4 text-xs">
        {subTab === 'HEALTH' && (
          <ConnectionHealthPanel
            db={db}
            history={history}
            activeSessionsCount={sessions.length}
            onExecuteQuery={onExecuteQuery}
            onRefreshStats={() => void refreshMonLive()}
            onOpenSql={onOpenSql}
          />
        )}

        {/* 1. REAL LIVE MON$ PERFORMANCE DASHBOARD (#56, #57) */}
        {subTab === 'TRANSACTIONS' && (
          <div className="space-y-4 max-w-6xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display font-bold text-sm">
                  Monitoramento Real MON$ (Transações, Sessões, Consultas &amp; I/O)
                </h2>
                <p className="text-slate-500">
                  Dados ao vivo via <code>MON$DATABASE</code>, <code>MON$ATTACHMENTS</code>, <code>MON$TRANSACTIONS</code>, <code>MON$STATEMENTS</code> e <code>MON$IO_STATS</code>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Intervalo de atualização automática MON$"
                  value={pollSec}
                  onChange={(e) => setPollSec(Number(e.target.value) as 0 | 2 | 5 | 10 | 30)}
                  className="px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                >
                  <option value={0}>Atualização: Manual</option>
                  <option value={2}>Auto: 2s</option>
                  <option value={5}>Auto: 5s</option>
                  <option value={10}>Auto: 10s</option>
                  <option value={30}>Auto: 30s</option>
                </select>
                <button
                  type="button"
                  disabled={monBusy || !db.connected}
                  onClick={() => void refreshMonLive()}
                  className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${monBusy ? 'animate-spin' : ''}`} /> Atualizar MON$
                </button>
                <button
                  type="button"
                  onClick={() => copyText('gfix-sweep', gfixSweepCmd)}
                  title="Copiar comando real gfix -sweep"
                  className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  {copiedId === 'gfix-sweep' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  gfix -sweep
                </button>
              </div>
            </div>

            {monMsg && (
              <div className="px-3 py-2 rounded border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200">
                {monMsg}
              </div>
            )}

            {/* MON$ Diagnostics Alerts */}
            {monMetrics.alerts.length > 0 && (
              <div className="space-y-1.5">
                {monMetrics.alerts.map((a, idx) => (
                  <div
                    key={idx}
                    className={`px-3 py-2 rounded border flex items-center gap-2 ${
                      a.severity === 'CRITICAL'
                        ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
                        : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      <strong>{a.severity === 'CRITICAL' ? 'Crítico' : 'Alerta'}:</strong> {a.message}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* KPIs */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {[
                { label: 'OIT (Oldest Tx)', val: db.oldestTransaction, sub: 'Limite inferior GC' },
                { label: 'OAT (Oldest Active)', val: db.oldestActive, sub: `OST: ${(db.oldestSnapshot ?? db.oldestActive).toLocaleString('pt-BR')}` },
                { label: 'Next Transaction', val: db.nextTransaction, sub: `Sweep: ${db.sweepInterval.toLocaleString('pt-BR')}` },
                { label: 'Gap (OAT - OIT)', val: txGap, sub: txGap > 10000 ? 'Gap elevado' : 'Saudável' },
                { label: 'Cache Hit Ratio', val: monMetrics.cacheHitRatio, suffix: '%', decimals: 1, sub: `Memória: ${monMetrics.memoryUsedMb.toFixed(1)} MB` },
              ].map((m) => (
                <div key={m.label} className="p-3 border border-slate-200 dark:border-slate-800 rounded bg-slate-50/70 dark:bg-slate-900">
                  <div className="text-slate-500 text-[11px]">{m.label}</div>
                  <div className="text-lg font-bold mt-0.5 text-slate-900 dark:text-slate-100">
                    <AnimatedCounter value={m.val} suffix={m.suffix} decimals={m.decimals} />
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{m.sub}</div>
                </div>
              ))}
            </div>

            {/* Transaction Gap Timeline */}
            <div className="p-3.5 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-950 space-y-2">
              <div className="flex justify-between text-[11px] font-mono text-slate-500">
                <span>OIT #{db.oldestTransaction}</span>
                <span>OAT #{db.oldestActive}</span>
                <span>NEXT #{db.nextTransaction}</span>
              </div>
              <div className="h-3.5 w-full bg-slate-100 dark:bg-slate-800 rounded overflow-hidden flex">
                <div
                  className="bg-amber-500 h-full"
                  style={{ width: `${Math.max(4, Math.min(85, Math.round((txGap / nextDelta) * 100)))}%` }}
                />
                <div className="bg-blue-600 h-full flex-1" />
              </div>
            </div>

            {/* Sub-tabs for MON$ Views */}
            <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800">
              {(
                [
                  { id: 'SESSIONS', label: `Sessões (${sessions.length})` },
                  { id: 'TX', label: `Transações (${monTxs.length})` },
                  { id: 'STATEMENTS', label: `Consultas Ativas (${monStmts.length})` },
                  { id: 'IO', label: `I/O & Memória (${monHistory.length} amostras)` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMonView(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium border-b-2 ${
                    monView === tab.id
                      ? 'border-blue-700 text-blue-700 dark:text-blue-400'
                      : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {confirmKillAttachment !== null && (
              <div className="p-3 rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 text-red-900 dark:text-red-100 flex items-center justify-between gap-2">
                <span>
                  Confirma encerrar a sessão <strong>MON$ATTACHMENT_ID = {confirmKillAttachment}</strong> no servidor Firebird?
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmKillAttachment(null)}
                    className="px-2.5 py-1 border border-red-300 rounded"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleKillAttachmentReal(confirmKillAttachment)}
                    className="px-3 py-1 bg-red-600 text-white font-semibold rounded"
                  >
                    Encerrar Sessão
                  </button>
                </div>
              </div>
            )}

            {monView === 'SESSIONS' && (
              <div className="border border-slate-200 dark:border-slate-800 rounded overflow-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-2">ATTACHMENT_ID</th>
                      <th className="px-3 py-2">Usuário</th>
                      <th className="px-3 py-2">IP Remoto</th>
                      <th className="px-3 py-2">Processo</th>
                      <th className="px-3 py-2">Conectado em</th>
                      <th className="px-3 py-2">Estado</th>
                      <th className="px-3 py-2 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                    {sessions.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-6 text-center text-slate-400 font-sans">
                          {db.connected ? 'Nenhuma sessão retornada.' : 'Conecte-se ao Firebird para inspecionar MON$ATTACHMENTS.'}
                        </td>
                      </tr>
                    ) : (
                      sessions.map((s) => (
                        <tr key={s.attachmentId}>
                          <td className="px-3 py-2">{s.attachmentId}</td>
                          <td className="px-3 py-2 font-semibold">{s.user}</td>
                          <td className="px-3 py-2">{s.remoteAddress}</td>
                          <td className="px-3 py-2 truncate max-w-[200px]">{s.process}</td>
                          <td className="px-3 py-2">{s.timestamp}</td>
                          <td className="px-3 py-2">{s.state}</td>
                          <td className="px-3 py-2 text-right">
                            {s.isCurrent ? (
                              <span className="text-slate-400 font-sans">Sessão atual</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmKillAttachment(s.attachmentId)}
                                className="px-2 py-1 text-[11px] font-sans font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded inline-flex items-center gap-1"
                              >
                                <Trash2 className="w-3 h-3" /> Encerrar (DELETE MON$)
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {monView === 'TX' && (
              <div className="border border-slate-200 dark:border-slate-800 rounded overflow-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-2">TX_ID</th>
                      <th className="px-3 py-2">ATTACHMENT</th>
                      <th className="px-3 py-2">Usuário</th>
                      <th className="px-3 py-2">IP</th>
                      <th className="px-3 py-2">Início</th>
                      <th className="px-3 py-2">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                    {monTxs.map((tx) => (
                      <tr key={tx.txId}>
                        <td className="px-3 py-2 font-semibold">#{tx.txId}</td>
                        <td className="px-3 py-2">{tx.attachmentId}</td>
                        <td className="px-3 py-2">{tx.user}</td>
                        <td className="px-3 py-2">{tx.remoteAddress}</td>
                        <td className="px-3 py-2">{tx.timestamp}</td>
                        <td className="px-3 py-2">{tx.state === 1 ? 'ACTIVE' : 'IDLE'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {monView === 'STATEMENTS' && (
              <div className="border border-slate-200 dark:border-slate-800 rounded overflow-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-2">STMT_ID</th>
                      <th className="px-3 py-2">Usuário</th>
                      <th className="px-3 py-2">Estado</th>
                      <th className="px-3 py-2">SQL</th>
                      <th className="px-3 py-2 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                    {monStmts.map((st) => (
                      <tr key={st.stmtId}>
                        <td className="px-3 py-2">{st.stmtId}</td>
                        <td className="px-3 py-2">{st.user}</td>
                        <td className="px-3 py-2">{st.state === 1 ? 'EXECUTANDO' : 'PREPARADO'}</td>
                        <td className="px-3 py-2 truncate max-w-[360px]" title={st.sqlText}>
                          {st.sqlText || '—'}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {st.state === 1 && (
                            <button
                              type="button"
                              onClick={() => void handleCancelStatementReal(st.stmtId)}
                              className="px-2 py-1 text-[11px] font-sans text-red-700 hover:bg-red-50 rounded inline-flex items-center gap-1"
                            >
                              <Square className="w-3 h-3" /> Cancelar
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {monView === 'IO' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3 border border-slate-200 dark:border-slate-800 rounded">
                  <div className="text-slate-500">Cache Hit Ratio</div>
                  <div className="text-xl font-bold font-mono mt-1">{monMetrics.cacheHitRatio.toFixed(1)}%</div>
                  <div className="text-[11px] text-slate-400">Fetches atendidos em memória</div>
                </div>
                <div className="p-3 border border-slate-200 dark:border-slate-800 rounded">
                  <div className="text-slate-500">Taxa de Leitura / Escrita</div>
                  <div className="text-xl font-bold font-mono mt-1">
                    {monMetrics.pageReadsPerSec.toFixed(1)} / {monMetrics.pageWritesPerSec.toFixed(1)} pág/s
                  </div>
                  <div className="text-[11px] text-slate-400">Calculado entre amostras MON$IO_STATS</div>
                </div>
                <div className="p-3 border border-slate-200 dark:border-slate-800 rounded">
                  <div className="text-slate-500">Memória em Uso (MON$MEMORY_USAGE)</div>
                  <div className="text-xl font-bold font-mono mt-1">{monMetrics.memoryUsedMb.toFixed(2)} MB</div>
                  <div className="text-[11px] text-slate-400">Alocado: {memoryAllocatedMb.toFixed(2)} MB</div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 2. INDEX ADVISOR */}
        {subTab === 'INDEX_ADVISOR' && (
          <div className="space-y-4 max-w-5xl">
            <div>
              <h2 className="font-display font-bold text-sm">Consultor Automático de Índices (Anti-PLAN NATURAL)</h2>
              <p className="text-slate-500">Analisa o esquema de {db.alias} e executa CREATE INDEX real no Firebird.</p>
            </div>
            {idxFeedback && (
              <div className="px-3 py-2 rounded border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200">
                {idxFeedback}
              </div>
            )}
            {indexRecs.length === 0 ? (
              <div className="p-6 border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 rounded flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4" />
                Todas as colunas críticas analisadas já possuem índices ativos!
              </div>
            ) : (
              <div className="space-y-2.5">
                {indexRecs.map((rec) => (
                  <div key={rec.id} className="p-3.5 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-950 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {rec.tableName}.{rec.columnName}
                      </div>
                      <div className="text-slate-600 dark:text-slate-400">{rec.reason}</div>
                      <pre className="font-mono text-[11px] text-blue-700 dark:text-blue-400 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 rounded">
                        {rec.ddl}
                      </pre>
                    </div>
                    <button
                      type="button"
                      disabled={!db.connected}
                      onClick={() => void handleApplyRecommendedIndex(rec.ddl)}
                      className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded whitespace-nowrap"
                    >
                      Executar CREATE INDEX
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3. FRAGMENTATION */}
        {subTab === 'FRAGMENTATION' && (
          <div className="space-y-4 max-w-5xl">
            <div>
              <h2 className="font-display font-bold text-sm">Visão Estrutural de Tabelas &amp; Índices</h2>
              <p className="text-slate-500">
                Page Size: {db.pageSize} bytes. Para densidade física exata de páginas e backversions, execute <code>gstat -d -r</code> no servidor.
              </p>
            </div>
            <div className="border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2">Tabela</th>
                    <th className="px-3 py-2 text-right">Páginas Est.</th>
                    <th className="px-3 py-2 text-right">B-Tree Est.</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {fragStats.map((st) => (
                    <tr key={st.tableName}>
                      <td className="px-3 py-2 font-semibold">{st.tableName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{st.dataPages}</td>
                      <td className="px-3 py-2 text-right tabular-nums">Nível {st.maxBtreeDepth}</td>
                      <td className="px-3 py-2 font-sans font-semibold text-emerald-700 dark:text-emerald-400">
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
                <h2 className="font-display font-bold text-sm">Comparador de Planos de Execução (A vs B)</h2>
                <p className="text-slate-500">Execute duas variações SQL reais no Firebird e compare plano e tempo lado a lado.</p>
              </div>
              <button
                type="button"
                disabled={!db.connected}
                onClick={() => {
                  void onExecuteQuery(sqlA).then(setResA);
                  void onExecuteQuery(sqlB).then(setResB);
                }}
                className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" /> Comparar Planos Agora
              </button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {[
                { label: 'Consulta A', sql: sqlA, setSql: setSqlA, res: resA },
                { label: 'Consulta B', sql: sqlB, setSql: setSqlB, res: resB },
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
                      <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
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
                <p className="text-slate-500">Carregue um arquivo <code>firebird.log</code> real do servidor para destacar deadlocks, quedas de rede e sweeps.</p>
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
                <label className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold">
                  Carregar firebird.log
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
            {parsedLogEntries.length === 0 ? (
              <div className="p-8 border border-dashed border-slate-200 dark:border-slate-800 rounded text-center text-slate-400">
                Nenhum arquivo <code>firebird.log</code> carregado. Clique em <strong>Carregar firebird.log</strong> acima.
              </div>
            ) : (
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
            )}
          </div>
        )}

        {/* 6. NBACKUP & REPLICATION */}
        {subTab === 'NBACKUP_REPL' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-5xl">
            <div className="p-4 border border-slate-200 dark:border-slate-800 rounded space-y-3 bg-white dark:bg-slate-950">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm">nbackup (Lock SQL Real + Comandos CLI)</h3>
                <span className="font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                  Estado: {db.nbackupState || 'NORMAL'}
                </span>
              </div>
              <p className="text-slate-500">
                Lock/Unlock executam <code>ALTER DATABASE BEGIN/END BACKUP</code> diretamente no Firebird. Backups incrementais <code>.nbk</code> usam o utilitário oficial <code>nbackup</code>:
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!db.connected}
                  onClick={() => void handleNbackupSql('LOCK')}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-semibold rounded flex items-center gap-1"
                >
                  <Lock className="w-3.5 h-3.5" /> BEGIN BACKUP (Lock)
                </button>
                <button
                  type="button"
                  disabled={!db.connected}
                  onClick={() => void handleNbackupSql('UNLOCK')}
                  className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 text-white font-semibold rounded flex items-center gap-1"
                >
                  <Unlock className="w-3.5 h-3.5" /> END BACKUP (Unlock)
                </button>
                <button
                  type="button"
                  onClick={() => copyText('nbk0', nbackupLevel0Cmd)}
                  className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  {copiedId === 'nbk0' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  Copiar nbackup -B 0
                </button>
                <button
                  type="button"
                  onClick={() => copyText('nbk1', nbackupLevel1Cmd)}
                  className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  {copiedId === 'nbk1' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  Copiar nbackup -B 1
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
                Executa <code>ALTER DATABASE ENABLE/DISABLE PUBLICATION</code> diretamente no servidor conectado.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!db.connected}
                  onClick={() => void handleReplicationSql(true)}
                  className="px-3 py-1.5 rounded bg-blue-700 hover:bg-blue-800 disabled:opacity-40 text-white font-semibold"
                >
                  ENABLE PUBLICATION
                </button>
                <button
                  type="button"
                  disabled={!db.connected}
                  onClick={() => void handleReplicationSql(false)}
                  className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  DISABLE PUBLICATION
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 7. PROFILE, FBCLIENT.DLL & SSH */}
        {subTab === 'CONN_PROFILE' && (
          <div className="max-w-2xl space-y-4 p-4 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-950">
            <div>
              <h2 className="font-display font-bold text-sm">Perfil de Ambiente, WireCrypt &amp; Conexão</h2>
              <p className="text-slate-500">
                Defina o perfil visual do banco (trava contra DROP/DELETE sem WHERE em Produção) e a política de criptografia WireCrypt.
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
                  <option value="PRODUCAO">PRODUÇÃO (Faixa Vermelha + Trava)</option>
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
                  <option value="Required">Required (Recusa downgrade inseguro)</option>
                  <option value="Enabled">Enabled (Negocia ChaCha20/Arc4)</option>
                  <option value="Disabled">Disabled (Legado FB 2.5)</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="font-medium text-slate-600 dark:text-slate-400">Referência de fbclient.dll local</span>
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
                Registrar metadados de Túnel SSH (use túnel local <code>ssh -L 3050:127.0.0.1:3050</code>)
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
