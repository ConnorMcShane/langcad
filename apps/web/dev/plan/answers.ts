import { useCallback, useEffect, useState } from 'react';
import type { Answer } from '../plan-answers';

export interface Answers {
  /** The last answer to each decision. */
  readonly last: ReadonlyMap<string, Answer>;
  readonly notes: readonly Answer[];
  /** False when this page is not served by the development server, so nothing can be sent. */
  readonly ready: boolean;
  readonly send: (answer: { id: string; choice?: string; text?: string }) => Promise<boolean>;
}

export function useAnswers(): Answers {
  const [all, setAll] = useState<readonly Answer[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let here = true;
    fetch('/dev/answers')
      .then((r) => (r.ok ? (r.json() as Promise<Answer[]>) : Promise.reject(new Error(String(r.status)))))
      .then((x) => {
        if (!here) return;
        setAll(x);
        setReady(true);
      })
      .catch(() => here && setReady(false));
    return () => {
      here = false;
    };
  }, []);
  const send = useCallback<Answers['send']>(async (answer) => {
    try {
      const r = await fetch('/dev/answers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(answer) });
      if (!r.ok) return false;
      const saved = (await r.json()) as Answer;
      setAll((x) => [...x, saved]);
      return true;
    } catch {
      return false;
    }
  }, []);
  return { last: new Map(all.filter((a) => a.id !== 'note').map((a) => [a.id, a])), notes: all.filter((a) => a.id === 'note'), ready, send };
}
