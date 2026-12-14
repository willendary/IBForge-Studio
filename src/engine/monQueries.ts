/**
 * Version-aware Firebird MON$ diagnostic queries (Firebird 2.5 to 5.0)
 * and pure metric/alert calculators (#56, #57).
 */

export interface MonHealthSnapshot {
  timestamp: string;
  oldestTransaction: number;
  oldestActive: number;
  oldestSnapshot: number;
  nextTransaction: number;
  sweepInterval: number;
  pageBuffers: number;
  pageSize: number;
  forcedWrites: boolean;
  readOnly: boolean;
  backupState: string;
  pages: number;
  currentConnectionId: number;
  pageReads: number;
  pageWrites: number;
  pageFetches: number;
  pageMarks: number;
  memoryUsedBytes: number;
  memoryAllocatedBytes: number;
  activeSessions: number;
  activeTransactions: number;
  runningStatements: number;
}

export interface MonMetricDelta {
  cacheHitRatio: number; // 0..100
  oitOatGap: number;
  oatNextGap: number;
  pageReadsPerSec: number;
  pageWritesPerSec: number;
  pageFetchesPerSec: number;
  memoryUsedMb: number;
  alerts: { severity: 'INFO' | 'WARNING' | 'CRITICAL'; message: string }[];
}

export function parseFirebirdMajorVersion(serverVersion?: string): number {
  const m = String(serverVersion || '').match(/(\d+)\./);
  return m ? Number(m[1]) : 3;
}

export function buildMonSessionsSql(serverVersion?: string): string {
  const major = parseFirebirdMajorVersion(serverVersion);
  const authCol = major >= 3 ? ', a.MON$AUTH_METHOD' : '';
  return `SELECT
  a.MON$ATTACHMENT_ID AS ATTACHMENT_ID,
  TRIM(COALESCE(a.MON$USER, '')) AS USERNAME,
  TRIM(COALESCE(a.MON$ROLE, '')) AS ROLE_NAME,
  TRIM(COALESCE(a.MON$REMOTE_ADDRESS, 'local')) AS REMOTE_ADDRESS,
  TRIM(COALESCE(a.MON$REMOTE_PROCESS, 'client')) AS REMOTE_PROCESS,
  a.MON$STATE AS STATE,
  a.MON$TIMESTAMP AS CONNECTED_AT,
  CURRENT_CONNECTION AS CURRENT_CONN_ID${authCol}
FROM MON$ATTACHMENTS a
WHERE COALESCE(a.MON$SYSTEM_FLAG, 0) = 0
ORDER BY a.MON$ATTACHMENT_ID`;
}

export function buildMonTransactionsSql(): string {
  return `SELECT
  t.MON$TRANSACTION_ID AS TX_ID,
  t.MON$ATTACHMENT_ID AS ATTACHMENT_ID,
  TRIM(COALESCE(a.MON$USER, '')) AS USERNAME,
  t.MON$STATE AS STATE,
  t.MON$ISOLATION_MODE AS ISOLATION_MODE,
  t.MON$READ_ONLY AS READ_ONLY,
  t.MON$AUTO_COMMIT AS AUTO_COMMIT,
  t.MON$TIMESTAMP AS STARTED_AT,
  DATEDIFF(SECOND, t.MON$TIMESTAMP, CURRENT_TIMESTAMP) AS AGE_SECONDS
FROM MON$TRANSACTIONS t
LEFT JOIN MON$ATTACHMENTS a ON a.MON$ATTACHMENT_ID = t.MON$ATTACHMENT_ID
ORDER BY t.MON$TRANSACTION_ID ASC`;
}

export function buildMonActiveStatementsSql(): string {
  return `SELECT
  s.MON$STATEMENT_ID AS STATEMENT_ID,
  s.MON$ATTACHMENT_ID AS ATTACHMENT_ID,
  s.MON$TRANSACTION_ID AS TX_ID,
  TRIM(COALESCE(a.MON$USER, '')) AS USERNAME,
  TRIM(COALESCE(a.MON$REMOTE_ADDRESS, 'local')) AS REMOTE_ADDRESS,
  s.MON$STATE AS STATE,
  s.MON$TIMESTAMP AS STARTED_AT,
  DATEDIFF(SECOND, s.MON$TIMESTAMP, CURRENT_TIMESTAMP) AS DURATION_SEC,
  SUBSTRING(COALESCE(s.MON$SQL_TEXT, '') FROM 1 FOR 1000) AS SQL_TEXT
FROM MON$STATEMENTS s
LEFT JOIN MON$ATTACHMENTS a ON a.MON$ATTACHMENT_ID = s.MON$ATTACHMENT_ID
WHERE s.MON$STATE = 1
  AND s.MON$ATTACHMENT_ID <> CURRENT_CONNECTION
ORDER BY s.MON$TIMESTAMP ASC`;
}

export function buildMonIoAndMemorySql(): string {
  return `SELECT
  COALESCE(io.MON$PAGE_READS, 0) AS PAGE_READS,
  COALESCE(io.MON$PAGE_WRITES, 0) AS PAGE_WRITES,
  COALESCE(io.MON$PAGE_FETCHES, 0) AS PAGE_FETCHES,
  COALESCE(io.MON$PAGE_MARKS, 0) AS PAGE_MARKS,
  COALESCE(mem.MON$MEMORY_USED, 0) AS MEMORY_USED,
  COALESCE(mem.MON$MEMORY_ALLOCATED, 0) AS MEMORY_ALLOCATED
FROM MON$DATABASE d
LEFT JOIN MON$IO_STATS io ON io.MON$STAT_ID = d.MON$STAT_ID AND io.MON$STAT_GROUP = 0
LEFT JOIN MON$MEMORY_USAGE mem ON mem.MON$STAT_ID = d.MON$STAT_ID AND mem.MON$STAT_GROUP = 0`;
}

export function formatIsolationMode(code: number): string {
  switch (Number(code)) {
    case 0:
      return 'CONSISTENCY';
    case 1:
      return 'CONCURRENCY (SNAPSHOT)';
    case 2:
      return 'READ COMMITTED REC_VERSION';
    case 3:
      return 'READ COMMITTED NO_REC_VERSION';
    case 4:
      return 'READ COMMITTED READ CONSISTENCY';
    default:
      return `ISO_${code}`;
  }
}

export function computeMonMetrics(
  current: MonHealthSnapshot,
  previous?: MonHealthSnapshot,
  elapsedSec = 5
): MonMetricDelta {
  const safeSec = Math.max(0.5, elapsedSec);
  const deltaReads = previous ? Math.max(0, current.pageReads - previous.pageReads) : 0;
  const deltaWrites = previous ? Math.max(0, current.pageWrites - previous.pageWrites) : 0;
  const deltaFetches = previous ? Math.max(0, current.pageFetches - previous.pageFetches) : 0;

  const totalFetches = previous && deltaFetches > 0 ? deltaFetches : current.pageFetches;
  const totalReads = previous && deltaFetches > 0 ? deltaReads : current.pageReads;
  const cacheHitRatio =
    totalFetches > 0
      ? Number(Math.max(0, Math.min(100, ((totalFetches - totalReads) / totalFetches) * 100)).toFixed(2))
      : 100;

  const oitOatGap = Math.max(0, current.oldestActive - current.oldestTransaction);
  const oatNextGap = Math.max(0, current.nextTransaction - current.oldestActive);
  const memoryUsedMb = Number((current.memoryUsedBytes / (1024 * 1024)).toFixed(2));

  const alerts: MonMetricDelta['alerts'] = [];
  if (current.sweepInterval > 0 && oitOatGap >= current.sweepInterval) {
    alerts.push({
      severity: 'CRITICAL',
      message: `Gap OAT-OIT (${oitOatGap.toLocaleString('pt-BR')}) atingiu ou excedeu o Sweep Interval (${current.sweepInterval.toLocaleString('pt-BR')}). Recomenda-se investigar transações presas e executar Sweep.`,
    });
  } else if (oitOatGap > 5000) {
    alerts.push({
      severity: 'WARNING',
      message: `Gap OAT-OIT elevado (${oitOatGap.toLocaleString('pt-BR')}). Possível acúmulo de versões antigas (garbage).`,
    });
  }

  if (oatNextGap > 20000) {
    alerts.push({
      severity: 'WARNING',
      message: `Gap Next-OAT elevado (${oatNextGap.toLocaleString('pt-BR')}). Existe uma transação aberta antiga segurando a coleta de lixo.`,
    });
  }

  if (!current.forcedWrites) {
    alerts.push({
      severity: 'WARNING',
      message: 'Forced Writes está DESATIVADO (Async Writes). Em produção, isso aumenta risco de corrupção em queda de energia.',
    });
  }

  if (current.backupState && current.backupState !== 'NORMAL') {
    alerts.push({
      severity: 'CRITICAL',
      message: `Estado de nbackup em ${current.backupState}. Verifique se um ALTER DATABASE BEGIN BACKUP ficou pendente.`,
    });
  }

  if (totalFetches > 1000 && cacheHitRatio < 85) {
    alerts.push({
      severity: 'WARNING',
      message: `Cache Hit Ratio baixo (${cacheHitRatio}%). Considere aumentar Page Buffers ou revisar índices com PLAN NATURAL.`,
    });
  }

  return {
    cacheHitRatio,
    oitOatGap,
    oatNextGap,
    pageReadsPerSec: Number((deltaReads / safeSec).toFixed(1)),
    pageWritesPerSec: Number((deltaWrites / safeSec).toFixed(1)),
    pageFetchesPerSec: Number((deltaFetches / safeSec).toFixed(1)),
    memoryUsedMb,
    alerts,
  };
}
