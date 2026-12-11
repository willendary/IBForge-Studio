import React, { useState } from 'react';
import { X, Sparkles, Wrench, CheckCircle2, ChevronDown, ChevronUp } from 'lucide-react';
import { CHANGELOG_RELEASES, ChangeKind, ChangelogRelease } from '../data/changelog';
import { IBForgeLogo } from './IBForgeLogo';
import { AccessibleDialog } from './AccessibleDialog';

interface WhatsNewModalProps {
  currentVersion: string;
  onClose: () => void;
}

const KIND_META: Record<ChangeKind, { label: string; className: string; icon: React.ReactNode }> = {
  feature: {
    label: 'Novidade',
    className:
      'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800/70',
    icon: <Sparkles className="w-3 h-3" />,
  },
  improvement: {
    label: 'Melhoria',
    className:
      'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800/70',
    icon: <Wrench className="w-3 h-3" />,
  },
  fix: {
    label: 'Correção',
    className:
      'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70',
    icon: <CheckCircle2 className="w-3 h-3" />,
  },
};

export const WhatsNewModal: React.FC<WhatsNewModalProps> = ({ currentVersion, onClose }) => {
  const [showHistory, setShowHistory] = useState(false);

  const latest: ChangelogRelease =
    CHANGELOG_RELEASES.find((r) => r.version === currentVersion) || CHANGELOG_RELEASES[0];
  const older = CHANGELOG_RELEASES.filter((r) => r.version !== latest.version);

  return (
    <AccessibleDialog
      ariaLabel={`O que há de novo na versão ${latest.version}`}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="relative px-5 py-4 bg-gradient-to-r from-slate-900 via-[#10192d] to-slate-900 text-white border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <IBForgeLogo size={38} animated className="shrink-0" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display font-bold text-base tracking-tight">
                  O que há de novo
                </h2>
                <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-300 border border-orange-400/30">
                  v{latest.version}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">{latest.headline}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="space-y-2.5">
            {latest.items.map((item) => {
              const meta = KIND_META[item.kind];
              return (
                <div
                  key={item.title}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full border ${meta.className}`}
                    >
                      {meta.icon}
                      {meta.label}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                    {item.description}
                  </p>
                </div>
              );
            })}
          </div>

          {older.length > 0 && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors"
              >
                {showHistory ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                {showHistory ? 'Ocultar versões anteriores' : `Ver versões anteriores (${older.length})`}
              </button>

              {showHistory && (
                <div className="mt-3 space-y-3 border-t border-slate-200 dark:border-slate-800 pt-3">
                  {older.map((rel) => (
                    <div key={rel.version} className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                          v{rel.version}
                        </span>
                        <span className="text-[11px] text-slate-400">{rel.headline}</span>
                      </div>
                      <ul className="space-y-1 pl-3 list-disc text-slate-600 dark:text-slate-400">
                        {rel.items.map((it) => (
                          <li key={it.title}>
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {it.title}:
                            </span>{' '}
                            {it.description}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500">
            Reabra quando quiser em <span className="font-medium">Sistema → O que há de novo</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-md transition-colors"
          >
            Entendi, continuar
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
};
