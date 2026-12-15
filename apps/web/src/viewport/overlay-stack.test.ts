import { describe, expect, it, vi } from 'vitest';
import { Object3D, PerspectiveCamera } from 'three';
import { OverlayStack, type OverlayView } from './overlay-stack';

function fakeRenderer() {
  const seen: boolean[] = [];
  const renderer = {
    autoClear: true,
    clearDepth: vi.fn(),
    render: vi.fn(function (this: { autoClear: boolean }) {
      seen.push(this.autoClear);
    }),
  };
  return { renderer, seen };
}

const view: OverlayView = { camera: new PerspectiveCamera(), width: 100, height: 100, worldPerPixel: 1 };

describe('overlay pass', () => {
  it('draws without clearing colour, so the scene behind stays visible', () => {
    const stack = new OverlayStack();
    stack.add({ object: new Object3D() });
    const { renderer, seen } = fakeRenderer();
    stack.render(renderer as never, view);
    expect(seen).toEqual([false]);
    expect(renderer.clearDepth).toHaveBeenCalledTimes(1);
  });

  it('restores autoClear after the overlay pass', () => {
    const stack = new OverlayStack();
    stack.add({ object: new Object3D() });
    const { renderer } = fakeRenderer();
    stack.render(renderer as never, view);
    expect(renderer.autoClear).toBe(true);
  });

  it('disposes each overlay when the stack is disposed', () => {
    const stack = new OverlayStack();
    const dispose = vi.fn();
    stack.add({ object: new Object3D(), dispose });
    stack.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(stack.size).toBe(0);
  });
});
