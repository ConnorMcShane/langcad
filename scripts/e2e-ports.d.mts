export interface E2EService {
  /** Key in the returned ports, e.g. 'web'. */
  name: string;
  /** An existing environment variable that, when set, fixes this port (e.g. CAD_DEV_PORT). */
  override?: string;
}

export interface E2ERun {
  runId: string;
  ports: Record<string, number>;
}

export const RESERVED_PORTS: readonly number[];
export const RUN_ENV: string;

export function e2eRun(services: E2EService[]): Promise<E2ERun>;
export function e2eCacheDir(service: string, fallback: string): string;
