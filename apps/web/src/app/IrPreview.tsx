import { useEffect, useState } from 'react';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Uint32BufferAttribute } from 'three';
import { applyGraphDelta, canonicalJson, programHash, type CadGeometryProgram, type CompiledGeometryProgram, type GeometryNode, type ParameterNode } from '@cad/geometry-ir';
import { useStore } from 'zustand';
import { modelling, compileIrPreview } from '../modelling/runtime';
import { serializeCurrentModelToIr } from '../modelling/ir-serializer';
import { promoteIrEditToDocument } from '../modelling/ir-promotion';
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
  const [sourceProgram, setSourceProgram] = useState<CadGeometryProgram | null>(null);
  const [sourceRevision, setSourceRevision] = useState(0);
  const [compiled, setCompiled] = useState<CompiledGeometryProgram | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) { setProgram(null); setSourceProgram(null); return; }
    setError(null);
    try {
      const current = modelling.store.getState();
      const serialized = serializeCurrentModelToIr(current);
      setProgram(serialized); setSourceProgram(serialized); setSourceRevision(current.revision);
    } catch (cause) { setProgram(null); setSourceProgram(null); setError(cause instanceof Error ? cause.message : String(cause)); }
  }, [open, revision, nativeBusy]);

  const editParameter = async (node: ParameterNode, value: number) => {
    if (!program || busy) return;
    setBusy(true);
    try {
      const baseHash = await programHash(program);
      setProgram(await applyGraphDelta(program, { baseHash, edits: [{ kind: 'set_parameter', node: node.id, value }] }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setBusy(false); }
  };

  const addCircularCut = async () => {
    if (!program || !compiled || busy) return;
    const output = program.outputs[0];
    const properties = output ? compiled.outputProperties.get(output.id) : undefined;
    if (!output || !properties) { setError('No compiled body is available as a cut target.'); return; }
    const [minX, minY, minZ] = properties.bbox.min;
    const [maxX, maxY, maxZ] = properties.bbox.max;
    const spanX = maxX - minX; const spanY = maxY - minY; const spanZ = maxZ - minZ;
    if (Math.abs(minZ) > 1e-4 || spanZ <= 0 || spanX <= 1 || spanY <= 1) { setError('Adding a circular cut currently requires a body that starts on the XY plane and has a positive X/Y/Z extent.'); return; }
    const id = `ir-add:${crypto.randomUUID()}`;
    const radius = Math.min(spanX, spanY) * 0.06;
    if (radius < 0.05) { setError('The first body is too small for the circular cut preview.'); return; }
    const nodes: GeometryNode[] = [
      { id: `${id}:radius`, kind: 'parameter', name: 'Added cut radius', dimension: 'length', value: radius },
      { id: `${id}:depth`, kind: 'parameter', name: 'Added cut depth', dimension: 'length', value: spanZ + 0.5 },
      { id: `${id}:tool`, kind: 'operation', op: 'solid.extrude_profile', profile: { frame: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, outer: { kind: 'circle', center: [minX + spanX * 0.27, minY + spanY * 0.5], radius } }, radius: { kind: 'parameter', node: `${id}:radius` }, distance: { kind: 'parameter', node: `${id}:depth` }, direction: [0, 0, 1] },
      { id: `${id}:cut`, kind: 'operation', op: 'solid.subtract', target: output.node, tool: `${id}:tool` },
    ];
    setBusy(true); setError(null);
    try {
      const baseHash = await programHash(program);
      setProgram(await applyGraphDelta(program, { baseHash, edits: [...nodes.map((node) => ({ kind: 'add_node' as const, node })), { kind: 'set_output', output: output.id, node: `${id}:cut` }] }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setBusy(false); }
  };

  const applyToModel = async () => {
    if (!program || !sourceProgram || busy) return;
    const current = modelling.store.getState();
    if (current.revision !== sourceRevision || current.busy) { setError('The native model changed while this preview was open. Reopen the IR preview before applying.'); return; }
    setBusy(true); setError(null);
    try {
      const changed = await modelling.edit('Apply IR geometry edit', (document) => promoteIrEditToDocument(sourceProgram, program, document));
      if (!changed) throw new Error('The native model did not accept this IR edit.');
      onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setBusy(false); }
  };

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
  const changed = Boolean(program && sourceProgram && canonicalJson(program) !== canonicalJson(sourceProgram));
  const depthParameters = (program?.nodes ?? []).filter((node): node is ParameterNode => node.kind === 'parameter' && (node.id.startsWith('native-depth:') || node.id.startsWith('native-radius:') || node.id.startsWith('ir-add:')));
  const hasAddedCut = Boolean(program?.nodes.some((node) => node.kind === 'operation' && node.op === 'solid.subtract' && node.id.startsWith('ir-add:')));
  return (
    <section className="ir-preview-panel" role="dialog" aria-label="Isolated geometry IR preview" data-testid="ir-preview-panel">
      <header><strong>IR preview</strong><button type="button" onClick={onClose} aria-label="Close IR preview">×</button></header>
      <p>Serializes the current committed model into kernel-level geometry operations, then compiles it in a separate session. Orange geometry is a preview; the document is unchanged.</p>
      <div className="ir-preview-status" aria-live="polite">{busy ? 'Rebuilding preview…' : error ? `Preview unavailable: ${error}` : volume === undefined ? 'Compiling current model…' : `${compiled?.outputProperties.size ?? 0} body previewed · ${volume.toFixed(1)} mm³`}</div>
      <button type="button" className="ir-preview-add-cut" disabled={busy || !compiled || hasAddedCut} onClick={() => void addCircularCut()}>{hasAddedCut ? 'One added cut per review' : 'Add circular cut to first body'}</button>
      {depthParameters.map((node) => <label key={node.id} htmlFor={`ir-${node.id}`}>{node.name}<output>{Number(node.value.toFixed(2))} mm</output><input id={`ir-${node.id}`} type="range" min={Math.max(0.1, node.value * 0.25)} max={Math.max(node.value * 2, node.value + 10)} step={Math.max(0.1, node.value / 100)} value={node.value} disabled={busy} onChange={(event) => void editParameter(node, Number(event.currentTarget.value))} /></label>)}
      {program ? <small>Based on native revision {sourceRevision}; edits preserve original sketches and operation types.</small> : null}
      {changed ? <div className="ir-preview-actions"><button type="button" disabled={busy || volume === undefined} onClick={() => void applyToModel()}>Apply IR edit to model</button><span>One undoable native transaction</span></div> : null}
    </section>
  );
}
