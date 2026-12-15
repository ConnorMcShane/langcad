// P0-13: Monte Carlo of dimension-recovery error for single-photo scale calibration.
// Synthetic pinhole camera, planar reference (A4-sized, 210 x 297 mm), pixel noise,
// optional radial distortion left uncorrected. Ground truth is known exactly.
// Everything is in mm for the world and px for the image. No dependencies.

// ---- deterministic PRNG and Gaussian noise -----------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeGauss(seed) {
  const u = mulberry32(seed);
  return () => {
    let a = 0, b = 0;
    while (a === 0) a = u();
    while (b === 0) b = u();
    return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b);
  };
}

// ---- small linear algebra ------------------------------------------------------
function solveLinear(A, b) {
  // Gaussian elimination with partial pivoting; A is n x n.
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}
function invert3(H) {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
          B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
          C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}
function apply(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}
// Least-squares DLT homography from n >= 4 correspondences, with Hartley normalisation.
function fitHomography(src, dst) {
  const norm = (pts) => {
    const n = pts.length;
    const mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
    const d = pts.reduce((s, p) => s + Math.hypot(p[0] - mx, p[1] - my), 0) / n;
    const s = Math.SQRT2 / d;
    return { T: [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1], pts: pts.map((p) => [s * (p[0] - mx), s * (p[1] - my)]) };
  };
  const ns = norm(src), nd = norm(dst);
  const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const Atb = new Array(8).fill(0);
  const addRow = (row, rhs) => {
    for (let i = 0; i < 8; i++) {
      Atb[i] += row[i] * rhs;
      for (let j = 0; j < 8; j++) AtA[i][j] += row[i] * row[j];
    }
  };
  ns.pts.forEach((p, k) => {
    const [x, y] = p, [u, v] = nd.pts[k];
    addRow([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    addRow([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  });
  const h = solveLinear(AtA, Atb);
  const Hn = [...h, 1];
  // H = Tdst^-1 * Hn * Tsrc
  const mul = (A, B) => {
    const C = new Array(9).fill(0);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++)
      for (let k = 0; k < 3; k++) C[r * 3 + c] += A[r * 3 + k] * B[k * 3 + c];
    return C;
  };
  return mul(invert3(nd.T), mul(Hn, ns.T));
}

// ---- synthetic camera ----------------------------------------------------------
// Camera looks at the plane origin from distance d, tilted by t radians about the x axis.
// Plane is z = 0 in world mm. Image is W x H px with focal f px.
function makeCamera({ f, W, H, d, tilt, k1 }) {
  const C = [0, -d * Math.sin(tilt), d * Math.cos(tilt)];
  const zc = [0, Math.sin(tilt), -Math.cos(tilt)];
  const xc = [1, 0, 0];
  const yc = [0, -Math.cos(tilt), -Math.sin(tilt)];
  const cx = W / 2, cy = H / 2;
  // project world point (x, y, z) mm -> pixel (u, v), with optional radial distortion k1.
  const project = (x, y, z) => {
    const D = [x - C[0], y - C[1], z - C[2]];
    const X = xc[0] * D[0] + xc[1] * D[1] + xc[2] * D[2];
    const Y = yc[0] * D[0] + yc[1] * D[1] + yc[2] * D[2];
    const Z = zc[0] * D[0] + zc[1] * D[1] + zc[2] * D[2];
    if (Z <= 0) throw new Error('point behind camera');
    let xn = X / Z, yn = Y / Z;
    const r2 = xn * xn + yn * yn;
    xn *= 1 + k1 * r2; yn *= 1 + k1 * r2;
    return [f * xn + cx, f * yn + cy];
  };
  return { project, C };
}

// ---- experiments -----------------------------------------------------------------
const W = 4032, H = 3024, FOCAL_PX = 2900;   // roughly a 26 mm-equivalent phone main camera
const A4 = { w: 210, h: 297 };                // ISO 216 A4 nominal, mm
const REF = [[-A4.w / 2, -A4.h / 2], [A4.w / 2, -A4.h / 2], [A4.w / 2, A4.h / 2], [-A4.w / 2, A4.h / 2]];

function summarise(errs) {
  const abs = errs.map(Math.abs).sort((a, b) => a - b);
  const rms = Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / errs.length);
  const p95 = abs[Math.floor(0.95 * (abs.length - 1))];
  const bias = errs.reduce((s, e) => s + e, 0) / errs.length;
  return { rms_pct: +(100 * rms).toFixed(2), p95_pct: +(100 * p95).toFixed(2), bias_pct: +(100 * bias).toFixed(2) };
}

// E1: homography from the four A4 corners, measure a 30 mm feature lying on the plane near the image centre.
// Noise sigma (px) on every clicked image point. Radial distortion k1 is uncorrected.
function E1({ sigma, tiltDeg, k1, trials, seed, object = [[-15, 60], [15, 60]], distance = 30 }) {
  const cam = makeCamera({ f: FOCAL_PX, W, H, d: 420, tilt: tiltDeg * Math.PI / 180, k1 });
  const g = makeGauss(seed);
  const trueLen = Math.hypot(object[1][0] - object[0][0], object[1][1] - object[0][1]);
  const errs = [];
  for (let t = 0; t < trials; t++) {
    const imgRef = REF.map(([x, y]) => { const p = cam.project(x, y, 0); return [p[0] + sigma * g(), p[1] + sigma * g()]; });
    const Hfit = fitHomography(REF, imgRef);
    const Hinv = invert3(Hfit);
    const ends = object.map(([x, y]) => { const p = cam.project(x, y, 0); return [p[0] + sigma * g(), p[1] + sigma * g()]; });
    const q0 = apply(Hinv, ends[0][0], ends[0][1]), q1 = apply(Hinv, ends[1][0], ends[1][1]);
    const est = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]);
    errs.push((est - trueLen) / trueLen);
  }
  return { ...summarise(errs), length_mm: trueLen, distance_mm: distance };
}

// E2: two-point scale. User marks a 100 mm reference on the plane (the A4 long edge), gets px distance,
// scale = 100 / px. Then measures the object by its px length times the scale. No homography, no
// perspective correction. Object placed at its own plane location (near image edge vs centre).
function E2({ sigma, tiltDeg, trials, seed, objectAt }) {
  const cam = makeCamera({ f: FOCAL_PX, W, H, d: 420, tilt: tiltDeg * Math.PI / 180, k1: 0 });
  const g = makeGauss(seed);
  const refA = [-50, -100], refB = [50, -100];   // 100 mm reference, near the bottom of the sheet
  const [ox, oy] = objectAt;
  const trueLen = 30;
  const obj = [[ox - 15, oy], [ox + 15, oy]];
  const errs = [];
  for (let t = 0; t < trials; t++) {
    const pa = cam.project(refA[0], refA[1], 0), pb = cam.project(refB[0], refB[1], 0);
    const ra = [pa[0] + sigma * g(), pa[1] + sigma * g()], rb = [pb[0] + sigma * g(), pb[1] + sigma * g()];
    const refPx = Math.hypot(rb[0] - ra[0], rb[1] - ra[1]);
    const scale = 100 / refPx;
    const oa = cam.project(obj[0][0], obj[0][1], 0), ob = cam.project(obj[1][0], obj[1][1], 0);
    const na = [oa[0] + sigma * g(), oa[1] + sigma * g()], nb = [ob[0] + sigma * g(), ob[1] + sigma * g()];
    const est = Math.hypot(nb[0] - na[0], nb[1] - na[1]) * scale;
    errs.push((est - trueLen) / trueLen);
  }
  return summarise(errs);
}

// E3: parallax. A 30 mm horizontal top-face segment at height h above the plane, measured through the
// plane homography (the usual mistake when a feature is not on the reference plane). Noise-free, so
// the number is pure systematic bias.
function E3({ tiltDeg, heightMm }) {
  const cam = makeCamera({ f: FOCAL_PX, W, H, d: 420, tilt: tiltDeg * Math.PI / 180, k1: 0 });
  const imgRef = REF.map(([x, y]) => cam.project(x, y, 0));
  const Hinv = invert3(fitHomography(REF, imgRef));
  const a = cam.project(-15, 60, heightMm), b = cam.project(15, 60, heightMm);
  const qa = apply(Hinv, a[0], a[1]), qb = apply(Hinv, b[0], b[1]);
  const est = Math.hypot(qb[0] - qa[0], qb[1] - qa[1]);
  return { tilt_deg: tiltDeg, height_mm: heightMm, est_mm: +est.toFixed(3), bias_pct: +(100 * (est - 30) / 30).toFixed(2) };
}

const TRIALS = 3000;
const results = { camera: { W, H, focal_px: FOCAL_PX, plane_mm: [A4.w, A4.h], distance_mm: 420 }, trials: TRIALS, E1: [], E2: [], E3: [] };

for (const k1 of [0, -0.08]) for (const tilt of [0, 30, 55]) for (const sigma of [0.5, 1.0, 2.0]) {
  results.E1.push({ k1, tilt_deg: tilt, sigma_px: sigma, ...E1({ sigma, tiltDeg: tilt, k1, trials: TRIALS, seed: 1000 + tilt + sigma * 10 }) });
}
for (const tilt of [0, 30, 55]) for (const sigma of [0.5, 1.0, 2.0]) for (const at of [[0, 60], [0, 150]]) {
  results.E2.push({ tilt_deg: tilt, sigma_px: sigma, object_at_mm: at, ...E2({ sigma, tiltDeg: tilt, trials: TRIALS, seed: 2000 + tilt + sigma * 10 + at[1], objectAt: at }) });
}
for (const tilt of [30, 55]) for (const h of [5, 10, 25]) results.E3.push(E3({ tiltDeg: tilt, heightMm: h }));

console.log(JSON.stringify(results, null, 1));
