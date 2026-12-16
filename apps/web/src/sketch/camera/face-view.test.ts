import { describe, expect, it } from 'vitest';
import { eyeDirection, FOV_RAD } from '../../viewport/camera-math';
import { faceFrameExtent, faceViewState, FACE_VIEW_FILL } from './sketch-camera';
import type { SketchPlaneFrame } from '../plane/frame';

const top: SketchPlaneFrame = { id: 'face:k', label: 'Face', origin: [0, 0, 10], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] };

function rectangle(w: number, h: number, z: number): [number, number, number][] {
  return [
    [-w / 2, -h / 2, z],
    [w / 2, -h / 2, z],
    [w / 2, h / 2, z],
    [-w / 2, h / 2, z],
  ];
}

describe('faceFrameExtent', () => {
  it('centres on the face and takes the larger half side in the frame', () => {
    const { centre, radius } = faceFrameExtent(top, rectangle(60, 40, 10));
    expect(centre).toEqual([0, 0, 10]);
    expect(radius).toBeCloseTo(30, 9);
  });

  it('reads the frame, not the world axes, for a face on the side', () => {
    const right: SketchPlaneFrame = { id: 'face:r', label: 'Face', origin: [30, 0, 0], x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] };
    const pts: [number, number, number][] = [
      [30, -20, 0],
      [30, 20, 0],
      [30, 20, 10],
      [30, -20, 10],
    ];
    const { centre, radius } = faceFrameExtent(right, pts);
    expect(centre).toEqual([30, 0, 5]);
    expect(radius).toBeCloseTo(20, 9);
  });

  it('is empty for no points', () => {
    expect(faceFrameExtent(top, []).radius).toBe(0);
  });
});

describe('faceViewState', () => {
  it('looks from outside the face, at its centre', () => {
    const s = faceViewState(top, [0, 0, 10], 30, 1.6);
    expect(s.target).toEqual([0, 0, 10]);
    // The eye sits on the outward normal's side, looking straight at the face.
    // The orbit clamps the pole by POLAR_EPSILON (1e-3), so a straight-down view is within 2e-3.
    const eye = eyeDirection(s.azimuth, s.polar);
    expect(Math.abs(eye[0])).toBeLessThan(2e-3);
    expect(Math.abs(eye[1])).toBeLessThan(2e-3);
    expect(eye[2]).toBeGreaterThan(0.999998);
  });

  it('looks at a side face from its outward side', () => {
    const right: SketchPlaneFrame = { id: 'face:r', label: 'Face', origin: [30, 0, 0], x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] };
    const s = faceViewState(right, [30, 0, 5], 20, 1.6);
    const eye = eyeDirection(s.azimuth, s.polar);
    expect(eye[0]).toBeCloseTo(1, 6);
    expect(Math.abs(eye[1])).toBeLessThan(1e-6);
  });

  it('puts the face at about FACE_VIEW_FILL of the view height, when the height is the limit', () => {
    const aspect = 1.6;
    const s = faceViewState(top, [0, 0, 10], 30, aspect);
    const fill = 30 / (s.distance * Math.sin(FOV_RAD / 2));
    expect(fill).toBeCloseTo(FACE_VIEW_FILL, 2);
  });

  it('keeps the face within the view on a narrow window', () => {
    const aspect = 0.5;
    const s = faceViewState(top, [0, 0, 10], 30, aspect);
    const halfH = Math.atan(Math.tan(FOV_RAD / 2) * aspect);
    const fill = 30 / (s.distance * Math.sin(Math.min(FOV_RAD / 2, halfH)));
    expect(fill).toBeCloseTo(FACE_VIEW_FILL, 2);
  });
});
