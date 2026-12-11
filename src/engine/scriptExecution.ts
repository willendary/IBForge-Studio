import { splitSqlStatementsWithRanges } from './sqlStatementSplitter';

export type ScriptStepStatus = 'PENDING' | 'RUNNING' | 'SUCCESS' | 'ERROR' | 'SKIPPED';

export interface LiveScriptStep {
  index: number;
  sql: string;
  startLine: number;
  endLine: number;
  status: ScriptStepStatus;
  message: string;
  durationMs: number;
  sqlState?: string;
  iscErrorCode?: string;
  rowsAffected?: number;
}

export interface ScriptProgressSummary {
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  runningIndex: number | null;
  percent: number | null;
  totalDurationMs: number;
}

export function createInitialScriptSteps(script: string): LiveScriptStep[] {
  const ranges = splitSqlStatementsWithRanges(script);
  return ranges.map((r, idx) => ({
    index: idx + 1,
    sql: r.sql,
    startLine: r.startLine,
    endLine: r.endLine,
    status: 'PENDING',
    message: 'Aguardando execução...',
    durationMs: 0,
  }));
}

export function summarizeScriptProgress(steps: LiveScriptStep[]): ScriptProgressSummary {
  const total = steps.length;
  let succeeded = 0;
  let failed = 0;
  let skipped = 0;
  let runningIndex: number | null = null;
  let totalDurationMs = 0;

  for (const s of steps) {
    totalDurationMs += s.durationMs || 0;
    if (s.status === 'SUCCESS') succeeded++;
    else if (s.status === 'ERROR') failed++;
    else if (s.status === 'SKIPPED') skipped++;
    else if (s.status === 'RUNNING' && runningIndex === null) runningIndex = s.index;
  }

  const completed = succeeded + failed + skipped;
  const percent = total > 0 ? Math.round((completed / total) * 100) : null;

  return {
    total,
    completed,
    succeeded,
    failed,
    skipped,
    runningIndex,
    percent,
    totalDurationMs,
  };
}

export function isExplicitCommitStatement(sql: string): { isCommit: boolean; retaining: boolean } {
  const normalized = sql.trim().replace(/;\s*$/, '').replace(/\s+/g, ' ').toUpperCase();
  if (normalized === 'COMMIT' || normalized === 'COMMIT WORK') {
    return { isCommit: true, retaining: false };
  }
  if (normalized === 'COMMIT RETAIN' || normalized === 'COMMIT RETAINING' || normalized === 'COMMIT WORK RETAIN') {
    return { isCommit: true, retaining: true };
  }
  return { isCommit: false, retaining: false };
}

export function isExplicitRollbackStatement(sql: string): { isRollback: boolean; retaining: boolean } {
  const normalized = sql.trim().replace(/;\s*$/, '').replace(/\s+/g, ' ').toUpperCase();
  if (normalized === 'ROLLBACK' || normalized === 'ROLLBACK WORK') {
    return { isRollback: true, retaining: false };
  }
  if (normalized === 'ROLLBACK RETAIN' || normalized === 'ROLLBACK RETAINING' || normalized === 'ROLLBACK WORK RETAIN') {
    return { isRollback: true, retaining: true };
  }
  return { isRollback: false, retaining: false };
}

export function formatScriptExecutionReport(
  dbAlias: string,
  steps: LiveScriptStep[],
  txNote: string
): string {
  const summary = summarizeScriptProgress(steps);
  const lines = [
    `IBForge Studio — Relatório do Script Executive`,
    `Banco: ${dbAlias}`,
    `Resumo: ${summary.succeeded} sucesso(s), ${summary.failed} erro(s), ${summary.skipped} ignorada(s) de ${summary.total} instrução(ões) · Tempo total: ${summary.totalDurationMs} ms`,
    `Transação: ${txNote}`,
    '------------------------------------------------------------',
  ];

  for (const s of steps) {
    const snippet = s.sql.replace(/\s+/g, ' ').slice(0, 140);
    const errMeta = [
      s.sqlState ? `SQLSTATE=${s.sqlState}` : '',
      s.iscErrorCode ? `ISC=${s.iscErrorCode}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    lines.push(
      `[#${s.index} | L${s.startLine} | ${s.status} | ${s.durationMs} ms] ${snippet}`
    );
    lines.push(`  -> ${s.message}${errMeta ? ` (${errMeta})` : ''}`);
  }

  return lines.join('\n');
}
