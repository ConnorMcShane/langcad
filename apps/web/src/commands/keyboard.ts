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

/**
 * Normalises a Cmd or Ctrl chord to "mod+" form, with "shift+" when Shift is held: "mod+z", "mod+shift+z". Returns
 * null for other events, including Alt chords. The key is lower-cased, so Shift does not change it.
 */
export function chordFromEvent(e: KeyLike): string | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  return ['mod', ...(e.shiftKey ? ['shift'] : []), key].join('+');
}

/** Returns the command bound to a Cmd or Ctrl chord, or undefined. */
export function findCommandForChord(commands: readonly CommandDef[], e: KeyLike): CommandDef | undefined {
  const chord = chordFromEvent(e);
  if (chord === null) return undefined;
  return commands.find((c) => c.chord === chord);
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
    const command = findCommandForKey(commands, event) ?? findCommandForChord(commands, event);
    if (!command) return;
    event.preventDefault();
    command.run();
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}
