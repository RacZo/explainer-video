import React, { useMemo } from 'react';
import { spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { ThemePalette } from './themes';
import type { CaptionWord } from './types';

interface WordCaptionsProps {
  words: CaptionWord[];
  theme: ThemePalette;
  enabled?: boolean;
}

interface WordChunk {
  words: CaptionWord[];
  startMs: number;
  endMs: number;
}

function buildChunks(words: CaptionWord[], chunkSize = 4): WordChunk[] {
  const chunks: WordChunk[] = [];
  for (let i = 0; i < words.length; i += chunkSize) {
    const slice = words.slice(i, i + chunkSize);
    if (slice.length > 0) {
      chunks.push({
        words: slice,
        startMs: slice[0].startMs,
        endMs: slice[slice.length - 1].endMs,
      });
    }
  }
  return chunks;
}

export const WordCaptions: React.FC<WordCaptionsProps> = ({
  words,
  theme,
  enabled = true,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();

  const chunks = useMemo(() => buildChunks(words, 4), [words]);

  if (!enabled || chunks.length === 0) {
    return null;
  }

  const currentMs = (frame / fps) * 1000;
  const activeChunk =
    chunks.find((c) => currentMs >= c.startMs && currentMs <= c.endMs + 250) ??
    null;

  if (!activeChunk) {
    return null;
  }

  const isVertical = height > width;
  const bottomOffset = isVertical
    ? Math.round(height * 0.12)
    : Math.round(height * 0.05);
  const fontSize = isVertical ? 36 : 29;

  const chunkStartFrame = Math.round((activeChunk.startMs / 1000) * fps);
  const pop = spring({
    frame: Math.max(0, frame - chunkStartFrame),
    fps,
    config: { damping: 16, stiffness: 220, mass: 0.7 },
  });

  return (
    <div
      style={{
        position: 'absolute',
        bottom: bottomOffset,
        left: isVertical ? 48 : 140,
        right: isVertical ? 48 : 140,
        display: 'flex',
        justifyContent: 'center',
        zIndex: 40,
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          display: 'inline-flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'center',
          gap: 8,
          padding: isVertical ? '12px 22px' : '10px 22px',
          borderRadius: 16,
          backgroundColor: theme.captionBg,
          backdropFilter: 'blur(10px)',
          boxShadow: '0 12px 28px rgba(0,0,0,0.35)',
          transform: `scale(${0.94 + 0.06 * pop})`,
          opacity: Math.min(1, pop * 1.4),
        }}
      >
        {activeChunk.words.map((w, idx) => {
          const isCurrent = currentMs >= w.startMs && currentMs <= w.endMs + 60;
          const wordStartFrame = Math.round((w.startMs / 1000) * fps);
          const wordPop = isCurrent
            ? spring({
                frame: Math.max(0, frame - wordStartFrame),
                fps,
                config: { damping: 14, stiffness: 260, mass: 0.5 },
              })
            : 0;

          return (
            <span
              key={`${w.startMs}-${idx}`}
              style={{
                fontSize,
                fontWeight: 800,
                fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
                letterSpacing: '-0.02em',
                lineHeight: 1.2,
                padding: isCurrent ? '2px 11px' : '2px 5px',
                borderRadius: 10,
                color: isCurrent ? theme.captionActiveText : theme.text,
                backgroundColor: isCurrent ? theme.captionActiveBg : 'transparent',
                transform: isCurrent ? `scale(${1 + 0.05 * wordPop})` : 'scale(1)',
              }}
            >
              {w.text}
            </span>
          );
        })}
      </div>
    </div>
  );
};
