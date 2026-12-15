import { describe, expect, it, vi } from 'vitest';
import type { StateStorage } from 'zustand/middleware';
import { createWorkspaceStore } from '../state/workspace-store';
import { createCommands, commandById, type CommandDef } from './commands';
import { chordFromEvent, findCommandForChord, findCommandForKey, isEditableTarget, keyFromEvent, type KeyLike } from './keyboard';

const noStorage: StateStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

function key(k: string, mods: Partial<KeyLike> = {}): KeyLike {
  return { key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods };
}

function setup() {
  const store = createWorkspaceStore({ storage: noStorage });
  const runViewport = vi.fn();
  const undo = vi.fn();
  const redo = vi.fn();
  const commands = createCommands({ store, runViewport, undo, redo });
  return { store, runViewport, commands, undo, redo };
}

describe('keyFromEvent', () => {
  it('lower-cases letters so Shift does not change the binding', () => {
    expect(keyFromEvent(key('F'))).toBe('f');
    expect(keyFromEvent(key('f', { shiftKey: true }))).toBe('f');
  });

  it('maps the Esc alias to Escape', () => {
    expect(keyFromEvent(key('Esc'))).toBe('Escape');
  });

  it('ignores Ctrl, Cmd and Alt chords so browser and OS shortcuts keep working', () => {
    expect(keyFromEvent(key('f', { ctrlKey: true }))).toBeNull();
    expect(keyFromEvent(key('p', { metaKey: true }))).toBeNull();
    expect(keyFromEvent(key('1', { altKey: true }))).toBeNull();
  });

  it('keeps the character for "?", which needs Shift on most layouts', () => {
    expect(keyFromEvent(key('?', { shiftKey: true }))).toBe('?');
  });
});

describe('command bindings', () => {
  it('binds views to digits, fit to F and projection to P', () => {
    const { commands } = setup();
    expect(findCommandForKey(commands, key('1'))?.id).toBe('view.front');
    expect(findCommandForKey(commands, key('0'))?.id).toBe('view.iso');
    expect(findCommandForKey(commands, key('F'))?.id).toBe('view.fit');
    expect(findCommandForKey(commands, key('p'))?.id).toBe('view.projection');
  });

  it('gives every command with a shortcut a unique key', () => {
    const { commands } = setup();
    const keys = commands.map((c) => c.key).filter((k): k is string => Boolean(k));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('returns nothing for an unbound key', () => {
    const { commands } = setup();
    expect(findCommandForKey(commands, key('z'))).toBeUndefined();
  });

  it('runs a view command through the viewport dispatcher', () => {
    const { commands, runViewport } = setup();
    commandById(commands, 'view.right').run();
    expect(runViewport).toHaveBeenCalledWith({ type: 'view', view: 'right' });
    commandById(commands, 'view.fit').run();
    expect(runViewport).toHaveBeenLastCalledWith({ type: 'fit' });
  });

  it('toggles the theme and both panels through the store', () => {
    const { commands, store } = setup();
    commandById(commands, 'appearance.theme').run();
    expect(store.getState().theme).toBe('light');
    commandById(commands, 'panel.left').run();
    expect(store.getState().leftPanel.collapsed).toBe(true);
    commandById(commands, 'panel.right').run();
    expect(store.getState().rightPanel.collapsed).toBe(true);
  });
});

describe('Escape', () => {
  it('closes the shortcut dialog first, and only then clears the selection', () => {
    const { commands, store } = setup();
    const cancel: CommandDef = commandById(commands, 'selection.cancel');
    store.getState().select({ kind: 'reference', id: 'plane-xy' });
    store.getState().setShortcutsOpen(true);

    cancel.run();
    expect(store.getState().shortcutsOpen).toBe(false);
    expect(store.getState().selection).toEqual([{ kind: 'reference', id: 'plane-xy' }]);

    cancel.run();
    expect(store.getState().selection).toEqual([]);
  });

  it('is bound to the Escape key', () => {
    const { commands } = setup();
    expect(findCommandForKey(commands, key('Escape'))?.id).toBe('selection.cancel');
    expect(findCommandForKey(commands, key('Esc'))?.id).toBe('selection.cancel');
  });
});

describe('isEditableTarget', () => {
  it('treats text fields as editable so shortcuts do not steal typing', () => {
    expect(isEditableTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
  });

  it('treats buttons and the canvas as not editable', () => {
    expect(isEditableTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});

describe('undo and redo chords', () => {
  it('Cmd+Z and Shift+Cmd+Z reach undo and redo, and Ctrl works the same way', () => {
    const { commands, undo, redo } = setup();
    findCommandForChord(commands, key('z', { metaKey: true }))?.run();
    expect(undo).toHaveBeenCalledTimes(1);
    findCommandForChord(commands, key('Z', { metaKey: true, shiftKey: true }))?.run();
    expect(redo).toHaveBeenCalledTimes(1);
    findCommandForChord(commands, key('z', { ctrlKey: true }))?.run();
    expect(undo).toHaveBeenCalledTimes(2);
  });

  it('chords with Alt, or with no Cmd or Ctrl, are not undo', () => {
    const { commands } = setup();
    expect(findCommandForChord(commands, key('z', { metaKey: true, altKey: true }))).toBeUndefined();
    expect(findCommandForChord(commands, key('z'))).toBeUndefined();
    expect(chordFromEvent(key('z'))).toBeNull();
  });

  it('a plain key does not match a chord command, and a chord does not match a plain key binding', () => {
    const { commands } = setup();
    expect(findCommandForKey(commands, key('z', { metaKey: true }))).toBeUndefined();
    expect(findCommandForChord(commands, key('f'))).toBeUndefined();
  });
});
