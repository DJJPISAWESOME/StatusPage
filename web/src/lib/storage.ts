// Settings stored in this browser only, under the same `signal:` keys as the current UI so a
// viewer's choices carry over at cut-over. Storage can be unavailable (private mode, blocked
// site data), so every access is guarded and falls back.
export const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const value = localStorage.getItem(`signal:${key}`);
      return value === null ? fallback : (JSON.parse(value) as T);
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown): void {
    try {
      localStorage.setItem(`signal:${key}`, JSON.stringify(value));
    } catch {}
  },
  delete(key: string): void {
    try {
      localStorage.removeItem(`signal:${key}`);
    } catch {}
  }
};

/** One-shot flags that survive a reload (resume the radio or the Board after an update). */
export const session = {
  take(key: string): boolean {
    try {
      const on = sessionStorage.getItem(`signal:${key}`) !== null;
      sessionStorage.removeItem(`signal:${key}`);
      return on;
    } catch {
      return false;
    }
  },
  set(key: string): void {
    try {
      sessionStorage.setItem(`signal:${key}`, '1');
    } catch {}
  }
};
