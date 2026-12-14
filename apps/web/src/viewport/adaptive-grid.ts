import {
  DoubleSide,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector4,
  type Scene,
} from 'three';
import type { ResourceTracker } from './resource-tracker';
import type { ViewportPalette } from './viewport-palette';

/** Pixels between adjacent grid lines that the grid aims for before stepping to the next decade. */
const TARGET_LINE_SPACING_PX = 22;
/** Extent of the ground plane that carries the grid, in model units. */
const GRID_EXTENT = 40000;

const VERT = /* glsl */ `
  varying vec2 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xy;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

// Two decades are drawn at once. The fine level fades out as the view zooms
// out, while the next decade takes over as the major grid. This avoids popping.
const FRAG = /* glsl */ `
  uniform float uSpacing;
  uniform float uBlend;
  uniform vec2 uCenter;
  uniform float uFadeRadius;
  uniform vec4 uMinor;
  uniform vec4 uMajor;
  varying vec2 vWorld;

  float gridLine(vec2 p, float s) {
    vec2 g = p / s;
    vec2 w = fwidth(g) + 1e-7;
    vec2 d = abs(fract(g - 0.5) - 0.5) / w;
    return 1.0 - clamp(min(d.x, d.y), 0.0, 1.0);
  }

  void main() {
    float fine = gridLine(vWorld, uSpacing) * (1.0 - uBlend);
    float major = gridLine(vWorld, uSpacing * 10.0);
    float fade = 1.0 - smoothstep(uFadeRadius * 0.5, uFadeRadius, length(vWorld - uCenter));
    float fineA = fine * uMinor.a;
    float majorA = major * uMajor.a;
    vec3 col = majorA >= fineA ? uMajor.rgb : uMinor.rgb;
    float a = max(fineA, majorA) * fade;
    if (a <= 0.001) discard;
    gl_FragColor = vec4(col, a);
  }
`;

export interface GridFrame {
  /** World units covered by one pixel at the target. */
  worldPerPixel: number;
  target: readonly [number, number, number];
  /** Distance from the camera to the target; sets how far the grid fades. */
  distance: number;
}

/**
 * Ground grid on z = 0 with decade spacing chosen from the zoom level. It is a
 * single shader plane, so zooming costs no geometry rebuilds.
 */
export class AdaptiveGrid {
  readonly mesh: Mesh;
  private readonly material: ShaderMaterial;
  private readonly uSpacing = { value: 1 };
  private readonly uBlend = { value: 0 };
  private readonly uCenter = { value: new Vector2() };
  private readonly uFadeRadius = { value: 100 };
  private readonly uMinor = { value: new Vector4() };
  private readonly uMajor = { value: new Vector4() };
  private lastSpacing = 0;

  constructor(
    scene: Scene,
    tracker: ResourceTracker,
    palette: ViewportPalette,
  ) {
    const geometry = tracker.track(new PlaneGeometry(GRID_EXTENT, GRID_EXTENT, 1, 1));
    this.material = tracker.track(
      new ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: {
          uSpacing: this.uSpacing,
          uBlend: this.uBlend,
          uCenter: this.uCenter,
          uFadeRadius: this.uFadeRadius,
          uMinor: this.uMinor,
          uMajor: this.uMajor,
        },
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      }),
    );
    this.mesh = new Mesh(geometry, this.material);
    this.mesh.name = 'adaptive-grid';
    this.mesh.renderOrder = -10;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.setPalette(palette);
  }

  setPalette(palette: ViewportPalette): void {
    this.uMinor.value.set(...palette.gridMinor);
    this.uMajor.value.set(...palette.gridMajor);
  }

  /** Updates decade spacing and fade. Returns the fine spacing when it changed, otherwise null. */
  update(frame: GridFrame): number | null {
    const raw = Math.log10(Math.max(1e-9, frame.worldPerPixel * TARGET_LINE_SPACING_PX));
    const base = Math.floor(raw);
    const blend = raw - base;
    const spacing = Math.pow(10, base);
    this.uSpacing.value = spacing;
    this.uBlend.value = blend;
    this.uCenter.value.set(frame.target[0], frame.target[1]);
    this.uFadeRadius.value = Math.max(frame.distance * 3, spacing * 40);
    this.mesh.position.set(frame.target[0], frame.target[1], 0);
    if (spacing !== this.lastSpacing) {
      this.lastSpacing = spacing;
      return spacing;
    }
    return null;
  }

  /** Exposed for tests and debugging. */
  get spacing(): number {
    return this.uSpacing.value;
  }

  get blend(): number {
    return this.uBlend.value;
  }
}
