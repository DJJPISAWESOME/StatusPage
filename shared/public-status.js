// The public status page for families and staff: what the district's local server may publish,
// and how the page says it.
//
// The local server sends a sanitized summary (component names, states, times and text an admin
// approved) with its heartbeat. The Worker checks it again here before storing it, and refuses
// the whole summary on any surprise (an unknown field, a state it doesn't know, text that looks
// like an address or a host name): failing closed means the page says "Status updates are
// delayed" rather than showing something it shouldn't.

export const STATES = ['operational', 'degraded', 'outage', 'maintenance', 'unknown'];
export const UPDATE_STATES = ['investigating', 'identified', 'monitoring', 'resolved'];
/** Worst first. */
const RANK = { outage: 0, degraded: 1, maintenance: 2, unknown: 3, operational: 4 };
export const KEEP_UPDATES_MS = 30 * 86400000;

const LIMITS = {
  components: 40,
  buildings: 60,
  planned: 20,
  updates: 50,
  entries: 20,
  name: 60,
  title: 120,
  text: 300,
  body: 1000
};

// Text that should never reach the public page, whatever an admin typed: addresses, host names,
// links, email addresses, interface names and AS numbers. The local server refuses these too.
const LEAKS = [
  [/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/i, 'a hardware address'],
  [/\b\d{1,3}(?:\.\d{1,3}){3}\b/, 'an IP address'],
  [/\b[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){2,7}\b/i, 'an IPv6 address'],
  [/[a-z][a-z0-9+.-]*:\/\//i, 'a link'],
  [/[^\s@]+@[^\s@]+\.[a-z]{2,}/i, 'an email address'],
  [/\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:[a-z]{2,24})\b/i, 'a host name'],
  [
    /\b(?:te|gi|fa|eth|xe|ge|tw|fo|hu|po|vlan|ethernet|gigabitethernet|tengigabitethernet)\s?\d+(?:\/\d+)+\b/i,
    'an interface name'
  ],
  [/\bAS\s?\d{3,10}\b/, 'a network number'],
  [/[<>{}\\`]/, 'markup']
];

// Words that look like host names but are ordinary prose ("e.g.", "a.m.", "Mt.").
const PROSE = /^(?:e\.g|i\.e|a\.m|p\.m|etc|vs|mt|st|no)\.?$/i;

/** Why a piece of public text can't be published, or null when it can. */
export function leak(text) {
  if (typeof text !== 'string') return 'not text';
  // Control characters (newlines are fine in bodies).
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if ((code < 32 && code !== 10) || code === 127 || code === 0x2028 || code === 0x2029)
      return 'a control character';
  }
  for (const [pattern, what] of LEAKS) {
    const found = text.match(pattern);
    if (!found) continue;
    if (what === 'a host name' && PROSE.test(found[0])) continue;
    return what;
  }
  return null;
}

function check(condition, why) {
  if (!condition) throw new Error(why);
}

const isTime = value => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
const optionalTime = value => value === undefined || value === null || isTime(value);

function text(value, max, where) {
  check(typeof value === 'string' && value.trim().length > 0, `${where} is empty`);
  check(value.length <= max, `${where} is too long`);
  const why = leak(value);
  check(!why, `${where} contains ${why}`);
  return value.trim();
}

function only(object, keys, where) {
  check(object && typeof object === 'object' && !Array.isArray(object), `${where} is not an object`);
  for (const key of Object.keys(object))
    check(keys.includes(key), `${where} has an unexpected field ${JSON.stringify(key).slice(0, 40)}`);
}

function list(value, max, where) {
  check(Array.isArray(value), `${where} is not a list`);
  check(value.length <= max, `${where} has too many entries`);
  return value;
}

function row(value, where) {
  only(value, ['name', 'state', 'since', 'until', 'at'], where);
  check(STATES.includes(value.state), `${where} has an unknown state`);
  check(optionalTime(value.since) && optionalTime(value.until), `${where} has a bad time`);
  const at = value.at === undefined ? [] : list(value.at, LIMITS.buildings, `${where}.at`);
  return {
    name: text(value.name, LIMITS.name, `${where}.name`),
    state: value.state,
    since: value.since || null,
    until: value.until || null,
    ...(at.length ? { at: at.map((b, i) => text(b, LIMITS.name, `${where}.at[${i}]`)) } : {})
  };
}

/**
 * Checks a public summary field by field and returns a clean copy. Throws (with a reason that
 * names the field, never echoing its text) on anything unexpected.
 */
export function sanitizePublic(doc) {
  only(doc, ['generatedAt', 'timeZone', 'title', 'components', 'buildings', 'planned', 'updates'], 'public');
  check(isTime(doc.generatedAt), 'public.generatedAt is not a time');
  check(
    typeof doc.timeZone === 'string' && /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(doc.timeZone),
    'public.timeZone is not a time zone'
  );
  const components = list(doc.components, LIMITS.components, 'public.components').map((c, i) =>
    row(c, `public.components[${i}]`)
  );
  const buildings = list(doc.buildings ?? [], LIMITS.buildings, 'public.buildings').map((b, i) =>
    row(b, `public.buildings[${i}]`)
  );
  const names = new Set([...components, ...buildings].map(c => c.name));
  const named = (value, where) =>
    list(value, LIMITS.components + LIMITS.buildings, where).map((n, i) => {
      const name = text(n, LIMITS.name, `${where}[${i}]`);
      check(names.has(name), `${where}[${i}] is not a public component or building`);
      return name;
    });
  const planned = list(doc.planned ?? [], LIMITS.planned, 'public.planned').map((p, i) => {
    const where = `public.planned[${i}]`;
    only(p, ['id', 'text', 'start', 'end', 'components'], where);
    check(isTime(p.start) && isTime(p.end), `${where} has a bad time`);
    return {
      id: text(String(p.id ?? ''), 40, `${where}.id`),
      text: text(p.text, LIMITS.text, `${where}.text`),
      start: p.start,
      end: p.end,
      components: named(p.components ?? [], `${where}.components`)
    };
  });
  const updates = list(doc.updates ?? [], LIMITS.updates, 'public.updates').map((u, i) => {
    const where = `public.updates[${i}]`;
    only(u, ['id', 'title', 'state', 'components', 'createdAt', 'updatedAt', 'resolvedAt', 'entries'], where);
    check(Number.isSafeInteger(u.id) && u.id > 0, `${where}.id is not a number`);
    check(UPDATE_STATES.includes(u.state), `${where} has an unknown state`);
    check(
      isTime(u.createdAt) && isTime(u.updatedAt) && optionalTime(u.resolvedAt),
      `${where} has a bad time`
    );
    const entries = list(u.entries, LIMITS.entries, `${where}.entries`).map((e, j) => {
      only(e, ['at', 'state', 'body'], `${where}.entries[${j}]`);
      check(isTime(e.at), `${where}.entries[${j}] has a bad time`);
      check(UPDATE_STATES.includes(e.state), `${where}.entries[${j}] has an unknown state`);
      return { at: e.at, state: e.state, body: text(e.body, LIMITS.body, `${where}.entries[${j}].body`) };
    });
    check(entries.length > 0, `${where} has no entries`);
    return {
      id: u.id,
      title: text(u.title, LIMITS.title, `${where}.title`),
      state: u.state,
      components: named(u.components ?? [], `${where}.components`),
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
      resolvedAt: u.resolvedAt || null,
      entries
    };
  });
  // The page's title (`[public] title`), when it isn't the default.
  const title = doc.title === undefined ? undefined : text(doc.title, LIMITS.name, 'public.title');
  return {
    generatedAt: doc.generatedAt,
    timeZone: doc.timeZone,
    ...(title ? { title } : {}),
    components,
    buildings,
    planned,
    updates
  };
}

// ------------------------------------------------------------------ how the page says it

export const STATE_WORDS = {
  operational: 'Working normally',
  degraded: 'Slower than usual',
  outage: 'Having problems',
  maintenance: 'Planned work',
  unknown: 'Not available right now'
};

export const UPDATE_WORDS = {
  investigating: 'Investigating',
  identified: 'Cause found',
  monitoring: 'Monitoring a fix',
  resolved: 'Resolved'
};

/** "9:42 AM" (today or the next 12 hours), "Tue 9:42 AM" (this week) or "Dec 2, 9:42 AM", in the district's time zone. */
export function clock(value, timeZone = 'America/New_York', now = Date.now()) {
  const at = new Date(value);
  if (!Number.isFinite(at.getTime())) return '';
  const day = d => new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(at);
  // Today, or the coming night ("until 4:00 AM"): the time alone says it.
  const ahead = at.getTime() - now;
  if (day(at) === day(new Date(now)) || (ahead > 0 && ahead < 12 * 3600000)) return time;
  const days = Math.abs(at.getTime() - now) / 86400000;
  const date = new Intl.DateTimeFormat('en-US', {
    timeZone,
    ...(days < 6 ? { weekday: 'short' } : { month: 'short', day: 'numeric' })
  }).format(at);
  return `${date}${days < 6 ? '' : ','} ${time}`;
}

/** What a row says: "Working normally", "Planned work until 4:00 AM"… */
export function stateWords(row, timeZone, now = Date.now()) {
  if (row.state === 'maintenance' && row.until)
    return `Planned work until ${clock(row.until, timeZone, now)}`;
  return STATE_WORDS[row.state] || STATE_WORDS.unknown;
}

const join = names =>
  names.length <= 1 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** Worst state first, then config order. */
export function worst(rows) {
  return [...rows]
    .map((r, i) => [r, i])
    .sort(([a, i], [b, j]) => (RANK[a.state] ?? 3) - (RANK[b.state] ?? 3) || i - j)
    .map(([r]) => r);
}

/**
 * The page's one sentence and its field colour, from `/api/public`.
 * `{ field: 'calm'|'attention'|'problem'|'neutral', headline, detail }`.
 */
export function publicSentence(data, now = Date.now()) {
  const tz = data?.timeZone || 'America/New_York';
  if (!data || data.configured === false || (!data.components?.length && !data.buildings?.length))
    return {
      field: 'neutral',
      headline: 'Status information isn’t available yet.',
      detail: 'Check back soon.'
    };
  if (data.delayed)
    return {
      field: 'neutral',
      headline: 'Status updates are delayed.',
      detail: data.lastUpdatedAt
        ? `We haven’t heard from the district’s systems since ${clock(data.lastUpdatedAt, tz, now)}. This doesn’t mean something is wrong; this page will catch up on its own.`
        : 'We haven’t heard from the district’s systems recently. This page will catch up on its own.'
    };
  const components = data.components || [];
  const buildings = data.buildings || [];
  const open = (data.updates || []).filter(u => u.state !== 'resolved');
  const latest = open[0];
  const note = latest ? ` Latest update: ${latest.title}${/[.!?]$/.test(latest.title) ? '' : '.'}` : '';
  for (const [state, field, verb, many, at] of [
    ['outage', 'problem', 'is having problems', 'are having problems', 'There are problems at'],
    [
      'degraded',
      'attention',
      'is slower than usual',
      'are slower than usual',
      'Things are slower than usual at'
    ]
  ]) {
    const hit = components.filter(c => c.state === state);
    const places = buildings.filter(b => b.state === state).map(b => b.name);
    if (!hit.length && !places.length) continue;
    let headline;
    if (hit.length === 1) {
      const where = hit[0].at?.length ? hit[0].at : [];
      headline = `${hit[0].name} ${verb}${where.length ? ` at ${join(where)}` : ''}.`;
    } else if (hit.length > 1) headline = `${join(hit.map(c => c.name))} ${many}.`;
    else headline = `${at} ${join(places)}.`;
    const since = worst([...hit, ...buildings.filter(b => b.state === state)]).find(r => r.since)?.since;
    return {
      field,
      headline,
      detail:
        `${since ? `Since ${clock(since, tz, now)}.` : ''}${note || ' The district’s IT team knows and is working on it.'}`.trim()
    };
  }
  const planned = [...components, ...buildings].filter(c => c.state === 'maintenance');
  if (planned.length)
    return {
      field: 'calm',
      headline: `Planned work on ${join(planned.map(c => c.name))}${planned[0].until ? ` until ${clock(planned[0].until, tz, now)}` : ''}.`,
      detail: `Everything else is working.${note}`
    };
  const unknown = [...components, ...buildings].filter(c => c.state === 'unknown');
  if (unknown.length)
    return {
      field: 'calm',
      headline: 'Everything we can see is working.',
      detail: `We can’t check ${join(unknown.map(c => c.name))} right now.${note}`
    };
  return {
    field: 'calm',
    headline: 'Everything is working.',
    detail: latest ? note.trim() : `Updated ${clock(data.updatedAt || data.lastUpdatedAt, tz, now)}.`
  };
}
