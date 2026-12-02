import React, { useId } from 'react';

/**
 * Lightens (amount > 0) or darkens (amount < 0) a hex color cleanly.
 * Darkening blends toward deep slate (#020617) for rich 3D shadow faces;
 * lightening blends toward crisp white (#FFFFFF) for specular top faces.
 */
export function shadeHexColor(color: string, amount: number): string {
  const fallback = amount >= 0 ? '#94A3B8' : '#1E293B';
  if (!color || typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  if (!trimmed.startsWith('#')) return trimmed;

  let hex = trimmed.slice(1);
  if (hex.length === 3) {
    hex = hex
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (hex.length !== 6) return fallback;

  const num = parseInt(hex, 16);
  if (Number.isNaN(num)) return fallback;

  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;

  const target = amount >= 0 ? { r: 255, g: 255, b: 255 } : { r: 2, g: 6, b: 23 };
  const t = Math.min(1, Math.max(0, Math.abs(amount)));

  const nr = Math.round(r + (target.r - r) * t);
  const ng = Math.round(g + (target.g - g) * t);
  const nb = Math.round(b + (target.b - b) * t);

  return `rgb(${nr}, ${ng}, ${nb})`;
}

export interface Chart3DSvgDefsProps {
  id: string;
  isDark?: boolean;
}

/**
 * Reusable SVG filter definitions giving Recharts lines, areas, and 3D pies
 * soft, atmospheric drop shadows and elevated depth over the chart grid.
 */
export const Chart3DSvgDefs: React.FC<Chart3DSvgDefsProps> = ({ id, isDark = false }) => (
  <defs>
    <filter id={`${id}-line-glow`} x="-10%" y="-25%" width="120%" height="170%">
      <feDropShadow
        dx="0"
        dy="6"
        stdDeviation="4.5"
        floodColor={isDark ? '#020617' : '#0F172A'}
        floodOpacity={isDark ? 0.48 : 0.16}
      />
    </filter>
    <filter id={`${id}-pie-shadow`} x="-18%" y="-18%" width="136%" height="142%">
      <feDropShadow
        dx="0"
        dy="7"
        stdDeviation="5.5"
        floodColor="#020617"
        floodOpacity={isDark ? 0.45 : 0.18}
      />
    </filter>
  </defs>
);

export interface Bar3DShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
  fillOpacity?: number;
  orientation?: 'vertical' | 'horizontal';
  depth?: number;
  isDark?: boolean;
  className?: string;
  onClick?: () => void;
}

/**
 * Smooth satin-finish 3D extruded prism shape for Recharts <Bar shape={...} />.
 * Uses multi-stop SVG gradients on the front, top, and extruded side faces
 * for a soft volumetric look without harsh flat polygon seams.
 */
export const Bar3DShape: React.FC<Bar3DShapeProps> = ({
  x,
  y,
  width,
  height,
  fill = '#0F766E',
  fillOpacity = 1,
  orientation = 'vertical',
  depth = 5.5,
  isDark = false,
  className,
  onClick,
}) => {
  const uid = useId().replace(/:/g, '');

  if (x == null || y == null || width == null || height == null) return null;

  const rx = width < 0 ? x + width : x;
  const ry = height < 0 ? y + height : y;
  const rw = Math.abs(width);
  const rh = Math.abs(height);

  if (!Number.isFinite(rx) || !Number.isFinite(ry) || rw < 0.6 || rh < 0.6) {
    return null;
  }

  const frontStart = shadeHexColor(fill, 0.14);
  const frontEnd = shadeHexColor(fill, -0.09);
  const topStart = shadeHexColor(fill, 0.24);
  const topEnd = shadeHexColor(fill, 0.08);
  const sideStart = shadeHexColor(fill, -0.2);
  const sideEnd = shadeHexColor(fill, -0.34);
  const shadowColor = isDark ? 'rgba(2, 6, 23, 0.34)' : 'rgba(15, 23, 42, 0.1)';

  const frontGradId = `b3df-${uid}`;
  const topGradId = `b3dt-${uid}`;
  const sideGradId = `b3ds-${uid}`;

  if (orientation === 'horizontal') {
    const dx = Math.min(depth, Math.max(2, rw * 0.24), 5.5);
    const dy = Math.min(depth * 0.78, Math.max(2, rh * 0.28), 4.5);

    const topFace = `${rx},${ry} ${rx + dx},${ry - dy} ${rx + rw + dx},${ry - dy} ${rx + rw},${ry}`;
    const rightCap = `${rx + rw},${ry} ${rx + rw + dx},${ry - dy} ${rx + rw + dx},${ry + rh - dy} ${rx + rw},${ry + rh}`;

    return (
      <g
        opacity={fillOpacity}
        className={className}
        onClick={onClick}
        style={{
          cursor: onClick ? 'pointer' : undefined,
          transition: 'opacity 240ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <defs>
          <linearGradient id={frontGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={frontStart} />
            <stop offset="45%" stopColor={fill} />
            <stop offset="100%" stopColor={frontEnd} />
          </linearGradient>
          <linearGradient id={topGradId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={topStart} />
            <stop offset="100%" stopColor={topEnd} />
          </linearGradient>
          <linearGradient id={sideGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={sideStart} />
            <stop offset="100%" stopColor={sideEnd} />
          </linearGradient>
        </defs>
        {/* Soft cast floor shadow */}
        <rect
          x={rx + 1.5}
          y={ry + rh}
          width={Math.max(1, rw)}
          height={2.5}
          rx={1.25}
          fill={shadowColor}
        />
        {/* Satin front face */}
        <rect x={rx} y={ry} width={rw} height={rh} rx={0.75} fill={`url(#${frontGradId})`} />
        {/* Smooth top extruded bevel */}
        <polygon points={topFace} fill={`url(#${topGradId})`} />
        {/* Smooth right extruded cap */}
        <polygon points={rightCap} fill={`url(#${sideGradId})`} />
        {/* Gentle top-edge specular rim */}
        <line
          x1={rx}
          y1={ry + 0.5}
          x2={rx + rw}
          y2={ry + 0.5}
          stroke="rgba(255, 255, 255, 0.28)"
          strokeWidth={0.75}
        />
      </g>
    );
  }

  // Vertical column extrusion (sleek up-right perspective)
  const dx = Math.min(depth, Math.max(2.5, rw * 0.22), 5.8);
  const dy = Math.min(depth * 0.78, Math.max(2, rh * 0.38), 4.8);

  const topFace = `${rx},${ry} ${rx + dx},${ry - dy} ${rx + rw + dx},${ry - dy} ${rx + rw},${ry}`;
  const rightFace = `${rx + rw},${ry} ${rx + rw + dx},${ry - dy} ${rx + rw + dx},${ry + rh - dy} ${rx + rw},${ry + rh}`;
  const shadowPoly = `${rx + rw + 1.5},${ry + 2} ${rx + rw + dx + 2},${ry - dy + 2.5} ${rx + rw + dx + 2},${ry + rh - dy + 2.5} ${rx + rw + 1.5},${ry + rh + 2}`;

  return (
    <g
      opacity={fillOpacity}
      className={className}
      onClick={onClick}
      style={{
        cursor: onClick ? 'pointer' : undefined,
        transition: 'opacity 240ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    >
      <defs>
        <linearGradient id={frontGradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={frontStart} />
          <stop offset="48%" stopColor={fill} />
          <stop offset="100%" stopColor={frontEnd} />
        </linearGradient>
        <linearGradient id={topGradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={topStart} />
          <stop offset="100%" stopColor={topEnd} />
        </linearGradient>
        <linearGradient id={sideGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={sideStart} />
          <stop offset="100%" stopColor={sideEnd} />
        </linearGradient>
      </defs>
      {/* Soft cast shadow behind right edge */}
      <polygon points={shadowPoly} fill={shadowColor} />
      {/* Satin front face */}
      <rect x={rx} y={ry} width={rw} height={rh} rx={0.75} fill={`url(#${frontGradId})`} />
      {/* Smooth top cap */}
      <polygon points={topFace} fill={`url(#${topGradId})`} />
      {/* Smooth right extruded face */}
      <polygon points={rightFace} fill={`url(#${sideGradId})`} />
      {/* Gentle bevel edge highlight */}
      <line
        x1={rx}
        y1={ry + 0.5}
        x2={rx + rw}
        y2={ry + 0.5}
        stroke="rgba(255, 255, 255, 0.3)"
        strokeWidth={0.75}
      />
    </g>
  );
};
