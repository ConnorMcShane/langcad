// The assistant in a browser window of its own, which can stand on a second screen. The window is an empty page of this app: the same
// panel is drawn in it from here, so the conversation, a running reply and the draft go on without a break. Nothing runs in it by itself.
import { createStore } from 'zustand/vanilla';
import { PRODUCT_NAME } from '@cad/config';
import { workspaceStore } from '../../state/workspace-store';

export interface AssistantWindowState {
  readonly win: Window | null;
  /** The browser did not let the window open. */
  readonly blocked: boolean;
}

export const assistantWindowStore = createStore<AssistantWindowState>(() => ({ win: null, blocked: false }));

let release: (() => void) | null = null;

/** Opens the window, or brings it to the front. Must be called from a click: browsers block it otherwise. */
export function openAssistantWindow(): void {
  const open = assistantWindowStore.getState().win;
  if (open && !open.closed) return open.focus();
  const win = window.open('', 'assistant', 'popup,width=460,height=820');
  if (!win) return assistantWindowStore.setState({ blocked: true });
  win.document.title = `Assistant – ${PRODUCT_NAME}`;
  const icon = win.document.createElement('link');
  icon.rel = 'icon';
  icon.href = new URL('/favicon.svg', window.location.href).href;
  win.document.head.append(icon);
  const stop = followLook(document, win.document);
  const closed = (): void => dockAssistant();
  const leave = (): void => win.close();
  win.addEventListener('pagehide', closed);
  // A window that is left behind when the app closes or loads again would show a panel that is dead.
  window.addEventListener('pagehide', leave);
  release = () => {
    stop();
    win.removeEventListener('pagehide', closed);
    window.removeEventListener('pagehide', leave);
  };
  assistantWindowStore.setState({ win, blocked: false });
  // The 3D view gets the room.
  workspaceStore.getState().setPanelCollapsed('right', true);
}

/** Back into the side panel. Also when the user closes the window. */
export function dockAssistant(): void {
  const { win } = assistantWindowStore.getState();
  if (!win) return;
  release?.();
  release = null;
  assistantWindowStore.setState({ win: null, blocked: false });
  const ws = workspaceStore.getState();
  ws.setPanelCollapsed('right', false);
  ws.setRightTab('assistant');
  // Closed after React has taken the panel out of it.
  setTimeout(() => win.close(), 0);
}

/** Keeps the styles, the theme and the look of a second page the same as those of the first. */
export function followLook(from: Document, to: Document): () => void {
  const root = (): void => {
    for (const { name } of [...to.documentElement.attributes]) if (!from.documentElement.hasAttribute(name)) to.documentElement.removeAttribute(name);
    for (const { name, value } of from.documentElement.attributes) to.documentElement.setAttribute(name, value);
  };
  const copies = new Map<Element, Element>();
  const styles = (): void => {
    const now = [...from.head.querySelectorAll('style, link[rel="stylesheet"]')];
    for (const [el, copy] of copies) if (!now.includes(el)) { copy.remove(); copies.delete(el); }
    for (const el of now) {
      const old = copies.get(el);
      if (old && old.textContent === el.textContent) continue;
      const copy = to.importNode(el, true) as Element;
      // An empty page has no address of its own to look a relative one up from.
      if (el instanceof HTMLLinkElement) copy.setAttribute('href', el.href);
      if (old) old.replaceWith(copy);
      else to.head.append(copy);
      copies.set(el, copy);
    }
  };
  root();
  styles();
  const watchRoot = new MutationObserver(root);
  watchRoot.observe(from.documentElement, { attributes: true });
  const watchStyles = new MutationObserver(styles);
  watchStyles.observe(from.head, { childList: true, subtree: true, characterData: true });
  return () => {
    watchRoot.disconnect();
    watchStyles.disconnect();
  };
}
