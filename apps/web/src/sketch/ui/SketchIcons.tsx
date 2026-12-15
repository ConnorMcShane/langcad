import type { ToolKind } from '../tools/types';

/**
 * Inline SVG for each sketch tool, drawn on a 24 px grid. The strokes are one
 * weight; the small points at the geometry's vertices carry class `sk-pt` and
 * are drawn in the accent colour, as in the Onshape arrangement. These are our
 * own drawings, not Onshape artwork.
 */
const PATHS: Record<ToolKind, string> = {
  point: '<circle class="sk-pt" cx="12" cy="12" r="2.6"/>',
  line: '<path d="M5 19L19 5"/><circle class="sk-pt" cx="5" cy="19" r="1.7"/><circle class="sk-pt" cx="19" cy="5" r="1.7"/>',
  polyline:
    '<path d="M3 18l6-10 5 6 7-8"/><circle class="sk-pt" cx="3" cy="18" r="1.5"/><circle class="sk-pt" cx="9" cy="8" r="1.5"/><circle class="sk-pt" cx="14" cy="14" r="1.5"/><circle class="sk-pt" cx="21" cy="6" r="1.5"/>',
  rectangleCorner: '<rect x="4" y="6" width="16" height="12"/><circle class="sk-pt" cx="4" cy="6" r="1.5"/><circle class="sk-pt" cx="20" cy="18" r="1.5"/>',
  rectangleCentre:
    '<rect x="4" y="6" width="16" height="12"/><path d="M12 9.5v5M9.5 12h5" stroke-dasharray="1.5 1.5"/><circle class="sk-pt" cx="12" cy="12" r="1.6"/>',
  circleCentre: '<circle cx="12" cy="12" r="7.5"/><circle class="sk-pt" cx="12" cy="12" r="1.7"/>',
  circleThreePoint:
    '<circle cx="12" cy="12" r="7.5"/><circle class="sk-pt" cx="6.7" cy="6.7" r="1.5"/><circle class="sk-pt" cx="15.75" cy="5.5" r="1.5"/><circle class="sk-pt" cx="18.5" cy="15.75" r="1.5"/>',
  arcThreePoint:
    '<path d="M4 17Q12 3 20 17"/><circle class="sk-pt" cx="4" cy="17" r="1.5"/><circle class="sk-pt" cx="20" cy="17" r="1.5"/><circle class="sk-pt" cx="12" cy="10.5" r="1.5"/>',
  arcCentre:
    '<path d="M4 16A8 8 0 0 1 20 16"/><path d="M12 16L4 16" stroke-dasharray="1.5 1.5"/><circle class="sk-pt" cx="12" cy="16" r="1.7"/><circle class="sk-pt" cx="4" cy="16" r="1.5"/><circle class="sk-pt" cx="20" cy="16" r="1.5"/>',
  arcTangent: '<path d="M3 19h6"/><path d="M9 19a10 10 0 0 0 10-10"/><circle class="sk-pt" cx="3" cy="19" r="1.5"/><circle class="sk-pt" cx="9" cy="19" r="1.5"/>',
  slot: '<path d="M7 7h10a5 5 0 0 1 0 10H7a5 5 0 0 1 0-10z"/>',
  polygon: '<path d="M12 3.5l7.6 5.5-2.9 9H7.3l-2.9-9z"/><circle class="sk-pt" cx="12" cy="3.5" r="1.5"/>',
  construction:
    '<path d="M3 17L21 7" stroke-dasharray="3 2.5"/><circle class="sk-pt" cx="3" cy="17" r="1.5"/><circle class="sk-pt" cx="21" cy="7" r="1.5"/>',
  dimension: '<path d="M3 5v14M21 5v14M3 12h18"/><path d="M3 12l3.5-2.4v4.8zM21 12l-3.5-2.4v4.8z" fill="currentColor"/>',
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
