import { describe, expect, it } from 'vitest';
import { CameraRig, VIEW_TRANSITION_MS } from './camera-rig';
import { stateForView, type OrbitState } from './camera-math';

const start: OrbitState = stateForView('front', [0, 0, 0], 300);
const end: OrbitState = stateForView('right', [0, 0, 0], 300);

describe('CameraRig', () => {
  it('starts at the state it was given and is idle', () => {
    const rig = new CameraRig(start);
    expect(rig.state).toEqual(start);
    expect(rig.animating).toBe(false);
    expect(rig.step(1000)).toBe(false);
  });

  it('eases to the target state over the transition time', () => {
    const rig = new CameraRig(start);
    rig.animateTo(end, 0);
    expect(rig.animating).toBe(true);

    expect(rig.step(VIEW_TRANSITION_MS / 2)).toBe(true);
    expect(rig.animating).toBe(true);
    const mid = rig.state;
    expect(mid.azimuth).toBeGreaterThan(start.azimuth - 1e-9);
    expect(mid.azimuth).toBeLessThan(end.azimuth + 1e-9);

    rig.step(VIEW_TRANSITION_MS + 1);
    expect(rig.animating).toBe(false);
    expect(rig.state).toEqual(end);
  });

  it('finish() completes a running turn at once, at its target, and says so; idle, it changes nothing', () => {
    const rig = new CameraRig(start);
    expect(rig.finish()).toBe(false);
    rig.animateTo(end, 0);
    rig.step(VIEW_TRANSITION_MS / 3);
    expect(rig.finish()).toBe(true);
    expect(rig.animating).toBe(false);
    expect(rig.state).toEqual(end);
    expect(rig.finish()).toBe(false);
  });

  it('a fit during a turn finishes the turn', () => {
    const rig = new CameraRig(start);
    rig.animateTo(end, 0);
    rig.step(VIEW_TRANSITION_MS / 3);
    rig.frame([1, 2, 3], 50, VIEW_TRANSITION_MS / 3);
    rig.step(VIEW_TRANSITION_MS * 3);
    expect(rig.state).toEqual({ ...end, target: [1, 2, 3], distance: 50 });
  });

  it('takes the shortest azimuth path through the seam', () => {
    const from = { ...start, azimuth: 3 };
    const to = { ...start, azimuth: -3 };
    const rig = new CameraRig(from);
    rig.animateTo(to, 0);
    rig.step(VIEW_TRANSITION_MS / 2);
    // Halfway along the short arc, through PI, so the azimuth stays near 3.14.
    expect(Math.abs(Math.abs(rig.state.azimuth) - Math.PI)).toBeLessThan(0.05);
  });

  it('user orbit, pan or zoom cancels an animation', () => {
    const rig = new CameraRig(start);
    rig.animateTo(end, 0);
    rig.orbit(10, 0, 800);
    expect(rig.animating).toBe(false);
    expect(rig.step(9999)).toBe(false);
  });

  it('set() jumps immediately and cancels any transition', () => {
    const rig = new CameraRig(start);
    rig.animateTo(end, 0);
    rig.set(start);
    expect(rig.animating).toBe(false);
    expect(rig.state).toEqual(start);
  });

  it('frame() moves the target and distance but keeps the orientation', () => {
    const rig = new CameraRig(start);
    rig.frame([10, 0, 0], 500, 0);
    rig.step(VIEW_TRANSITION_MS + 1);
    expect(rig.state.target).toEqual([10, 0, 0]);
    expect(rig.state.distance).toBe(500);
    expect(rig.state.azimuth).toBeCloseTo(start.azimuth, 9);
    expect(rig.state.polar).toBeCloseTo(start.polar, 9);
  });

  it('zoomAbout() reports a state with the new distance', () => {
    const rig = new CameraRig(start);
    rig.zoomAbout(2, [0, 0, 0]);
    expect(rig.state.distance).toBe(600);
  });

  it('destination is the target of a running transition, else the current state', () => {
    const rig = new CameraRig(start);
    expect(rig.destination.target).toEqual(start.target);
    const to: OrbitState = { ...start, target: [5, 0, 0] };
    rig.animateTo(to, 0);
    expect(rig.animating).toBe(true);
    expect(rig.destination.target).toEqual([5, 0, 0]);
    rig.step(VIEW_TRANSITION_MS * 2);
    expect(rig.destination.target).toEqual([5, 0, 0]);
    expect(rig.animating).toBe(false);
  });
});
