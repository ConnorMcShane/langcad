import { useStore } from 'zustand';
import { MODEL_UNIT } from '@cad/config';
import { findReferencePlane, ORIGIN_ID, ORIGIN_PLANE_SIZE, type ReferenceId } from '../../model/reference-geometry';
import { describeSelection, selectionKey, type SelectionItem } from '../../model/selection';
import { useWorkspace } from '../../state/workspace-store';
import { EmptyState } from '../../ui/EmptyState';
import { bodyCatalog } from '../../viewport/body-catalog';
import type { DisplayMesh, EdgeDescriptor, FaceDescriptor } from '../../viewport/display-mesh';
import { boundsOf, triangleCount, topologyCounts } from '../../viewport/display-mesh';
import { runViewportCommand } from '../../viewport/viewport-registry';
import type { Vec3 } from '../../viewport/camera-math';

/**
 * Properties tab. Shows the selection. Reference items show their frame. Body
 * topology shows facts from the display descriptors that the kernel supplies.
 * Feature parameters will appear here once features exist (Phase 2 onwards).
 */
export function PropertiesPanel() {
  const selection = useWorkspace((s) => s.selection);

  if (selection.length === 0) {
    return (
      <EmptyState
        icon="sliders"
        title="Nothing selected"
        body="Select an item in the feature tree or the viewport. Shift-click adds to the selection. Feature parameters will show here once features exist."
      />
    );
  }

  if (selection.length > 1) {
    return <MultiSelection items={selection} />;
  }

  return <SingleSelection item={selection[0]!} />;
}

function MultiSelection({ items }: { items: readonly SelectionItem[] }) {
  const primary = items[items.length - 1]!;
  return (
    <div className="property-stack">
      <div className="property-card">
        <div className="property-head">
          <span className="property-kind">Selection</span>
          <h3>{items.length} items selected</h3>
        </div>
        <ul className="selection-list" aria-label="Selected items">
          {items.map((item) => (
            <li key={selectionKey(item)}>{describeSelection(item, bodyName)}</li>
          ))}
        </ul>
        <p className="muted property-note">Showing the last item picked. Shift-click an item to remove it.</p>
      </div>
      <SingleSelection item={primary} />
    </div>
  );
}

function SingleSelection({ item }: { item: SelectionItem }) {
  if (item.kind === 'reference') return <ReferenceCard id={item.id} />;
  return <TopologyCard item={item} />;
}

function bodyName(bodyId: string): string {
  return bodyId;
}

function ReferenceCard({ id }: { id: ReferenceId }) {
  if (id === ORIGIN_ID) {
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
  const { frame } = plane;
  return (
    <PropertyCard
      title={`${plane.label} (${plane.plane} plane)`}
      subtitle="Reference plane"
      rows={[
        ['Sketch x', formatVector(frame.x)],
        ['Sketch y', formatVector(frame.y)],
        ['Normal', formatVector(frame.normal)],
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

/** Facts about a body, face, edge or vertex, read from the body's display descriptors. */
function TopologyCard({ item }: { item: Exclude<SelectionItem, { kind: 'reference' }> }) {
  const bodies = useStore(bodyCatalog, (s) => s.bodies);
  const mesh: DisplayMesh | undefined = bodies[item.bodyId];
  if (!mesh) {
    return (
      <EmptyState
        icon="target"
        title="Selection not found"
        body="The body for this selection has been removed. Select another item."
      />
    );
  }

  if (item.kind === 'body') return <BodyCard mesh={mesh} />;
  if (item.kind === 'face') {
    const face = mesh.faces[item.index];
    if (!face) return <MissingCard />;
    return <FaceCard mesh={mesh} index={item.index} descriptor={face.descriptor} triangles={face.triangleCount} />;
  }
  if (item.kind === 'edge') {
    const edge = mesh.edges[item.index];
    if (!edge) return <MissingCard />;
    return <EdgeCard mesh={mesh} index={item.index} descriptor={edge.descriptor} points={edge.pointCount} />;
  }
  if (item.index >= topologyCounts(mesh).vertices) return <MissingCard />;
  const x = mesh.vertices[item.index * 3] ?? 0;
  const y = mesh.vertices[item.index * 3 + 1] ?? 0;
  const z = mesh.vertices[item.index * 3 + 2] ?? 0;
  return (
    <PropertyCard
      title={`Vertex ${item.index + 1}`}
      subtitle={`Vertex · ${mesh.bodyId}`}
      rows={[['Position', formatVector([x, y, z]) + ` ${MODEL_UNIT}`]]}
      action={{ label: 'Isometric view', run: () => runViewportCommand({ type: 'view', view: 'iso' }) }}
    />
  );
}

function BodyCard({ mesh }: { mesh: DisplayMesh }) {
  const counts = topologyCounts(mesh);
  const b = boundsOf(mesh);
  const size = b
    ? formatVector([b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]])
    : '–';
  return (
    <PropertyCard
      title={mesh.bodyId}
      subtitle="Body"
      rows={[
        ['Faces', String(counts.faces)],
        ['Edges', String(counts.edges)],
        ['Vertices', String(counts.vertices)],
        ['Triangles', triangleCount(mesh).toLocaleString('en-US')],
        ['Bounding box', `${size} ${MODEL_UNIT}`],
      ]}
      action={{ label: 'Fit view', run: () => runViewportCommand({ type: 'fit' }) }}
    />
  );
}

function FaceCard({
  mesh,
  index,
  descriptor,
  triangles,
}: {
  mesh: DisplayMesh;
  index: number;
  descriptor: FaceDescriptor;
  triangles: number;
}) {
  const rows: [string, string][] = [
    ['Surface', surfaceLabel(descriptor.surface)],
    ['Area', `${formatNumber(descriptor.area)} mm²`],
    ['Centroid', `${formatVector(descriptor.centroid)} ${MODEL_UNIT}`],
    ['Triangles', triangles.toLocaleString('en-US')],
  ];
  if (descriptor.normal) rows.splice(2, 0, ['Normal', formatVector(descriptor.normal)]);
  if (descriptor.radius !== undefined) rows.push(['Radius', `${formatNumber(descriptor.radius)} ${MODEL_UNIT}`]);
  if (descriptor.axis) rows.push(['Axis', formatVector(descriptor.axis)]);
  // A planar face can be viewed straight on. Other faces have no single view direction, so they get no action.
  const normal = descriptor.normal;
  return (
    <PropertyCard
      title={`Face ${index + 1}`}
      subtitle={`Face · ${mesh.bodyId}`}
      rows={rows}
      action={
        normal
          ? { label: 'Look along face normal', run: () => runViewportCommand({ type: 'orient', direction: normal }) }
          : { label: 'Fit view', run: () => runViewportCommand({ type: 'fit' }) }
      }
    />
  );
}

function EdgeCard({
  mesh,
  index,
  descriptor,
  points,
}: {
  mesh: DisplayMesh;
  index: number;
  descriptor: EdgeDescriptor;
  points: number;
}) {
  const rows: [string, string][] = [
    ['Curve', curveLabel(descriptor.curve)],
    ['Length', `${formatNumber(descriptor.length)} ${MODEL_UNIT}`],
    ['Polyline points', String(points)],
  ];
  if (descriptor.radius !== undefined) rows.push(['Radius', `${formatNumber(descriptor.radius)} ${MODEL_UNIT}`]);
  if (descriptor.center) rows.push(['Centre', `${formatVector(descriptor.center)} ${MODEL_UNIT}`]);
  if (descriptor.direction) rows.push(['Direction', formatVector(descriptor.direction)]);
  const direction = descriptor.direction;
  return (
    <PropertyCard
      title={`Edge ${index + 1}`}
      subtitle={`Edge · ${mesh.bodyId}`}
      rows={rows}
      action={
        direction
          ? { label: 'Look along edge', run: () => runViewportCommand({ type: 'orient', direction }) }
          : { label: 'Fit view', run: () => runViewportCommand({ type: 'fit' }) }
      }
    />
  );
}

function MissingCard() {
  return (
    <EmptyState
      icon="target"
      title="Selection not found"
      body="The selected item no longer exists after the body changed. Select another item."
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

function surfaceLabel(kind: FaceDescriptor['surface']): string {
  return {
    plane: 'Plane',
    cylinder: 'Cylinder',
    cone: 'Cone',
    sphere: 'Sphere',
    torus: 'Torus',
    bspline: 'B-spline',
    other: 'Other',
  }[kind];
}

function curveLabel(kind: EdgeDescriptor['curve']): string {
  return {
    line: 'Line',
    circle: 'Circle',
    ellipse: 'Ellipse',
    bspline: 'B-spline',
    other: 'Other',
  }[kind];
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '–';
  return Number(value.toPrecision(4)).toString();
}

function formatVector(v: Vec3 | readonly number[]): string {
  return v.map((c) => formatNumber(c)).join(', ');
}
