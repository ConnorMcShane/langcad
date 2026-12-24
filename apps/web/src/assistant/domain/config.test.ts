// The system prompt is all a model is told about the app. These checks pin the statements that keep it from claiming work it did
// not do, and that a model with tools gets the CAD language.
import { describe, expect, it } from 'vitest';
import { designPrompt, SYSTEM_PROMPT } from './config';

describe('system prompt', () => {
  it('tells a model without tools that it cannot see or change the model', () => {
    expect(SYSTEM_PROMPT).toMatch(/cannot see or change the open model/);
    expect(SYSTEM_PROMPT).toMatch(/say when you are not sure/);
  });

  it('gives a model with tools the language and the rule to build before it claims', () => {
    for (const provider of ['llamacpp', 'anthropic', 'openai'] as const) {
      const prompt = designPrompt(provider);
      expect(prompt).toMatch(/Never say a part is made or changed unless the last build had no errors/);
      expect(prompt).toMatch(/extrude\(/);
      expect(prompt).toMatch(/write_model/);
      expect(prompt.length).toBeLessThan(32_000); // the server refuses a longer one
    }
  });

  it('gives a local model the recipe its request asks for, and no other', () => {
    expect(designPrompt('llamacpp', 'a gear with 20 teeth')).toMatch(/A spur gear with involute teeth/);
    expect(designPrompt('llamacpp', 'a box of 20 mm')).toBe(designPrompt('llamacpp'));
    expect(designPrompt('llamacpp')).not.toMatch(/recipe/);
    expect(designPrompt('anthropic', 'a gear with 20 teeth')).toMatch(/read that recipe first/);
  });

  it('keeps the guide short for a local model, whose context is small', () => {
    expect(designPrompt('llamacpp').length).toBeLessThan(designPrompt('anthropic').length / 2);
  });
});
