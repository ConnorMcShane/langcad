import { describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { followProgram } from './hidden-by-program';

describe('parts the program hides', () => {
  const setup = (bodies: { id: string; visible: boolean }[]) => {
    const model = createStore(() => ({ document: { bodies } }));
    const hidden = new Set<string>();
    const view = createStore(() => ({ setBodyVisible: (id: string, visible: boolean) => void (visible ? hidden.delete(id) : hidden.add(id)) }));
    return { model, hidden, view, stop: followProgram(model, view), set: (next: { id: string; visible: boolean }[]) => model.setState({ document: { bodies: next } }) };
  };
  it('are hidden at the start and after a change, and come back when the line goes', () => {
    const s = setup([{ id: 'lid', visible: false }, { id: 'box', visible: true }]);
    expect([...s.hidden]).toEqual(['lid']);
    s.set([{ id: 'lid', visible: true }, { id: 'box', visible: false }]);
    expect([...s.hidden]).toEqual(['box']);
    s.stop();
    s.set([{ id: 'lid', visible: false }]);
    expect([...s.hidden]).toEqual(['box']);
  });
  it('leave the eye button free: another change of the model does not undo it', () => {
    const s = setup([{ id: 'lid', visible: false }, { id: 'box', visible: true }]);
    s.view.getState().setBodyVisible('lid', true);
    s.view.getState().setBodyVisible('box', false);
    s.set([{ id: 'lid', visible: false }, { id: 'box', visible: true }]);
    expect([...s.hidden]).toEqual(['box']);
  });
});
