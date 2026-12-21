import { useEffect, useState } from 'react';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Uint32BufferAttribute } from 'three';
import { type CadGeometryProgram, type CompiledGeometryProgram } from '@cad/geometry-ir';
import { useStore } from 'zustand';
import { modelling, compileIrPreview } from '../modelling/runtime';
import { serializeCurrentModelToIr } from '../modelling/ir-serializer';
import { activeViewport } from '../viewport/viewport-registry';

function previewObject(compiled: CompiledGeometryProgram): Group {
  const group = new Group();
  for (const mesh of compiled.outputMeshes.values()) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(mesh.positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(mesh.normals, 3));
    geometry.setIndex(new Uint32BufferAttribute(mesh.indices, 1));
    const visual = new Mesh(geometry, new MeshStandardMaterial({ color: 0xf08b42, metalness: 0.12, roughness: 0.52 }));
    visual.renderOrder = 20;
    group.add(visual);
  }
  return group;
}

export function IrPreview({ open, onClose }: { open: boolean; onClose: () => void }) {
  const revision = useStore(modelling.store, (state) => state.revision);
  const nativeBusy = useStore(modelling.store, (state) => state.busy);
  const [program, setProgram] = useState<CadGeometryProgram | null>(null);
  const [compiled, setCompiled] = useState<CompiledGeometryProgram | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) { setProgram(null); return; }
    setError(null);
    try { setProgram(serializeCurrentModelToIr(modelling.store.getState())); }
    catch (cause) { setProgram(null); setError(cause instanceof Error ? cause.message : String(cause)); }
  }, [open, revision, nativeBusy]);

  useEffect(() => {
    if (!open || !program) { setCompiled(null); setBusy(false); return; }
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

  if (!open) return null;
  const volume = compiled ? [...compiled.outputProperties.values()].reduce((sum, properties) => sum + properties.volume, 0) : undefined;
  return (
    <section className="ir-preview-panel" role="dialog" aria-label="Isolated geometry IR preview" data-testid="ir-preview-panel">
      <header><strong>IR preview</strong><button type="button" onClick={onClose} aria-label="Close IR preview">×</button></header>
      <p>Serializes the current committed model into kernel-level geometry operations, then compiles it in a separate session. Orange geometry is a preview; the document is unchanged.</p>
      <div className="ir-preview-status" aria-live="polite">{busy ? 'Rebuilding preview…' : error ? `Preview unavailable: ${error}` : volume === undefined ? 'Compiling current model…' : `${compiled?.outputProperties.size ?? 0} body previewed · ${volume.toFixed(1)} mm³`}</div>
      {program ? <small>Current document revision {revision}; dimensions and sketch intent are serialized as solved geometry for this first bridge.</small> : null}
    </section>
  );
}
