// The lifetime of one running copy of Signal, for shared modules that listen to the page. In the
// app this module is replaced by web/src/lib/lifetime.ts (see the lifetime shim in
// web/vite.config.ts), which renews the signal on every mount so a hot swap retires the old copy.
// This plain version serves Node tests and anything else that imports the shared modules directly.
const controller = new AbortController();
export const lifetime = controller.signal;
/** A promise for work whose copy of Signal has been retired: it never settles. */
export const never = () => new Promise(() => {});
export function retire() {
  controller.abort();
}
