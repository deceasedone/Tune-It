/**
 * Colour themes. "From the song" (cover) takes the palette from each album cover as it plays;
 * the others are fixed palettes: the window's dark base plus three accents for buttons,
 * highlights, visualizers and the colour-wash background.
 */
export const THEMES = {
  cover: { name: 'From the song' },
  dusk: { name: 'Dusk', ink: '#15131C', accent: '#FFB547', accent2: '#F2789F', accent3: '#7CC8FF' },
  midnight: { name: 'Midnight', ink: '#0A0F1E', accent: '#6C9BFF', accent2: '#A27CFF', accent3: '#47D3FF' },
  sunset: { name: 'Sunset', ink: '#1A0F12', accent: '#FF7A59', accent2: '#FFB347', accent3: '#FF4F8B' },
  forest: { name: 'Forest', ink: '#0C1510', accent: '#5EE3A1', accent2: '#B8E86B', accent3: '#3FB8AF' },
  ocean: { name: 'Ocean', ink: '#071518', accent: '#3DDBD9', accent2: '#4589FF', accent3: '#A6C8FF' },
  rose: { name: 'Rose', ink: '#190F16', accent: '#FF7EB6', accent2: '#C58CFF', accent3: '#FFB4A2' },
  mono: { name: 'Mono', ink: '#111113', accent: '#EDEDED', accent2: '#9A9AA2', accent3: '#5C5C66' },
};

export const hexToRgb = (hex) => {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Relative luminance (WCAG) of an [r, g, b] colour. */
export function luminance([r, g, b]) {
  const f = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** The full palette object the app uses (same shape as one derived from a cover), or null for "From the song". */
export function themePalette(id) {
  const t = THEMES[id];
  if (!t || !t.accent) return null;
  const accentRgb = hexToRgb(t.accent);
  return {
    base: t.ink,
    accent: t.accent,
    accent2: t.accent2,
    accent3: t.accent3,
    onAccent: luminance(accentRgb) > 0.4 ? '#141217' : '#FFFFFF',
    accentRgb,
    accent2Rgb: hexToRgb(t.accent2),
    accent3Rgb: hexToRgb(t.accent3),
    baseRgb: hexToRgb(t.ink),
    ink: t.ink,
  };
}
