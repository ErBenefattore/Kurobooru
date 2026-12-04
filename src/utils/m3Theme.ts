export interface M3DarkPalette {
  seed: string;
  surface: string;
  surfaceLowest: string;
  surfaceLow: string;
  surfaceContainer: string;
  surfaceHigh: string;
  surfaceHighest: string;
  primary: string;
  primaryHover: string;
  onPrimary: string;
  primaryContainer: string;
  primaryContainerHover: string;
  onPrimaryContainer: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  error: string;
  errorContainer: string;
  onErrorContainer: string;
}

export const LUSH_GREEN_SEED = '#2EA363';

export const LUSH_GREEN_PALETTE: M3DarkPalette = {
  seed: LUSH_GREEN_SEED,
  surface: '#0D1510',
  surfaceLowest: '#070D09',
  surfaceLow: '#131D16',
  surfaceContainer: '#18241C',
  surfaceHigh: '#223027',
  surfaceHighest: '#2C3C31',
  primary: '#86DA9B',
  primaryHover: '#9FE6AF',
  onPrimary: '#00391B',
  primaryContainer: '#1B5231',
  primaryContainerHover: '#24663E',
  onPrimaryContainer: '#B7F5C4',
  secondaryContainer: '#2B4736',
  onSecondaryContainer: '#C8E9D2',
  onSurface: '#DFE8E1',
  onSurfaceVariant: '#B8C8BC',
  outline: '#839488',
  outlineVariant: '#3B4B40',
  error: '#FFB4AB',
  errorContainer: '#93000A',
  onErrorContainer: '#FFDAD6',
};

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HslColor {
  h: number;
  s: number;
  l: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function parseColorToRgb(input: string): RgbColor | null {
  const trimmed = input.trim();
  const hexMatch = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('');
    }
    return {
      r: Number.parseInt(hex.slice(0, 2), 16),
      g: Number.parseInt(hex.slice(2, 4), 16),
      b: Number.parseInt(hex.slice(4, 6), 16),
    };
  }

  const rgbMatch = trimmed.match(
    /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})/i
  );
  if (rgbMatch) {
    return {
      r: clamp(Number.parseInt(rgbMatch[1], 10), 0, 255),
      g: clamp(Number.parseInt(rgbMatch[2], 10), 0, 255),
      b: clamp(Number.parseInt(rgbMatch[3], 10), 0, 255),
    };
  }

  return null;
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toHex = (n: number) =>
    clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;

  let h = 0;
  let s = 0;
  if (delta !== 0) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === rn) {
      h = ((gn - bn) / delta) % 6;
    } else if (max === gn) {
      h = (bn - rn) / delta + 2;
    } else {
      h = (rn - gn) / delta + 4;
    }
    h *= 60;
    if (h < 0) h += 360;
  }

  return {
    h: Math.round(h * 10) / 10,
    s: Math.round(s * 1000) / 10,
    l: Math.round(l * 1000) / 10,
  };
}

export function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;

  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;

  let r = 0;
  let g = 0;
  let b = 0;

  if (hn < 60) {
    r = c;
    g = x;
  } else if (hn < 120) {
    r = x;
    g = c;
  } else if (hn < 180) {
    g = c;
    b = x;
  } else if (hn < 240) {
    g = x;
    b = c;
  } else if (hn < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }

  return rgbToHex({
    r: (r + m) * 255,
    g: (g + m) * 255,
    b: (b + m) * 255,
  });
}

export function generateM3DarkPaletteFromHex(seedHex: string): M3DarkPalette {
  const rgb = parseColorToRgb(seedHex);
  if (!rgb) return LUSH_GREEN_PALETTE;

  const normalized = rgbToHex(rgb);
  if (normalized === LUSH_GREEN_SEED) {
    return LUSH_GREEN_PALETTE;
  }

  const { h, s } = rgbToHsl(rgb);
  const primarySat = clamp(Math.max(s, 42), 36, 66);
  const containerSat = clamp(primarySat * 0.72, 26, 52);
  const secondarySat = clamp(primarySat * 0.45, 16, 34);
  const neutralSat = clamp(s * 0.28, 10, 22);

  return {
    seed: normalized,
    surface: hslToHex(h, neutralSat, 6.5),
    surfaceLowest: hslToHex(h, neutralSat, 4),
    surfaceLow: hslToHex(h, neutralSat, 9.5),
    surfaceContainer: hslToHex(h, neutralSat, 12),
    surfaceHigh: hslToHex(h, neutralSat, 16),
    surfaceHighest: hslToHex(h, neutralSat, 20.5),
    primary: hslToHex(h, primarySat, 70),
    primaryHover: hslToHex(h, primarySat, 77),
    onPrimary: hslToHex(h, Math.min(primarySat + 15, 78), 11),
    primaryContainer: hslToHex(h, containerSat, 21.5),
    primaryContainerHover: hslToHex(h, containerSat, 27),
    onPrimaryContainer: hslToHex(h, Math.min(primarySat + 10, 74), 85),
    secondaryContainer: hslToHex(h, secondarySat, 22),
    onSecondaryContainer: hslToHex(h, secondarySat + 12, 85),
    onSurface: hslToHex(h, Math.min(neutralSat, 14), 89),
    onSurfaceVariant: hslToHex(h, Math.min(neutralSat, 14), 75),
    outline: hslToHex(h, Math.min(neutralSat, 12), 55),
    outlineVariant: hslToHex(h, Math.min(neutralSat, 14), 26),
    error: '#FFB4AB',
    errorContainer: '#93000A',
    onErrorContainer: '#FFDAD6',
  };
}

const CHROMIUM_GENERIC_FALLBACKS = new Set([
  '#0075FF',
  '#005CC8',
  '#000000',
  '#FFFFFF',
]);

export function detectAndroidSystemAccentColor(): string | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  const nativeAccent = (
    window as unknown as { __KUROBOORU_ANDROID_ACCENT__?: string }
  ).__KUROBOORU_ANDROID_ACCENT__;
  if (typeof nativeAccent === 'string' && /^#[0-9a-f]{6}$/i.test(nativeAccent)) {
    return nativeAccent.toUpperCase();
  }

  const isAndroid = /Android/i.test(window.navigator.userAgent || '');
  if (!isAndroid) {
    return null;
  }

  try {
    const probe = document.createElement('span');
    probe.style.position = 'fixed';
    probe.style.visibility = 'hidden';
    probe.style.pointerEvents = 'none';
    probe.style.backgroundColor = 'AccentColor';
    document.body.appendChild(probe);
    const computed = window.getComputedStyle(probe).backgroundColor;
    probe.remove();

    const rgb = parseColorToRgb(computed);
    if (!rgb) return null;
    const hex = rgbToHex(rgb);
    if (CHROMIUM_GENERIC_FALLBACKS.has(hex)) return null;

    const hsl = rgbToHsl(rgb);
    if (hsl.s < 12) return null;

    return hex;
  } catch {
    return null;
  }
}

export function applyM3PaletteToDocument(palette: M3DarkPalette): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const vars: Record<string, string> = {
    '--md-surface': palette.surface,
    '--md-surface-lowest': palette.surfaceLowest,
    '--md-surface-low': palette.surfaceLow,
    '--md-surface-container': palette.surfaceContainer,
    '--md-surface-high': palette.surfaceHigh,
    '--md-surface-highest': palette.surfaceHighest,
    '--md-primary': palette.primary,
    '--md-primary-hover': palette.primaryHover,
    '--md-on-primary': palette.onPrimary,
    '--md-primary-container': palette.primaryContainer,
    '--md-primary-container-hover': palette.primaryContainerHover,
    '--md-on-primary-container': palette.onPrimaryContainer,
    '--md-secondary-container': palette.secondaryContainer,
    '--md-on-secondary-container': palette.onSecondaryContainer,
    '--md-on-surface': palette.onSurface,
    '--md-on-surface-variant': palette.onSurfaceVariant,
    '--md-outline': palette.outline,
    '--md-outline-variant': palette.outlineVariant,
    '--md-error': palette.error,
    '--md-error-container': palette.errorContainer,
    '--md-on-error-container': palette.onErrorContainer,
  };

  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }

  let themeMeta = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]'
  );
  if (!themeMeta) {
    themeMeta = document.createElement('meta');
    themeMeta.name = 'theme-color';
    document.head.appendChild(themeMeta);
  }
  themeMeta.content = palette.surface;
}
