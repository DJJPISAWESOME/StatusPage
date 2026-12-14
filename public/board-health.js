// Keeping an unattended display honest and alive: stale-data warnings, a watchdog, burn-in protection
// and an after-hours dim. Everything here is pure so it can be tested without a browser.
export const STALE_MS = 10 * 60_000; // the Worker collects every 5 minutes
export const DEAD_MS = 25 * 60_000;
export const FROZEN_MS = 90_000; // the 1-second ticker has not run for this long
export const RELOAD_COOLDOWN_MS = 30 * 60_000;

/** How old the status data is, as ok / stale / dead. Unknown age counts as dead only after a grace period. */
export function dataFreshness(updatedAt, now = Date.now(), { staleMs = STALE_MS, deadMs = DEAD_MS } = {}) {
  const at = typeof updatedAt === 'number' ? updatedAt : Date.parse(updatedAt);
  if (!Number.isFinite(at)) return { level: 'unknown', ageMs: null };
  const ageMs = Math.max(0, now - at);
  return { level: ageMs >= deadMs ? 'dead' : ageMs >= staleMs ? 'stale' : 'ok', ageMs };
}
export function ageText(ms) {
  const min = Math.round(ms / 60000);
  return min < 60 ? `${Math.max(1, min)} min` : `${Math.round(min / 60)} h`;
}

/**
 * What the watchdog should do now: 'reload' when the data has been dead for a long time (a stuck connection
 * is the usual cause) and the page has not just reloaded, 'resync' when the timers were frozen (a sleeping
 * or throttled display) and everything should be fetched again, otherwise null.
 */
export function watchdogAction({ now, lastTickAt, freshness, lastReloadAt = 0 }) {
  if (freshness?.level === 'dead' && now - lastReloadAt >= RELOAD_COOLDOWN_MS) return 'reload';
  if (lastTickAt && now - lastTickAt >= FROZEN_MS) return 'resync';
  return null;
}

// Nine positions on a ring, so static text never sits on the same pixels for long.
const SHIFTS = [
  [0, 0],
  [2, 0],
  [3, 2],
  [2, 3],
  [0, 2],
  [-2, 3],
  [-3, 2],
  [-2, 0],
  [-3, -2]
];
export function pixelShift(now = Date.now(), periodMs = 5 * 60_000) {
  const [x, y] = SHIFTS[Math.floor(now / periodMs) % SHIFTS.length];
  return { x, y };
}

/** True between `start` and `end` o'clock (24 h, wrapping past midnight) in the given time zone. */
export function afterHours(now = Date.now(), { start = 22, end = 6, timeZone } = {}) {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(now)
  );
  return start === end ? false : start < end ? hour >= start && hour < end : hour >= start || hour < end;
}
