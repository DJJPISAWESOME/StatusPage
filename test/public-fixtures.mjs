// Made-up answers for the public status page (/api/public), as the Worker (or the district's own
// server) gives them. Never deployed. ?scenario=calm|problem|planned|delayed|empty picks one.
const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();
const later = minutes => new Date(Date.now() + minutes * 60000).toISOString();
const row = (name, state = 'operational', extra = {}) => ({
  name,
  state,
  since: null,
  until: null,
  ...extra
});

export function fixturePublic(scenario = 'calm') {
  const components = [row('Internet'), row('Wi-Fi'), row('Google Workspace'), row('Aspen'), row('Phones')];
  const buildings = [
    row('Mt. Hope High School'),
    row('Kickemuit Middle School'),
    row('Hugh Cole School'),
    row('Colt Andrews School')
  ];
  const past = {
    id: 1,
    title: 'Aspen was slow to sign in',
    state: 'resolved',
    components: ['Aspen'],
    createdAt: ago(3 * 1440),
    updatedAt: ago(3 * 1440 - 50),
    resolvedAt: ago(3 * 1440 - 50),
    entries: [
      { at: ago(3 * 1440 - 50), state: 'resolved', body: 'Aspen is working normally again.' },
      { at: ago(3 * 1440), state: 'investigating', body: 'Signing in to Aspen is taking longer than usual.' }
    ]
  };
  const base = {
    configured: true,
    delayed: false,
    updatedAt: ago(1),
    lastUpdatedAt: ago(1),
    timeZone: 'America/New_York',
    components,
    buildings,
    planned: [],
    updates: [past]
  };
  if (scenario === 'empty')
    return { configured: false, delayed: false, components: [], buildings: [], planned: [], updates: [] };
  if (scenario === 'problem') {
    components[1] = row('Wi-Fi', 'outage', { since: ago(25), at: ['Mt. Hope High School'] });
    components[4] = row('Phones', 'degraded', { since: ago(10) });
    buildings[0] = row('Mt. Hope High School', 'outage', { since: ago(25) });
    return {
      ...base,
      updates: [
        {
          id: 2,
          title: 'Wi-Fi is down at Mt. Hope High School',
          state: 'identified',
          components: ['Wi-Fi', 'Mt. Hope High School'],
          createdAt: ago(20),
          updatedAt: ago(5),
          resolvedAt: null,
          entries: [
            { at: ago(5), state: 'identified', body: 'We found the cause and a technician is on the way.' },
            { at: ago(20), state: 'investigating', body: 'Wi-Fi is not working in parts of the building.' }
          ]
        },
        past
      ]
    };
  }
  if (scenario === 'planned') {
    components[4] = row('Phones', 'maintenance', { since: ago(5), until: later(90) });
    return {
      ...base,
      planned: [
        {
          id: 'w0-1',
          text: 'Phones may drop calls for a few minutes while we upgrade them.',
          start: ago(5),
          end: later(90),
          components: ['Phones']
        }
      ]
    };
  }
  if (scenario === 'delayed')
    return {
      ...base,
      delayed: true,
      updatedAt: ago(14),
      lastUpdatedAt: ago(14),
      components: components.map(c => ({ ...c, state: 'unknown' })),
      buildings: buildings.map(b => ({ ...b, state: 'unknown' }))
    };
  return base;
}

/** `localMonitor` for /api/status: the district's server has gone quiet (?monitor=silent). */
export function fixtureMonitor(state = 'ok') {
  const since = ago(state === 'silent' ? 12 : 1);
  return {
    configured: true,
    state,
    silentAfterMinutes: 5,
    lastSeenAt: since,
    ...(state === 'silent' ? { since } : {}),
    version: '0.1.0+preview',
    health: { status: 'ok', problems: 0, attention: 0 },
    email: {
      configured: true,
      alertSentAt: state === 'silent' ? ago(6) : null,
      recoverySentAt: null,
      lastError: null
    }
  };
}
