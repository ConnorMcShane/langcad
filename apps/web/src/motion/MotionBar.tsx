// The bar for an assembly, at the foot of the view: one slider for each joint that can be set, one that draws the parts away from each
// other, the list of parts, and back to rest. Shown when the program has joints or more than one body.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { withExploded, withoutExploded } from '@cad/document';
import { partHints, partsList, type PartLine, weigh, weightText, withWeights } from '@cad/engine/parts';
import { Icon } from '../ui/Icon';
import { PageDialog, type MadePage } from '../ui/PageDialog';
import { modelling } from '../modelling/runtime';
import type { DisplayMesh } from '../viewport/display-mesh';
import type { SceneViewport } from '../viewport/scene-viewport';
import { bendsNow, forgetByHand, forgetSteps, motionStore, playedValue, playTo, posesNow, resetMotion, setApart, setDrive, setContacts, setMechanism, settingText, togglePlay } from './motion-store';
import { gripPart } from './drag-part';
import { paintOf } from '@cad/engine/looks';
import { volumeOf } from '../viewport/display-mesh';
import { runContacts } from './run-contacts';
import { runExploded } from './run-exploded';
import { drawnBody, runGuide } from './run-guide';
import './motion.css';

/** The program keeps the places given by hand, so they are saved, and one undo takes a pull back. */
async function keepPlaces(source: string): Promise<void> {
  const r = await modelling.applyProgram(source, 'Change the exploded view', 'user');
  if (!r.ok) forgetByHand();
}

const nameOf = (id: string): string => id.replaceAll('_', ' ');

export function MotionBar({ viewport, shown, bodies, hidden }: { viewport: SceneViewport | null; shown: boolean; bodies: Readonly<Record<string, DisplayMesh>>; hidden: readonly string[] }) {
  const { mechanism, values, playing, apart, steps, byHand, guideAsked, folded } = useStore(motionStore);
  const built = useStore(modelling.store, (s) => s.mechanism);
  const doc = useStore(modelling.store, (s) => s.document);
  const paramValues = useStore(modelling.store, (s) => s.paramValues);
  const sketches = useStore(modelling.store, (s) => s.sketches);
  const looks = useStore(modelling.store, (s) => s.looks);
  const [listed, setListed] = useState(false);
  const [guide, setGuide] = useState<MadePage | null>(null);
  const [asked, setAsked] = useState(false);
  const [failed, setFailed] = useState(false);
  // The same parts stay the same list, so an edit that changes no shape leaves the exploded view open.
  const last = useRef<readonly DisplayMesh[]>([]);
  const meshes = useMemo(() => {
    const now = Object.values(bodies).filter((m) => !hidden.includes(m.bodyId));
    if (now.length !== last.current.length || now.some((m, i) => m !== last.current[i])) last.current = now;
    return last.current;
  }, [bodies, hidden]);
  const several = meshes.length > 1;
  useEffect(() => setMechanism(built), [built]);
  useEffect(() => {
    if (!shown || !built.rests?.length) return;
    return runContacts(built, Object.values(bodies), (contacts) => setContacts(built, contacts));
  }, [shown, built, bodies]);
  useEffect(() => {
    if (!shown) resetMotion();
  }, [shown]);
  useEffect(() => {
    forgetSteps();
    setAsked(false);
    setFailed(false);
  }, [meshes]);

  // Worked out only when someone wants to see it.
  useEffect(() => {
    if (!asked || !several) return;
    return runExploded(meshes, partHints(doc, mechanism, paramValues, sketches), (found) => motionStore.setState({ steps: found }), () => setFailed(true));
  }, [asked, several, meshes, doc, mechanism, paramValues, sketches]);

  useEffect(() => {
    if (!viewport) return;
    viewport.setPoses(posesNow(motionStore.getState()), bendsNow(motionStore.getState()));
    return motionStore.subscribe((s) => viewport.setPoses(posesNow(s), bendsNow(s)));
  }, [viewport]);

  const canMove = shown && (mechanism.drives.length > 0 || several);
  useEffect(() => {
    if (!viewport || !canMove) return;
    viewport.setPartDrag((body, at, project) => gripPart(body, at, project, (id, by) => void keepPlaces(withExploded(modelling.programSource(), id, by))));
    return () => viewport.setPartDrag(null);
  }, [viewport, canMove]);

  useEffect(() => {
    const drive = mechanism.drives.find((d) => d.id === playing);
    if (!drive) return;
    const began = motionStore.getState().values[drive.id] ?? 0;
    let first: number | null = null;
    let frame = requestAnimationFrame(function step(now) {
      first ??= now;
      playTo(playedValue(drive, began, (now - first) / 1000));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [mechanism, playing]);

  const allParts = (): PartLine[] => {
    const on = new Set(meshes.map((m) => m.bodyId));
    return partsList(doc, doc.bodies.filter((b) => on.has(b.id)), paramValues, looks);
  };
  // The weights are shown once a part to make has a material.
  const weights = listed && several && [...looks.keys()].length > 0 ? weigh(doc, looks, meshes.map((m) => ({ id: m.bodyId, volume: volumeOf(m) }))) : new Map<string, { grams: number; material: string }>();
  const parts = listed && several ? withWeights(allParts(), weights) : [];
  const unknown = parts.filter((p) => p.grams === undefined).reduce((n, p) => n + p.count, 0);
  const openGuide = (): void => {
    const input = {
      title: doc.name,
      bodies: new Map(meshes.map((m) => [m.bodyId, drawnBody(m)])),
      names: new Map(doc.bodies.map((b) => [b.id, b.name])),
      hints: partHints(doc, mechanism, paramValues, sketches),
      parts: allParts(),
      drives: mechanism.drives,
      byHand,
      painted: paintOf(looks),
      colours: new Map(Object.keys(bodies).map((id, i) => [id, i])),
    };
    setGuide({ heading: 'Assembly guide', wait: 'Drawing the steps…', title: doc.name, id: 'assembly-guide', make: (done, failed) => runGuide(input, done, failed) });
  };

  useEffect(() => {
    if (!guideAsked) return;
    motionStore.setState({ guideAsked: false });
    if (several) openGuide();
    // Only the question opens it, not a change of the model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guideAsked]);

  if (!shown || (mechanism.drives.length === 0 && !several)) return null;
  const moved = apart !== 0 || Object.values(values).some((v) => v !== 0);
  if (folded) {
    return (
      <div className="motion-bar is-folded" role="group" aria-label="Assembly" data-testid="motion-bar">
        <button type="button" className="btn" aria-expanded={false} data-testid="motion-unfold" title="Show the sliders that move the parts and take them apart" onClick={() => motionStore.setState({ folded: false })}>
          Move parts
        </button>
        {guide ? createPortal(<PageDialog page={guide} onClose={() => setGuide(null)} />, document.body) : null}
      </div>
    );
  }
  return (
    <div className="motion-bar" role="group" aria-label="Assembly" data-testid="motion-bar">
      {listed && several ? (
        <section className="motion-parts" aria-label="Parts list" data-testid="parts-list">
          <table>
            <tbody>
              {parts.map((p) => (
                <tr key={`${p.get} ${p.id}`}>
                  <td className="motion-count">{p.count} ×</td>
                  <td>{p.name}</td>
                  {weights.size > 0 ? <td className="muted motion-weight">{p.grams === undefined ? '' : weightText(p.grams)}</td> : null}
                  <td className="muted">{p.get === 'buy' ? 'Buy' : 'Make'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {weights.size > 0 ? (
            <p className="muted" data-testid="parts-weight">
              Together {weightText([...weights.values()].reduce((n, w) => n + w.grams, 0))}, with printed parts as if solid{unknown > 0 ? `. ${unknown} ${unknown === 1 ? 'part is' : 'parts are'} not counted` : ''}.
            </p>
          ) : null}
        </section>
      ) : null}
      <div className="motion-drives">
        {mechanism.drives.map((d) => {
          const value = values[d.id] ?? 0;
          return (
            <div className="motion-drive" key={d.id}>
              <button type="button" className="btn motion-play" aria-label={playing === d.id ? `Stop ${nameOf(d.id)}` : `Play ${nameOf(d.id)}`} title={playing === d.id ? 'Stop' : 'Play'} data-testid={`motion-play-${d.id}`} onClick={() => togglePlay(d.id)}>
                <Icon name={playing === d.id ? 'pause' : 'play'} size={14} />
              </button>
              <label>
                <span className="motion-name">{nameOf(d.id)}</span>
                <input type="range" min={d.from} max={d.to} step={(d.to - d.from) / 360} value={value} aria-valuetext={settingText(d, value)} data-testid={`motion-${d.id}`} onChange={(e) => setDrive(d.id, Number(e.target.value))} />
              </label>
              <output data-testid={`motion-value-${d.id}`}>{settingText(d, value)}</output>
            </div>
          );
        })}
        {several ? (
          <div className="motion-drive motion-apart">
            <label title="Draws the parts away from each other. Then drag a part to put it somewhere else.">
              <span className="motion-name">Take apart</span>
              <input
                type="range" min={0} max={1} step={0.01} value={apart} disabled={failed} aria-valuetext={`${Math.round(apart * 100)}%`} data-testid="motion-apart"
                onPointerDown={() => setAsked(true)}
                onFocus={() => setAsked(true)}
                onChange={(e) => {
                  setAsked(true);
                  setApart(Number(e.target.value));
                }}
              />
            </label>
            <output data-testid="motion-apart-state">{failed ? 'failed' : apart > 0 && !steps ? '…' : `${Math.round(apart * 100)}%`}</output>
          </div>
        ) : null}
      </div>
      {several ? (
        <button type="button" className="btn" aria-pressed={listed} data-testid="parts-toggle" onClick={() => setListed(!listed)}>
          Parts
        </button>
      ) : null}
      {several ? (
        <button type="button" className="btn" data-testid="assembly-guide-open" title="How to put it together, step by step" onClick={openGuide}>
          Guide
        </button>
      ) : null}
      {several && apart > 0 && byHand.size > 0 ? (
        <button type="button" className="btn" data-testid="motion-automatic" title="Forget the places you gave to parts, and work them out again" onClick={() => void keepPlaces(withoutExploded(modelling.programSource()))}>
          Automatic
        </button>
      ) : null}
      {guide ? createPortal(<PageDialog page={guide} onClose={() => setGuide(null)} />, document.body) : null}
      <button type="button" className="btn motion-reset" disabled={!moved} data-testid="motion-reset" title="Put the parts back as they are drawn" onClick={resetMotion}>
        Reset
      </button>
      <button type="button" className="btn motion-play" aria-expanded aria-label="Fold away" title="Fold away" data-testid="motion-fold" onClick={() => motionStore.setState({ folded: true })}>
        <Icon name="chevron-down" size={14} />
      </button>
    </div>
  );
}
