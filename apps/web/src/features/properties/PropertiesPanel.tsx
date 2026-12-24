import type { ReactNode } from 'react';
import { MATERIALS } from '@cad/document';
import type { SeenAs } from '@cad/engine/looks';
import { weigh, weightText } from '@cad/engine/parts';
import { PartLook } from './PartLook';
import { useStore } from 'zustand';
import { MODEL_UNIT } from '@cad/config';
import { modelling } from '../../modelling/runtime';
import { MeasurePanel } from '../../measure/MeasurePanel';
import { dependencyNames, featureStatus, owningFeature, featureKindLabel, rowKindOf } from '../../modelling/feature-model';
import { findReferencePlane, ORIGIN_ID, ORIGIN_PLANE_SIZE, type ReferenceId } from '../../model/reference-geometry';
import { describeSelection, selectionKey, type SelectionItem } from '../../model/selection';
import { useWorkspace } from '../../state/workspace-store';
import { EmptyState } from '../../ui/EmptyState';
import { bodyCatalog } from '../../viewport/body-catalog';
import type { DisplayMesh, EdgeDescriptor, FaceDescriptor } from '../../viewport/display-mesh';
import { boundsOf, volumeOf, triangleCount, topologyCounts } from '../../viewport/display-mesh';
import { runViewportCommand } from '../../viewport/viewport-registry';
import type { Vec3 } from '../../viewport/camera-math';

/**
 * Properties tab. Shows the selection. Reference items show their frame. Body
 * topology shows facts from the display descriptors that the kernel supplies,
 * and the feature that made it. With nothing selected, a feature picked in the
 * tree shows what it uses and what uses it.
 */
export function PropertiesPanel() {
  return (
    <>
      <MeasurePanel />
      <PropertiesContent />
    </>
  );
}

function PropertiesContent() {
  const selection = useWorkspace((s) => s.selection);
  const featureSelection = useWorkspace((s) => s.featureSelection);

  if (selection.length === 0) {
    if (featureSelection) return <FeatureCard featureId={featureSelection} />;
    return (
      <EmptyState
        icon="sliders"
        title="Nothing selected"
        body="Select a feature or a body in the feature panel, or an item in the viewport. Shift-click adds to the selection."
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
            <li key={selectionKey(item)}>{describeSelection(item, bodyName, planeName)}</li>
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
  if (item.kind === 'offsetPlane') return <OffsetPlaneCard featureId={item.featureId} />;
  return <TopologyCard item={item} />;
}

/** The name of an offset plane in the model, for the selection lists. */
function planeName(featureId: string): string | undefined {
  const f = modelling.store.getState().document.features.find((x) => x.id === featureId);
  return f?.kind === 'referencePlane' ? f.name : undefined;
}

function bodyName(bodyId: string): string {
  return modelling.getState().document.features.find((f) => f.id === bodyId)?.name ?? bodyId;
}

/** A feature as the properties panel shows it: its kind and status, what it uses and what uses it. */
function FeatureCard({ featureId }: { featureId: string }) {
  const doc = useStore(modelling.store, (s) => s.document);
  const features = useStore(modelling.store, (s) => s.features);
  const feature = doc.features.find((f) => f.id === featureId);
  if (!feature) {
    return (
      <EmptyState icon="target" title="Feature not found" body="The feature was deleted. Select another one in the feature panel." />
    );
  }
  const status = featureStatus(doc, feature, features[featureId]);
  const deps = dependencyNames(doc, featureId);
  const rows: [string, string][] = [
    ['Type', featureKindLabel(rowKindOf(feature))],
    ['Status', status.label + (status.detail ? `. ${status.detail}` : '')],
    ['Uses', deps.dependsOn.length ? deps.dependsOn.join(', ') : 'Nothing'],
    ['Used by', deps.dependents.length ? deps.dependents.join(', ') : 'Nothing'],
  ];
  return (
    <PropertyCard title={feature.name} subtitle="Feature" rows={rows} action={{ label: 'Isometric view', run: () => runViewportCommand({ type: 'view', view: 'iso' }) }} />
  );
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

/** An offset plane picked in the view: its name and what it is measured from. */
function OffsetPlaneCard({ featureId }: { featureId: string }) {
  const feature = useStore(modelling.store, (s) => s.document.features.find((f) => f.id === featureId));
  if (!feature || feature.kind !== 'referencePlane') {
    return <EmptyState icon="plane" title="Plane missing" body="This plane is no longer in the model. Pick it again." />;
  }
  return (
    <PropertyCard
      title={feature.name}
      subtitle="Offset plane"
      rows={[['Feature', 'Reference plane']]}
      action={{ label: 'Isometric view', run: () => runViewportCommand({ type: 'view', view: 'iso' }) }}
    />
  );
}

/** Facts about a body, face, edge or vertex, read from the body's display descriptors. */
function TopologyCard({ item }: { item: Exclude<SelectionItem, { kind: 'reference' | 'offsetPlane' }> }) {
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

  if (item.kind === 'body') return <BodyCard mesh={mesh} name={bodyName(mesh.bodyId)} />;
  const owner = ownerName(item);
  if (item.kind === 'face') {
    const face = mesh.faces[item.index];
    if (!face) return <MissingCard />;
    return <FaceCard descriptor={face.descriptor} triangles={face.triangleCount} owner={owner} />;
  }
  if (item.kind === 'edge') {
    const edge = mesh.edges[item.index];
    if (!edge) return <MissingCard />;
    return <EdgeCard descriptor={edge.descriptor} owner={owner} />;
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

function BodyCard({ mesh, name }: { mesh: DisplayMesh; name: string }) {
  const looks = useStore(modelling.store, (s) => s.looks);
  const counts = topologyCounts(mesh);
  const b = boundsOf(mesh);
  const size = b
    ? formatVector([b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]])
    : '–';
  return (
    <PropertyCard
      title={name}
      subtitle="Body"
      rows={[
        ['Faces', String(counts.faces)],
        ['Edges', String(counts.edges)],
        ['Vertices', String(counts.vertices)],
        ['Triangles', triangleCount(mesh).toLocaleString('en-US')],
        ['Bounding box', `${size} ${MODEL_UNIT}`],
        ...weightRow(mesh, looks),
      ]}
      extra={<PartLook bodyId={mesh.bodyId} name={name} />}
      action={{ label: 'Fit view', run: () => runViewportCommand({ type: 'fit' }) }}
    />
  );
}

function weightRow(mesh: DisplayMesh, looks: ReadonlyMap<string, SeenAs>): [string, string][] {
  const w = weigh(modelling.getState().document, looks, [{ id: mesh.bodyId, volume: volumeOf(mesh) }]).get(mesh.bodyId);
  return w ? [['Weight', `${weightText(w.grams)}${MATERIALS[w.material]?.printed ? ' if solid' : ''}`]] : [];
}

/** The feature that made a face or an edge, by name. Falls back to the body when the key names no feature. */
function ownerName(item: SelectionItem & { bodyId: string }): string {
  const doc = modelling.getState().document;
  const id = owningFeature(item);
  const feature = id ? doc.features.find((f) => f.id === id) : undefined;
  return feature ? feature.name : bodyName(item.bodyId);
}

function FaceCard({
  descriptor,
  triangles,
  owner,
}: {
  descriptor: FaceDescriptor;
  triangles: number;
  owner: string;
}) {
  const rows: [string, string][] = [
    ['Surface', surfaceLabel(descriptor.surface)],
    ['Made by', owner],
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
      title={`${surfaceLabel(descriptor.surface)} face`}
      subtitle={`Face · ${owner}`}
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
  descriptor,
  owner,
}: {
  descriptor: EdgeDescriptor;
  owner: string;
}) {
  const rows: [string, string][] = [
    ['Curve', curveLabel(descriptor.curve)],
    ['Made by', owner],
    ['Length', `${formatNumber(descriptor.length)} ${MODEL_UNIT}`],
  ];
  if (descriptor.radius !== undefined) rows.push(['Radius', `${formatNumber(descriptor.radius)} ${MODEL_UNIT}`]);
  if (descriptor.center) rows.push(['Centre', `${formatVector(descriptor.center)} ${MODEL_UNIT}`]);
  if (descriptor.direction) rows.push(['Direction', formatVector(descriptor.direction)]);
  const direction = descriptor.direction;
  return (
    <PropertyCard
      title={`${curveLabel(descriptor.curve)} edge`}
      subtitle={`Edge · ${owner}`}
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
  extra,
}: {
  title: string;
  subtitle: string;
  rows: [string, string][];
  extra?: ReactNode;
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
      {extra}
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
