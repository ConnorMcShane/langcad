import { MODEL_UNIT } from '@cad/config';
import {
  findReferencePlane,
  ORIGIN_ID,
  ORIGIN_PLANE_SIZE,
  type ReferenceId,
} from '../../model/reference-geometry';
import { useWorkspace } from '../../state/workspace-store';
import { EmptyState } from '../../ui/EmptyState';
import { runViewportCommand } from '../../viewport/viewport-registry';

/**
 * Properties tab. Shows the selected reference item. Feature parameters will
 * appear here once features exist (Phase 2 onwards).
 */
export function PropertiesPanel() {
  const selection = useWorkspace((s) => s.selection);

  if (!selection) {
    return (
      <EmptyState
        icon="sliders"
        title="Nothing selected"
        body="Select an item in the feature tree, or click the origin or a plane in the viewport. Feature parameters will show here once features exist."
      />
    );
  }

  if (selection === ORIGIN_ID) {
    return (
      <PropertyCard
        title="Origin"
        subtitle="Reference point"
        rows={[
          ['Position', `0, 0, 0 ${MODEL_UNIT}`],
          ['Axes', 'X, Y, Z (right-handed, Z up)'],
        ]}
        action={{ label: 'Isometric view', run: () => runViewportCommand({ type: 'view', view: 'iso' }) }}
      />
    );
  }

  return <PlanePropertyCard id={selection} />;
}

function PlanePropertyCard({ id }: { id: ReferenceId }) {
  const plane = findReferencePlane(id);
  if (!plane) {
    return (
      <EmptyState
        icon="target"
        title="Selection not found"
        body="The selected item no longer exists. Select another item in the feature tree."
      />
    );
  }
  const normal = plane.normal.map((v) => (v < 0 ? `−${Math.abs(v)}` : v === 0 ? '0' : `+${v}`)).join(' ');
  return (
    <PropertyCard
      title={`${plane.label} (${plane.plane} plane)`}
      subtitle="Reference plane"
      rows={[
        ['Normal', normal],
        ['Origin', `0, 0, 0 ${MODEL_UNIT}`],
        ['Extent', `${ORIGIN_PLANE_SIZE} × ${ORIGIN_PLANE_SIZE} ${MODEL_UNIT}`],
      ]}
      action={{
        label: `Look at ${plane.label.toLowerCase()} plane`,
        run: () => runViewportCommand({ type: 'view', view: plane.view }),
      }}
    />
  );
}

function PropertyCard({
  title,
  subtitle,
  rows,
  action,
}: {
  title: string;
  subtitle: string;
  rows: [string, string][];
  action: { label: string; run: () => void };
}) {
  return (
    <div className="property-card">
      <div className="property-head">
        <span className="property-kind">{subtitle}</span>
        <h3>{title}</h3>
      </div>
      <dl className="property-list">
        {rows.map(([k, v]) => (
          <div className="property-row" key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="property-actions">
        <button type="button" className="btn" onClick={action.run}>
          {action.label}
        </button>
      </div>
    </div>
  );
}
