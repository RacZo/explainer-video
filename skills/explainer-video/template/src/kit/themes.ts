import type { ThemeName } from './types';

export interface ThemePalette {
  bg: string;
  bgSecondary: string;
  surface: string;
  surfaceBorder: string;
  text: string;
  textMuted: string;
  accent: string;
  accentSecondary: string;
  sun: string;
  coral: string;
  emerald: string;
  captionBg: string;
  captionActiveBg: string;
  captionActiveText: string;
}

export const THEMES: Record<ThemeName, ThemePalette> = {
  'kurzgesagt-cosmos': {
    bg: '#090D2E',
    bgSecondary: '#1B256B',
    surface: 'rgba(14, 21, 66, 0.72)',
    surfaceBorder: 'rgba(56, 226, 255, 0.25)',
    text: '#FFFDF7',
    textMuted: '#B8C5F2',
    accent: '#23D5FF',
    accentSecondary: '#A855F7',
    sun: '#FFC83D',
    coral: '#FF5E7E',
    emerald: '#1FE0A5',
    captionBg: 'rgba(9, 13, 46, 0.68)',
    captionActiveBg: '#23D5FF',
    captionActiveText: '#090D2E',
  },
  'kurzgesagt-daylight': {
    bg: '#0E4D8B',
    bgSecondary: '#17A2B8',
    surface: 'rgba(14, 77, 139, 0.72)',
    surfaceBorder: 'rgba(255, 253, 247, 0.28)',
    text: '#FFFDF7',
    textMuted: '#D2F2FA',
    accent: '#2CEAA3',
    accentSecondary: '#38BDF8',
    sun: '#FFD447',
    coral: '#FF6B6B',
    emerald: '#2CEAA3',
    captionBg: 'rgba(8, 32, 62, 0.72)',
    captionActiveBg: '#FFD447',
    captionActiveText: '#08203E',
  },
  'kurzgesagt-sunset': {
    bg: '#1E1145',
    bgSecondary: '#5A2A76',
    surface: 'rgba(30, 17, 69, 0.74)',
    surfaceBorder: 'rgba(255, 133, 161, 0.28)',
    text: '#FFF9F0',
    textMuted: '#E5CEF5',
    accent: '#FF7EB6',
    accentSecondary: '#FFB703',
    sun: '#FFB703',
    coral: '#FB5607',
    emerald: '#06D6A0',
    captionBg: 'rgba(20, 10, 48, 0.74)',
    captionActiveBg: '#FFB703',
    captionActiveText: '#1E1145',
  },
  'midnight-neon': {
    bg: '#070B14',
    bgSecondary: '#0F172A',
    surface: 'rgba(15, 23, 42, 0.78)',
    surfaceBorder: 'rgba(56, 189, 248, 0.28)',
    text: '#F8FAFC',
    textMuted: '#94A3B8',
    accent: '#38BDF8',
    accentSecondary: '#A855F7',
    sun: '#FBBF24',
    coral: '#FB7185',
    emerald: '#10B981',
    captionBg: 'rgba(7, 11, 20, 0.72)',
    captionActiveBg: '#38BDF8',
    captionActiveText: '#070B14',
  },
  'editorial-warm': {
    bg: '#14110F',
    bgSecondary: '#211B17',
    surface: 'rgba(36, 29, 24, 0.82)',
    surfaceBorder: 'rgba(245, 158, 11, 0.30)',
    text: '#FAF5EE',
    textMuted: '#B8ABA0',
    accent: '#F59E0B',
    accentSecondary: '#FB7185',
    sun: '#FBBF24',
    coral: '#FB7185',
    emerald: '#34D399',
    captionBg: 'rgba(20, 17, 15, 0.76)',
    captionActiveBg: '#F59E0B',
    captionActiveText: '#14110F',
  },
  'blueprint-tech': {
    bg: '#0A1628',
    bgSecondary: '#112240',
    surface: 'rgba(17, 34, 64, 0.80)',
    surfaceBorder: 'rgba(59, 130, 246, 0.32)',
    text: '#F1F5F9',
    textMuted: '#94A3B8',
    accent: '#3B82F6',
    accentSecondary: '#2DD4BF',
    sun: '#FBBF24',
    coral: '#F43F5E',
    emerald: '#2DD4BF',
    captionBg: 'rgba(10, 22, 40, 0.74)',
    captionActiveBg: '#2DD4BF',
    captionActiveText: '#0A1628',
  },
  'emerald-studio': {
    bg: '#061814',
    bgSecondary: '#0C2922',
    surface: 'rgba(12, 41, 34, 0.80)',
    surfaceBorder: 'rgba(16, 185, 129, 0.30)',
    text: '#ECFDF5',
    textMuted: '#99B8AE',
    accent: '#10B981',
    accentSecondary: '#A3E635',
    sun: '#FACC15',
    coral: '#FB7185',
    emerald: '#10B981',
    captionBg: 'rgba(6, 24, 20, 0.76)',
    captionActiveBg: '#A3E635',
    captionActiveText: '#061814',
  },
};

export function getTheme(name?: ThemeName): ThemePalette {
  if (name && name in THEMES) {
    return THEMES[name];
  }
  return THEMES['kurzgesagt-cosmos'];
}
