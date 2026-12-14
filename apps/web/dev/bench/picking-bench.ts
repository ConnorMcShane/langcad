import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  PerspectiveCamera,
  Raycaster,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
  UnsignedByteType,
} from 'three';
import { buildPickIndexData, attachPickIndex, raycastTriangles } from '../../src/viewport/picking/bvh-index';
import { faceOfTriangle } from '../../src/viewport/range-lookup';
import type { DisplayMesh } from '../../src/viewport/display-mesh';
import { LARGE_SPHERE, MEDIUM_SPHERE, uvSphere, type UvSphereOptions } from '../fixtures/uv-sphere';

/**
 * Picking benchmark: BVH raycast against a GPU id buffer, on the same generated
 * spheres. It runs in a browser, because the id buffer needs WebGL. Each method
 * answers "which face is under this pixel?" for the same random pixels. Results
 * are returned as plain numbers, so the report can quote them.
 */

export interface BenchCase {
  name: string;
  triangles: number;
  vertices: number;
  faces: number;
  generateMs: number;
  bvh: { buildMs: number; memoryBytes: number; queryMedianUs: number; queryP95Us: number; queryMeanUs: number };
  idBuffer: { setupMs: number; memoryBytes: number; queryMedianUs: number; queryP95Us: number; queryMeanUs: number };
  samples: number;
  /** Pixels where both methods report the same face (or both miss). */
  agreement: number;
  hits: number;
}

export interface BenchResult {
  cases: BenchCase[];
  canvas: { width: number; height: number };
  userAgent: string;
  renderer: string;
}

const W = 900;
const H = 700;
const SAMPLES = 300;

export async function runPickingBenchmark(specs: UvSphereOptions[] = [MEDIUM_SPHERE, LARGE_SPHERE]): Promise<BenchResult> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const renderer = new WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : 'unknown';

  const cases: BenchCase[] = [];
  for (const spec of specs) {
    cases.push(benchCase(renderer, spec));
  }
  renderer.dispose();
  return {
    cases,
    canvas: { width: W, height: H },
    userAgent: navigator.userAgent,
    renderer: rendererName,
  };
}

function benchCase(renderer: WebGLRenderer, spec: UvSphereOptions): BenchCase {
  const tGen = performance.now();
  const mesh: DisplayMesh = uvSphere(spec);
  const generateMs = performance.now() - tGen;
  const triangles = mesh.indices.length / 3;

  // Camera: frame the sphere centred at (0, 0, R).
  const cam = new PerspectiveCamera(35, W / H, 0.1, 10000);
  const R = spec.radius;
  cam.position.set(0, -R * 2.6, R + R * 0.9);
  cam.up.set(0, 0, 1);
  cam.lookAt(0, 0, R);
  cam.updateMatrixWorld();

  // BVH method. Build time is measured where it runs here (main thread, in the bench only).
  const bvhData = buildPickIndexData(mesh.positions, mesh.indices);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  const bvh = attachPickIndex(geometry, bvhData);
  const bvhMemory =
    bvhData.roots.reduce((n, r) => n + r.byteLength, 0) + bvhData.indirectBuffer.byteLength;

  // Id-buffer method: each vertex carries its face id, and a full pass renders the ids into a 1-pixel read.
  const tSetup = performance.now();
  const faceIds = new Float32Array(mesh.positions.length / 3);
  for (let f = 0; f < mesh.faces.length; f++) {
    const face = mesh.faces[f]!;
    for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
      faceIds[mesh.indices[t * 3]!] = f;
      faceIds[mesh.indices[t * 3 + 1]!] = f;
      faceIds[mesh.indices[t * 3 + 2]!] = f;
    }
  }
  const idGeometry = new BufferGeometry();
  idGeometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
  idGeometry.setAttribute('aFaceId', new BufferAttribute(faceIds, 1));
  idGeometry.setIndex(new BufferAttribute(mesh.indices, 1));
  const idMaterial = new ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute float aFaceId;
      varying float vId;
      void main() {
        vId = aFaceId;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying float vId;
      void main() {
        float id = floor(vId + 0.5) + 1.0;
        float r = mod(id, 256.0);
        float g = mod(floor(id / 256.0), 256.0);
        float b = floor(id / 65536.0);
        gl_FragColor = vec4(r / 255.0, g / 255.0, b / 255.0, 1.0);
      }`,
  });
  const idScene = new Scene();
  idScene.add(new Mesh(idGeometry, idMaterial));
  const target = new WebGLRenderTarget(W, H, { type: UnsignedByteType, depthBuffer: true });
  const pixel = new Uint8Array(4);
  const setupMs = performance.now() - tSetup;
  const idMemory = W * H * 4 + W * H * 4 + faceIds.byteLength;

  // Same random pixels for both methods.
  const rand = mulberry32(12345);
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const bvhTimes: number[] = [];
  const idTimes: number[] = [];
  let agree = 0;
  let hits = 0;
  for (let s = 0; s < SAMPLES; s++) {
    const x = Math.floor(W * (0.2 + 0.6 * rand()));
    const y = Math.floor(H * (0.2 + 0.6 * rand()));

    ndc.set((x / W) * 2 - 1, -(y / H) * 2 + 1);
    raycaster.setFromCamera(ndc, cam);
    const o: [number, number, number] = [raycaster.ray.origin.x, raycaster.ray.origin.y, raycaster.ray.origin.z];
    const d: [number, number, number] = [raycaster.ray.direction.x, raycaster.ray.direction.y, raycaster.ray.direction.z];

    const t0 = performance.now();
    const hit = raycastTriangles(bvh, o, d, 0, Infinity);
    bvhTimes.push((performance.now() - t0) * 1000);
    const bvhFace = hit ? faceOfTriangle(starts(mesh), counts(mesh), hit.triangle) : -1;

    const t1 = performance.now();
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(idScene, cam);
    renderer.readRenderTargetPixels(target, x, H - 1 - y, 1, 1, pixel);
    renderer.setRenderTarget(null);
    idTimes.push((performance.now() - t1) * 1000);
    const id = pixel[0]! + pixel[1]! * 256 + pixel[2]! * 65536;
    const idFace = id === 0 ? -1 : id - 1;

    if (hit) hits++;
    if (bvhFace === idFace) agree++;
  }
  target.dispose();
  idGeometry.dispose();
  idMaterial.dispose();
  geometry.dispose();

  return {
    name: spec.bodyId,
    triangles,
    vertices: mesh.positions.length / 3,
    faces: mesh.faces.length,
    generateMs,
    bvh: { buildMs: bvhData.buildMs, memoryBytes: bvhMemory, ...stats(bvhTimes) },
    idBuffer: { setupMs, memoryBytes: idMemory, ...stats(idTimes) },
    samples: SAMPLES,
    agreement: agree / SAMPLES,
    hits,
  };
}

const startsCache = new WeakMap<DisplayMesh, Uint32Array>();
const countsCache = new WeakMap<DisplayMesh, Uint32Array>();
function starts(mesh: DisplayMesh): Uint32Array {
  let v = startsCache.get(mesh);
  if (!v) {
    v = Uint32Array.from(mesh.faces.map((f) => f.firstTriangle));
    startsCache.set(mesh, v);
  }
  return v;
}
function counts(mesh: DisplayMesh): Uint32Array {
  let v = countsCache.get(mesh);
  if (!v) {
    v = Uint32Array.from(mesh.faces.map((f) => f.triangleCount));
    countsCache.set(mesh, v);
  }
  return v;
}

function stats(us: number[]): { queryMedianUs: number; queryP95Us: number; queryMeanUs: number } {
  const sorted = [...us].sort((a, b) => a - b);
  const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  return {
    queryMedianUs: pick(0.5),
    queryP95Us: pick(0.95),
    queryMeanUs: us.reduce((a, b) => a + b, 0) / us.length,
  };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

