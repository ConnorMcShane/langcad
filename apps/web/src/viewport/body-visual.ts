import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  NearestFilter,
  Points,
  RGBAFormat,
  UnsignedByteType,
  Vector2,
} from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { tubeAlong } from '@cad/engine/bending';
import { buildEdgeSegments, type DisplayMesh, type EdgeSegments } from './display-mesh';
import { ResourceTracker } from './resource-tracker';
import type { ViewportPalette } from './viewport-palette';
import type { VisualResources } from './visual-resources';

/** How a topology item is shown. `selected` wins over `hover`. */
export type HighlightState = 'hover' | 'selected';

/** Highlights for one body, in topology indices. Built by highlight.ts from the store. */
export interface BodyHighlight {
  /** Applied to every face when the whole body is hovered or selected. */
  bodyState: HighlightState | null;
  faces: ReadonlyMap<number, HighlightState>;
  edges: ReadonlyMap<number, HighlightState>;
  vertices: ReadonlyMap<number, HighlightState>;
  /** Shows every vertex marker, for example while the vertex filter is on. */
  showAllVertices: boolean;
}

export const NO_HIGHLIGHT: BodyHighlight = {
  bodyState: null,
  faces: new Map(),
  edges: new Map(),
  vertices: new Map(),
  showAllVertices: false,
};

/** Face highlight codes, stored in the highlight texture. */
const FACE_CODE_HOVER = 1;
const FACE_CODE_SELECTED = 2;
/** Face marks (P3-07b): the face a sketch is on, a face that can take a sketch while choosing, and one that cannot. */
const FACE_CODE_FOCUS = 3;
const FACE_CODE_CHOICE = 4;
const FACE_CODE_REFUSED = 5;
const MARK_CODE: Readonly<Record<FaceMark, number>> = { focus: FACE_CODE_FOCUS, choice: FACE_CODE_CHOICE, refused: FACE_CODE_REFUSED };

/**
 * A mark on one face, drawn over its hover or selection state: 'focus' is the face a sketch is open on, 'choice' a face
 * that takes a sketch (hovered while choosing), 'refused' a face that does not (hovered while choosing).
 */
export type FaceMark = 'focus' | 'choice' | 'refused';
/** Opacity of the faces while a sketch on a face is open (see setQuiet). */
const QUIET_OPACITY = 0.4;

const SELECT_MIX = 0.6;

/**
 * One body in the scene: its shaded faces, edges, vertex markers, the
 * per-face highlight texture and the section stencil meshes. A body owns its
 * GPU resources through its own tracker, so removing it frees exactly its own
 * geometries and textures. Shared materials come from VisualResources.
 *
 * Face highlighting does not rebuild geometry. Each face's state is written to
 * a small texture indexed by a per-vertex face id, and the fragment shader looks
 * it up. Hover therefore costs a few kilobytes of upload, however large the body.
 */
export class BodyVisual {
  readonly bodyId: string;
  readonly root = new Group();
  readonly faceMesh: Mesh;
  readonly edgeLines: LineSegments2;
  readonly vertexPoints: Points;
  readonly stencilFront: Mesh;
  readonly stencilBack: Mesh;
  /** Segments of the edge polylines, kept for highlight overlays and picking. */
  readonly segments: EdgeSegments;

  private readonly tracker = new ResourceTracker();
  private readonly faceMaterial: MeshStandardMaterial;
  private readonly faceTexture: DataTexture;
  private readonly faceStateSize: Vector2;
  private readonly faceCodes: Uint8Array;
  private readonly hoverColor = new Color();
  private readonly selectColor = new Color();
  /** How much of the selection colour covers a selected face. */
  private readonly selectMix = { value: SELECT_MIX };
  private ownColour = false;
  private readonly choiceColor = new Color();
  private readonly focusColor = new Color();
  private readonly refusedColor = new Color(0xd14b4b);
  private faceMarks: ReadonlyMap<number, FaceMark> = new Map();
  /** The outline of the face a sketch is open on (its boundary), drawn in the select colour. */
  private focusOutline: LineSegments2 | null = null;
  private focusOutlineFace = -1;
  private lastHighlight: BodyHighlight = NO_HIGHLIGHT;
  private readonly mesh: DisplayMesh;
  private readonly res: VisualResources;
  private hoverOverlay: LineSegments2 | null = null;
  private selectOverlay: LineSegments2 | null = null;
  private hoverPoints: Points | null = null;
  private selectPoints: Points | null = null;
  private readonly ownGeometry: BufferGeometry;
  private bentGeometry: BufferGeometry | null = null;
  private appliedKey = '';
  private disposed = false;
  private tint: number | null = null;

  constructor(mesh: DisplayMesh, res: VisualResources, parent: Group) {
    this.bodyId = mesh.bodyId;
    this.mesh = mesh;
    this.res = res;
    this.segments = buildEdgeSegments(mesh);

    const faceCount = Math.max(1, mesh.faces.length);
    const width = Math.min(faceCount, 2048);
    const height = Math.ceil(faceCount / width);
    this.faceStateSize = new Vector2(width, height);
    this.faceCodes = new Uint8Array(width * height * 4);
    this.faceTexture = this.tracker.track(new DataTexture(this.faceCodes, width, height, RGBAFormat, UnsignedByteType));
    this.faceTexture.magFilter = NearestFilter;
    this.faceTexture.minFilter = NearestFilter;
    this.faceTexture.generateMipmaps = false;
    this.faceTexture.needsUpdate = true;

    const positions = this.tracker.track(new BufferGeometry());
    positions.setAttribute('position', new BufferAttribute(mesh.positions, 3));
    positions.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
    positions.setAttribute('aFaceId', new Float32BufferAttribute(faceIdPerVertex(mesh), 1));
    positions.setIndex(new BufferAttribute(mesh.indices, 1));
    positions.computeBoundingSphere();

    this.faceMaterial = this.tracker.track(this.buildFaceMaterial(res.palette));
    this.ownGeometry = positions;
    this.faceMesh = new Mesh(positions, this.faceMaterial);
    this.faceMesh.name = `body:${mesh.bodyId}:faces`;
    this.faceMesh.renderOrder = 2;

    this.edgeLines = new LineSegments2(this.buildEdgeGeometry(this.segments.positions), res.edgeMaterial);
    this.edgeLines.name = `body:${mesh.bodyId}:edges`;
    this.edgeLines.renderOrder = 3;
    this.tracker.track(this.edgeLines.geometry);

    const vertexGeometry = this.tracker.track(new BufferGeometry());
    vertexGeometry.setAttribute('position', new BufferAttribute(mesh.vertices, 3));
    this.vertexPoints = new Points(vertexGeometry, res.pointMaterial);
    this.vertexPoints.name = `body:${mesh.bodyId}:vertices`;
    this.vertexPoints.renderOrder = 4;
    this.vertexPoints.visible = false;

    this.stencilBack = new Mesh(positions, res.stencilBack);
    this.stencilFront = new Mesh(positions, res.stencilFront);
    this.stencilBack.renderOrder = 1;
    this.stencilFront.renderOrder = 1;
    this.stencilBack.visible = false;
    this.stencilFront.visible = false;
    this.stencilBack.name = `body:${mesh.bodyId}:stencil-back`;
    this.stencilFront.name = `body:${mesh.bodyId}:stencil-front`;

    this.root.name = `body:${mesh.bodyId}`;
    this.root.add(this.faceMesh, this.edgeLines, this.vertexPoints, this.stencilBack, this.stencilFront);
    parent.add(this.root);
  }

  /** Draws a cable along other places than the model has it, or as it is for null. Its lines and marks belong to the shape it has. */
  setBend(bend: { readonly way: Parameters<typeof tubeAlong>[0]; readonly across: number } | null): void {
    if (this.disposed) return;
    this.bentGeometry?.dispose();
    this.bentGeometry = null;
    if (bend) {
      const tube = tubeAlong(bend.way, bend.across);
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(tube.positions, 3));
      g.setAttribute('normal', new BufferAttribute(tube.normals, 3));
      g.setAttribute('aFaceId', new BufferAttribute(new Float32Array(tube.positions.length / 3), 1));
      g.setIndex(new BufferAttribute(tube.indices, 1));
      this.bentGeometry = g;
    }
    for (const m of [this.faceMesh, this.stencilBack, this.stencilFront]) m.geometry = this.bentGeometry ?? this.ownGeometry;
    this.edgeLines.visible = !bend;
  }

  /** The colour of its own that a part of an assembly has. Null: the colour of the theme, as a single part. */
  setTint(tint: number | null, own = false): void {
    this.tint = tint;
    this.ownColour = own;
    this.mixSelection();
    this.faceMaterial.color.setHex(tint ?? this.res.palette.body);
  }

  /** A selected part with a colour of its own keeps it, so the colour can be seen while it is chosen: its edges show the selection. */
  private mixSelection(): void {
    this.selectMix.value = this.ownColour && this.lastHighlight.bodyState === 'selected' ? 0.12 : SELECT_MIX;
  }

  /** Applies a theme's colours to this body's own material. The shared materials are updated by VisualResources. */
  setPalette(palette: ViewportPalette): void {
    this.faceMaterial.color.setHex(this.tint ?? palette.body);
    this.hoverColor.setHex(palette.hover);
    this.selectColor.setHex(palette.highlight);
    this.choiceColor.setHex(palette.highlight);
    this.focusColor.setHex(palette.highlight);
  }

  /** Applies clipping planes to this body's materials. An empty list turns clipping off. */
  setClipping(planes: import('three').Plane[]): void {
    this.faceMaterial.clippingPlanes = planes;
    this.faceMaterial.needsUpdate = true;
  }

  /** Faint faces while a sketch is open on a face: the outline (edges) stays as it is. */
  setQuiet(quiet: boolean): void {
    if (this.faceMaterial.opacity === (quiet ? QUIET_OPACITY : 1)) return;
    this.faceMaterial.transparent = quiet;
    this.faceMaterial.opacity = quiet ? QUIET_OPACITY : 1;
    this.faceMaterial.depthWrite = !quiet;
    this.faceMaterial.needsUpdate = true;
  }

  /** Shows the stencil passes, which only matter while a section is active. */
  setSectionActive(active: boolean): void {
    this.stencilBack.visible = active;
    this.stencilFront.visible = active;
  }

  /** Sets the marks on faces (see FaceMark). Replaces the previous marks; an empty map clears them. */
  setFaceMarks(marks: ReadonlyMap<number, FaceMark>): void {
    if (this.disposed) return;
    if (sameMarks(marks, this.faceMarks)) return;
    this.faceMarks = marks;
    this.writeFaceCodes(this.lastHighlight);
    let focus = -1;
    for (const [f, m] of marks) if (m === 'focus') focus = f;
    if (focus !== this.focusOutlineFace) this.setFocusOutline(focus);
  }

  /** Draws the boundary of one face (the edges used by one of its triangles only), or removes the outline for -1. */
  private setFocusOutline(face: number): void {
    this.focusOutlineFace = face;
    if (this.focusOutline) {
      this.root.remove(this.focusOutline);
      this.focusOutline.geometry.dispose();
      this.focusOutline = null;
    }
    const f = face >= 0 ? this.mesh.faces[face] : undefined;
    if (!f) return;
    const once = new Map<string, [number, number]>();
    const seen = new Set<string>();
    const idx = this.mesh.indices;
    for (let t = f.firstTriangle; t < f.firstTriangle + f.triangleCount; t++) {
      for (let k = 0; k < 3; k++) {
        const a = idx[t * 3 + k]!;
        const b = idx[t * 3 + ((k + 1) % 3)]!;
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        if (seen.has(key)) {
          once.delete(key);
        } else {
          seen.add(key);
          once.set(key, [a, b]);
        }
      }
    }
    const positions: number[] = [];
    const p = this.mesh.positions;
    for (const [a, b] of once.values()) {
      positions.push(p[a * 3]!, p[a * 3 + 1]!, p[a * 3 + 2]!, p[b * 3]!, p[b * 3 + 1]!, p[b * 3 + 2]!);
    }
    if (positions.length === 0) return;
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(new Float32Array(positions));
    const line = new LineSegments2(geometry, this.res.edgeSelectMaterial);
    line.renderOrder = 6;
    line.name = `body:${this.mesh.bodyId}:focus-outline`;
    this.root.add(line);
    this.focusOutline = line;
  }

  /**
   * Updates highlights. Unchanged highlights are skipped, so a pointer that
   * moves within one face costs nothing. Only the layers that changed are rebuilt.
   */
  applyHighlight(h: BodyHighlight): void {
    if (this.disposed) return;
    const key = highlightKey(h);
    this.lastHighlight = h;
    this.mixSelection();
    if (key === this.appliedKey) return;
    this.appliedKey = key;

    this.writeFaceCodes(h);
    const edgeStates = effectiveStates(h.edges, h.bodyState, this.mesh.edges.length);
    this.hoverOverlay = this.replaceEdgeOverlay(this.hoverOverlay, edgeStates, 'hover');
    this.selectOverlay = this.replaceEdgeOverlay(this.selectOverlay, edgeStates, 'selected');
    this.hoverPoints = this.replacePointOverlay(this.hoverPoints, h.vertices, edgeStates, 'hover');
    this.selectPoints = this.replacePointOverlay(this.selectPoints, h.vertices, edgeStates, 'selected');
    this.vertexPoints.visible = h.showAllVertices || h.bodyState !== null;
  }

  /** Frees every GPU resource this body owns and detaches it from the scene. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.root.removeFromParent();
    // Overlay geometries are created per highlight change and are not in the tracker, so release them here.
    for (const overlay of [this.hoverOverlay, this.selectOverlay, this.hoverPoints, this.selectPoints]) {
      overlay?.geometry.dispose();
    }
    this.hoverOverlay = this.selectOverlay = null;
    this.hoverPoints = this.selectPoints = null;
    this.focusOutline?.geometry.dispose();
    this.focusOutline = null;
    this.bentGeometry?.dispose();
    this.tracker.disposeAll();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Number of GPU objects this body owns, for the resource-growth test. */
  get ownedResourceCount(): number {
    return this.tracker.size;
  }

  private buildFaceMaterial(palette: ViewportPalette): MeshStandardMaterial {
    this.hoverColor.setHex(palette.hover);
    this.selectColor.setHex(palette.highlight);
    this.choiceColor.setHex(palette.highlight);
    this.focusColor.setHex(palette.highlight);
    const material = new MeshStandardMaterial({
      color: palette.body,
      roughness: 0.58,
      metalness: 0.02,
      // Faces are pushed back in depth, so edges and vertex markers that lie on them win ties.
      // That keeps lines whole (no z-fighting) and stops markers from being half buried.
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 6,
    });
    // Every body shares one program, so the cache key is fixed.
    material.customProgramCacheKey = () => 'cad-face-highlight';
    const uniforms = {
      uFaceStates: { value: this.faceTexture },
      uFaceStateSize: { value: this.faceStateSize },
      uHoverColor: { value: this.hoverColor },
      uSelectColor: { value: this.selectColor },
      uSelectMix: this.selectMix,
      uChoiceColor: { value: this.choiceColor },
      uFocusColor: { value: this.focusColor },
      uRefusedColor: { value: this.refusedColor },
    };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aFaceId;\nvarying float vFaceId;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFaceId = aFaceId;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vFaceId;
          uniform sampler2D uFaceStates;
          uniform vec2 uFaceStateSize;
          uniform vec3 uHoverColor;
          uniform vec3 uSelectColor;
uniform float uSelectMix;
          uniform vec3 uChoiceColor;
          uniform vec3 uFocusColor;
          uniform vec3 uRefusedColor;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            float fid = floor(vFaceId + 0.5);
            float fx = mod(fid, uFaceStateSize.x);
            float fy = floor(fid / uFaceStateSize.x);
            vec2 uv = (vec2(fx, fy) + 0.5) / uFaceStateSize;
            float code = floor(texture2D(uFaceStates, uv).r * 255.0 + 0.5);
            if (code > 4.5) diffuseColor.rgb = mix(diffuseColor.rgb, uRefusedColor, 0.6);
            else if (code > 3.5) diffuseColor.rgb = mix(diffuseColor.rgb, uChoiceColor, 0.6);
            else if (code > 2.5) diffuseColor.rgb = mix(diffuseColor.rgb, uFocusColor, 0.3);
            else if (code > 1.5) diffuseColor.rgb = mix(diffuseColor.rgb, uSelectColor, uSelectMix);
            else if (code > 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, uHoverColor, 0.4);
          }`,
        );
    };
    return material;
  }

  private buildEdgeGeometry(positions: Float32Array): LineSegmentsGeometry {
    const geometry = this.tracker.track(new LineSegmentsGeometry());
    geometry.setPositions(positions);
    return geometry;
  }

  /** Writes face codes into the texture. Whole-body state is applied first, so per-face state overrides it. */
  private writeFaceCodes(h: BodyHighlight): void {
    const faceCount = this.mesh.faces.length;
    this.faceCodes.fill(0);
    const code = (state: 'hover' | 'selected' | null) =>
      state === 'selected' ? FACE_CODE_SELECTED : state === 'hover' ? FACE_CODE_HOVER : 0;
    const bodyCode = code(h.bodyState);
    if (bodyCode) {
      for (let f = 0; f < faceCount; f++) this.faceCodes[f * 4] = bodyCode;
    }
    for (const [f, state] of h.faces) {
      if (f < faceCount) this.faceCodes[f * 4] = code(state);
    }
    for (const [f, mark] of this.faceMarks) {
      if (f < faceCount) this.faceCodes[f * 4] = MARK_CODE[mark];
    }
    this.faceTexture.needsUpdate = true;
  }

  /**
   * Rebuilds the edge overlay for one state. Body-level state covers every edge
   * that has no explicit state. Selected always wins over hover.
   */
  private replaceEdgeOverlay(
    current: LineSegments2 | null,
    states: ReadonlyMap<number, HighlightState>,
    state: HighlightState,
  ): LineSegments2 | null {
    if (current) {
      this.root.remove(current);
      current.geometry.dispose();
    }
    const edges: number[] = [];
    for (const [e, s] of states) if (s === state) edges.push(e);
    const positions = this.edgeSegmentPositions(edges);
    if (positions.length === 0) return null;
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions);
    const material = state === 'hover' ? this.res.edgeHoverMaterial : this.res.edgeSelectMaterial;
    const line = new LineSegments2(geometry, material);
    line.renderOrder = 5;
    line.name = `body:${this.bodyId}:edge-${state}`;
    this.root.add(line);
    return line;
  }

  /**
   * Rebuilds the vertex overlay for one state. It shows explicitly highlighted
   * vertices and the end points of highlighted edges, which are relevant too.
   * Whole-body state does not add per-vertex overlays; the body's base markers show instead.
   */
  private replacePointOverlay(
    current: Points | null,
    vertices: ReadonlyMap<number, HighlightState>,
    edgeStates: ReadonlyMap<number, HighlightState>,
    state: HighlightState,
  ): Points | null {
    if (current) {
      this.root.remove(current);
      current.geometry.dispose();
    }
    const positions: number[] = [];
    const push = (pt: number) => {
      positions.push(this.mesh.edgePoints[pt * 3]!, this.mesh.edgePoints[pt * 3 + 1]!, this.mesh.edgePoints[pt * 3 + 2]!);
    };
    for (const [v, s] of vertices) {
      if (s !== state) continue;
      positions.push(this.mesh.vertices[v * 3]!, this.mesh.vertices[v * 3 + 1]!, this.mesh.vertices[v * 3 + 2]!);
    }
    for (const [e, s] of edgeStates) {
      if (s !== state) continue;
      const edge = this.mesh.edges[e];
      if (!edge || edge.pointCount < 2) continue;
      push(edge.firstPoint);
      push(edge.firstPoint + edge.pointCount - 1);
    }
    if (positions.length === 0) return null;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    const material = state === 'hover' ? this.res.pointHoverMaterial : this.res.pointSelectMaterial;
    const points = new Points(geometry, material);
    points.renderOrder = 6;
    points.name = `body:${this.bodyId}:vertex-${state}`;
    this.root.add(points);
    return points;
  }

  /** Copies the segments of the given edges, in one buffer. */
  private edgeSegmentPositions(edges: readonly number[]): Float32Array {
    let total = 0;
    for (const e of edges) total += this.segments.edgeSegmentCount[e] ?? 0;
    const out = new Float32Array(total * 6);
    let o = 0;
    for (const e of edges) {
      const first = this.segments.edgeFirstSegment[e] ?? 0;
      const count = this.segments.edgeSegmentCount[e] ?? 0;
      out.set(this.segments.positions.subarray(first * 6, (first + count) * 6), o);
      o += count * 6;
    }
    return out;
  }
}

/** Per-vertex face id, so the shader can look a face's highlight up. A vertex belongs to one face (validated). */
function faceIdPerVertex(mesh: DisplayMesh): Float32Array {
  const vertexCount = mesh.positions.length / 3;
  const ids = new Float32Array(vertexCount);
  for (let f = 0; f < mesh.faces.length; f++) {
    const face = mesh.faces[f]!;
    const end = face.firstTriangle + face.triangleCount;
    for (let t = face.firstTriangle; t < end; t++) {
      ids[mesh.indices[t * 3]!] = f;
      ids[mesh.indices[t * 3 + 1]!] = f;
      ids[mesh.indices[t * 3 + 2]!] = f;
    }
  }
  return ids;
}

/**
 * Per-item state with the body-level state applied to every item that has no
 * explicit state. Selected wins over hover, whichever layer it came from.
 */
function effectiveStates(
  explicit: ReadonlyMap<number, HighlightState>,
  bodyState: HighlightState | null,
  count: number,
): Map<number, HighlightState> {
  const out = new Map<number, HighlightState>();
  if (bodyState) for (let i = 0; i < count; i++) out.set(i, bodyState);
  for (const [k, v] of explicit) {
    if (out.get(k) !== 'selected') out.set(k, v);
  }
  return out;
}

function sameMarks(a: ReadonlyMap<number, FaceMark>, b: ReadonlyMap<number, FaceMark>): boolean {
  if (a.size !== b.size) return false;
  for (const [f, m] of a) if (b.get(f) !== m) return false;
  return true;
}

function highlightKey(h: BodyHighlight): string {
  const parts: string[] = [h.bodyState ?? '-', h.showAllVertices ? 'v' : '-'];
  for (const [f, s] of h.faces) parts.push(`f${f}${s[0]}`);
  parts.push('|');
  for (const [e, s] of h.edges) parts.push(`e${e}${s[0]}`);
  parts.push('|');
  for (const [v, s] of h.vertices) parts.push(`v${v}${s[0]}`);
  return parts.join(',');
}
