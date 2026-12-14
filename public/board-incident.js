// Incident-first mode: while something is down the board stops rotating and stays on the Services
// channel. A person can snooze it from the banner, and it comes back if the picture gets worse.
export const SNOOZE_MS = 15 * 60_000;
export const DEGRADED_PIN = 3;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Decides whether the board is in incident mode, from boardSummary(). */
export function incidentMode(view, { degradedPin = DEGRADED_PIN } = {}) {
  const outages = view.counts.outage,
    degraded = view.counts.degraded;
  return { active: outages > 0 || degraded >= degradedPin, outages, degraded };
}

/** A snooze lasts until its deadline, and ends early when more services go down than when it started. */
export function incidentState(view, snooze, now = Date.now(), options) {
  const mode = incidentMode(view, options);
  const snoozed = !!snooze && now < snooze.until && mode.outages + mode.degraded <= snooze.size;
  return { ...mode, snoozed, pinned: mode.active && !snoozed };
}
export const snoozeFor = (view, now = Date.now()) => ({
  until: now + SNOOZE_MS,
  size: view.counts.outage + view.counts.degraded
});

/** One line for the banner: what is wrong, where, and for how long the longest one has been open. */
export function incidentBanner(view, now = Date.now()) {
  const { outage, degraded } = view.counts;
  const headline = [outage ? plural(outage, 'outage') : null, degraded ? `${degraded} degraded` : null]
    .filter(Boolean)
    .join(' · ');
  const worst = view.issues.filter(x => x.state === (outage ? 'outage' : 'degraded'));
  const names = worst.map(x => x.service.name);
  const started = worst
    .flatMap(x => (x.service.incidents || []).map(i => Date.parse(i.startedAt)))
    .filter(Number.isFinite);
  const minutes = started.length ? Math.max(0, Math.round((now - Math.min(...started)) / 60000)) : null;
  return {
    headline,
    where: `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`,
    open:
      minutes === null
        ? null
        : minutes < 1
          ? 'just opened'
          : `open ${minutes >= 120 ? Math.round(minutes / 60) + ' h' : minutes + ' min'}`
  };
}
