import { useEffect } from 'react';
import type { Preferences } from '@shared/types';

/** Applies theme and motion preferences to <html>, following the system when set to "system". */
export function useAppearance(prefs: Preferences | null): void {
  useEffect(() => {
    const root = document.documentElement;
    const dark = window.matchMedia('(prefers-color-scheme: dark)');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      const theme = prefs?.theme ?? 'system';
      root.dataset.theme = theme === 'system' ? (dark.matches ? 'dark' : 'light') : theme;
      root.dataset.variant = prefs?.darkTheme ?? 'modern';
      root.dataset.motion = prefs?.motion === 'reduce' || reduce.matches ? 'reduce' : 'full';
    };
    apply();
    dark.addEventListener('change', apply);
    reduce.addEventListener('change', apply);
    return () => {
      dark.removeEventListener('change', apply);
      reduce.removeEventListener('change', apply);
    };
  }, [prefs?.theme, prefs?.darkTheme, prefs?.motion]);
}
