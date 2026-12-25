import { useEffect, useState } from 'react';
import { modelling } from '../modelling/runtime';
import { pictureOf } from './last-picture';

/** The address of the last picture of the open design, while it is wanted and there is one. */
export function useLastPicture(wanted: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    let made: string | null = null;
    void pictureOf(modelling.programSource()).then((image) => {
      if (gone || !image) return;
      made = URL.createObjectURL(image);
      setUrl(made);
    });
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [wanted]);
  return url;
}
