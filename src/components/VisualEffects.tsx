import React, { useEffect, useRef, useState } from 'react';

interface AnimatedCounterProps {
  value: number;
  decimals?: number;
  suffix?: string;
  className?: string;
}

/**
 * Smooth rolling numeric counter for KPI metrics.
 * Honors `data-fx="off"` and `prefers-reduced-motion` by snapping immediately.
 */
export const AnimatedCounter: React.FC<AnimatedCounterProps> = ({
  value,
  decimals = 0,
  suffix = '',
  className = '',
}) => {
  const [display, setDisplay] = useState<number>(value);
  const prevValueRef = useRef<number>(value);

  useEffect(() => {
    const fxOff =
      typeof document !== 'undefined' &&
      (document.documentElement.getAttribute('data-fx') === 'off' ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    if (fxOff || !Number.isFinite(value)) {
      prevValueRef.current = value;
      setDisplay(value);
      return;
    }

    const from = prevValueRef.current;
    const to = value;
    prevValueRef.current = to;
    if (from === to) return;

    const durationMs = 420;
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(from + (to - from) * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplay(to);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  const formatted =
    decimals > 0
      ? display.toLocaleString('pt-BR', {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        })
      : Math.round(display).toLocaleString('pt-BR');

  return (
    <span className={`font-mono tabular-nums ${className}`}>
      {formatted}
      {suffix}
    </span>
  );
};

interface SpotlightCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

/**
 * Interactive surface with subtle cursor-following radial spotlight glow.
 */
export const SpotlightCard: React.FC<SpotlightCardProps> = ({
  children,
  className = '',
  onMouseMove,
  ...rest
}) => {
  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
    onMouseMove?.(e);
  };

  return (
    <div
      onMouseMove={handleMouseMove}
      className={`ibf-spotlight-card ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
};

interface CelebrationBurstProps {
  burstKey: number;
  label?: string;
  enabled?: boolean;
}

const SPARK_SPECS = [
  { tx: -72, ty: -42, rot: -120, color: '#f59e0b', size: 6 },
  { tx: -48, ty: -64, rot: -65, color: '#10b981', size: 5 },
  { tx: -24, ty: -74, rot: 45, color: '#3b82f6', size: 6 },
  { tx: 0, ty: -82, rot: 90, color: '#f97316', size: 7 },
  { tx: 26, ty: -72, rot: 135, color: '#8b5cf6', size: 5 },
  { tx: 52, ty: -60, rot: 170, color: '#10b981', size: 6 },
  { tx: 76, ty: -38, rot: 80, color: '#f59e0b', size: 5 },
  { tx: -62, ty: -12, rot: -45, color: '#3b82f6', size: 5 },
  { tx: 64, ty: -14, rot: 55, color: '#f97316', size: 5 },
  { tx: -34, ty: -30, rot: -90, color: '#eab308', size: 4 },
  { tx: 34, ty: -34, rot: 110, color: '#22c55e', size: 4 },
  { tx: 10, ty: -48, rot: 30, color: '#60a5fa', size: 5 },
];

/**
 * Tasteful, lightweight celebration spark burst triggered on major milestones
 * (100% Script Executive success, batch commit, or sweep completion).
 */
export const CelebrationBurst: React.FC<CelebrationBurstProps> = ({
  burstKey,
  label,
  enabled = true,
}) => {
  const [visibleKey, setVisibleKey] = useState<number>(0);

  useEffect(() => {
    if (!enabled || burstKey <= 0) return;
    setVisibleKey(burstKey);
    const timer = window.setTimeout(() => {
      setVisibleKey(0);
    }, 980);
    return () => window.clearTimeout(timer);
  }, [burstKey, enabled]);

  if (!enabled || visibleKey === 0) return null;

  return (
    <div
      key={visibleKey}
      aria-hidden="true"
      data-testid="celebration-burst"
      className="fixed top-16 left-1/2 -translate-x-1/2 z-[70] pointer-events-none flex flex-col items-center"
    >
      <div className="relative w-2 h-2">
        {SPARK_SPECS.map((sp, idx) => (
          <span
            key={idx}
            className="ibf-spark-particle absolute left-0 top-0 rounded-xs"
            style={
              {
                width: `${sp.size}px`,
                height: `${sp.size}px`,
                backgroundColor: sp.color,
                '--tx': `${sp.tx}px`,
                '--ty': `${sp.ty}px`,
                '--rot': `${sp.rot}deg`,
              } as React.CSSProperties
            }
          />
        ))}
      </div>
      {label && (
        <div className="mt-1 px-3 py-1 rounded-md ibf-glass-panel border border-emerald-300/70 dark:border-emerald-700/70 shadow-lg text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 ibf-modal-enter whitespace-nowrap">
          {label}
        </div>
      )}
    </div>
  );
};
