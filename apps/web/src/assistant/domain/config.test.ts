// The system prompt is the only description of the app that the model gets. These checks pin the statements that
// keep it from inventing app instructions or claiming it can see the model.
import { describe, expect, it } from 'vitest';
import { SYSTEM_PROMPT } from './config';

describe('system prompt', () => {
  it('directs read-only inspection and does not offer removed shape tools', () => {
    expect(SYSTEM_PROMPT).toMatch(/inspect_model tool is available/);
    expect(SYSTEM_PROMPT).toMatch(/tool is read-only/);
    expect(SYSTEM_PROMPT).not.toMatch(/set_parameter|create_extruded|cut_circular_hole|revolve_sketch_profile/);
    expect(SYSTEM_PROMPT).toMatch(/Other geometry and CAD feature types are not connected/);
  });

  it('tells the assistant to acknowledge missing tool context', () => {
    expect(SYSTEM_PROMPT).toMatch(/inspect_model is unavailable/);
    expect(SYSTEM_PROMPT).toMatch(/say when you are not sure/);
  });
});
