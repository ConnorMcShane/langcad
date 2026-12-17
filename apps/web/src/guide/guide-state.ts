// Whether the user guide is open, and which page it shows. Kept apart from the workspace store, so the guide adds nothing
// to the persisted workspace. Nothing here is saved between visits.

import { create } from 'zustand';

/** The page the guide opens on. */
export const START_PAGE = 'pages/01-welcome';
/** The Licences page. It is not a Markdown page: the Licences component draws it from the generated data. */
export const LICENCES_PAGE = 'licences';

export interface GuideState {
  readonly open: boolean;
  readonly page: string;
  readonly query: string;
  /** Opens the guide, on the given page, or on the page it last showed. */
  show(page?: string): void;
  close(): void;
  choose(page: string): void;
  setQuery(query: string): void;
}

export const useGuide = create<GuideState>()((set) => ({
  open: false,
  page: START_PAGE,
  query: '',
  show: (page) => set((s) => ({ open: true, page: page ?? s.page, query: '' })),
  close: () => set({ open: false }),
  choose: (page) => set({ page, query: '' }),
  setQuery: (query) => set({ query }),
}));

/** Opens the user guide from anywhere, such as the top bar or the shortcut sheet. */
export function showGuide(page?: string): void {
  useGuide.getState().show(page);
}
