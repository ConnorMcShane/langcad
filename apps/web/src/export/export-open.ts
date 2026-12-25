// Whether the Export dialog is open: the project menu and the part bar both open it.
import { createStore } from 'zustand/vanilla';

export const exportStore = createStore<{ readonly open: boolean }>(() => ({ open: false }));
export const openExport = (): void => exportStore.setState({ open: true });
export const closeExport = (): void => exportStore.setState({ open: false });
