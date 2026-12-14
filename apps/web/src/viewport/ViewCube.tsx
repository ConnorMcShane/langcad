import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import type { SceneViewport } from './scene-viewport';
import { runViewportCommand } from './viewport-registry';
import { buildCubeRegions, toCssMatrix3d, type CubeRegion } from './view-cube-math';

/** Built once at module load. The geometry is static; only the cube's rotation changes. */
const REGIONS: readonly CubeRegion[] = buildCubeRegions();

/**
 * DOM view cube with 6 faces, 12 edges and 8 corners, like Onshape. Edge and corner
 * hot zones keep every standard orientation reachable, even when a face is edge-on.
 * The viewport reports the camera orientation each rendered frame, and the cube is
 * re-oriented by writing its transform directly, so no React render happens while
 * the camera moves.
 */
export function ViewCube({ viewport }: { viewport: SceneViewport | null }): ReactNode {
  const cubeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = cubeRef.current;
    if (!viewport || !el) return;
    return viewport.onCameraFrame((frame) => {
      el.style.transform = toCssMatrix3d(frame.rows);
    });
  }, [viewport]);

  return (
    <nav className="view-cube" aria-label="View cube">
      <div className="cube-scene">
        <div className="cube" ref={cubeRef}>
          {REGIONS.map((region) => {
            const style: CSSProperties = {
              width: region.width,
              height: region.height,
              left: -region.width / 2,
              top: -region.height / 2,
              transform: region.transform,
            };
            return (
              <button
                key={region.key}
                type="button"
                className={`cube-region cube-${region.kind}`}
                style={style}
                aria-label={`${region.label} view`}
                title={`${region.label} view`}
                data-testid={`cube-${region.key}`}
                onClick={() => runViewportCommand({ type: 'orient', direction: region.direction })}
              >
                {region.kind === 'face' ? region.label : null}
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
