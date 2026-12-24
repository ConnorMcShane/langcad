// The bar for moving parts, at the foot of the view: one slider for each joint that can be set, a play button, and back to rest.
// Shown only when the program has joints.
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { Icon } from '../ui/Icon';
import { modelling } from '../modelling/runtime';
import type { SceneViewport } from '../viewport/scene-viewport';
import { motionStore, playedValue, playTo, posesNow, resetMotion, setDrive, setMechanism, settingText, togglePlay } from './motion-store';
import './motion.css';

const nameOf = (id: string): string => id.replaceAll('_', ' ');

export function MotionBar({ viewport, shown }: { viewport: SceneViewport | null; shown: boolean }) {
  const { mechanism, values, playing } = useStore(motionStore);
  const built = useStore(modelling.store, (s) => s.mechanism);
  useEffect(() => setMechanism(built), [built]);
  useEffect(() => {
    if (!shown) resetMotion();
  }, [shown]);

  useEffect(() => {
    if (!viewport) return;
    viewport.setPoses(posesNow(motionStore.getState()));
    return motionStore.subscribe((s) => viewport.setPoses(posesNow(s)));
  }, [viewport]);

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

  if (!shown || mechanism.drives.length === 0) return null;
  const moved = Object.values(values).some((v) => v !== 0);
  return (
    <div className="motion-bar" role="group" aria-label="Moving parts" data-testid="motion-bar">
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
      </div>
      <button type="button" className="btn motion-reset" disabled={!moved} data-testid="motion-reset" title="Put the parts back as they are drawn" onClick={resetMotion}>
        Reset
      </button>
    </div>
  );
}
