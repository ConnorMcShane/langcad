import { describe, expect, it } from 'vitest';
import { sharingCompany } from './selectors';

describe('sharingCompany', () => {
  it('names no company while the selected model runs on this computer', () => {
    expect(sharingCompany({ provider: 'llamacpp' })).toBeNull();
  });

  it('names the company that receives messages for a cloud model', () => {
    expect(sharingCompany({ provider: 'anthropic' })).toBe('Anthropic');
    expect(sharingCompany({ provider: 'openai' })).toBe('OpenAI');
  });
});
