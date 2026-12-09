import React from 'react';
import ibforgeIcon from '../assets/ibforge-icon.png';

interface IBForgeLogoProps {
  size?: number;
  className?: string;
  animated?: boolean;
}

/**
 * IBForge Studio official transparent brand icon (Firebird Phoenix + Forged Anvil + Database).
 */
export const IBForgeLogo: React.FC<IBForgeLogoProps> = ({
  size = 24,
  className = '',
  animated = false,
}) => {
  return (
    <img
      src={ibforgeIcon}
      width={size}
      height={size}
      alt="IBForge Studio"
      draggable={false}
      style={{ width: size, height: size }}
      className={`inline-block object-contain select-none bg-transparent ${
        animated ? 'ibf-flame-pulse' : ''
      } ${className}`.trim()}
    />
  );
};
