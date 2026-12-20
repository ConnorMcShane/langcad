// The system prompt is the only description of the app that the model gets. These checks pin the statements that
// keep it from inventing app instructions or claiming it can see the model.
import { describe, expect, it } from 'vitest';
import { SYSTEM_PROMPT } from './config';

describe('system prompt', () => {
  it('directs inspection and makes a parameter edit wait for explicit confirmation', () => {
    expect(SYSTEM_PROMPT).toMatch(/call inspect_model/);
    expect(SYSTEM_PROMPT).toMatch(/tool is read-only/);
    expect(SYSTEM_PROMPT).toMatch(/set_parameter/);
    expect(SYSTEM_PROMPT).toMatch(/create_extruded_rectangle/);
    expect(SYSTEM_PROMPT).toMatch(/create_extruded_circle/);
    expect(SYSTEM_PROMPT).toMatch(/create_extruded_polygon/);
    expect(SYSTEM_PROMPT).toMatch(/cut_circular_hole/);
    expect(SYSTEM_PROMPT).toMatch(/revolve_sketch_profile/);
    expect(SYSTEM_PROMPT).toMatch(/wait for the user to confirm or decline/);
    expect(SYSTEM_PROMPT).toMatch(/Other geometry and CAD feature types are not connected/);
  });

  it('tells the assistant to acknowledge missing tool context', () => {
    expect(SYSTEM_PROMPT).toMatch(/inspect_model is unavailable/);
    expect(SYSTEM_PROMPT).toMatch(/say when you are not sure/);
  });
});
