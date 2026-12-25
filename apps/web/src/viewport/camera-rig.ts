import {
  easeInOutCubic,
  interpolateOrbit,
  orbitBy,
  panBy,
  zoomAbout,
  type OrbitState,
  type Vec3,
} from './camera-math';

interface Transition {
  from: OrbitState;
  to: OrbitState;
  startMs: number;
  durationMs: number;
}

export const VIEW_TRANSITION_MS = 360;

/**
 * Owns the orbit state of the viewport camera and its animated transitions.
 * Plain TypeScript, so it can be tested without a browser or WebGL.
 */
export class CameraRig {
  private current: OrbitState;
  private transition: Transition | null = null;

  constructor(initial: OrbitState) {
    this.current = initial;
  }

  get state(): OrbitState {
    return this.current;
  }

  get animating(): boolean {
    return this.transition !== null;
  }

  /** Where the camera is or is heading: the target of a running transition, else the current state. */
  get destination(): OrbitState {
    return this.transition ? this.transition.to : this.current;
  }

  /** Jumps to a state immediately and cancels any transition. */
  set(state: OrbitState): void {
    this.transition = null;
    this.current = state;
  }

  /** Completes a running transition at once, at its target. Returns true when there was one to complete. */
  finish(): boolean {
    const tr = this.transition;
    if (!tr) return false;
    this.current = tr.to;
    this.transition = null;
    return true;
  }

  /** Starts an eased transition to `to`. A new transition replaces any running one. */
  animateTo(to: OrbitState, nowMs: number, durationMs = VIEW_TRANSITION_MS): void {
    this.transition = { from: this.current, to, startMs: nowMs, durationMs: Math.max(1, durationMs) };
  }

  /**
   * Advances an active transition to `nowMs`. Returns true when the state changed.
   */
  step(nowMs: number): boolean {
    const tr = this.transition;
    if (!tr) return false;
    const t = (nowMs - tr.startMs) / tr.durationMs;
    if (t >= 1) {
      this.current = tr.to;
      this.transition = null;
      return true;
    }
    this.current = interpolateOrbit(tr.from, tr.to, easeInOutCubic(Math.max(0, t)));
    return true;
  }

  orbit(dxPx: number, dyPx: number, viewportHeightPx: number): void {
    this.transition = null;
    this.current = orbitBy(this.current, dxPx, dyPx, viewportHeightPx);
  }

  pan(dxPx: number, dyPx: number, viewportHeightPx: number): void {
    this.transition = null;
    this.current = panBy(this.current, dxPx, dyPx, viewportHeightPx);
  }

  zoomAbout(factor: number, anchor: Vec3): void {
    this.transition = null;
    this.current = zoomAbout(this.current, factor, anchor);
  }

  /** Sets a new target and distance (used by fit). It keeps the orientation the camera has or is turning to: a turn is not left halfway. */
  frame(target: Vec3, distance: number, nowMs: number): void {
    const to: OrbitState = { ...this.destination, target, distance };
    this.animateTo(to, nowMs);
  }
}
