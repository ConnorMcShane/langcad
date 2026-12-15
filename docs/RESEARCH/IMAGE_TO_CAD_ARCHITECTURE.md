# Image-to-CAD architecture: feasibility and first-version scope

**Mission:** P0-13 (spec section 4.8). **Date:** 2026-12-14. **Status:** research input for Opus's Phase 0 decision review (spec 4.10). This document recommends; it does not decide. Binding decisions belong in `docs/ARCHITECTURE.md` and `docs/DECISIONS.md`.

**Evidence labels used throughout.** *Verified* means read from a primary source (repository, licence file, release metadata, paper or official docs) during this session. *Project claim* means a statement by the authors or maintainers that I did not reproduce. *Inferred* means my reasoning from verified facts. *Unknown* means I could not find out.

**Reproducible work:** `poc/P0-13/calib-error/` (Monte Carlo of scale and dimension error), `poc/P0-13/opencv-probe/` (OpenCV.js size and API probe), `poc/P0-13/plan-types/` (typed modelling plan, type-checked and smoke-tested). No model weights were downloaded and no paid API was called.

---

## 0. Key decisions

1. **Language models propose; deterministic code measures, validates and compiles.** A multimodal LLM identifies views, features and candidate dimensions. Numbers enter the feature tree only from printed text confirmed by the user, or from geometry code with a propagated error. The LLM never supplies a dimension that is merely "estimated".
2. **Version one inputs:** (a) dimensioned drawings and screenshots, where printed dimensions are read by OCR and confirmed; (b) one calibrated photo of a flat profile, with a measured planar reference. Mesh primitive fitting follows as v1.1. Multi-photo, freeform, hand-sketch-to-3D and uncalibrated single-photo reconstruction are excluded.
3. **Scale.** A two-point scale is valid only for features at the reference's depth. Use a planar homography from a reference whose key distance the user has measured. A nominal A4 sheet is not a reference: ISO 216 allows about ±2 mm on a 210 mm side (about ±1%).
4. **Expected error (simulated, not measured on real photos).** A 30 mm feature, 1 px localisation noise, homography calibration: RMS 0.7% (about 0.2 mm), 95th percentile 1.4%. Uncorrected lens distortion adds roughly +1% bias. A feature 10 mm off the reference plane at 30° tilt is +2.8%; 25 mm is +7.4%.
5. **OpenCV.js (Apache-2.0)** is the default CV library, built as a whitelisted build in a worker. The official 5.x docs build is 4.63 MB gzipped (a dev snapshot). The npm package lacks ArUco and several calibration functions, so do not use it as shipped.
6. **OCR.** Tesseract.js (Apache-2.0; core WASM 3.47 MB plus language data) is the in-browser default. eDOCr and eDOCr2 (MIT, Python, keras-ocr) are server-side candidates for drawings. PaddleOCR (Apache-2.0) is a candidate to test. No candidate has a published dimension-accuracy result on our drawing types.
7. **Licence blocker.** The strongest public image-to-CAD models are non-commercial. CAD-Recode's licence file is CC BY-NC 4.0, and cadrille's Hugging Face weights are cc-by-nc-4.0. Use them only as research baselines. The Fusion 360 Gallery dataset is non-commercial research only.
8. **Main risk: plausible but wrong dimensions.** Systematic errors (reference tolerance, distortion, parallax, depth mismatch) reach 1 to 25% and look like ordinary output. Mitigation is structural: a compile gate, mandatory reference confirmation, and per-value error bars. Better models do not remove this risk.
9. **Typed plan.** `ModellingPlan` (section 9) is type-checked against the repo's TypeScript 5.9.3 strict config, and the compile gate has a runtime assertion. It maps onto the spec 9.1 tool names.
10. **Unknown and blocking for Phase 7:** no published real-photo dimension benchmark exists for any candidate in this search. A calipered fixture set (section 11) is a prerequisite for choosing the vision model.

---

## 1. The eight pipeline stages (spec 4.8) and where each one belongs

| # | Stage | Suits a multimodal LLM | Needs conventional CV or geometry | Notes |
|---|---|---|---|---|
| 1 | Image understanding: objects, views, candidate features, mounting holes, threads | **Primary.** Classification, naming, view labelling, listing candidate features as JSON with boxes | Optional segmentation (SAM is Apache-2.0 per its repo, verified) | Output is proposals with image regions. No final numbers. |
| 2 | Geometric interpretation: lines, contours, ellipses, closed profiles, which contour belongs to which feature | Choosing which detected contour matches a named feature, given the labels | **Primary.** Edge detection, contours, polygon approximation, ellipse and circle fitting (OpenCV.js functions) | Geometry output is deterministic and testable. |
| 3 | Dimension and scale extraction: OCR of printed dimensions, scale from references, homography | Associating a dimension text with the dimension line it labels; cross-checking | **Primary.** OCR for text; homography and two-point scale for pixels; error propagation | Pixel dimensions are only as good as the calibration (section 3). |
| 4 | Design-intent inference: symmetry, repeats, through or blind, fillet and chamfer | **Primary,** as proposals with reasons | Mirror-overlap symmetry test; circle-pattern spacing test | Every intent is a question unless confirmed. |
| 5 | CAD planning: ordered steps with dependencies | **Primary.** Schema-constrained JSON (spec 5.5 requires structured JSON support) | Schema validation and dependency-graph check | Output is the `ModellingPlan`. |
| 6 | Feature-tree generation | None. Do not use an LLM here | **Deterministic compiler** from plan to spec 9.1 tool calls through the modelling API | Gate: blocked steps stay blocked (section 9). |
| 7 | Geometry execution | None | **Kernel in a worker** (occt-wasm per ADR-002) | Kernel handles freed explicitly (ADR-002). |
| 8 | Validation and clarification | Writing questions from failed checks | `validate_solid`; silhouette IoU of the regenerated model against the input mask | Failed checks create questions; they do not silently change values. |

**Why the split is forced.** The spec requires that missing critical measurements be requested, not invented (Phase 7 acceptance, spec line 1923). Evidence that models alone are unreliable on drawings:

- Blueprint2CAD (arXiv 2611.02433, verified): six zero-shot VLMs reach 0.52 to 0.67 verification accuracy on whether a drawing and a render show the same part. Viewpoint is the stated bottleneck.
- MechVQA (arXiv 2605.30794, verified from abstract): "MLLMs remain brittle on mechanical engineering drawings", citing dense annotation and weak projection reasoning.
- Florence-2 GD&T study (arXiv 2411.03707, verified): fine-tuning a 0.23B model on 400 drawings beat zero-shot GPT-4o and Claude-3.5-Sonnet on relative F1 (+52.4%) and hallucination (−43.15%), but the paper gives no absolute accuracy, and the authors note the comparison is not like-for-like.

---

## 2. Input types ranked by feasibility

Ranked by how accurately the input can yield an editable parametric model with trustworthy dimensions, given current evidence.

| Rank | Input | Why it ranks here | Evidence | Target |
|---|---|---|---|---|
| 1 | **Existing meshes** (STL, OBJ, 3MF) | Geometry is exact and needs no calibration. The hard part is recovering feature intent and a parametric history, not measurement. Plane, cylinder, cone, sphere and torus fitting is established. Freeform surfaces cannot be recovered parametrically. | Schnabel et al. 2007 RANSAC primitives (verified, DOI below) | v1.1 |
| 2 | **Dimensioned drawings and screenshots** | Dimensions are printed text, so OCR reads them; the work is linking text to geometry and confirming. | eDOCr 2023: detection F1 0.94 on 7 drawings, character error rate 0.080 (verified; section 5) | **v1** |
| 3 | **Calibrated single photo of a flat profile** (plates, brackets, 2D profiles to extrude) | Geometry is exact on the reference plane. Error is bounded by the calibration budget (section 3). | POC (section 3) | **v1** |
| 4 | **Orthographic views without dimension text** | Scale-free. Needs one user dimension. View correspondence is the bottleneck. | Ortho2CAD (arXiv 2607.08891): 1M synthetic drawings; the abstract gives no IoU values (section 7) | v1.5 |
| 5 | **Multiple calibrated photos** | Better 3D recovery; no published real-photo dimensional results found | cadrille multi-view results are on synthetic renders (section 7) | v2 |
| 6 | **Single uncalibrated photo of a 3D object** | Depth and scale are both ambiguous. | cadrille single-view 81.7% IoU on synthetic renders, sim-to-real untested (its own caveat) | Excluded |
| 7 | **Hand-drawn sketches** | No metric information. Intent and topology only. | CadVLM (arXiv 2409.17457, 2024) reports 99.4% entity accuracy on its hand-drawn set, for 2D sketches only (project claim) | v1: 2D sketch import with user dimensions. 3D excluded. |

---

## 3. Scale calibration: methods, error and the POC

### 3.1 Methods

| Method | How it works | Valid for | Main failure |
|---|---|---|---|
| **Two-point** | User marks two points at a known distance; scale = known / pixels | Features on the same depth plane as the reference | Depth mismatch gives large bias (section 3.2, E2) |
| **Known diameter** | User marks a circle of known diameter (coin, drill bit); scale from its fitted radius | Same as two-point | Same depth limit; edge bias |
| **Ruler or caliper in frame** | Same as two-point, if the ruler lies in the feature plane | Same as two-point | Ruler not in the plane; ruler marks misread |
| **Planar homography** | Four or more points on a planar reference with known geometry; findHomography maps the plane to pixels | The reference plane (any depth) | Reference size is wrong; off-plane features; uncorrected distortion |
| **Printed drawing dimensions** | Scale from printed numbers, checked against pixels | The drawing sheet | Drawings are not to scale, or the printer rescaled them |
| **Mesh native** | Mesh coordinates are already in mm | The mesh | Units in the file can be wrong |

Verified: OpenCV's `findHomography` estimates a homography by least squares, or by RANSAC, LMedS or RHO. It refines with Levenberg-Marquardt on inliers and returns an empty matrix when it cannot estimate one (OpenCV 5.1.0 source, `modules/geometry/include/opencv2/geometry/3d.hpp`, line 793 onward; [source](https://github.com/opencv/opencv/blob/5.1.0/modules/geometry/include/opencv2/geometry/3d.hpp)).

Single-view metrology (Criminisi, Reid, Zisserman, IJCV 2000, DOI 10.1023/A:1026598000963) recovers affine measurements from vanishing geometry. The paper itself was not opened; this summary comes from a search snippet of its abstract. It is not metric without a reference, so this document does not use it in v1.

**EXIF focal length** is a hint only. A phone's reported focal length does not account for in-camera correction, crop or focus breathing (inferred).

**Reference size.** ISO 216 A4 is 210 × 297 mm, and the tolerance band is ±2 mm for dimensions between 150 and 600 mm. This is from the Kuhn page citing ISO 216:1975 ([Kuhn](https://www.cl.cam.ac.uk/~mgk25/iso-paper.html)); the ISO text itself was not read. Printer scaling ("fit to page") changes every dimension (inferred). So a printed A4 sheet is a reference only after the user measures it.

### 3.2 Monte Carlo POC

Script: `poc/P0-13/calib-error/calib-error-mc.mjs` (no dependencies). Output: `poc/P0-13/calib-error/results.json`.

Setup: pinhole camera, 4032 × 3024 px, focal length 2900 px (roughly a 26 mm-equivalent phone lens), camera at 420 mm from the plane origin, tilt 0, 30 or 55°. Reference: A4 corners as ground truth. Noise: independent Gaussian, σ in {0.5, 1, 2} px on every clicked point. Radial distortion k1 in {0, −0.08}, uncorrected. 3000 trials per cell. Checks: a 30 mm feature (E1, E3) and a 100 mm reference with a 30 mm object (E2).

**E1. Homography from four A4 corners, measuring a 30 mm feature on the plane, with radial distortion corrected (k1 = 0).**

| Tilt | σ 0.5 px RMS / p95 | σ 1 px RMS / p95 | σ 2 px RMS / p95 |
|---|---|---|---|
| 0° | 0.35% / 0.67% | 0.68% / 1.34% | 1.37% / 2.71% |
| 30° | 0.37% / 0.72% | 0.72% / 1.40% | 1.42% / 2.72% |
| 55° | 0.39% / 0.77% | 0.75% / 1.47% | 1.54% / 3.01% |

Bias is near zero in every cell (within 0.07%).

**E1 with uncorrected distortion (k1 = −0.08, a strong value chosen for the test).** Bias is +1.3% at 0° tilt, +1.1% at 30°, +0.8% at 55°. RMS is 0.8 to 2.0%. Real phone lenses after in-camera correction will be smaller; the true value is unknown here.

**E2. Two-point scale from a 100 mm reference on the sheet, applied to a 30 mm object, no homography.**

| Tilt | Object location (mm from sheet centre) | σ 0.5 / 1 / 2 px RMS | Bias |
|---|---|---|---|
| 0° | 60 or 150 | 0.35 / 0.71 / 1.4% | none |
| 30° | 60 | 0.5 to 2 px: about 18% | −17.8% |
| 30° | 150 | 0.5 to 2 px: about 25% | −25.3% |
| 55° | 60 | 0.5 to 2 px: about 28% | −27.9% |
| 55° | 150 | 0.5 to 2 px: about 38% | −37.7% |

The bias is not noise. Hand check: under a pinhole model along the x axis, the estimate equals the true length times Z_ref / Z_obj, where Z is depth from the camera. For tilt 30°, Z_ref = 370 mm and Z_obj = 450 mm gives 0.82 (−18%), and Z_obj = 495 mm gives 0.75 (−25%). Both match the simulation.

**E3. Parallax: a 30 mm top-face segment at height h above the plane, measured through the plane homography (noise-free, pure bias).**

| Tilt | h = 5 mm | h = 10 mm | h = 25 mm |
|---|---|---|---|
| 30° | +1.4% | +2.8% | +7.4% |
| 55° | +2.1% | +4.3% | +11.6% |

**Excluded from the POC:** edge-localisation bias under real blur and shading, lens model mismatch, paper dimensions, printing scale, object thickness, and feature detection failures. Real photos will be worse than these numbers. A planning figure of 1 to 3% for a calibrated flat photo with a measured reference is an inference, not a measurement.

**Known-diameter calibration** was not simulated. It should behave like two-point with better averaging over the circle's edge points (inferred).

### 3.3 Recommendation

- Default to a planar homography from a printed target whose key distance the user measured with a calliper. Record `referenceSizeConfirmed` (section 9).
- Allow two-point only when the reference and the feature are on the same surface. Ask the user to confirm this, and show `validFor` in the UI.
- Show `scaleErrorPct` and a per-value sigma. Never show a dimension without its source.
- For uncalibrated photos, produce a sketch with no dimensions and ask for one dimension (section 10).

---

## 4. Browser computer-vision libraries

All licences and sizes below were checked against npm metadata, GitHub API, or downloaded artifacts. Sizes are bytes unless noted.

| Library | Licence | Size | Verified facts | Use |
|---|---|---|---|---|
| **OpenCV** (source) | Apache-2.0 ([repo](https://github.com/opencv/opencv)) | n/a | Latest release 5.1.0, published 2026-11-06 (GitHub API) | Reference |
| **OpenCV.js, official 5.x docs build** | Apache-2.0 | 16,373,230 raw; 4,629,916 gzip (measured) | Last modified 2026-12-13 (dev snapshot). Downloaded but **not executed** (see note) | Size reference |
| **OpenCV.js, official 4.12.0 docs build** | Apache-2.0 | 10,872,775 raw; 3,521,851 gzip (measured) | Last modified 2025-07-03 | Size reference |
| **@techstark/opencv-js 5.0.0-release.1** (npm, community packaging) | Apache-2.0 (npm) | 13,298,869 raw; 3,747,048 gzip (measured) | Node probe: 21 of 27 needed functions present. **Missing:** calibrateCamera, goodFeaturesToTrack, cornerSubPix, findChessboardCorners, findChessboardCornersSB. **No ArUco namespace.** (`skeletonize` is not a core OpenCV function, so its absence is a probe error.) | Do not ship as-is |
| **OpenCV.js build tooling** | Apache-2.0 | n/a | `platforms/js/build_js.py` flags: `--build_wasm`, `--disable_single_file` (loads WASM from its own file), `--threads`, `--simd`, `--config` (sets `OPENCV_JS_WHITELIST`) (verified from 5.1.0 source) | **Recommended path:** custom whitelisted build |
| OpenCV.js function whitelist (5.1.0 `platforms/js/opencv_js.config.py`) | Apache-2.0 | 240 lines | Includes the ArUco classes (`aruco_ArucoDetector`, `aruco_CharucoBoard`), `goodFeaturesToTrack`, `calibrateCameraExtended`, `fitEllipse`, `HoughCircles`, `findHomography` (verified from source) | Whitelist for our build |
| ONNX Runtime Web 1.31.1 | MIT (npm) | 14,848,852 WASM (SIMD threaded); 29,520,971 WASM (WebGPU JSEP build), measured from the npm tarball | Runtime for an in-browser model. Not chosen for v1 (no vision model chosen yet) |
| jsfeat 0.0.8 | MIT (GitHub) | n/a | Repository last pushed 2022-04-16; npm last modified 2022-06-19 | Not recommended (stale) |
| image-js 1.7.1 | MIT | 11,677,374 unpacked | npm metadata only | Generic image I/O, untested |
| photon-rs 0.3.1 | Apache-2.0 | 1,170,433 unpacked | npm metadata only | Filters only; no geometry |
| imagetracerjs 1.2.6 | Unlicense | 3,176,908 unpacked | npm metadata only | Raster-to-vector tracing; untested on line drawings |
| jscanify 1.4.3 | MIT | 30,423,023 unpacked | Document-corner scanner. Its Node dependencies are `canvas` and `jsdom`. Browser dependency on OpenCV.js was not checked | Not a standalone CV library |

**Note on the official build.** I downloaded the official 5.x and 4.12.0 `opencv.js` files for size measurement. Running the downloaded 5.x build for an API probe was denied by the auto-mode permission classifier, so I did not run it or retry by another route. Its API set therefore rests on the 5.1.0 source whitelist, not on execution.

**Lighter options.** For the v1 calibration path, the functions needed are a 4-point or N-point DLT homography (about 100 lines; the POC's `fitHomography` is one), two-point distance, least-squares circle fit, and polygon simplification. These can be written in TypeScript in a worker. OpenCV.js remains the better choice for robust estimation (RANSAC), Canny and contours, and ArUco markers, so it is the default. The trade-off is size against maintenance (inferred).

**Size of a whitelisted build** is unknown. It was not built here, because building needs the Emscripten toolchain. The gzipped full build is 3.5 to 3.7 MB, so a trimmed build should be smaller, but this has not been measured.

---

## 5. Drawing dimension OCR

| Option | Licence (verified) | Verified facts | Fit |
|---|---|---|---|
| **Tesseract** and **Tesseract.js** | Apache-2.0 (repo; tesseract.js 7.0.0 and tesseract.js-core 6.1.2 on npm) | `tesseract-core.wasm` 3,468,788 bytes plus SIMD and LSTM variants (measured from the npm tarball). Language data is separate: `@tesseract.js-data/eng` 1.0.0 is MIT, 13.9 MB unpacked (per-file size not measured, and I did not download the model) | **In-browser default.** Accuracy on drawings unknown |
| **eDOCr** (javvi51/eDOCr) | MIT | "A packaged OCR system for mechanical engineering drawings based on keras-ocr"; last pushed 2025-01-31 | Python, server-side candidate |
| **eDOCr2** (javvi51/edocr2) | MIT | Last pushed 2025-01-22. The MDPI paper describes VLM verification with Qwen2-VL-7B and GPT-4o (per search snippet; full text not read) | Server-side candidate |
| **PaddleOCR** | Apache-2.0 (repo) | 94,443 stars; last pushed 2026-12-03. Model licences not checked | Candidate to test |
| **Surya** | Code Apache-2.0; **model weights OpenRAIL-M (modified)**, free for research and for companies under $5M funding or revenue, per its README | Last pushed 2026-12-11 | **Blocked for commercial use** unless licensed |
| docTR, EasyOCR | Apache-2.0 (repos) | Python | Server-side candidates |
| Florence-2 | MIT (Hugging Face card) | Used in the GD&T study (section 1) | Candidate as fine-tuned reader |
| Qwen2.5-VL-7B-Instruct | Apache-2.0 (Hugging Face tag; repo Apache-2.0). 3B and 72B licences not verified | Supported by llama.cpp (section 4) | Candidate VLM for understanding and cross-checking |

**What the evidence says about accuracy:**

- eDOCr (2023, verified from the Frontiers article): seven drawings, of which one is a company drawing and three are from Scheibel et al. (2021). Text detection recall 0.89, precision 0.92, F1 0.94, character error rate 0.080. Recognisers were trained on synthetic samples and evaluated on the seven real drawings. Stated limitations: no vector PDF support, lost text outside the frame, per-drawing tolerance tuning, weak on Maximum and Least Material Condition symbols, sensitive to font.
- No study found compares Tesseract, PaddleOCR and VLMs on dimension numbers with a tolerance-based metric. This is **unknown**.

**Recommendation.** OCR generates candidates; it does not confirm them. A dimension from OCR is accepted only if: the text parses as a number with a unit; its box is linked to a dimension line or extension line by geometry; and the value is shown to the user for confirmation. Set the accuracy target from the fixture set (section 11), not from the literature.

---

## 6. Mesh-to-parametric

| Approach | Source | Licence (verified) | Browser-capable | Fit for v1.1 |
|---|---|---|---|---|
| RANSAC primitive detection (planes, spheres, cylinders, cones, tori) | Schnabel, Wahl, Klein, CGF 26(2), 2007, [DOI 10.1111/j.1467-8659.2007.01016.x](https://diglib.eg.org/handle/10.2312/CGF.v26i2pp214-226) | Paper (algorithm). Implementation is ours | Yes, in a TypeScript worker (inferred) | **Yes.** Authors describe it as robust to outliers and noise. Speed claim (several million points in under a minute) is the authors' |
| Open3D | MIT (LICENSE text verified) | n/a | No (Python or C++) | Offline reference only |
| PCL | BSD (LICENSE.txt verified) | n/a | No (C++) | Offline reference only |
| trimesh | MIT (repo verified) | n/a | No (Python) | Test tooling |
| Manifold (manifold-3d 4.0.0) | Apache-2.0 (npm and repo verified) | 841,432 unpacked (npm) | Yes (WASM) | Mesh booleans; not a B-rep kernel |
| CAD-Recode (point cloud to CadQuery) | **CC BY-NC 4.0** (LICENSE.md verified) | n/a | Research only | Baseline, not shipped |
| cadrille (image, point cloud or text to CAD) | Code Apache-2.0; **weights cc-by-nc-4.0** (Hugging Face card verified) | n/a | Research only | Baseline, not shipped |
| Img2CAD | MIT (repo verified) | n/a | Research | Architecture reference |
| CAD-Coder | Apache-2.0 (repo verified); GenCAD-Code data and weights licence unknown | n/a | Research | Architecture reference |

**Recommendation.** For v1.1, fit planes and cylinders (holes, bosses) by RANSAC, convert them to sketch-and-extrude or hole features with measured parameters, and keep the full mesh as a read-only reference. Do not attempt freeform surfaces. Store primitive parameters and the source file's hash, not triangle indices (engineering rule in the agent guide, and spec 5.4).

---

## 7. Published image-to-CAD results and their honest limits

| Work | Input and output | Data | Headline (verified source) | Limits (stated by the authors or the abstract) |
|---|---|---|---|---|
| CADPrompt and CADCodeVerify, arXiv 2410.05340, ICLR 2025 | Text and image to CadQuery | 200 prompts with expert code | CADCodeVerify: +5.0% success rate and −7.30% point-cloud distance versus prior work, GPT-4 only (abstract) | Abstract states no limits. Small benchmark |
| CAD-Coder, arXiv 2505.14646 (code Apache-2.0) | Image to CadQuery | GenCAD-Code, over 163k pairs | 100% valid syntax; highest 3D similarity against GPT-4.5 and Qwen2.5-VL-72B. No numbers in abstract | "Some signs of generalizability" to real images; data licence unknown |
| CAD-Recode, arXiv 2412.14042, ICCV 2025 (CC BY-NC 4.0) | Point cloud to CadQuery | 1M synthetic programs | Real CC3D scans: Chamfer 0.76, IoU 74.2%, invalid rate 0.3% (Table 2, full text) | "Lacks the expressiveness to model complex shapes"; invalid when features are smaller than the resolution; no revolve or B-spline in training; real scans have "surface noise, smoothed edges and missing parts". Point cloud input, not photos |
| cadrille, arXiv 2505.22914 (code Apache-2.0; weights CC BY-NC 4.0) | Four views, point cloud or text to CAD | About 160k DeepCAD training samples, synthetic renders | Multi-view DeepCAD IoU 92.2% (CPPO) and 86.1% (SFT). Single view 81.7% IoU, 1.3% invalid (Table 7). CC3D multi-view best 65.0% IoU | "Trained only on synthetic renders, sim-to-real transfer can be eligibly questioned." Real-photo results are qualitative only. No real dimensional accuracy |
| Img2CAD, arXiv 2408.01437 (code MIT) | Single image to CAD | ShapeNet-based annotations | Baseline in the cadrille table: 1.60 Chamfer, 28.8% invalid, single view | Authors' v1 and v2 differ on the VLM backbone (GPT-4V in v1, fine-tuned Llama 3.2 in v2, per search snippet) |
| Ortho2CAD, arXiv 2607.08891 (2026) | Orthographic drawings to CadQuery | Over 1M synthetic drawings; 100 manually dimensioned | GPT 5.5 with self-refinement: 100% valid code; more than 11% mean IoU over next best (abstract) | No IoU values in abstract; no limits stated in abstract |
| Blueprint2CAD, arXiv 2611.02433 | Drawing and render correspondence | BlueCAD-30K, synthetic | Retrieval Recall@1 65% with known viewpoints, 43% without; zero-shot VLM verification 0.52 to 0.67 | "Viewpoint, not backbone, is the bottleneck." Yes/no biases in VLMs |
| Florence-2 GD&T study, arXiv 2411.03707 | 2D drawings to GD&T | 400 drawings | Fine-tuned 0.23B model: +52.4% F1 relative, −43.15% hallucination relative versus zero-shot GPT-4o and Claude-3.5-Sonnet | Absolute values not in abstract; comparison not like-for-like (authors) |
| MechVQA, arXiv 2605.30794 (ICML 2026) | Mechanical drawing QA | 3.3k images, 21k QA pairs | Best specialised model +7.57 points over best closed baseline | "MLLMs remain brittle on mechanical engineering drawings" |
| eDOCr, 2023 (Frontiers) | Drawing OCR | 7 drawings | Detection P 0.92, R 0.89; F1 0.94; CER 0.080 | Section 5 |

**Honest summary.**

- Every multi-view or single-view result we found is on synthetic renders. No published result measures dimensional accuracy on real photographs of parts.
- The best reported IoUs on synthetic data are 0.82 to 0.92. Inferred: IoU of that size can hide mm-scale errors that exceed fit tolerances on a printed part. It does not bound dimensions.
- Drawing-based results are the closest to our v1 scope, and even there the OCR evidence is small (seven drawings) and synthetic-trained.
- Learned models are not shippable as they stand (licence), and their sim-to-real gap is untested.

---

## 8. Confidence and provenance

**Vocabulary.** Use the W3C PROV model (PROV-O, W3C Recommendation 30 April 2013, [spec](https://www.w3.org/TR/prov-o/), verified). A **measurement** is an entity. An **OCR run**, **CV fit** or **user edit** is an activity. A **user**, **model**, or **engine** is an agent. Store this as plain JSON on each measurement (section 9). RDF is not needed.

**Confidence has two parts:**

1. A **level**, which says how the value was obtained: `confirmed`, `read`, `measured`, `estimated`, `assumed`.
2. A **sigma** in the value's unit, for `measured` values. It comes from code, never from the model.

**Error propagation for a length.** For a feature of d pixels, with independent localisation noise σ_px at each endpoint, the length noise is about √2·σ_px pixels. The relative error is √2·σ_px / d, and the scale error adds in quadrature. Example: a 30 mm feature spanning 200 px with σ_px = 1 gives 0.71% (0.21 mm). E1 measured 0.7% RMS, consistent with this.

**LLM confidence.** Do not convert model self-reports into numbers. No calibration data for any candidate model was found (unknown). Treat any model confidence as an ordinal hint for ordering questions.

**Compile rules (enforced in code):**

| Level | Can enter the feature tree? |
|---|---|
| `confirmed` | Yes |
| `measured` with sigma within 1% of value, and `referenceSizeConfirmed` = true, after plan review | Yes |
| `read` (OCR text, not yet confirmed) | No. Requires confirmation |
| `estimated` or `assumed` | No. Blocks the step and generates a question |

The UI shows value, unit, level, ±sigma, the image region that supports it, and the calibration's `scaleErrorPct` and `validFor`.

---

## 9. Typed modelling plan

The types below are in `poc/P0-13/plan-types/modelling-plan.ts`. They type-check with `poc/P0-13/plan-types/tsconfig.json` against the repo's strict base config (`tsc` 5.9.3; exit 0). A smoke test in `modelling-plan.check.ts` runs under Node 25 and confirms that `blockedMeasurementIds` blocks an `assumed` value and does not block a `measured` value awaiting confirmation.

Design rules: units are fixed to millimetres and degrees; provenance is ordered; ParamRef points at measurements, not raw numbers, so a value has exactly one source; PlanStep kinds mirror the spec 9.1 tool names; validation is data, not exceptions.

```ts
export type ImageRole =
  | 'photo'
  | 'hand_sketch'
  | 'dimensioned_drawing'
  | 'orthographic_view'
  | 'cad_screenshot'
  | 'mesh_file';

export interface SourceImage {
  id: string;
  role: ImageRole;
  /** Hash of the original bytes, so a plan can be checked against its input. */
  sha256: string;
  widthPx: number;
  heightPx: number;
  /** Camera metadata when present. Treat as a hint, never as a calibration. */
  exif?: { focalLengthMm?: number; focalLength35mmEquiv?: number };
  viewLabel?: 'front' | 'top' | 'right' | 'iso' | 'section' | 'unknown';
}

/** Units are fixed to millimetres inside the plan; angles are degrees. */
export type Unit = 'mm' | 'deg' | 'count';

export type ConfidenceLevel =
  | 'confirmed'   // user typed or accepted the value
  | 'read'        // printed text read by OCR and matched to a feature; user has not yet confirmed
  | 'measured'    // computed from image geometry with a calibration whose error is bounded
  | 'estimated'   // model or heuristic guess with no calibrated error
  | 'assumed';    // default or placeholder

export interface Confidence {
  level: ConfidenceLevel;
  /** One-sigma uncertainty in the same unit as the value, when it is known. */
  sigma?: number;
  /** Explicit interval when the method gives one. */
  interval?: [number, number];
}

export type Provenance =
  | { kind: 'user_entered'; at: string }
  | { kind: 'ocr'; imageId: string; bboxPx: [number, number, number, number]; engine: string; engineVersion: string; rawText: string }
  | { kind: 'cv_measure'; imageId: string; method: 'two_point' | 'homography' | 'circle_fit' | 'ellipse_fit' | 'primitive_fit' | 'mesh_bounds'; calibrationId: string | null; inputRefs: string[] }
  | { kind: 'llm_estimate'; provider: string; model: string; promptHash: string; evidenceText?: string }
  | { kind: 'default'; reason: string };

export interface Measurement {
  id: string;
  /** Human name, for example "handlebar_bore_diameter". */
  name: string;
  quantity: 'length' | 'diameter' | 'radius' | 'angle' | 'thickness' | 'spacing' | 'count';
  value: number;
  unit: Unit;
  confidence: Confidence;
  /** Ordered: provenance[0] is the primary source. Several entries are allowed when sources agree. */
  provenance: [Provenance, ...Provenance[]];
  status: 'proposed' | 'needs_confirmation' | 'confirmed' | 'rejected';
  tolerance?: { plus: number; minus: number; source: 'user' | 'drawing' | 'default' };
}

export type CalibrationMethod =
  | 'two_point'          // user marks two points at a known distance on the same depth plane
  | 'known_diameter'     // user marks a circle of known diameter on the same depth plane
  | 'planar_homography'  // four or more points on a measured planar reference
  | 'drawing_dimensions' // scale comes from printed dimensions, not from pixels
  | 'mesh_native';       // mesh coordinates are already in mm

export interface Calibration {
  id: string;
  imageId: string;
  method: CalibrationMethod;
  /** Used for same-depth planes: mm per pixel at the reference. */
  mmPerPx?: number;
  /** Row-major 3x3 map from plane millimetres (x, y, 1) to image pixels (u, v, w). */
  homography?: [number, number, number, number, number, number, number, number, number];
  references: Array<{ imagePx: [number, number]; worldMm?: [number, number]; knownMm?: number; sigmaPx: number }>;
  /** Mean reprojection residual in px, when a fit was done. */
  residualPx?: number;
  /** Propagated one-sigma scale error in percent, computed by code, never by the model. */
  scaleErrorPct: number;
  /** Where the calibration is valid. Two-point is only valid for features at the reference depth. */
  validFor: 'reference_plane' | 'same_depth_as_reference' | 'drawing_sheet';
  /** The user must have confirmed the physical size of the reference. */
  referenceSizeConfirmed: boolean;
}

export interface EvidenceRef {
  imageId: string;
  kind: 'bbox' | 'polygon' | 'line' | 'circle' | 'point';
  /** Flat pixel coordinates appropriate to kind. */
  coordsPx: number[];
}

export interface PlanElement {
  id: string;
  label: string;
  role: 'profile' | 'base' | 'boss' | 'cut' | 'hole' | 'hole_pattern' | 'fillet' | 'chamfer' | 'reference_geometry';
  evidence: EvidenceRef[];
}

export type ParamRef = { measurementId: string } | { literal: number | string | boolean };

/** Each kind maps to a tool name in spec section 9.1. */
export type PlanStepKind =
  | 'create_sketch'
  | 'add_sketch_geometry'
  | 'add_constraint'
  | 'create_extrusion'
  | 'create_revolve'
  | 'create_hole'
  | 'create_fillet'
  | 'create_chamfer'
  | 'pattern'
  | 'mirror';

export interface PlanStep {
  id: string;
  kind: PlanStepKind;
  elementId: string;
  dependsOn: string[];
  params: Record<string, ParamRef>;
  rationale: string;
}

export interface ClarificationQuestion {
  id: string;
  priority: 'blocking' | 'important' | 'optional';
  text: string;
  /** Measurement or step ids that cannot be finalised until this is answered. */
  affects: string[];
  answer:
    | { kind: 'number'; unit: 'mm' | 'deg' | 'count'; min?: number; max?: number }
    | { kind: 'choice'; options: string[] }
    | { kind: 'boolean' }
    | { kind: 'image_region'; imageId: string };
}

export interface ValidationResult {
  check: string;
  ok: boolean;
  detail?: string;
}

export interface ModellingPlan {
  schema: 'sketch-studio.modelling-plan';
  version: 1;
  id: string;
  createdAt: string;
  sourceImages: SourceImage[];
  calibrations: Calibration[];
  measurements: Measurement[];
  elements: PlanElement[];
  steps: PlanStep[];
  questions: ClarificationQuestion[];
  validation: ValidationResult[];
  generator: { provider: string; model: string; promptHash: string };
}

/**
 * Compile gate. A step may be executed only when every measurement it reads is confirmed,
 * or measured with a bounded sigma and the user has accepted the plan. Anything else is blocked.
 */
export function blockedMeasurementIds(plan: ModellingPlan): string[] {
  const readsOf = (step: PlanStep): string[] =>
    Object.values(step.params).flatMap((p) => ('measurementId' in p ? [p.measurementId] : []));
  const needsUser = new Set(
    plan.measurements
      .filter((m) => m.status !== 'confirmed' && (m.confidence.level === 'estimated' || m.confidence.level === 'assumed' || m.confidence.level === 'read'))
      .map((m) => m.id),
  );
  return [...new Set(plan.steps.flatMap(readsOf))].filter((id) => needsUser.has(id));
}
```

**Open points in the types:** `measured` values are not gated on sigma in the function above; the compile rule in section 8 adds the 1% check and `referenceSizeConfirmed`, which belong in the compiler, not in the type. Also, the `ModellingPlan` should be validated at runtime with a schema library (for example Zod, if the project adopts it; the choice is unknown).

---

## 10. Questions to ask the user

Ordered by priority. Every question maps to a `ClarificationQuestion` with a typed answer. A question is **blocking** if the feature cannot be built without it.

| Priority | Question | Why | Answer type |
|---|---|---|---|
| Blocking | Is there a reference of known size in the photo? If so, what is its size, and was it measured with a calliper? (Offer: printed target, ruler, coin, A4 sheet) | Scale. Nominal A4 is ±2 mm | number (mm), boolean (measured) |
| Blocking | Are the reference and the feature on the same surface? | Chooses two-point or homography, and their validity | boolean |
| Blocking | Which feature must fit, and what is its critical dimension? | Only the fit-critical value needs precision | choice or image_region |
| Blocking | How thick is the part? (Not visible in a flat photo.) | Extrusion depth cannot be measured from a profile photo | number (mm) |
| Blocking | Are printed dimensions on this drawing authoritative, and in mm? | Units and source of truth for drawings | choice (mm, inch, other) and boolean |
| Important | Do these views show the same part? Which view is the front? | View correspondence for multi-view input | choice and image_region |
| Important | What is the fit requirement: clearance, press, or cosmetic? | Sets the tolerance that matters | choice |
| Important | Are the holes through, or blind to a stated depth? | Hole feature type | choice and number |
| Important | Are the holes evenly spaced or symmetric? How many? | Pattern detection | boolean and count |
| Optional | Material, or print orientation (for 3D printing)? | Manufacturing constraints (spec 11) | choice |
| Optional | Are fillets or chamfers present, and at what radius? | Edge treatments are often invisible at photo scale | number (mm) |

Rule (spec 10.4 and Phase 7): when a blocking question is open, the plan may be shown and edited, but steps that read the unanswered measurement cannot be compiled.

---

## 11. Test-fixture strategy with known dimensions

Principle: every fixture carries ground truth that does not come from the system under test. Ground truth is either exact by construction (synthetic) or measured independently (calliper, drawing dimension printed by a generator).

| Tier | Fixture | Ground truth | Tests | Notes |
|---|---|---|---|---|
| F0 | Analytic unit tests: homography, two-point, circle fit, error propagation | Exact | Numerical correctness | Deterministic, fast, in CI. The POC's `calib-error-mc.mjs` contains the geometry used here |
| F1 | Rendered synthetic photos: known parts (plates with holes, brackets, slots), pinhole camera with distortion, blur, noise, JPEG | Exact by construction | Calibration methods, σ coverage, parallax and depth failures, sweeps of tilt and noise | Rendering must use a camera model with k1 and k2. Include failure cases on purpose |
| F2 | Physical targets: printed planar target with a caliper-measured distance, plus 3D-printed coupons with holes Ø3 to 12 mm, slots and plate thicknesses | Calliper (resolution inferred at about 0.02 mm; accuracy not verified) | Real-photo error budget | Photos at 0°, 30°, 55° tilt and under two lighting conditions |
| F3 | Drawings: dimensioned drawings generated from known models, exported as PDF and PNG at 150 and 300 dpi, plus printed and scanned copies | Printed numbers are the generator's input | OCR accuracy, dimension to geometry linking | Author fixtures ourselves. The Fusion 360 Gallery is non-commercial research only (its LICENSE.md): use it, if at all, for internal research and never ship it |
| F4 | Hand sketches: drawn with a ruler, dimensions written on | Drawn dimensions | Feature count, intent, sketch import with user dimensions | Measures intent, not dimensions |
| F5 | Meshes: exported from known features, with tessellation tolerances stated | Exact design values | Primitive fit radius and position error against tessellation tolerance | Tests RANSAC, v1.1 |

**Metrics and gates (proposed; for Opus to set):**

- Dimension error: |estimate − truth| ≤ max(0.1 mm, 1%) on F1 and F2 for calibrated cases.
- Coverage of stated sigma: at least 95% of values have |error| ≤ 2σ. This checks whether the error bars are honest. It is the most important metric.
- Zero dimensions accepted without evidence (no OCR box, no measured provenance) on any fixture.
- At least 95% of withheld blocking dimensions produce a question, rather than a value.
- Compile gate: 100% of steps reading an unconfirmed value are blocked in the tests.
- Failure-case fixtures must fail visibly: two-point across depth, uncorrected distortion, and an unmeasured A4 reference should each produce a warning or a block.

**Fixture licences.** Ship no third-party dataset or weights in the product. Keep fixtures generated by us, or from permissive sources. Record each source's licence in the P0-14 licence audit.

---

## 12. Version one scope

**Version one includes (Phase 7):**

1. Image attachments in the assistant, with role classification (photo, drawing, sketch, screenshot).
2. Multimodal provider support through the spec 5.5 abstraction. Default: llama.cpp with a vision model that has been benchmarked on our fixtures (Qwen2.5-VL-7B class is the candidate; its 7B licence is Apache-2.0). Anthropic and OpenAI adapters when the user configures them.
3. Dimension extraction from dimensioned drawings: OCR candidates, linked to geometry, confirmed by the user.
4. Calibration: two-point (same-depth only) and planar homography from a printed or measured reference, with `scaleErrorPct` shown.
5. Profile extraction from one calibrated photo or one drawing view: closed contours to sketch geometry, with the user's thickness.
6. Hole detection from circles, with a confirmed diameter.
7. Plan review UI: accept, edit, reject per step, with the compile gate and undo (spec 9.4).
8. Validation: `validate_solid` and silhouette IoU against the input profile.
9. The fixture suite (F0 to F3) and its metrics.

**Version one excludes:**

- Multi-photo 3D reconstruction (v2).
- Single uncalibrated photo to a 3D shape. Only a sketch with questions is allowed.
- Freeform or organic shapes.
- Hand-sketch to 3D (2D sketch import with user dimensions only).
- Mesh to feature tree (v1.1, with primitive fitting).
- Orthographic views without dimension text (v1.5).
- Learned end-to-end image-to-CAD models in the product (licence and sim-to-real).
- Thread, fit and GD&T inference from images. The spec 6.5 threads are in the CAD workspace, not in image inference.
- Cloud-only inference. Local-first is the default (spec 5.5).

**Milestones (proposed):** M1, the fixture suite and calibration with error bars (F0 to F2). M2, drawing OCR and linking with confirmation (F3). M3, planar profile extraction and the plan UI (F1, F2). M4, validation and questions. Do not start M3 until M1's coverage metric passes.

---

## 13. Licence summary for the P0-14 audit

| Component | Licence | Obligation or limit |
|---|---|---|
| OpenCV, OpenCV.js | Apache-2.0 | Notices; no copyleft |
| Tesseract, tesseract.js, tesseract-core | Apache-2.0 | Notices |
| Tesseract language data (`@tesseract.js-data/eng`) | MIT (package) | Check the traineddata source's licence before shipping |
| ONNX Runtime Web | MIT | Notices |
| llama.cpp | MIT | Notices |
| Qwen2.5-VL-7B | Apache-2.0 (Hugging Face tag) | Notices. Verify GGUF conversions separately |
| Florence-2 | MIT (Hugging Face card) | Notices |
| SAM, SAM 2 | Apache-2.0 (repos) | Notices |
| Depth Anything V2 | **Small: Apache-2.0. Base and Large: CC-BY-NC-4.0** (README) | Use only Small in a product |
| Surya | Code Apache-2.0; **weights OpenRAIL-M (modified), revenue or funding cap** | Blocked for commercial use without a licence |
| CAD-Recode (code and weights) | **CC BY-NC 4.0** | Research only |
| cadrille (weights) | **CC BY-NC 4.0**; code Apache-2.0 | Research only for weights |
| Fusion 360 Gallery dataset | **Non-commercial research only** (LICENSE.md) | Research only; no redistribution |
| ABC dataset | Models owned by their creators; the ABC page points to Onshape's terms. An NYU archive record lists MIT (secondary) | Unknown for commercial use. Avoid |
| DeepCAD | MIT (repo) | Notices |
| Img2CAD | MIT (repo) | Notices |
| CAD-Coder code | Apache-2.0 (repo). Data and weights unknown | Notices. Data unknown |
| Open3D, PCL, trimesh, manifold-3d | MIT, BSD, MIT, Apache-2.0 | Notices (offline tools unless adopted) |
| eDOCr and eDOCr2 | MIT | Notices. Python server-side |
| jsfeat, image-js, photon-rs, imagetracerjs, jscanify | MIT, MIT, Apache-2.0, Unlicense, MIT | Notices |

---

## 14. Unknowns and follow-up missions

1. **Whitelisted OpenCV.js build size.** Build with `build_js.py --build_wasm --disable_single_file --config <whitelist>` once the Emscripten toolchain is available. Size of the official docs build is known only as an upper bound.
2. **Run the official OpenCV.js build** and confirm ArUco and the calibration functions. Blocked this session by the permission classifier. Needs the user's approval for running downloaded artifacts.
3. **OCR accuracy on F3 drawings** for Tesseract.js, PaddleOCR and eDOCr2. Requires downloading language data or models, which needs user approval.
4. **VLM dimension-reading accuracy** on F2 and F3. Requires local model downloads; needs approval.
5. **Real-photo error budget** on F2. This is the number that decides v1's accuracy claims.
6. **Licence of GGUF conversions** of Qwen2.5-VL and of the 3B and 72B models: unknown.
7. **Full text of eDOCr2 and the Ortho2CAD IoU table**: not read (PDF extraction failed for eDOCr2; Ortho2CAD only the abstract was read).
8. **CAD-Coder GenCAD-Code data licence and model weights licence**: unknown.
9. **Browser-capable mesh primitive fitting** in a maintained library: none found; the RANSAC route is our own code.
10. **Calibration of LLM confidence** on this task: no data; do not use.

---

## 15. Sources

**Specification and project**
- `ai_native_parametric_cad_spec.md`, sections 4.8, 5.5, 9.1, 9.4, 10, 15 (Phase 7): local file.
- `docs/DECISIONS.md` ADR-001 (planegcs), ADR-002 (occt-wasm): local file.

**Standards and references**
- W3C, PROV-O: The PROV Ontology, Recommendation 30 April 2013. https://www.w3.org/TR/prov-o/
- Criminisi, Reid, Zisserman, "Single View Metrology", IJCV 40(2), 2000. https://doi.org/10.1023/A:1026598000963
- Schnabel, Wahl, Klein, "Efficient RANSAC for Point-Cloud Shape Detection", CGF 26(2), 2007. https://diglib.eg.org/handle/10.2312/CGF.v26i2pp214-226
- ISO 216 tolerances, as cited by Markus Kuhn (citing ISO 216:1975). https://www.cl.cam.ac.uk/~mgk25/iso-paper.html

**OpenCV**
- Repository licence (Apache-2.0) and release 5.1.0 (published 2026-11-06): https://github.com/opencv/opencv (GitHub API)
- findHomography declaration and doc comment: https://github.com/opencv/opencv/blob/5.1.0/modules/geometry/include/opencv2/geometry/3d.hpp
- JS build tooling: https://github.com/opencv/opencv/blob/5.1.0/platforms/js/build_js.py
- JS function whitelist: https://github.com/opencv/opencv/blob/5.1.0/platforms/js/opencv_js.config.py
- JS setup doc (single file, `--disable_single_file`): https://docs.opencv.org/5.x/d4/da1/tutorial_js_setup.html (returned 403 to the fetch tool; read from the 5.1.0 source as `doc/js_tutorials/js_setup/js_setup/js_setup.markdown`)
- Official docs artifacts (size only): https://docs.opencv.org/5.x/opencv.js and https://docs.opencv.org/4.12.0/opencv.js
- npm: https://www.npmjs.com/package/@techstark/opencv-js

**Browser and other libraries (licence and size)**
- Tesseract.js and tesseract.js-core (npm, Apache-2.0): https://www.npmjs.com/package/tesseract.js and https://www.npmjs.com/package/tesseract.js-core
- @tesseract.js-data/eng (npm, MIT): https://www.npmjs.com/package/@tesseract.js-data/eng
- ONNX Runtime Web (npm, MIT): https://www.npmjs.com/package/onnxruntime-web
- jsfeat (GitHub, MIT): https://github.com/inspirit/jsfeat
- image-js (npm, MIT), photon-rs (npm, Apache-2.0), imagetracerjs (npm, Unlicense), jscanify (npm, MIT)
- Tesseract (GitHub, Apache-2.0): https://github.com/tesseract-ocr/tesseract
- PaddleOCR (GitHub, Apache-2.0): https://github.com/PaddlePaddle/PaddleOCR
- Surya (GitHub; code Apache-2.0, weights OpenRAIL-M modified): https://github.com/datalab-to/surya
- docTR (Apache-2.0): https://github.com/mindee/doctr; EasyOCR (Apache-2.0): https://github.com/JaidedAI/EasyOCR
- eDOCr (MIT): https://github.com/javvi51/eDOCr; eDOCr2 (MIT): https://github.com/javvi51/edocr2
- llama.cpp (MIT), multimodal docs: https://github.com/ggml-org/llama.cpp and https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md
- Qwen2.5-VL (Apache-2.0 repo): https://github.com/QwenLM/Qwen2.5-VL; 7B model card (apache-2.0): https://huggingface.co/Qwen/Qwen2.5-VL-7B-Instruct
- Florence-2 base (MIT card): https://huggingface.co/microsoft/Florence-2-base
- Depth Anything V2 (README licence split): https://github.com/DepthAnything/Depth-Anything-V2
- SAM (Apache-2.0): https://github.com/facebookresearch/segment-anything; SAM 2: https://github.com/facebookresearch/sam2
- Manifold (Apache-2.0): https://github.com/elalish/manifold; manifold-3d on npm
- Open3D (MIT): https://github.com/isl-org/Open3D; PCL (BSD): https://github.com/PointCloudLibrary/pcl; trimesh (MIT): https://github.com/mikedh/trimesh

**Datasets and learned models**
- CAD-Recode repository and LICENSE.md (CC BY-NC 4.0): https://github.com/filaPro/cad-recode; project page https://cad-recode.github.io/
- CAD-Recode paper, arXiv 2412.14042 (ICCV 2025): https://arxiv.org/abs/2412.14042
- cadrille, arXiv 2505.22914; code (Apache-2.0): https://github.com/col14m/cadrille; weights card (cc-by-nc-4.0): https://huggingface.co/maksimko123/cadrille
- Img2CAD, arXiv 2408.01437; repo (MIT): https://github.com/qq456cvb/Img2CAD
- CAD-Coder, arXiv 2505.14646; repo (Apache-2.0): https://github.com/anniedoris/CAD-Coder
- CADPrompt / CADCodeVerify, arXiv 2410.05340
- Ortho2CAD, arXiv 2607.08891
- Blueprint2CAD, arXiv 2611.02433
- Florence-2 GD&T study, arXiv 2411.03707
- MechVQA, arXiv 2605.30794
- eDOCr 2023 (Frontiers in Manufacturing Technology): https://www.frontiersin.org/articles/10.3389/fmtec.2023.1154132
- Fusion 360 Gallery dataset and LICENSE.md (non-commercial research): https://github.com/AutodeskAILab/Fusion360GalleryDataset
- DeepCAD (MIT): https://github.com/ChrisWu1997/DeepCAD
- ABC dataset page: https://deep-geometry.github.io/abc-dataset/
- CadVLM, arXiv 2409.17457 (2024): https://arxiv.org/abs/2409.17457

---

**Limits of this document.** I did not read the full text of several papers (eDOCr2, Ortho2CAD beyond the abstract, CADPrompt beyond the abstract, MechVQA beyond the abstract, Img2CAD). Figures from those papers are labelled by the source I used. The Monte Carlo covers geometry and pixel noise only. Its numbers are not measurements on real photos.
