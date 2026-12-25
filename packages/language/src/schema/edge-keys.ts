// An edge has no name of its own: it is named by its two faces, in order, as "faceKeyA&faceKeyB".

export function edgeKeyFromFaces(faceKeyA: string, faceKeyB: string): string {
  return faceKeyA < faceKeyB ? `${faceKeyA}&${faceKeyB}` : `${faceKeyB}&${faceKeyA}`;
}

/** The two face keys of an edge key ("A&B"). Keys nest in brackets, so only the '&' outside all brackets divides them. */
export function facesOfEdgeKey(key: string): readonly [string, string] | undefined {
  let depth = 0;
  for (let i = 0; i < key.length; i++) {
    const c = key[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === '&' && depth === 0) return [key.slice(0, i), key.slice(i + 1)];
  }
  return undefined;
}
