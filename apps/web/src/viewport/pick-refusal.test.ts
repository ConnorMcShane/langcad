import { describe, expect, it } from 'vitest';
import { pickRefusalText } from './scene-viewport';

describe('the status line for a click that hits the wrong kind during a pick', () => {
  it('a plane, an edge or a body is named, and the face wanted is said to be a flat face of the part', () => {
    expect(pickRefusalText('face', 'reference')).toBe('That is a plane. Pick a flat face of the part.');
    expect(pickRefusalText('face', 'offsetPlane')).toBe('That is a plane. Pick a flat face of the part.');
    expect(pickRefusalText('face', 'edge')).toBe('That is an edge. Pick a flat face of the part.');
    expect(pickRefusalText('face', 'body')).toBe('That is a body. Pick a flat face of the part.');
    expect(pickRefusalText('edge', 'face')).toBe('That is a face. Pick an edge of the part.');
  });
});
