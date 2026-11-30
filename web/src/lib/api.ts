// Same-origin JSON API client. Every request has a timeout, bypasses the HTTP cache (the Worker
// caches upstream data itself) and never settles once its copy of the app has been retired.
import { lifetime, never } from './lifetime';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

export async function api<T = Json>(path: string, { signal }: { signal?: AbortSignal } = {}): Promise<T> {
  const life = lifetime;
  if (life.aborted) return never();
  try {
    const response = await fetch(path, { signal: signal || AbortSignal.timeout(25000), cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error || 'Request failed');
    return life.aborted ? never() : data;
  } catch (error) {
    if (life.aborted) return never();
    throw error;
  }
}
