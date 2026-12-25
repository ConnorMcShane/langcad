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
    const prompt = designPrompt();
    expect(prompt).toMatch(/Never say a part is made or changed unless the last build had no errors/);
    expect(prompt).toMatch(/extrude\(/);
    expect(prompt).toMatch(/write_model/);
  });

  it('gives the recipe its request asks for, and no other', () => {
    expect(designPrompt('a gear with 20 teeth')).toMatch(/Two gears that run together/);
    expect(designPrompt('a box of 20 mm')).toBe(designPrompt());
    expect(designPrompt()).not.toMatch(/recipe/);
  });

  it('is short, also with a recipe: a local model has a small context, and the server refuses more than 32000', () => {
    expect(designPrompt('', 'The person prints on: X.')).toBe(`${designPrompt()}\n\nThe person prints on: X.`);
    expect(designPrompt('a gear with 20 teeth').length).toBeLessThan(18_000);
  });
});
