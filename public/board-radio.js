// Board radio helpers: pick another station when the current one stays down.
/** The next station to try, skipping ones already tried since the last time audio played. Null when none are left. */
export function failoverStation(stations, currentId, tried = []) {
  const skip = new Set([...tried, currentId]);
  const start = stations.findIndex(s => s.id === currentId);
  for (let i = 1; i <= stations.length; i++) {
    const candidate = stations[(start + i) % stations.length];
    if (candidate && !skip.has(candidate.id)) return candidate;
  }
  return null;
}
