// The look of the app: Workshop, which the user chose, or one of the others in styles/looks.css. A link with ?look=graphite
// tries one and remembers it; ?look=workshop goes back. It is separate from the light and dark theme, which every look has.
// Not 'app-look': that key holds what was tried before the choice was made.
const KEY = 'app-look-2';
export const LOOKS = ['standard', 'graphite', 'float', 'workshop'] as const;
export type Look = (typeof LOOKS)[number];
export const DEFAULT_LOOK: Look = 'workshop';

/** The look to use: the one the address asks for, else the remembered one, else the default. */
export function chooseLook(search: string, saved: string | null): Look {
  const known = (v: string | null): v is Look => (LOOKS as readonly string[]).includes(v ?? '');
  const asked = new URLSearchParams(search).get('look');
  if (known(asked)) return asked;
  return known(saved) ? saved : DEFAULT_LOOK;
}

/** Puts the chosen look on the page. Called once, before the app is drawn. */
export function applyLook(): void {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    // Storage is not available: the address still works.
  }
  const look = chooseLook(window.location.search, saved);
  if (look === 'standard') delete document.documentElement.dataset.look;
  else document.documentElement.dataset.look = look;
  try {
    if (look === DEFAULT_LOOK) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, look);
  } catch {
    // As above.
  }
}
