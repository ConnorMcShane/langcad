// The system prompt is the only description of the app that the model gets. These checks pin the statements that
// keep it from inventing app instructions or claiming it can see the model.
import { describe, expect, it } from 'vitest';
import { SYSTEM_PROMPT } from './config';

describe('system prompt', () => {
  it('directs the assistant to inspect the model and forbids claims of model edits', () => {
    expect(SYSTEM_PROMPT).toMatch(/call inspect_model/);
    expect(SYSTEM_PROMPT).toMatch(/tool is read-only/);
    expect(SYSTEM_PROMPT).toMatch(/cannot change the model yet/);
  });

  it('tells the assistant to acknowledge missing tool context', () => {
    expect(SYSTEM_PROMPT).toMatch(/inspect_model is unavailable/);
    expect(SYSTEM_PROMPT).toMatch(/say when you are not sure/);
  });
});
