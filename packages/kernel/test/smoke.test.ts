import { describe, it, expect, afterAll } from 'vitest';
import { session, close } from './helpers.js';

describe('smoke: real kernel through the session', () => {
  const sessions: Awaited<ReturnType<typeof session>>[] = [];
  afterAll(async () => {
    for (const s of sessions) s.disposeSync();
  });

  it('makes a box and reports its volume and counts', async () => {
    const s = await session();
    sessions.push(s);
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const p = s.properties(box.shape);
    close(p.volume, 4000);
    expect(p.faces).toBe(6);
    expect(p.edges).toBe(12);
    expect(p.vertices).toBe(8);
    expect(p.valid).toBe(true);
    expect(box.faces.length).toBe(6);
  });

  it('cuts a hole and reports positional history', async () => {
    const s = await session();
    sessions.push(s);
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const cyl0 = await s.run({ op: 'cylinder', radius: 4, height: 12 }, []);
    const cyl = await s.run({ op: 'translate', x: 10, y: 10, z: -1 }, [cyl0.shape]);
    const cut = await s.run({ op: 'cut' }, [box.shape, cyl.shape]);
    close(s.properties(cut.shape).volume, 4000 - Math.PI * 16 * 10);
    console.log(JSON.stringify(cut.history.slice(0, 6)));
    expect(cut.history.length).toBeGreaterThan(0);
  });
});
