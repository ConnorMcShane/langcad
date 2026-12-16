import { WORKSPACE_STORAGE_KEY } from '@cad/config';

export type ThemeName = 'light' | 'dark';

/** The theme the app has stored, or null when none is stored (or storage is unavailable). */
export function storedTheme(): ThemeName | null {
  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    const theme: unknown = raw ? (JSON.parse(raw) as { state?: { theme?: unknown } }).state?.theme : null;
    return theme === 'light' || theme === 'dark' ? theme : null;
  } catch {
    return null;
  }
}

function systemTheme(): ThemeName {
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/**
 * Uses the app's stored theme. With none stored, follows the system and keeps following it while the page is open.
 */
export function followTheme(): void {
  const apply = () => {
    document.documentElement.dataset.theme = storedTheme() ?? systemTheme();
  };
  apply();
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', apply);
}
