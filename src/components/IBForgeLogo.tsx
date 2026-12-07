import React, { useId } from 'react';

interface IBForgeLogoProps {
  size?: number;
  className?: string;
  animated?: boolean;
}

/**
 * IBForge Studio brand mark — Forged Database + Firebird Flame Crest.
 * Uses unique gradient IDs per instance to avoid SVG ID collisions across the DOM.
 */
export const IBForgeLogo: React.FC<IBForgeLogoProps> = ({
  size = 24,
  className = '',
  animated = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `ibf-bg-${uid}`;
  const ambientId = `ibf-amb-${uid}`;
  const rimId = `ibf-rim-${uid}`;
  const flameOuterId = `ibf-fo-${uid}`;
  const flameCoreId = `ibf-fc-${uid}`;
  const dbTopId = `ibf-dt-${uid}`;
  const dbBottomId = `ibf-db-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#172036" />
          <stop offset="55%" stopColor="#0D1424" />
          <stop offset="100%" stopColor="#070B14" />
        </linearGradient>

        <radialGradient id={ambientId} cx="32" cy="22" r="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F97316" stopOpacity="0.34" />
          <stop offset="60%" stopColor="#EA580C" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#0D1424" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={rimId} x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.55" />
          <stop offset="50%" stopColor="#334155" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#FB923C" stopOpacity="0.65" />
        </linearGradient>

        <linearGradient id={flameOuterId} x1="32" y1="10" x2="32" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="38%" stopColor="#FB923C" />
          <stop offset="80%" stopColor="#EA580C" />
          <stop offset="100%" stopColor="#DC2626" />
        </linearGradient>

        <linearGradient id={flameCoreId} x1="32" y1="18" x2="32" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF9C3" />
          <stop offset="55%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F97316" />
        </linearGradient>

        <linearGradient id={dbTopId} x1="16" y1="35" x2="48" y2="45" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="50%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#2563EB" />
        </linearGradient>

        <linearGradient id={dbBottomId} x1="16" y1="44" x2="48" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#94A3B8" />
          <stop offset="50%" stopColor="#64748B" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>
      </defs>

      {/* Outer squircle badge */}
      <rect x="2" y="2" width="60" height="60" rx="15" fill={`url(#${bgId})`} />
      <rect x="2" y="2" width="60" height="60" rx="15" fill={`url(#${ambientId})`} />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="14.25" stroke={`url(#${rimId})`} strokeWidth="1.5" />

      {/* Lower Database Tier */}
      <path
        d="M16 44.5C16 44.5 22.8 48.2 32 48.2C41.2 48.2 48 44.5 48 44.5V48.8C48 51.6 40.8 54 32 54C23.2 54 16 51.6 16 48.8V44.5Z"
        fill={`url(#${dbBottomId})`}
      />

      {/* Upper Database Tier */}
      <path
        d="M16 36.2C16 36.2 22.8 39.8 32 39.8C41.2 39.8 48 36.2 48 36.2V40.8C48 43.6 40.8 46 32 46C23.2 46 16 43.6 16 40.8V36.2Z"
        fill={`url(#${dbTopId})`}
      />

      {/* Database top rim + ember reflection */}
      <ellipse
        cx="32"
        cy="36.2"
        rx="15.35"
        ry="3.8"
        fill="#0B1221"
        stroke="#38BDF8"
        strokeWidth="1.3"
        strokeOpacity="0.8"
      />
      <ellipse cx="32" cy="36.2" rx="10" ry="2.2" fill="#F97316" fillOpacity="0.22" />

      {/* Firebird Wing-Flame Crest */}
      <g className={animated ? 'ibf-flame-pulse' : undefined} style={{ transformOrigin: '32px 34px' }}>
        <path
          d="M32 10.5C32 10.5 23.2 18.8 21.8 26.8C21.1 30.8 23.4 34.4 27.6 36.2C26.1 33.4 26.4 29.8 28.6 27.2C28.1 30.5 29.8 33.1 32 34.8C34.2 33.1 35.9 30.5 35.4 27.2C37.6 29.8 37.9 33.4 36.4 36.2C40.6 34.4 42.9 30.8 42.2 26.8C40.8 18.8 32 10.5 32 10.5Z"
          fill={`url(#${flameOuterId})`}
        />
        <path
          d="M32 18.4C32 18.4 27.8 23.6 27.8 28.1C27.8 31.1 29.6 33.6 32 34.9C34.4 33.6 36.2 31.1 36.2 28.1C36.2 23.6 32 18.4 32 18.4Z"
          fill={`url(#${flameCoreId})`}
        />
      </g>

      {/* Precision Forge Spark */}
      <path
        className={animated ? 'ibf-spark-twinkle' : undefined}
        style={{ transformOrigin: '44.5px 17px' }}
        d="M44.5 13L45.9 15.6L48.5 17L45.9 18.4L44.5 21L43.1 18.4L40.5 17L43.1 15.6L44.5 13Z"
        fill="#FDE047"
        fillOpacity="0.92"
      />
    </svg>
  );
};
