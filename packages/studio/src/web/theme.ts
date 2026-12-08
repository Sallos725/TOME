import { useEffect, useState } from 'react';

export type StudioTheme = 'catppuccin-mocha' | 'catppuccin-latte' | 'midnight-slate';
export type StudioFontScale = 'compact' | 'default' | 'comfortable';

const THEME_STORAGE_KEY = 'tome.studio.theme';
const FONT_STORAGE_KEY = 'tome.studio.fontScale';

const FONT_PX: Record<StudioFontScale, string> = {
  compact: '12.5px',
  default: '13.5px',
  comfortable: '15px',
};

export function readStoredTheme(): StudioTheme {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'catppuccin-mocha' || raw === 'catppuccin-latte' || raw === 'midnight-slate') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'catppuccin-mocha';
}

export function readStoredFontScale(): StudioFontScale {
  try {
    const raw = localStorage.getItem(FONT_STORAGE_KEY);
    if (raw === 'compact' || raw === 'default' || raw === 'comfortable') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'default';
}

export function applyStudioAppearance(theme: StudioTheme, fontScale: StudioFontScale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.setProperty('--font-size-base', FONT_PX[fontScale]);
}

export function useStudioAppearance() {
  const [theme, setThemeState] = useState<StudioTheme>(() => readStoredTheme());
  const [fontScale, setFontScaleState] = useState<StudioFontScale>(() => readStoredFontScale());

  useEffect(() => {
    applyStudioAppearance(theme, fontScale);
  }, [theme, fontScale]);

  const setTheme = (next: StudioTheme) => {
    setThemeState(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  const setFontScale = (next: StudioFontScale) => {
    setFontScaleState(next);
    try {
      localStorage.setItem(FONT_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  return { theme, setTheme, fontScale, setFontScale };
}
