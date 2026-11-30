// The lifetime of one running copy of Signal. A hot swap (see hot-swap.js) retires the old copy:
// its timers and animation frames are cleared, listeners registered with `lifetime` are removed
// and its API calls stop settling, so nothing from the old version keeps running beside the new
// one. Each version loads this module afresh and so gets its own lifetime.
const controller = new AbortController();
export const lifetime = controller.signal;
/** A promise for work whose copy of Signal has been retired: it never settles. */
export const never = () => new Promise(() => {});

// Timers are tracked by wrapping the browser's own functions (kept from the first copy, so
// wrappers never stack). Clearing exactly these is cheaper and safer than sweeping every id.
const g = globalThis;
const native = (g.__signalNativeTimers ??= {
  setTimeout: g.setTimeout.bind(g),
  clearTimeout: g.clearTimeout.bind(g),
  setInterval: g.setInterval.bind(g),
  clearInterval: g.clearInterval.bind(g),
  requestAnimationFrame: g.requestAnimationFrame?.bind(g),
  cancelAnimationFrame: g.cancelAnimationFrame?.bind(g)
});
const timeouts = new Set(),
  intervals = new Set(),
  frames = new Set();
g.setTimeout = (fn, ms, ...args) => {
  const id = native.setTimeout(
    typeof fn === 'function'
      ? (...a) => {
          timeouts.delete(id);
          fn(...a);
        }
      : fn,
    ms,
    ...args
  );
  timeouts.add(id);
  return id;
};
g.clearTimeout = id => {
  timeouts.delete(id);
  intervals.delete(id);
  native.clearTimeout(id);
};
g.setInterval = (...args) => {
  const id = native.setInterval(...args);
  intervals.add(id);
  return id;
};
g.clearInterval = id => {
  intervals.delete(id);
  timeouts.delete(id);
  native.clearInterval(id);
};
if (native.requestAnimationFrame) {
  g.requestAnimationFrame = fn => {
    const id = native.requestAnimationFrame(time => {
      frames.delete(id);
      fn(time);
    });
    frames.add(id);
    return id;
  };
  g.cancelAnimationFrame = id => {
    frames.delete(id);
    native.cancelAnimationFrame(id);
  };
}

export function retire() {
  controller.abort();
  timeouts.forEach(id => native.clearTimeout(id));
  intervals.forEach(id => native.clearInterval(id));
  frames.forEach(id => native.cancelAnimationFrame(id));
  timeouts.clear();
  intervals.clear();
  frames.clear();
}
