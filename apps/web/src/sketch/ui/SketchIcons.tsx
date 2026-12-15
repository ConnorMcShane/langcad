import type { ToolKind } from '../tools/types';

/** Inline SVG for each sketch tool, drawn on a 24 px grid. */
const PATHS: Record<ToolKind, string> = {
  point: '<circle cx="12" cy="12" r="1.8" fill="currentColor"/>',
  line: '<path d="M5 19L19 5"/><circle cx="5" cy="19" r="1.4"/><circle cx="19" cy="5" r="1.4"/>',
  polyline: '<path d="M4 18l6-10 5 6 5-8"/>',
  rectangleCorner: '<rect x="4" y="6" width="16" height="12"/>',
  rectangleCentre: '<rect x="5" y="7" width="14" height="10"/><path d="M12 12h.01"/><path d="M9 12h6M12 9v6" stroke-dasharray="2 2"/>',
  circleCentre: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
  circleThreePoint: '<circle cx="12" cy="12" r="7"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="19" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="5" r="1.2" fill="currentColor"/>',
  arcThreePoint: '<path d="M5 17Q12 3 19 17"/><circle cx="5" cy="17" r="1.2" fill="currentColor"/><circle cx="19" cy="17" r="1.2" fill="currentColor"/>',
  arcCentre: '<path d="M5 12a7 7 0 0 1 14 0"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><path d="M12 12L19 12" stroke-dasharray="2 2"/>',
  arcTangent: '<path d="M3 18h7"/><path d="M10 18a8 8 0 0 0 8-8"/>',
  slot: '<path d="M8 7h8a5 5 0 0 1 0 10H8a5 5 0 0 1 0-10z"/>',
  polygon: '<path d="M12 4l7 5-2.7 8.5H7.7L5 9z"/>',
  construction: '<path d="M4 16L20 8" stroke-dasharray="3 2.5"/><circle cx="4" cy="16" r="1.4"/><circle cx="20" cy="8" r="1.4"/>',
  dimension: '<path d="M4 4v16M20 4v16"/><path d="M4 12h16"/><path d="M4 12l3.2-2.3v4.6zM20 12l-3.2-2.3v4.6z" fill="currentColor"/>',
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
