// Readability options for a display viewed from across a room. They are saved in this browser and can be
// forced from the address, for example /?board&display=large,contrast, so a kiosk needs no clicking.
export const DISPLAY_OPTIONS = [
  { id: 'large', label: 'Large text', hint: 'Bigger type for viewing from a distance' },
  { id: 'contrast', label: 'High contrast', hint: 'Black background, white text and thick outlines' },
  { id: 'colorblind', label: 'Colorblind-safe', hint: 'Blue, orange and magenta instead of red and green' }
];
const IDS = DISPLAY_OPTIONS.map(option => option.id);
const clean = list => IDS.filter(id => list.includes(id));

/** The options saved in storage, replaced by `?display=` when the address names any. */
export function readDisplay(search = '', stored = []) {
  const named = new URLSearchParams(search).get('display');
  if (named !== null) return clean(named.split(','));
  return Array.isArray(stored) ? clean(stored) : [];
}
export function toggleDisplay(current, id) {
  return IDS.includes(id)
    ? clean(current.includes(id) ? current.filter(x => x !== id) : [...current, id])
    : current;
}
export const displayClasses = options => options.map(id => `tv-opt-${id}`);
