/**
 * Centralized Theme Registry (CSS Variables driven via html[data-theme])
 * Default preserves the original Retro 8-Bit Arcade Midnight identity.
 */

export const DEFAULT_THEME_ID = 'arcade_midnight';
const THEME_STORAGE_KEY = 'ludo_theme_id';

export const THEME_LIST = [
  {
    id: 'arcade_midnight',
    name: 'Arcade Midnight',
    note: 'Tema bawaan indigo gelap & emas',
    appearance: 'dark',
    themeColor: '#140e29',
    swatches: ['#140e29', '#1f1740', '#ffd23f', '#fff6e0'],
  },
  {
    id: 'classic_green',
    name: 'Classic Green',
    note: 'Hijau papan klasik & aksen emas',
    appearance: 'dark',
    themeColor: '#0c2618',
    swatches: ['#0c2618', '#123824', '#ffd23f', '#f4fbf6'],
  },
  {
    id: 'deep_forest',
    name: 'Deep Forest',
    note: 'Hijau pekat & aksen mint kontras',
    appearance: 'dark',
    themeColor: '#081711',
    swatches: ['#081711', '#0f281e', '#6ee7b7', '#ecf9f2'],
  },
  {
    id: 'light_arcade',
    name: 'Light Arcade',
    note: 'Latar krem terang & aksen hijau-emas',
    appearance: 'light',
    themeColor: '#f4efe3',
    swatches: ['#f4efe3', '#fffdf8', '#f5b800', '#1a1625'],
  },
  {
    id: 'ocean_pixel',
    name: 'Ocean Pixel',
    note: 'Biru laut gelap & aksen cyan',
    appearance: 'dark',
    themeColor: '#091a2e',
    swatches: ['#091a2e', '#102845', '#38bdf8', '#eef7ff'],
  },
  {
    id: 'sunset_retro',
    name: 'Sunset Retro',
    note: 'Marun hangat & aksen oranye',
    appearance: 'dark',
    themeColor: '#23111f',
    swatches: ['#23111f', '#34192e', '#fb923c', '#fff4ec'],
  },
  {
    id: 'sakura',
    name: 'Sakura',
    note: 'Mawar terang & teks marun kontras',
    appearance: 'light',
    themeColor: '#fdf2f6',
    swatches: ['#fdf2f6', '#ffffff', '#d6336c', '#2b1220'],
  },
  {
    id: 'monochrome',
    name: 'Monochrome',
    note: 'Retro handheld abu-hitam',
    appearance: 'dark',
    themeColor: '#121212',
    swatches: ['#121212', '#1e1e1e', '#e5e5e5', '#f5f5f5'],
  },
];

export function getThemeMeta(themeId) {
  return THEME_LIST.find((t) => t.id === themeId) || THEME_LIST[0];
}

export function loadSavedThemeId() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return THEME_LIST.some((t) => t.id === saved) ? saved : DEFAULT_THEME_ID;
  } catch {
    return DEFAULT_THEME_ID;
  }
}

export function applyTheme(themeId, persistLocal = true) {
  const meta = getThemeMeta(themeId);
  document.documentElement.dataset.theme = meta.id;
  document.documentElement.dataset.appearance = meta.appearance;

  const metaTag = document.querySelector('meta[name="theme-color"]');
  if (metaTag) metaTag.setAttribute('content', meta.themeColor);

  if (persistLocal) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, meta.id);
    } catch {
      // Ignore storage errors
    }
  }
  return meta;
}
