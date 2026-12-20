import type { ToolKind } from '../tools/types';

/**
 * Inline SVG for each sketch tool, drawn on a 24 px grid. The strokes are one
 * weight; the small points at the geometry's vertices carry class `sk-pt` and
 * are drawn in the accent colour, as in the Onshape arrangement. These are our
 * own drawings, not Onshape artwork.
 */
const PATHS: Record<ToolKind, string> = {
  fillet: '<path d="M4 20V12a8 8 0 0 1 8-8h8"/><path d="M4 20v-2" stroke-dasharray="1.5 1.5"/>',
  chamfer: '<path d="M4 20V9l5-5h11"/>',
  offset: '<path d="M4 8h12v12" stroke-dasharray="2 2"/><path d="M8 4h12v12"/>',
  mirror: '<path d="M12 3v18" stroke-dasharray="2 2"/><path d="M9 8l-5 8h5z"/><path d="M15 8l5 8h-5z"/>',
  patternLinear: '<path d="M3 12h18" stroke-dasharray="1.5 1.5"/><circle class="sk-pt" cx="4" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="20" cy="12" r="2.2"/>',
  patternCircular: '<circle cx="12" cy="12" r="8" stroke-dasharray="2 2"/><circle class="sk-pt" cx="12" cy="12" r="1.7"/><circle cx="12" cy="4" r="2"/><circle cx="19.5" cy="15.5" r="2"/><circle cx="4.5" cy="15.5" r="2"/>',
  point: '<circle class="sk-pt" cx="12" cy="12" r="2.6"/>',
  line: '<path d="M5 19L19 5"/><circle class="sk-pt" cx="5" cy="19" r="1.7"/><circle class="sk-pt" cx="19" cy="5" r="1.7"/>',
  polyline:
    '<path d="M3 18l6-10 5 6 7-8"/><circle class="sk-pt" cx="3" cy="18" r="1.5"/><circle class="sk-pt" cx="9" cy="8" r="1.5"/><circle class="sk-pt" cx="14" cy="14" r="1.5"/><circle class="sk-pt" cx="21" cy="6" r="1.5"/>',
  spline:
    '<path d="M3 18C7 18 6 6 11 8S16 19 21 6"/><circle class="sk-pt" cx="3" cy="18" r="1.5"/><circle class="sk-pt" cx="9" cy="8" r="1.5"/><circle class="sk-pt" cx="14" cy="14" r="1.5"/><circle class="sk-pt" cx="21" cy="6" r="1.5"/>',
  text: '<path d="M4 6h16M12 6v13M8 19h8"/><path d="M4 6l2-2 2 2M16 6l2-2 2 2"/>',
  rectangleCorner: '<rect x="4" y="6" width="16" height="12"/><circle class="sk-pt" cx="4" cy="6" r="1.5"/><circle class="sk-pt" cx="20" cy="18" r="1.5"/>',
  rectangleRounded:
    '<path d="M8 5h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z"/><circle class="sk-pt" cx="5" cy="5" r="1.5"/><circle class="sk-pt" cx="19" cy="19" r="1.5"/>',
  rectangleCentre:
    '<rect x="4" y="6" width="16" height="12"/><path d="M12 9.5v5M9.5 12h5" stroke-dasharray="1.5 1.5"/><circle class="sk-pt" cx="12" cy="12" r="1.6"/>',
  circleCentre: '<circle cx="12" cy="12" r="7.5"/><circle class="sk-pt" cx="12" cy="12" r="1.7"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="9" ry="5.5"/><circle class="sk-pt" cx="12" cy="12" r="1.7"/><circle class="sk-pt" cx="21" cy="12" r="1.5"/>',
  circleThreePoint:
    '<circle cx="12" cy="12" r="7.5"/><circle class="sk-pt" cx="6.7" cy="6.7" r="1.5"/><circle class="sk-pt" cx="15.75" cy="5.5" r="1.5"/><circle class="sk-pt" cx="18.5" cy="15.75" r="1.5"/>',
  arcThreePoint:
    '<path d="M4 17Q12 3 20 17"/><circle class="sk-pt" cx="4" cy="17" r="1.5"/><circle class="sk-pt" cx="20" cy="17" r="1.5"/><circle class="sk-pt" cx="12" cy="10.5" r="1.5"/>',
  arcCentre:
    '<path d="M4 16A8 8 0 0 1 20 16"/><path d="M12 16L4 16" stroke-dasharray="1.5 1.5"/><circle class="sk-pt" cx="12" cy="16" r="1.7"/><circle class="sk-pt" cx="4" cy="16" r="1.5"/><circle class="sk-pt" cx="20" cy="16" r="1.5"/>',
  arcTangent: '<path d="M3 19h6"/><path d="M9 19a10 10 0 0 0 10-10"/><circle class="sk-pt" cx="3" cy="19" r="1.5"/><circle class="sk-pt" cx="9" cy="19" r="1.5"/>',
  slot: '<path d="M7 7h10a5 5 0 0 1 0 10H7a5 5 0 0 1 0-10z"/>',
  polygon: '<path d="M12 3.5l7.6 5.5-2.9 9H7.3l-2.9-9z"/><circle class="sk-pt" cx="12" cy="3.5" r="1.5"/>',
  trim: '<path d="M3 12h7M14 12h7"/><path d="M10 12h4" stroke-dasharray="1.5 1.5"/><path d="M12 4.5v15"/>',
  extend: '<path d="M3 12h10"/><path d="M13 12h6" stroke-dasharray="1.5 1.5"/><path d="M16.5 8.5l3.5 3.5-3.5 3.5"/><path d="M19.5 4.5v15"/>',
  copyEdges: '<path d="M4 18h16" stroke-dasharray="2 2"/><path d="M4 14V5h8"/><path d="M16 9l3 3-3 3"/><circle class="sk-pt" cx="4" cy="18" r="1.5"/><circle class="sk-pt" cx="20" cy="18" r="1.5"/>',
  construction:
    '<path d="M3 17L21 7" stroke-dasharray="3 2.5"/><circle class="sk-pt" cx="3" cy="17" r="1.5"/><circle class="sk-pt" cx="21" cy="7" r="1.5"/>',
  dimension: '<path d="M3 5v14M21 5v14M3 12h18"/><path d="M3 12l3.5-2.4v4.8zM21 12l-3.5-2.4v4.8z" fill="currentColor"/>',
  coincident: '<circle cx="9" cy="12" r="4.5"/><circle cx="15" cy="12" r="4.5"/><circle class="sk-pt" cx="12" cy="12" r="1.6"/>',
  pointOnCurve: '<circle cx="12" cy="12" r="7.5"/><circle class="sk-pt" cx="19.5" cy="12" r="1.6"/>',
  horizontal: '<path d="M3 14h18"/><path d="M3 9.5h18" stroke-dasharray="2 2"/><circle class="sk-pt" cx="3" cy="14" r="1.5"/><circle class="sk-pt" cx="21" cy="14" r="1.5"/>',
  vertical: '<path d="M14 3v18"/><path d="M9.5 3v18" stroke-dasharray="2 2"/><circle class="sk-pt" cx="14" cy="3" r="1.5"/><circle class="sk-pt" cx="14" cy="21" r="1.5"/>',
  parallel: '<path d="M4 20L12 4"/><path d="M10 20L18 4"/><circle class="sk-pt" cx="7" cy="12" r="1.3"/><circle class="sk-pt" cx="15" cy="12" r="1.3"/>',
  perpendicular: '<path d="M3 20h18"/><path d="M8 20V4"/><path d="M8 16h4v4" />',
  collinear: '<path d="M3 12h7M14 12h7"/><circle class="sk-pt" cx="3" cy="12" r="1.5"/><circle class="sk-pt" cx="10" cy="12" r="1.5"/><circle class="sk-pt" cx="14" cy="12" r="1.5"/><circle class="sk-pt" cx="21" cy="12" r="1.5"/>',
  tangent: '<circle cx="12" cy="11" r="6"/><path d="M3 17h18"/><circle class="sk-pt" cx="12" cy="17" r="1.5"/>',
  equal: '<path d="M4 8.5h16M4 15.5h16"/><circle class="sk-pt" cx="4" cy="8.5" r="1.4"/><circle class="sk-pt" cx="20" cy="15.5" r="1.4"/>',
  midpoint: '<path d="M3 16L21 8"/><circle class="sk-pt" cx="12" cy="12" r="1.8"/><circle cx="3" cy="16" r="1.2"/><circle cx="21" cy="8" r="1.2"/>',
  concentric: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle class="sk-pt" cx="12" cy="12" r="1.5"/>',
  symmetric: '<path d="M12 3v18"/><path d="M6 8h12" stroke-dasharray="2 2"/><circle class="sk-pt" cx="6" cy="8" r="1.7"/><circle class="sk-pt" cx="18" cy="8" r="1.7"/>',
  fixed: '<path d="M7 21h10"/><path d="M12 21v-7"/><circle cx="12" cy="10" r="4"/><circle class="sk-pt" cx="12" cy="10" r="1.2"/>',
};

/** Disclosure arrow for a split button's menu. */
export function SketchChevron() {
  return <svg className="sk-chevron" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M3 4.5l3 3 3-3" /></svg>;
}

export function SketchToolIcon({ kind }: { kind: ToolKind }) {
  return (
    <svg className="sk-tool-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: PATHS[kind] }} />
  );
}
