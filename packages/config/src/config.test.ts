import { describe, expect, it } from 'vitest';
import { MODEL_UNIT, PRODUCT_NAME, WORKSPACE_STORAGE_KEY } from './index';

describe('central product config', () => {
  it('exposes a non-empty product name', () => {
    expect(PRODUCT_NAME.trim().length).toBeGreaterThan(0);
  });

  it('namespaces the workspace storage key', () => {
    expect(WORKSPACE_STORAGE_KEY.startsWith('sketch-studio-3d.')).toBe(true);
  });

  it('uses millimetres as the default model unit', () => {
    expect(MODEL_UNIT).toBe('mm');
  });
});
