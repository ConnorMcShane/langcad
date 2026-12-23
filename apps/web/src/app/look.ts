// The look of the app: the standard one, or one of the alternatives in styles/looks.css. A link with ?look=graphite tries
// one and remembers it; ?look=standard goes back. It is separate from the light and dark theme, which every look has.
const KEY = 'app-look';
export const LOOKS = ['standard', 'graphite', 'float', 'workshop'] as const;
export type Look = (typeof LOOKS)[number];

/** The look to use: the one the address asks for, else the remembered one, else the standard one. */
export function chooseLook(search: string, saved: string | null): Look {
  const known = (v: string | null): v is Look => (LOOKS as readonly string[]).includes(v ?? '');
  const asked = new URLSearchParams(search).get('look');
  if (known(asked)) return asked;
  return known(saved) ? saved : 'standard';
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
    if (look === 'standard') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, look);
  } catch {
    // As above.
  }
}
