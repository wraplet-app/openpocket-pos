import { useColorScheme } from 'react-native';

// Semantic tokens, resolved for light/dark. Components reference roles.
const light = {
  bg: '#f2f4f7',
  panel: '#ffffff',
  surfaceAlt: '#eef1f5',
  line: '#e7ebf0',
  chip: '#f0f3f7',
  fg: '#0b1420',
  muted: '#636c7b',   // 4.8:1 on bg (was 3.9, below WCAG AA)
  faint: '#9aa4b2',
  // Emerald, deepened for legibility: white text on it is 5.0:1 and accent text
  // on the page is 4.5:1 (the old #0ca678 was 3.1 / 2.8, failing WCAG AA).
  accent: '#087f5b',
  accentDark: '#066649',
  accentSoft: '#e3f7ef',
  accentFg: '#ffffff',
  ok: '#067647',
  warn: '#b54708',
  danger: '#d1242f',
  dangerSoft: '#fdecec',
  warnSoft: '#fef4e6',
  shadow: '0 6px 20px rgba(16,32,28,0.08)',
  shadowStrong: '0 10px 28px rgba(0,0,0,0.22)',
};

const dark: typeof light = {
  bg: '#0a0e13',
  panel: '#151b22',
  surfaceAlt: '#1c242d',
  line: '#26303b',
  chip: '#1e2731',
  fg: '#e9eef4',
  muted: '#8b96a5',
  faint: '#69737f',
  accent: '#15b886',
  accentDark: '#0ea376',
  accentSoft: '#102b23',
  accentFg: '#04140d',
  ok: '#26c281',
  warn: '#f7a53b',
  danger: '#f2555a',
  dangerSoft: '#2c1416',
  warnSoft: '#2b2011',
  shadow: '0 6px 20px rgba(0,0,0,0.35)',
  shadowStrong: '0 10px 28px rgba(0,0,0,0.5)',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === 'light' ? light : dark;
}

// Deterministic tile color for a product "image" placeholder (used only when
// a product has no photo).
const TILE = ['#0ca678', '#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b', '#ef4444', '#06b6d4', '#14b8a6'];
export function tileColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return TILE[Math.abs(h) % TILE.length]!;
}
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
}

// ---- Layout tokens: one scale for spacing, corner radius and type, so every screen lines up.
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 } as const;
export const radius = { sm: 10, md: 14, lg: 18, xl: 24, pill: 999 } as const;
export const type = {
  title: { fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -0.5 },
  h1: { fontSize: 20, lineHeight: 26, fontWeight: '800', letterSpacing: -0.2 },
  h2: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 21 },
  small: { fontSize: 13, lineHeight: 18 },
  micro: { fontSize: 11.5, lineHeight: 15, fontWeight: '700', letterSpacing: 0.5 },
} as const;

/** Height of the fixed screen header, below the status bar. */
export const HEADER_HEIGHT = 56;
/** Tab bar content height, above the bottom inset. */
export const TAB_BAR_HEIGHT = 60;
