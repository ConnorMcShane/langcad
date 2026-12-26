# Viewport picking, selection and section (P0-10)

Date of research: 2026-12-14. Spec sections: 8 (viewport and shell) and 6.x for topology identity. Benchmark code: `apps/web/dev/bench/picking-bench.ts`, run from the dev page `/dev/viewport.html` (button "Picking benchmark"). Dev page is excluded from the production build.

Status: **measured in headless Chromium only.** The GPU was SwiftShader (software Vulkan), not a real discrete or integrated GPU. Read section 3 before drawing conclusions about GPU timings.

## 1. Recommendation

- **Pick with the BVH (three-mesh-bvh 0.10.1, MIT), not an id-buffer.** Per-query cost is in the tens of microseconds at 100k and 500k triangles, and it does not depend on a full scene render or a GPU readback. The BVH index is built off the main thread in a worker from the same positions and indices that are displayed.
- **Edges and vertices are picked from the display data, not the BVH.** Edge segments and vertex points are read from `DisplayMesh.edgePoints` and `DisplayMesh.vertices`, projected to pixels, and compared with a pixel tolerance (edge 5 px, vertex 8 px). Vertices win over edges, and edges win over faces, when they are within tolerance.
- **Occlusion is per candidate.** A candidate edge or vertex is rejected when a BVH ray from the eye to the candidate hits a face in front of it, with slack `max(2 * chordTolerance, modelScale * 1e-5, 1e-6)` (see section 3a). A depth slack on the pointer ray was tried first and failed on tilted faces (an edge on a tilted face was rejected), so it was dropped.
- **Selection holds range keys only.** `SelectionItem` is a discriminated union (`reference | body | face | edge | vertex`) with `bodyId` and `index`. Triangle indices are never stored. A face is resolved from a triangle through `faceOfTriangle` over sorted face ranges.
- **Section is one plane.** It is a three.js clipping plane with a stencil-based cap. Kept side is `dot(p, n) <= offset`. The plane is shared by all bodies.

## 2. Approach

| Concern | Choice | Why |
| --- | --- | --- |
| Shaded faces | `MeshStandardMaterial` per body, with `onBeforeCompile` reading a per-face highlight `DataTexture` through a per-vertex face id | One draw call per body, and highlight changes do not rebuild geometry |
| Crisp edges | `LineSegments2` with `LineMaterial` (screen-space width in px) | Native `LineBasicMaterial` is 1 px on most platforms |
| Vertices | `Points` with a disc texture, 5 px base, 9 px highlighted | Shown when "all vertices" is on or when the body is hovered or selected |
| Picking index | `MeshBVH` with `indirect: true`, so the render index is not reordered and `hit.faceIndex` is the original triangle | Face ids map straight onto the display ranges |
| Index build | Worker (`pick-index.worker.ts`), serialized roots transferred; sync fallback when no `Worker` | 110 ms at 500k triangles is too long for the main thread |
| Replace body | Diffed by object identity; the old `BodyVisual` disposes its own `ResourceTracker` before the new one is built | Other bodies are not rebuilt, and 50 replaces leave the GPU counts unchanged (e2e) |
| Hover | Coalesced to one pick per frame (`hoverDirty` then `tick`) | No per-pointer-move React render, and no per-frame React render |
| Section cap | `MeshStandardMaterial` with `stencilWrite`, back faces `IncrementWrap`, front faces `DecrementWrap`, cap plane with `NotEqualStencilFunc` 0 | Caps any closed mesh without computing cross-sections |

Pick priority: vertex > edge > face > body. Origin and reference plane items win only if they are nearer than the surface along the pointer ray. Filters (face, edge, vertex, body) are applied before the priority check, so a disabled kind never blocks another.

## 3. Measurements

Environment: headless Chromium 160 (Playwright), SwiftShader ANGLE renderer, canvas 900 x 700, 300 deterministic samples per case (mulberry32 seed 12345) in the central 60% of the canvas. Mesh: `uvSphere` fixtures (`dev/fixtures/uv-sphere.ts`), all samples hit.

| Case | Triangles | Vertices | Faces | Generate | BVH build | BVH memory | BVH query median / P95 / mean | ID buffer setup | ID buffer memory | ID buffer query median / P95 / mean | Agreement |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- | ---: |
| 100k sphere | 100,352 | 53,824 | 64 | 27 ms | 24 ms | 1.29 MB | 0 / 100 / 9.7 us | 1.6 ms | 5.26 MB | 6,100 / 6,500 / 6,298 us | 300 / 300 |
| 500k sphere | 500,000 | 260,100 | 100 | 101 ms | 110 ms | 6.55 MB | 0 / 100 / 13.0 us | 3.5 ms | 6.08 MB | 25,900 / 34,700 / 27,268 us | 299 / 300 |

Notes on these numbers:

- **Timer clamp.** Chromium clamps `performance.now()` to 100 us in this context, so BVH query times are a resolution floor. The median of 0 us means "below the clamp". The means are the honest figure to quote, and they are order-of-magnitude only.
- **ID buffer is pessimistic here.** Each query renders the full scene into a 1 px target and reads it back with `readRenderTargetPixels`, which stalls the pipeline. SwiftShader makes the render itself expensive, so the absolute ID-buffer numbers would be lower on a real GPU. The readback stall is still a per-query synchronous cost on any GPU. A real-GPU run was not done; it is the first open item.
- **Agreement 299/300 at 500k.** One sample disagreed. The most likely cause is a sample on or near a silhouette, where the rasterised pixel centre and the continuous ray pick different triangles. This was not individually inspected. It is recorded as a known difference, not a bug.
- **BVH build cost.** 110 ms at 500k on the main thread is what the worker avoids. Build is not on the pointer path.
- **Memory.** The BVH is about 1.3 MB per 100k triangles. The ID buffer costs the render target (about 5 to 6 MB at 900 x 700 RGBA) on top of the scene's own resources, and it does not scale with triangles.

### Decision

The BVH is chosen for these reasons:

1. Its query cost is independent of the render pipeline and of the GPU, so it behaves the same on integrated GPUs and in headless CI.
2. It returns the exact triangle (and so the exact face range) for a continuous ray, not a rasterised pixel.
3. It gives a distance along the ray, which the candidate occlusion test and the reference-item comparison need. An ID buffer gives only the id.
4. Memory grows with triangles, but it is a few MB at the sizes measured and it can be built off the main thread.

The ID buffer stays as a fallback candidate only. If a real-GPU run shows the ID buffer is faster by more than about 5x for a 500k case, revisit this decision, since it would also need a second render pass.

### Hover cost on the 500k fixture (review fix 9)

A pick was timed in the page over 40 pointer positions on the 500k sphere, using the same `pickAt` path as hover. Median 0.5 ms, p95 2.2 ms, worst 5.2 ms (one sample). The scan is linear in vertices and segments. Median and p95 are under the 4 ms budget, so screen-bound culling was not added. It is the next step if a body above about 1M vertices shows a p95 above 4 ms.

## 3a. Occlusion and keys after review

- **Slack** is `max(2 * chordTolerance, modelScale * 1e-5, 1e-6)`. It no longer scales with the 1e5 back-off distance (which gave 10 mm, enough to see through a 5 mm plate). Orthographic rays start at the near plane, so surfaces in front of it do not occlude.
- **Section cap** is an occluder. A point behind the cut is hidden only where the cut passes through a closed solid. Parity of distinct crossings (shared-edge hits counted once) decides it, so a through-hole stays see-through.
- **Stable keys.** Faces, edges and vertices may carry an optional key, unique within the body. A selection or hover stores the key with the index. On a replace it is re-found by key, or dropped if it has no key or the key is gone. The fixtures show this: a replace that reverses face order keeps the top face selected.
- **Reference planes** ignore hits at the camera near distance. A plane through the eye gives a zero-distance hit, which would otherwise steal clicks.
- **Worker.** A worker error rejects its pending builds and discards the worker. The next build starts a new one. A second failure rejects that build. A new build for a body supersedes the queued ones, and the worker is told to skip them.

## 4. Tessellation quality and adaptive quality

- The display mesh carries `chordTolerance` (mm). The fixtures use 0.05 mm. Chord error is the largest distance between a true curved edge and its polyline. It is also the basis of the occlusion slack.
- **Picking uses the displayed mesh.** Faces and edges pick exactly what is drawn, so a pick can never land on geometry the user cannot see. Changing the tessellation changes the picking mesh too.
- **Adaptive advice.** Choose the chord tolerance from the screen, not from a fixed size. A starting rule: `chordTolerance = clamp(k * worldUnitsPerPixel, minTol, maxTol)` with `k` about 0.5 to 1 px. Re-tessellate only when the camera zoom changes by a factor of two or more, and debounce it to the end of the gesture so orbiting is not interrupted.
- **Keep edges and vertices at full resolution.** Edge polylines should follow the same tolerance as faces, so that the 5 px edge tolerance is not spent on chord error. An edge tessellated too coarsely will be picked at the wrong place.
- **Big meshes.** 500k triangles is near the upper bound for an interactive first pass here. For larger parts, pick the BVH on a decimated proxy only for hover, and use the full index for the click.
- **Section.** The cap is sized from the content bounds. It is not computed from the mesh, so coarse tessellation does not change the cap outline.

## 5. Environment notes

- Node was briefly broken on the coordinator's machine by a Homebrew upgrade (missing `libsimdutf` dylib). The repair was done outside this worktree. No brew commands were run for this work, and no runtime workarounds were kept.
- The e2e suite runs on port 5199 (`CAD_DEV_PORT`). Port 5173 was not used.

## 6. Open items

- Real-GPU benchmark run (integrated and discrete) to confirm the ID-buffer cost.
- Inspect the single 500k disagreement sample.
- Adaptive re-tessellation is advice only; it is not implemented.
