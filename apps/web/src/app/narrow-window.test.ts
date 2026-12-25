import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { workspaceStore } from '../state/workspace-store';
import { installNarrowWindow } from './narrow-window';

let narrow = false;
let tell: () => void = () => {};
const win = { matchMedia: () => ({ get matches() { return narrow; }, addEventListener: (_: string, f: () => void) => { tell = f; }, removeEventListener: () => { tell = () => {}; } }) } as unknown as Window;
const resize = (to: boolean): void => { narrow = to; tell(); };
const open = (): string => ['left', 'right'].filter((s) => !workspaceStore.getState()[s === 'left' ? 'leftPanel' : 'rightPanel'].collapsed).join(' ');
const set = (side: 'left' | 'right', collapsed: boolean): void => workspaceStore.getState().setPanelCollapsed(side, collapsed);
let stop: () => void = () => {};

beforeEach(() => { narrow = false; set('left', false); set('right', false); });
afterEach(() => stop());

describe('a narrow window', () => {
  it('has one side panel open, and gives the other back when there is room', () => {
    stop = installNarrowWindow(win);
    expect(open()).toBe('left right');
    resize(true);
    expect(open()).toBe('left');
    resize(false);
    expect(open()).toBe('left right');
  });
  it('folds the one when the other is opened', () => {
    narrow = true;
    stop = installNarrowWindow(win);
    expect(open()).toBe('left');
    set('right', false);
    expect(open()).toBe('right');
    set('left', false);
    expect(open()).toBe('left');
  });
  it('leaves a panel shut that the user shut', () => {
    set('right', true);
    stop = installNarrowWindow(win);
    resize(true);
    resize(false);
    expect(open()).toBe('left');
  });
});
