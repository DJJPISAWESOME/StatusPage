// School and organization closings, shared by the dashboard and the Board.
// Source: the Rhode Island Broadcasters Association list (see src/closings.js).

const KIND = { closed: 'Closed', delayed: 'Delayed', early: 'Early dismissal', notice: 'Notice' };
/** "MONDAY, NOV 30 AT 6:09 PM" → "Monday, Nov 30 at 6:09 PM". */
export const updatedLabel = text =>
  String(text || '')
    .toLowerCase()
    .replace(/\b([a-z])([a-z]*)\b/g, (word, first, rest) =>
      word === 'at' ? word : word === 'am' || word === 'pm' ? word.toUpperCase() : first.toUpperCase() + rest
    );
export const kindLabel = kind => KIND[kind] || 'Notice';
export const closingText = entry => `${entry.name} · ${entry.status}`;
export const spokenClosing = entry =>
  `${entry.kind === 'delayed' ? 'School delay' : entry.kind === 'notice' ? 'Closing notice' : 'School closing'}. ${entry.name}: ${entry.status}.`;

/** Home (East Bay) entries first, then a statewide count. */
export function closingsSummary(data) {
  if (!data?.available) return null;
  const home = data.home || [];
  const others = (data.entries || []).filter(e => !e.home);
  return {
    home,
    others,
    count: data.count ?? (data.entries || []).length,
    schoolCount: data.schoolCount ?? 0,
    updated: data.updated || null
  };
}

/**
 * Home closings this display has not announced yet today. Announced entries are remembered in
 * storage, so a reload or hot swap does not repeat them; a changed status is new.
 */
export function newHomeClosings(
  data,
  storage = globalThis.localStorage,
  key = 'signal:closings-said',
  now = new Date()
) {
  const day = now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  let said = {};
  try {
    said = JSON.parse(storage?.getItem(key) || '{}') || {};
  } catch {}
  if (said.day !== day) said = { day, keys: [] };
  const fresh = (data?.home || []).filter(e => !said.keys.includes(`${e.name}|${e.status}`));
  if (fresh.length) {
    said.keys = [...said.keys, ...fresh.map(e => `${e.name}|${e.status}`)].slice(-100);
    try {
      storage?.setItem(key, JSON.stringify(said));
    } catch {}
  }
  return fresh;
}
