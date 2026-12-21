import { useEffect, useState } from 'react';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Uint32BufferAttribute } from 'three';
import { applyGraphDelta, programHash, twoHolePlate, type CadGeometryProgram, type CompiledGeometryProgram } from '@cad/geometry-ir';
import { compileIrPreview } from '../modelling/runtime';
import { activeViewport } from '../viewport/viewport-registry';

function previewObject(compiled: CompiledGeometryProgram): Group {
  const group = new Group();
  const mesh = compiled.outputMeshes.get('main-body');
  if (!mesh) return group;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(mesh.normals, 3));
  geometry.setIndex(new Uint32BufferAttribute(mesh.indices, 1));
  const visual = new Mesh(geometry, new MeshStandardMaterial({ color: 0xf08b42, metalness: 0.12, roughness: 0.52 }));
  visual.renderOrder = 20;
  group.add(visual);
  return group;
}

export function IrPreview({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [program, setProgram] = useState<CadGeometryProgram>(() => twoHolePlate());
  const [compiled, setCompiled] = useState<CompiledGeometryProgram | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const width = program.nodes.find((node) => node.id === 'width' && node.kind === 'parameter');

  useEffect(() => {
    if (!open) { setCompiled(null); setError(null); return; }
    let cancelled = false;
    let current: CompiledGeometryProgram | null = null;
    const run = async () => {
      setBusy(true); setError(null);
      try {
        const next = await compileIrPreview(program);
        if (cancelled) { await next.dispose(); return; }
        current = next;
        setCompiled(next);
      } catch (cause) { if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause)); }
      finally { if (!cancelled) setBusy(false); }
    };
    void run();
    return () => { cancelled = true; if (current) void current.dispose(); };
  }, [open, program]);

  useEffect(() => {
    if (!open || !compiled) return;
    const group = previewObject(compiled);
    let remove: (() => void) | null = null;
    const timer = window.setInterval(() => {
      const viewport = activeViewport();
      if (viewport && !remove) {
        remove = viewport.addOverlay({ object: group, dispose: () => { group.traverse((object) => { if (object instanceof Mesh) { object.geometry.dispose(); const material = object.material; if (Array.isArray(material)) material.forEach((item) => item.dispose()); else material.dispose(); } }); } });
      }
    }, 100);
    return () => { window.clearInterval(timer); remove?.(); group.traverse((object) => { if (object instanceof Mesh) { object.geometry.dispose(); const material = object.material; if (Array.isArray(material)) material.forEach((item) => item.dispose()); else material.dispose(); } }); };
  }, [open, compiled]);

  const editWidth = async (value: number) => {
    if (!width || busy) return;
    setBusy(true);
    try {
      const baseHash = await programHash(program);
      const next = await applyGraphDelta(program, { baseHash, edits: [{ kind: 'set_parameter', node: 'width', value }] });
      setProgram(next);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setBusy(false); }
  };

  if (!open) return null;
  const currentWidth = width?.kind === 'parameter' ? width.value : 60;
  const volume = compiled?.outputProperties.get('main-body')?.volume;
  return (
    <section className="ir-preview-panel" role="dialog" aria-label="Isolated geometry IR preview" data-testid="ir-preview-panel">
      <header><strong>IR preview</strong><button type="button" onClick={onClose} aria-label="Close IR preview">×</button></header>
      <p>Runs the canonical graph in a separate kernel session. The orange shape is a preview; the document is unchanged.</p>
      <label htmlFor="ir-preview-width">Plate width <output>{currentWidth} mm</output></label>
      <input id="ir-preview-width" data-testid="ir-preview-width" type="range" min="40" max="90" step="1" value={currentWidth} disabled={busy} onChange={(event) => void editWidth(Number(event.currentTarget.value))} />
      <div className="ir-preview-status" aria-live="polite">{busy ? 'Rebuilding preview…' : error ? `Preview error: ${error}` : volume === undefined ? 'Starting preview…' : `Volume ${volume.toFixed(1)} mm³`}</div>
    </section>
  );
}
