import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldAlert,
  Square,
  XCircle,
} from 'lucide-react';
import { AiToolStep } from '../engine/aiAgent';

interface AiActivityTrackerProps {
  isRunning?: boolean;
  phaseLabel?: string;
  steps: AiToolStep[];
  activityNotes?: string[];
  onCancel?: () => void;
}

export const AiActivityTracker: React.FC<AiActivityTrackerProps> = ({
  isRunning = false,
  phaseLabel,
  steps,
  activityNotes = [],
  onCancel,
}) => {
  const [expanded, setExpanded] = useState(isRunning);
  const [showTechnical, setShowTechnical] = useState(false);

  const doneCount = steps.filter((s) => s.status === 'done').length;
  const blockedCount = steps.filter((s) => s.status === 'blocked').length;
  const errorCount = steps.filter((s) => s.status === 'error').length;
  const runningStep = steps.find((s) => s.status === 'running');

  if (!isRunning && steps.length === 0 && activityNotes.length === 0) {
    return null;
  }

  // Live in-flight activity panel
  if (isRunning) {
    return (
      <div
        data-testid="ai-live-activity"
        className="rounded border border-blue-200 dark:border-blue-900/80 bg-blue-50/50 dark:bg-blue-950/30 p-2.5 space-y-2 text-[11.5px]"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 text-blue-900 dark:text-blue-200 font-medium">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-blue-600 dark:text-blue-400" />
            <span className="truncate">
              {runningStep?.label || phaseLabel || 'Analisando solicitação e contexto Firebird...'}
            </span>
          </div>
          {onCancel && (
            <button
              type="button"
              data-testid="ai-cancel-run-btn"
              onClick={onCancel}
              className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              Cancelar
            </button>
          )}
        </div>

        {activityNotes.length > 0 && (
          <div className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300 leading-snug">
            {activityNotes.map((note, idx) => (
              <p key={idx} className="whitespace-pre-wrap break-words">
                {note}
              </p>
            ))}
          </div>
        )}

        {steps.length > 0 && (
          <div className="space-y-1 pt-1 border-t border-blue-200/70 dark:border-blue-900/60">
            {steps.map((st) => (
              <div
                key={st.id}
                className="flex items-center gap-1.5 text-[10.5px] text-slate-700 dark:text-slate-300"
              >
                {st.status === 'running' ? (
                  <Loader2 className="w-3 h-3 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
                ) : st.status === 'done' ? (
                  <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : st.status === 'blocked' ? (
                  <ShieldAlert className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                ) : (
                  <XCircle className="w-3 h-3 text-red-600 dark:text-red-400 shrink-0" />
                )}
                <span className="truncate">{st.label}</span>
                {st.detail && (
                  <span className="font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    · {st.detail}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Completed turn activity summary (clean collapsible timeline)
  const summaryParts: string[] = [];
  if (doneCount > 0) summaryParts.push(`${doneCount} concluída${doneCount > 1 ? 's' : ''}`);
  if (blockedCount > 0) summaryParts.push(`${blockedCount} aguardando`);
  if (errorCount > 0) summaryParts.push(`${errorCount} com alerta`);

  return (
    <div
      data-testid="ai-completed-activity"
      className="pb-2 border-b border-slate-200/80 dark:border-slate-800 space-y-1.5"
    >
      {/* Upfront assistant plan/intent note shown clearly before the final conclusion */}
      {activityNotes.length > 0 && (
        <div
          data-testid="ai-activity-notes"
          className="text-[11px] text-slate-600 dark:text-slate-400 italic leading-snug space-y-1"
        >
          {activityNotes.map((note, idx) => (
            <p key={idx} className="whitespace-pre-wrap break-words">
              {note}
            </p>
          ))}
        </div>
      )}

      {steps.length > 0 && (
        <div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="flex items-center gap-1 text-[10.5px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
            >
              {expanded ? (
                <ChevronDown className="w-3 h-3 shrink-0" />
              ) : (
                <ChevronRight className="w-3 h-3 shrink-0" />
              )}
              <span>
                Etapas executadas ({steps.length})
              </span>
              {summaryParts.length > 0 && (
                <span className="font-mono tabular-nums text-[10px] text-slate-400 dark:text-slate-500">
                  · {summaryParts.join(' · ')}
                </span>
              )}
            </button>

            {expanded && (
              <button
                type="button"
                onClick={() => setShowTechnical((v) => !v)}
                className="text-[10px] text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 whitespace-nowrap"
              >
                {showTechnical ? 'Ocultar técnico' : 'Detalhes técnicos'}
              </button>
            )}
          </div>

          {expanded && (
            <div className="mt-1.5 pl-1 space-y-1">
              {steps.map((st) => (
                <div
                  key={st.id}
                  className="flex items-start gap-1.5 text-[10.5px] text-slate-600 dark:text-slate-400"
                >
                  {st.status === 'done' ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : st.status === 'blocked' ? (
                    <ShieldAlert className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  ) : st.status === 'error' ? (
                    <XCircle className="w-3 h-3 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  ) : (
                    <Loader2 className="w-3 h-3 animate-spin text-blue-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="text-slate-700 dark:text-slate-300">{st.label}</span>
                    {st.detail && (
                      <span className="font-mono tabular-nums text-[10px] text-slate-400 dark:text-slate-500">
                        {' '}
                        · {st.detail}
                      </span>
                    )}
                    {showTechnical && (
                      <span className="ml-1.5 font-mono text-[9.5px] text-slate-400 dark:text-slate-500">
                        [{st.toolName}
                        {typeof st.durationMs === 'number' ? ` · ${st.durationMs}ms` : ''}]
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
