import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { IBForgeLogo } from './IBForgeLogo';

interface SplashScreenProps {
  version: string;
  onComplete: () => void;
}

const BOOT_STEPS = [
  { delay: 220, pct: 24, label: 'Inicializando motor Firebird...' },
  { delay: 780, pct: 54, label: 'Carregando workspace e perfis...' },
  { delay: 1400, pct: 84, label: 'Preparando interface da IDE...' },
  { delay: 1960, pct: 100, label: 'Pronto para iniciar' },
];

/**
 * Animated splash overlay for Web / Vite mode (Electron desktop uses the native
 * frameless transparent splash window in electron/splash.html).
 */
export const SplashScreen: React.FC<SplashScreenProps> = ({ version, onComplete }) => {
  const [visible, setVisible] = useState(true);
  const [progress, setProgress] = useState(10);
  const [statusLabel, setStatusLabel] = useState('Inicializando motor Firebird...');
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const timers: number[] = [];

    BOOT_STEPS.forEach((step) => {
      timers.push(
        window.setTimeout(() => {
          setProgress(step.pct);
          setStatusLabel(step.label);
        }, step.delay)
      );
    });

    timers.push(
      window.setTimeout(() => {
        setVisible(false);
      }, 2400)
    );

    timers.push(
      window.setTimeout(() => {
        onCompleteRef.current();
      }, 2740)
    );

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="ibforge-splash"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.03 }}
          transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/95 backdrop-blur-md select-none"
          role="status"
          aria-live="polite"
          aria-label="Carregando IBForge Studio"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-[480px] max-w-[92vw] rounded-2xl border border-slate-700/40 bg-gradient-to-br from-[#111a2e] via-[#0a101d] to-[#060911] px-9 py-8 shadow-[0_24px_70px_rgba(0,0,0,0.75)] overflow-hidden"
          >
            {/* Top accent line */}
            <div
              className="pointer-events-none absolute top-0 left-[16%] right-[16%] h-[2px] opacity-85"
              style={{
                background: 'linear-gradient(90deg, transparent, #38bdf8 30%, #fb923c 70%, transparent)',
              }}
            />

            {/* Ambient glow */}
            <div
              className="pointer-events-none absolute -top-12 left-1/2 -translate-x-1/2 w-64 h-44 rounded-full blur-3xl opacity-35"
              style={{
                background: 'radial-gradient(circle, rgba(249,115,22,0.55), rgba(56,189,248,0.18), transparent 70%)',
              }}
            />

            <div className="relative flex flex-col items-center text-center">
              {/* Animated Logo */}
              <motion.div
                initial={{ scale: 0.78, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
                className="relative mb-4"
              >
                <IBForgeLogo size={84} animated className="drop-shadow-[0_12px_24px_rgba(0,0,0,0.55)]" />
              </motion.div>

              {/* Brand Name */}
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                className="flex items-baseline gap-2"
              >
                <span className="font-display text-2xl font-bold tracking-tight text-slate-50">
                  IB
                  <span className="bg-gradient-to-r from-yellow-300 via-orange-400 to-orange-500 bg-clip-text text-transparent">
                    Forge
                  </span>{' '}
                  Studio
                </span>
                <span className="font-mono text-[11px] font-semibold text-blue-300 bg-blue-500/15 border border-blue-400/30 px-2 py-0.5 rounded-full">
                  v{version}
                </span>
              </motion.div>

              <motion.p
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.32, duration: 0.45 }}
                className="mt-1.5 text-xs text-slate-400"
              >
                IDE Profissional para Firebird &amp; InterBase
              </motion.p>

              {/* Progress bar */}
              <div className="mt-7 w-full">
                <div className="h-1 w-full rounded-full bg-slate-800/90 overflow-hidden">
                  <motion.div
                    className="h-full rounded-full"
                    style={{
                      background: 'linear-gradient(90deg, #2563eb 0%, #38bdf8 45%, #fb923c 82%, #fde047 100%)',
                    }}
                    initial={{ width: '8%' }}
                    animate={{ width: `${progress}%` }}
                    transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                  />
                </div>
                <div className="mt-2.5 flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 font-medium">{statusLabel}</span>
                  <span className="font-mono text-slate-300">{progress}%</span>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
