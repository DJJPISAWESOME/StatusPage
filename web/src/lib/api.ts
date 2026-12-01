// Same-origin JSON API client. Every request has a timeout, bypasses the HTTP cache (the Worker
// caches upstream data itself) and never settles once its copy of the app has been retired.
import { lifetime, never } from './lifetime';

export type Json = any;

/** A failed request, with its HTTP status (404: the server has no such route). */
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T = Json>(path: string, { signal }: { signal?: AbortSignal } = {}): Promise<T> {
  const life = lifetime;
  if (life.aborted) return never();
  try {
    const response = await fetch(path, { signal: signal || AbortSignal.timeout(25000), cache: 'no-store' });
    // An error page need not be JSON; its status still tells the caller what happened.
    const data = await response.json().catch(error => {
      if (response.ok) throw error;
      return null;
    });
    if (!response.ok) throw new ApiError(data?.error || 'Request failed', response.status);
    return life.aborted ? never() : data;
  } catch (error) {
    if (life.aborted) return never();
    throw error;
  }
}
