import React from 'react';
import { beatEnvelope, easeOutBack } from './choreography';

interface KineticLabelProps {
  text: string;
  currentMs: number;
  startMs: number;
  endMs: number;
  top?: string | number;
  bottom?: string | number;
  left?: string | number;
  right?: string | number;
  align?: 'left' | 'center' | 'right';
  fontSize?: number;
  color?: string;
  accentWord?: string;
  accentColor?: string;
}

/**
 * Chrome-free floating kinetic text overlay (no boxes, cards, or slide borders).
 */
export const KineticLabel: React.FC<KineticLabelProps> = ({
  text,
  currentMs,
  startMs,
  endMs,
  top,
  bottom,
  left,
  right,
  align = 'center',
  fontSize = 54,
  color = '#FFFDF7',
  accentWord,
  accentColor = '#FFC83D',
}) => {
  const alpha = beatEnvelope(currentMs, startMs, endMs, 320, 320);
  if (alpha <= 0.01) {
    return null;
  }

  const enterT = Math.min(1, Math.max(0, (currentMs - startMs) / 480));
  const pop = easeOutBack(enterT);
  const words = text.split(/\s+/).filter(Boolean);

  return (
    <div
      style={{
        position: 'absolute',
        top,
        bottom,
        left,
        right,
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent:
          align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center',
        gap: '6px 14px',
        pointerEvents: 'none',
        opacity: alpha,
        transform: `translateY(${(1 - pop) * 20}px) scale(${0.92 + 0.08 * pop})`,
        fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
        textShadow: '0 6px 26px rgba(6, 10, 30, 0.72)',
        zIndex: 25,
      }}
    >
      {words.map((word, idx) => {
        const isAccent =
          accentWord && word.toLowerCase().replace(/[^a-z0-9]/g, '') === accentWord.toLowerCase();
        return (
          <span
            key={`${word}-${idx}`}
            style={{
              fontSize,
              fontWeight: 900,
              letterSpacing: '-0.03em',
              lineHeight: 1.08,
              color: isAccent ? accentColor : color,
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};
