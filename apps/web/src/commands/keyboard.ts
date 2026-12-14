import type { CommandDef } from './commands';

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * Normalises a key event to the form used by CommandDef.key. Letters are
 * lower-cased. Modifier chords (Ctrl, Cmd, Alt) return null, so browser and OS
 * shortcuts keep working. Shift is ignored except where it produces the key (for example "?").
 */
export function keyFromEvent(e: KeyLike): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === 'Esc') return 'Escape';
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

/** Returns the command bound to a key event, or undefined. */
export function findCommandForKey(commands: readonly CommandDef[], e: KeyLike): CommandDef | undefined {
  const key = keyFromEvent(e);
  if (key === null) return undefined;
  return commands.find((c) => c.key === key);
}

/** True when the event originates from a field the user is typing into. Shortcuts must not fire there. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') return false;
  const el = target as HTMLElement;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Installs the global shortcut listener. Returns a disposer. */
export function installKeyboardShortcuts(target: Window, commands: readonly CommandDef[]): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || isEditableTarget(event.target)) return;
    const command = findCommandForKey(commands, event);
    if (!command) return;
    event.preventDefault();
    command.run();
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}
