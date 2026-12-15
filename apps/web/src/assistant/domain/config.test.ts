// The system prompt is the only description of the app that the model gets. These checks pin the statements that
// keep it from inventing app instructions or claiming it can see the model.
import { describe, expect, it } from 'vitest';
import { SYSTEM_PROMPT } from './config';

describe('system prompt', () => {
  it('says the assistant cannot see or change the model', () => {
    expect(SYSTEM_PROMPT).toMatch(/cannot see the user's model.*cannot change them/);
  });

  it('lists the real app actions and nothing more specific than them', () => {
    expect(SYSTEM_PROMPT).toMatch(/load the sample part/);
    expect(SYSTEM_PROMPT).toMatch(/depth in mm/);
    expect(SYSTEM_PROMPT).toMatch(/select.*body, face, edge, vertex/);
    expect(SYSTEM_PROMPT).toMatch(/undo and redo/);
  });

  it('says there is no fillet tool, so the model does not describe one', () => {
    expect(SYSTEM_PROMPT).toMatch(/no fillet, chamfer or other edge-modifying tool yet/);
    expect(SYSTEM_PROMPT).toMatch(/Do not describe menus, buttons, shortcuts or steps/);
  });

  it('tells the model to say when it does not know', () => {
    expect(SYSTEM_PROMPT).toMatch(/say that you do not know/);
    expect(SYSTEM_PROMPT).toMatch(/say when you are not sure/);
  });
});
