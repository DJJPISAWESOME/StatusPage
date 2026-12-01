// The lifetime of one mounted copy of Signal. A hot swap retires the old copy before the new one
// mounts: its API calls stop settling (so late replies can't write into the new version) and
// listeners registered with the signal are removed. Timers belong to components and stores and
// are cleared by their own teardown when the app unmounts.
//
// `lifetime` is a live binding: each mount calls renewLifetime(), and code that starts work
// captures the signal current at that moment. That holds even when two versions share this
// module (a deploy that changed only CSS keeps the same hashed chunk).
let controller = new AbortController();
export let lifetime: AbortSignal = controller.signal;

/** A promise for work whose copy of Signal has been retired: it never settles. */
export const never = <T = never>(): Promise<T> => new Promise<T>(() => {});

export function renewLifetime(): AbortSignal {
  controller = new AbortController();
  lifetime = controller.signal;
  return lifetime;
}

export function retire(): void {
  controller.abort();
}
