import { FirebirdDatabase, SqlHistoryItem } from './types';

export type HealthSeverity = 'HEALTHY' | 'WARNING' | 'CRITICAL';

export interface HealthRecommendation {
  id: string;
  severity: HealthSeverity;
  title: string;
  detail: string;
  actionLabel?: string;
  actionKind?: 'SWEEP' | 'OPEN_SQL' | 'PROBE';
  sql?: string;
}

export interface LatencySample {
  timestamp: string;
  ms: number;
  ok: boolean;
}

export interface ConnectionHealthReport {
  severity: HealthSeverity;
  statusLabel: string;
  oit: number;
  oat: number;
  nextTx: number;
  oitOatGap: number;
  nextOatGap: number;
  sweepInterval: number;
  sweepProgressPct: number;
  avgLatencyMs: number | null;
  lastLatencyMs: number | null;
  slowQueries: SqlHistoryItem[];
  recommendations: HealthRecommendation[];
}

export function evaluateConnectionHealth(
  db: FirebirdDatabase,
  history: SqlHistoryItem[],
  latencySamples: LatencySample[] = []
): ConnectionHealthReport {
  const oit = Math.max(0, Number(db.oldestTransaction || 0));
  const oat = Math.max(oit, Number(db.oldestActive || 0));
  const nextTx = Math.max(oat, Number(db.nextTransaction || 0));
  const sweepInterval = Math.max(0, Number(db.sweepInterval || 20000));

  const oitOatGap = Math.max(0, oat - oit);
  const nextOatGap = Math.max(0, nextTx - oat);
  const sweepProgressPct =
    sweepInterval > 0 ? Math.min(100, Math.round((oitOatGap / sweepInterval) * 100)) : 0;

  const okSamples = latencySamples.filter((s) => s.ok);
  const avgLatencyMs =
    okSamples.length > 0
      ? Number((okSamples.reduce((sum, s) => sum + s.ms, 0) / okSamples.length).toFixed(1))
      : null;
  const lastLatencyMs =
    latencySamples.length > 0 ? latencySamples[latencySamples.length - 1].ms : null;

  const dbHistory = history.filter(
    (h) => !db.alias || h.databaseAlias === db.alias
  );
  const slowQueries = [...dbHistory]
    .filter((h) => h.durationMs >= 20 || !h.success)
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, 6);

  const recommendations: HealthRecommendation[] = [];

  if (!db.connected) {
    recommendations.push({
      id: 'rec-disconnected',
      severity: 'WARNING',
      title: 'Conexão inativa no momento',
      detail: 'Conecte-se ao banco Firebird para coletar métricas MON$ e testar latência ao vivo.',
    });
  }

  const gapCriticalThreshold = sweepInterval > 0 ? sweepInterval : 20000;
  const gapWarnThreshold = Math.max(500, Math.round(gapCriticalThreshold * 0.5));

  if (oitOatGap >= gapCriticalThreshold) {
    recommendations.push({
      id: 'rec-oit-critical',
      severity: 'CRITICAL',
      title: `Transaction Gap crítico (${oitOatGap.toLocaleString('pt-BR')} transações)`,
      detail:
        'A diferença OAT - OIT atingiu o limite do Sweep Interval. Versões antigas de registro podem degradar consultas — execute um Sweep agora e investigue transações presas.',
      actionLabel: 'Executar Sweep (gfix)',
      actionKind: 'SWEEP',
    });
  } else if (oitOatGap >= gapWarnThreshold) {
    recommendations.push({
      id: 'rec-oit-warn',
      severity: 'WARNING',
      title: `Transaction Gap em elevação (${oitOatGap.toLocaleString('pt-BR')})`,
      detail:
        'O distanciamento entre OIT e OAT está acima de 50% do Sweep Interval. Verifique sessões antigas em MON$TRANSACTIONS.',
      actionLabel: 'Inspecionar MON$TRANSACTIONS',
      actionKind: 'OPEN_SQL',
      sql: 'SELECT MON$TRANSACTION_ID, MON$ATTACHMENT_ID, MON$STATE, MON$TIMESTAMP FROM MON$TRANSACTIONS ORDER BY MON$TRANSACTION_ID;',
    });
  }

  if (nextOatGap >= 5000) {
    recommendations.push({
      id: 'rec-oat-stuck',
      severity: 'WARNING',
      title: `Transação ativa antiga retendo OAT (Next - OAT = ${nextOatGap.toLocaleString('pt-BR')})`,
      detail:
        'Uma sessão aberta há muito tempo impede o avanço da coleta de lixo cooperativa. Consulte MON$TRANSACTIONS para identificar o processo.',
      actionLabel: 'Abrir consulta MON$',
      actionKind: 'OPEN_SQL',
      sql: 'SELECT t.MON$TRANSACTION_ID, a.MON$USER, a.MON$REMOTE_ADDRESS, a.MON$REMOTE_PROCESS, t.MON$TIMESTAMP FROM MON$TRANSACTIONS t LEFT JOIN MON$ATTACHMENTS a ON a.MON$ATTACHMENT_ID = t.MON$ATTACHMENT_ID ORDER BY t.MON$TRANSACTION_ID;',
    });
  }

  if (avgLatencyMs !== null && avgLatencyMs > 150) {
    recommendations.push({
      id: 'rec-latency-high',
      severity: avgLatencyMs > 400 ? 'CRITICAL' : 'WARNING',
      title: `Latência média elevada (${avgLatencyMs} ms)`,
      detail:
        'A comunicação com o servidor Firebird está acima do ideal para operações interativas. Verifique rede, VPN ou túnel SSH.',
      actionLabel: 'Testar latência novamente',
      actionKind: 'PROBE',
    });
  }

  if (recommendations.length === 0) {
    recommendations.push({
      id: 'rec-all-good',
      severity: 'HEALTHY',
      title: 'Saúde transacional dentro dos parâmetros ideais',
      detail:
        'OIT, OAT e Next Transaction estão próximos, sem acúmulo excessivo de backversions e com resposta estável.',
    });
  }

  const severity: HealthSeverity = recommendations.some((r) => r.severity === 'CRITICAL')
    ? 'CRITICAL'
    : recommendations.some((r) => r.severity === 'WARNING')
      ? 'WARNING'
      : 'HEALTHY';

  const statusLabel =
    severity === 'CRITICAL'
      ? 'Atenção Crítica'
      : severity === 'WARNING'
        ? 'Requer Atenção'
        : 'Saudável';

  return {
    severity,
    statusLabel,
    oit,
    oat,
    nextTx,
    oitOatGap,
    nextOatGap,
    sweepInterval,
    sweepProgressPct,
    avgLatencyMs,
    lastLatencyMs,
    slowQueries,
    recommendations,
  };
}
