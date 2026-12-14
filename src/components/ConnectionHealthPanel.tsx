import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HeartPulse,
  Play,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Zap,
} from 'lucide-react';
import { FirebirdDatabase, QueryResult, SqlHistoryItem } from '../engine/types';
import {
  evaluateConnectionHealth,
  LatencySample,
} from '../engine/healthDiagnostics';
import { AnimatedCounter, SpotlightCard } from './VisualEffects';

interface ConnectionHealthPanelProps {
  db: FirebirdDatabase;
  history: SqlHistoryItem[];
  activeSessionsCount: number;
  onExecuteQuery: (sql: string) => Promise<QueryResult>;
  onRunSweep?: () => void;
  onRefreshStats?: () => void;
  onOpenSql?: (sql: string, autoRun?: boolean) => void;
}

export const ConnectionHealthPanel: React.FC<ConnectionHealthPanelProps> = ({
  db,
  history,
  activeSessionsCount,
  onExecuteQuery,
  onRunSweep,
  onRefreshStats,
  onOpenSql,
}) => {
  const [samples, setSamples] = useState<LatencySample[]>([]);
  const [probing, setProbing] = useState(false);

  const report = useMemo(
    () => evaluateConnectionHealth(db, history, samples),
    [db, history, samples]
  );

  const handleProbeLatency = async () => {
    setProbing(true);
    const start = performance.now();
    try {
      const res = await onExecuteQuery('SELECT 1 AS OK FROM RDB$DATABASE;');
      const elapsed = Math.max(1, Math.round(performance.now() - start));
      const clock = new Date().toLocaleTimeString('pt-BR');
      setSamples((prev) => [
        ...prev.slice(-11),
        { timestamp: clock, ms: res.durationMs > 0 ? Math.round(res.durationMs) : elapsed, ok: res.success },
      ]);
    } finally {
      setProbing(false);
    }
  };

  const severityTone =
    report.severity === 'CRITICAL'
      ? {
          text: 'text-red-700 dark:text-red-300',
          bg: 'bg-red-50/80 dark:bg-red-950/35 border-red-200 dark:border-red-800',
          icon: <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />,
        }
      : report.severity === 'WARNING'
        ? {
            text: 'text-amber-800 dark:text-amber-300',
            bg: 'bg-amber-50/80 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800',
            icon: <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />,
          }
        : {
            text: 'text-emerald-800 dark:text-emerald-300',
            bg: 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800',
            icon: <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />,
          };

  return (
    <div data-testid="connection-health-panel" className="space-y-5 max-w-5xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <HeartPulse className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Saúde e Diagnóstico da Conexão Firebird ({db.alias})
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Acompanhe gap de transações (OIT/OAT), latência ao servidor, sessões ativas e consultas lentas em tempo real.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={probing}
            onClick={() => void handleProbeLatency()}
            className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 disabled:opacity-50"
          >
            <Zap className={`w-3.5 h-3.5 ${probing ? 'animate-pulse text-amber-500' : 'text-blue-600 dark:text-blue-400'}`} />
            {probing ? 'Testando...' : 'Testar Latência'}
          </button>
          <button
            type="button"
            onClick={() => (onRefreshStats ? onRefreshStats() : onRunSweep?.())}
            className="px-3 py-1.5 text-xs font-semibold rounded ibf-accent-btn flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Atualizar MON$DATABASE
          </button>
        </div>
      </div>

      {/* Overall Status Summary Strip */}
      <div className={`p-3.5 rounded-md border flex flex-wrap items-center justify-between gap-3 ${severityTone.bg}`}>
        <div className="flex items-center gap-2.5">
          {severityTone.icon}
          <div>
            <div className={`font-semibold text-xs ${severityTone.text}`}>
              Estado Geral: {report.statusLabel}
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400">
              {db.server}:{db.port} · Firebird {db.serverVersion} · ODS {db.odsVersion} · Sweep Interval {report.sweepInterval.toLocaleString('pt-BR')}
            </div>
          </div>
        </div>
        <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 tabular-nums">
          {db.connected ? 'Sessão conectada' : 'Sessão desconectada'} · {activeSessionsCount} anexo(s) MON$
        </div>
      </div>

      {/* Animated Rolling KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SpotlightCard className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Oldest Transaction (OIT)</div>
          <div className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            <AnimatedCounter value={report.oit} />
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Limite inferior de coleta de lixo</div>
        </SpotlightCard>

        <SpotlightCard className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Oldest Active (OAT)</div>
          <div className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            <AnimatedCounter value={report.oat} />
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Next Tx: <span className="font-mono tabular-nums">{report.nextTx.toLocaleString('pt-BR')}</span>
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Transaction Gap (OAT - OIT)</div>
          <div
            className={`text-xl font-bold mt-1 ${
              report.severity === 'CRITICAL'
                ? 'text-red-600 dark:text-red-400'
                : report.severity === 'WARNING'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            <AnimatedCounter value={report.oitOatGap} />
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {report.sweepProgressPct}% do Sweep Interval
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Latência Média (Ping SQL)</div>
          <div className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            {report.avgLatencyMs !== null ? (
              <AnimatedCounter value={report.avgLatencyMs} decimals={1} suffix=" ms" />
            ) : (
              <span className="font-mono text-base text-slate-400">—</span>
            )}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {samples.length > 0 ? `${samples.length} medição(ões) recente(s)` : 'Clique em Testar Latência'}
          </div>
        </SpotlightCard>
      </div>

      {/* Sweep Proximity Progress + Latency Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-950 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Proximidade do Sweep Automático
            </span>
            <span className="font-mono tabular-nums text-slate-500">
              {report.oitOatGap.toLocaleString('pt-BR')} / {report.sweepInterval.toLocaleString('pt-BR')} ({report.sweepProgressPct}%)
            </span>
          </div>
          <div className="w-full h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                report.sweepProgressPct >= 85
                  ? 'bg-red-600'
                  : report.sweepProgressPct >= 50
                    ? 'bg-amber-500'
                    : 'bg-emerald-600'
              }`}
              style={{ width: `${Math.max(4, report.sweepProgressPct)}%` }}
            />
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Quando o gap OAT - OIT atinge o Sweep Interval, o Firebird dispara coleta de lixo automática, o que pode impactar o tempo de resposta em horário de pico.
          </p>
        </div>

        <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-950 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              Histórico de Latência (SELECT 1 FROM RDB$DATABASE)
            </span>
            {report.lastLatencyMs !== null && (
              <span className="font-mono tabular-nums text-slate-500">
                Último: {report.lastLatencyMs} ms
              </span>
            )}
          </div>

          {samples.length === 0 ? (
            <div className="h-14 flex items-center justify-between px-3 rounded border border-dashed border-slate-200 dark:border-slate-800 text-[11px] text-slate-400">
              <span>Nenhuma sondagem executada nesta sessão.</span>
              <button
                type="button"
                onClick={() => void handleProbeLatency()}
                className="text-blue-700 dark:text-blue-400 hover:underline font-medium"
              >
                Medir agora
              </button>
            </div>
          ) : (
            <div className="h-14 flex items-end gap-1.5 pt-2">
              {samples.map((s, idx) => {
                const maxMs = Math.max(50, ...samples.map((x) => x.ms));
                const heightPct = Math.max(18, Math.round((s.ms / maxMs) * 100));
                return (
                  <div
                    key={`${s.timestamp}-${idx}`}
                    title={`${s.timestamp}: ${s.ms} ms (${s.ok ? 'OK' : 'Erro'})`}
                    className="flex-1 flex flex-col items-center justify-end h-full gap-1"
                  >
                    <div
                      className={`w-full rounded-t transition-all duration-200 ${
                        !s.ok
                          ? 'bg-red-500'
                          : s.ms > 200
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Recommendations */}
      <div className="space-y-2">
        <h3 className="font-display font-semibold text-xs text-slate-800 dark:text-slate-200">
          Diagnóstico e Recomendações
        </h3>
        <div className="space-y-2">
          {report.recommendations.map((rec) => (
            <div
              key={rec.id}
              className="p-3 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-950 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-0.5 flex-1 min-w-[240px]">
                <div className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                  {rec.title}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {rec.detail}
                </p>
              </div>
              {rec.actionLabel && (
                <button
                  type="button"
                  onClick={() => {
                    if (rec.actionKind === 'SWEEP') {
                      if (onRefreshStats) onRefreshStats();
                      else onRunSweep?.();
                    } else if (rec.actionKind === 'PROBE') void handleProbeLatency();
                    else if (rec.actionKind === 'OPEN_SQL' && rec.sql && onOpenSql) {
                      onOpenSql(rec.sql, true);
                    }
                  }}
                  className="px-2.5 py-1.5 text-[11px] font-medium border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 flex items-center gap-1"
                >
                  <Terminal className="w-3 h-3" />
                  {rec.actionLabel}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Slowest Recent Queries */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="font-display font-semibold text-xs text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-slate-500" />
            Consultas Mais Lentas ou com Erro nesta Conexão
          </h3>
          <span className="text-[11px] text-slate-400">
            Baseado no histórico recente ({report.slowQueries.length})
          </span>
        </div>

        {report.slowQueries.length === 0 ? (
          <div className="p-4 border border-dashed border-slate-200 dark:border-slate-800 rounded-md text-xs text-slate-500 text-center">
            Nenhuma consulta lenta (&ge; 20 ms) ou com erro registrada ainda para {db.alias}.
          </div>
        ) : (
          <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                <tr>
                  <th className="px-3 py-2">Hora</th>
                  <th className="px-3 py-2">Instrução SQL</th>
                  <th className="px-3 py-2 text-right">Tempo</th>
                  <th className="px-3 py-2 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {report.slowQueries.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {item.executedAt}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-800 dark:text-slate-200 max-w-md truncate">
                      {item.sql}
                    </td>
                    <td
                      className={`px-3 py-2 font-mono text-[11px] text-right tabular-nums whitespace-nowrap font-semibold ${
                        !item.success
                          ? 'text-red-600 dark:text-red-400'
                          : item.durationMs >= 200
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {!item.success ? 'ERRO' : `${item.durationMs.toFixed(1)} ms`}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {onOpenSql && (
                        <button
                          type="button"
                          onClick={() => onOpenSql(item.sql, false)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded"
                        >
                          <Play className="w-3 h-3" /> Inspecionar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
