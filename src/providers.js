import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { upstream } from './security.js';
import { fetchM365 } from './m365.js';
import { foreignOnly, componentRelevant, awsRegionRelevant, googleLocationRelevant } from './relevance.js';
export const RANK = { outage: 0, degraded: 1, maintenance: 2, unknown: 3, operational: 4 };
// Lookup tables have no prototype, so keys such as "constructor" can't match.
const table = entries => Object.freeze(Object.assign(Object.create(null), entries));
const STATUS = table({
  none: 'operational',
  operational: 'operational',
  ok: 'operational',
  resolved: 'operational',
  minor: 'degraded',
  degraded: 'degraded',
  degraded_performance: 'degraded',
  partial_outage: 'degraded',
  major: 'outage',
  critical: 'outage',
  major_outage: 'outage',
  downtime: 'outage',
  maintenance: 'maintenance',
  under_maintenance: 'maintenance'
});
export function status(value) {
  return STATUS[String(value).toLowerCase()] || 'unknown';
}
const ENTITIES = table({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' });
const decode = value =>
  value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
const strip = value =>
  value
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<\/?[a-z!][^<>]*>/gi, '');
// Feeds are sometimes escaped twice (Fastly), so decode, strip, then repeat. Input is
// capped first so a hostile multi-megabyte field can't make the regexes slow.
// Only tag-shaped text is removed, so "latency < 200 ms" survives.
export const text = (value, max = 1500) =>
  strip(decode(strip(decode(String(value ?? '').slice(0, Math.max(max * 8, 4000))))))
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ *\n[\s]*/g, '\n')
    .trim()
    .slice(0, max);
const array = x => (Array.isArray(x) ? x : x ? [x] : []);
const worst = states => [...states].sort((a, b) => RANK[a] - RANK[b])[0] || 'unknown';
const iso = value => {
  if (value === null || value === undefined || value === '') return null;
  const n =
    typeof value === 'number' || /^\d+$/.test(value)
      ? Number(value) * (Number(value) < 1e12 ? 1000 : 1)
      : Date.parse(value);
  return Number.isFinite(n) ? new Date(n).toISOString() : null;
};
const link = (value, base) => {
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
};
// Provider ids and raw status words are stored and broadcast, so bound their type and size.
const ident = value =>
  typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, 64) : '';
const word = value => text(value, 40) || null;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const DAY = 86400000;

function statuspageIncident(x, kind = 'incident') {
  const updates = array(x.incident_updates);
  const names = [
    ...new Set(
      array(x.components)
        .map(c => text(c.name, 120))
        .filter(Boolean)
    )
  ];
  return {
    id: ident(x.id),
    kind,
    title: text(x.name || 'Service incident', 300),
    body: text(updates[0]?.body || ''),
    status: word(x.status),
    impact:
      kind === 'maintenance' ? 'maintenance' : status(x.impact) === 'unknown' ? 'degraded' : status(x.impact),
    startedAt: iso(x.started_at || x.scheduled_for || x.created_at),
    updatedAt: iso(x.updated_at),
    scheduledFor: iso(x.scheduled_for),
    scheduledUntil: iso(x.scheduled_until),
    url: link(x.shortlink),
    components: names.slice(0, 8),
    componentCount: names.length,
    componentIds: array(x.components)
      .slice(0, 300)
      .map(c => ident(c?.id))
      .filter(Boolean),
    updates: updates
      .slice(0, 4)
      .map(u => ({ status: word(u.status), body: text(u.body, 700), at: iso(u.display_at || u.created_at) }))
  };
}

// Continent groups on a CDN status page are individual data centers. One rerouted
// data center does not mean the service is degraded for its users.
const POP_GROUP =
  /^(north america|europe|asia|africa|middle east|oceania|latin america.*|south america|asia pacific)$/i;

function parseStatuspage(service, d, now) {
  if (!d.status || typeof d.status.indicator !== 'string') throw new Error('Statuspage schema changed');
  const all = array(d.components),
    byId = new Map(all.map(c => [String(c.id), c]));
  const groupOf = c => (c?.group_id ? byId.get(String(c.group_id))?.name || '' : '');
  const isPop = c => !!service.pointsOfPresence && POP_GROUP.test(groupOf(c));
  const relevant = c => componentRelevant(c, groupOf(c));
  const leaves = all.filter(c => !c.group);
  const affected = leaves.filter(c => status(c.status) !== 'operational');
  const impacting = affected.filter(c => relevant(c) && !isPop(c));
  const notices = [];
  const usPops = affected.filter(c => isPop(c) && relevant(c));
  if (usPops.length)
    notices.push({
      kind: 'pop',
      title: `${plural(usPops.length, 'US data center')} rerouted or in maintenance`,
      body: `${usPops
        .slice(0, 10)
        .map(c => text(c.name, 80))
        .join(
          ' · '
        )}${usPops.length > 10 ? ` · +${usPops.length - 10} more` : ''}. Traffic is normally served from nearby locations.`
    });
  const abroad = affected.filter(c => !relevant(c));
  if (abroad.length) {
    const groups = {};
    for (const c of abroad) {
      const g = groupOf(c) || 'Other regions';
      groups[g] = (groups[g] || 0) + 1;
    }
    notices.push({
      kind: 'region',
      title: `${plural(abroad.length, 'component')} outside the US affected`,
      body: Object.entries(groups)
        .sort((a, b) => b[1] - a[1])
        .map(([g, n]) => `${g} ${n}`)
        .join(' · ')
    });
  }
  const touchesUs = x => {
    const comps = array(x.components).map(c => byId.get(String(c.id)) || c);
    if (!comps.length) return !foreignOnly(x.name, x.incident_updates?.[0]?.body);
    return comps.some(c => relevant(c) && !isPop(c));
  };
  const activeIncidents = array(d.incidents).filter(x =>
    ['investigating', 'identified', 'monitoring'].includes(x.status)
  );
  const activeMaint = array(d.scheduled_maintenances).filter(x =>
    ['in_progress', 'verifying'].includes(x.status)
  );
  const incidents = [],
    states = impacting.map(c => status(c.status));
  for (const x of activeIncidents) {
    if (touchesUs(x)) {
      incidents.push(statuspageIncident(x));
      states.push(status(x.impact) === 'unknown' ? 'degraded' : status(x.impact));
    } else
      notices.push({
        kind: 'region',
        title: text(x.name, 300),
        body: text(x.incident_updates?.[0]?.body || '', 400),
        url: link(x.shortlink)
      });
  }
  for (const x of activeMaint) {
    if (touchesUs(x)) {
      incidents.push(statuspageIncident(x, 'maintenance'));
      states.push('maintenance');
    }
  }
  const upcoming = array(d.scheduled_maintenances)
    .filter(x => x.status === 'scheduled' && Date.parse(x.scheduled_for) - now < 7 * DAY && touchesUs(x))
    .slice(0, 5)
    .map(x => statuspageIncident(x, 'maintenance'));
  // Without component data the page-wide indicator is the only signal available.
  const filteredAway = activeIncidents.length > 0 && incidents.length === 0;
  if (!leaves.length && !filteredAway) states.push(status(d.status.indicator));
  const result = worst(states.length ? states : ['operational']);
  return {
    status: result,
    incidents: incidents.slice(0, 8),
    notices: notices.slice(0, 6),
    upcoming,
    affected: impacting.slice(0, 12).map(c => ({ name: text(c.name, 120), status: status(c.status) })),
    affectedCount: impacting.length,
    components: all.slice(0, 1000).map(c => ({
      id: ident(c.id),
      name: text(c.name, 200),
      status: status(c.status),
      group: !!c.group,
      groupId: ident(c.group_id) || null
    })),
    ...(d.status.indicator !== 'none' && result === 'operational' && leaves.length
      ? { scope: 'United States' }
      : {})
  };
}

function parseGoogle(service, d) {
  if (!Array.isArray(d)) throw new Error('Google schema changed');
  const active = d.filter(x => !x.end),
    incidents = [],
    notices = [];
  for (const x of active) {
    const updates = array(x.updates);
    const item = {
      id: ident(x.id),
      kind: 'incident',
      title: text(x.external_desc || x.service_name || 'Service incident', 300),
      body: text(x.most_recent_update?.text || updates[0]?.text || '', 1200),
      status: word(String(x.most_recent_update?.status || '').toLowerCase()),
      // SERVICE_INFORMATION is an advisory; it is listed but doesn't make the service degraded.
      impact:
        /SERVICE_OUTAGE/i.test(x.status_impact) || /^(high|critical)$/i.test(x.severity)
          ? 'outage'
          : /SERVICE_INFORMATION/i.test(x.status_impact)
            ? 'operational'
            : 'degraded',
      startedAt: iso(x.begin || x.created),
      updatedAt: iso(x.modified),
      url: link(x.uri, service.linkBase || service.homepage + '/'),
      components: array(x.affected_products)
        .map(p => text(p.title, 120))
        .slice(0, 8),
      componentCount: array(x.affected_products).length,
      locations: array(x.currently_affected_locations)
        .map(l => text(l.title, 80))
        .slice(0, 8),
      updates: updates.slice(0, 4).map(u => ({
        status: word(String(u.status || '').toLowerCase()),
        body: text(u.text, 700),
        at: iso(u.when || u.created)
      }))
    };
    if (googleLocationRelevant(array(x.currently_affected_locations))) incidents.push(item);
    else
      notices.push({
        kind: 'region',
        title: item.title,
        body: `Affected locations: ${item.locations.join(', ')}`,
        url: item.url
      });
  }
  return {
    status: incidents.length ? worst(incidents.map(x => x.impact)) : 'operational',
    incidents: incidents.slice(0, 8),
    notices: notices.slice(0, 6)
  };
}

function parseApple(service, d, now) {
  if (!Array.isArray(d.services)) throw new Error('Apple schema changed');
  const state = e => String(e.eventStatus || '').toLowerCase();
  // Scheduled events are announced ahead of time; they are not active yet.
  const open = e => state(e) && !['resolved', 'completed', 'upcoming', 'scheduled'].includes(state(e));
  const incidents = [],
    notices = [],
    upcoming = [];
  // Only the components a school district depends on (service.onlyComponents) count.
  const wanted = service.onlyComponents ? new Set(service.onlyComponents) : null;
  for (const x of d.services) {
    if (wanted && !wanted.has(String(x.serviceName || '').trim())) continue;
    for (const event of array(x.events)) {
      const start = Number(event.epochStartDate);
      if (['upcoming', 'scheduled'].includes(state(event)) && start > now && start - now < 7 * DAY)
        upcoming.push({
          kind: 'maintenance',
          title: text(x.serviceName, 200),
          body: text(event.message, 600),
          impact: 'maintenance',
          scheduledFor: iso(start),
          components: [],
          componentCount: 0,
          url: link(service.homepage)
        });
    }
    const event = array(x.events).find(open) || (x.statusType ? x.events?.[0] || {} : null);
    if (!event) continue;
    const type = event.statusType || x.statusType || '';
    const item = {
      kind: /maintenance/i.test(type) ? 'maintenance' : 'incident',
      title: text(x.serviceName),
      body: text(event.message || x.statusType),
      status: word(event.eventStatus),
      impact: /maintenance/i.test(type) ? 'maintenance' : /outage/i.test(type) ? 'outage' : 'degraded',
      startedAt: iso(event.epochStartDate),
      updatedAt: null,
      url: link(service.homepage),
      components: [],
      componentCount: 0,
      usersAffected: text(event.usersAffected, 200) || null
    };
    if (foreignOnly(item.body, item.usersAffected))
      notices.push({ kind: 'region', title: item.title, body: item.body.slice(0, 400), url: item.url });
    else incidents.push(item);
  }
  return {
    status: incidents.length ? worst(incidents.map(x => x.impact)) : 'operational',
    incidents: incidents.slice(0, 8),
    notices: notices.slice(0, 6),
    upcoming: upcoming.slice(0, 5)
  };
}

function parseBetterstack(service, d, now) {
  const state = d.data?.attributes?.aggregate_state;
  if (!state) throw new Error('Better Stack schema changed');
  const included = array(d.included);
  const updatesFor = id =>
    included
      .filter(
        x =>
          x.type === 'status_update' &&
          String(x.attributes?.status_report_id ?? x.relationships?.status_report?.data?.id) === String(id)
      )
      .sort((a, b) => Date.parse(b.attributes?.published_at) - Date.parse(a.attributes?.published_at));
  const reports = included.filter(
    x =>
      x.type === 'status_report' &&
      x.attributes?.aggregate_state &&
      x.attributes.aggregate_state !== 'resolved'
  );
  const incidents = [],
    notices = [],
    upcoming = [],
    explained = new Set();
  for (const r of reports) {
    const a = r.attributes,
      updates = updatesFor(r.id);
    const item = {
      id: ident(r.id),
      kind: a.report_type === 'maintenance' ? 'maintenance' : 'incident',
      title: text(a.title, 300),
      body: text(updates[0]?.attributes?.message || '', 1200),
      status: word(a.aggregate_state),
      impact: status(a.aggregate_state) === 'unknown' ? 'degraded' : status(a.aggregate_state),
      startedAt: iso(a.starts_at),
      updatedAt: iso(updates[0]?.attributes?.published_at),
      scheduledUntil: iso(a.ends_at),
      url: link(service.homepage),
      components: [],
      componentCount: 0,
      updates: updates.slice(0, 4).map(u => ({
        status: null,
        body: text(u.attributes?.message, 700),
        at: iso(u.attributes?.published_at)
      }))
    };
    if (Date.parse(a.starts_at) > now) {
      if (Date.parse(a.starts_at) - now < 7 * DAY && !foreignOnly(item.title, item.body)) upcoming.push(item);
      continue;
    }
    if (foreignOnly(item.title, item.body)) {
      for (const affected of array(a.affected_resources))
        explained.add(ident(affected?.status_page_resource_id));
      notices.push({
        kind: 'region',
        title: item.title,
        body: item.body || 'Outside the United States — no impact expected for US users.',
        url: item.url
      });
    } else incidents.push(item);
  }
  // A monitored resource that is down and not covered by a foreign-only report still
  // counts, even when the provider posted no report about it.
  const resources = included.filter(x => x.type === 'status_page_resource');
  const unexplained = resources.filter(
    x =>
      !['operational', 'not_monitored', undefined].includes(x.attributes?.status) &&
      !explained.has(ident(x.id))
  );
  const resourceState = unexplained.length
    ? worst(
        unexplained.map(x =>
          status(x.attributes.status) === 'unknown' ? 'degraded' : status(x.attributes.status)
        )
      )
    : null;
  const result = incidents.length
    ? worst([...incidents.map(x => x.impact), ...(resourceState ? [resourceState] : [])])
    : resourceState ||
      (resources.length || (notices.length && status(state) !== 'outage') ? 'operational' : status(state));
  return {
    status: result,
    incidents: incidents.slice(0, 8),
    notices: notices.slice(0, 6),
    upcoming: upcoming.slice(0, 5)
  };
}

function parseStatusio(service, d) {
  const code = Number(d.result?.status_overall?.status_code);
  if (!code) throw new Error('Status.io schema changed');
  const incidents = array(d.result?.incidents)
    .filter(x => !['resolved', 'postmortem'].includes(String(x.status || '').toLowerCase()))
    .slice(0, 8)
    .map(x => {
      const messages = array(x.messages);
      return {
        id: ident(x._id || x.id),
        kind: 'incident',
        title: text(x.name || x.title || 'Service incident', 300),
        body: text(messages.at(-1)?.details || x.description || ''),
        status: word(x.status),
        impact: 'degraded',
        startedAt: iso(x.datetime_open),
        updatedAt: iso(messages.at(-1)?.datetime),
        url: link(service.homepage),
        components: array(x.components_affected)
          .map(c => text(c.name, 120))
          .slice(0, 8),
        componentCount: array(x.components_affected).length
      };
    });
  const maintenance = array(d.result?.maintenance?.active)
    .slice(0, 4)
    .map(x => ({
      id: String(x._id || ''),
      kind: 'maintenance',
      title: text(x.name, 300),
      body: text(array(x.messages).at(-1)?.details || ''),
      status: 'in progress',
      impact: 'maintenance',
      startedAt: iso(x.datetime_start),
      scheduledUntil: iso(x.datetime_end),
      url: link(service.homepage),
      components: [],
      componentCount: 0
    }));
  return {
    status:
      {
        100: 'operational',
        200: 'maintenance',
        300: 'degraded',
        400: 'outage',
        500: 'outage',
        600: 'outage'
      }[code] || 'unknown',
    incidents: [...incidents, ...maintenance].slice(0, 8)
  };
}

// Atom entries may list several links; the article is the "alternate" one.
const feedLink = value => {
  const links = array(value);
  const pick =
    links.find(l => typeof l === 'object' && (!l['@_rel'] || l['@_rel'] === 'alternate')) ?? links[0];
  return link(typeof pick === 'object' ? pick?.['@_href'] : pick);
};
export function parseFeed(raw) {
  if (/<!DOCTYPE|<!ENTITY/i.test(raw) || XMLValidator.validate(raw) !== true) throw new Error('Invalid feed');
  const feed = new XMLParser({ ignoreAttributes: false, processEntities: false }).parse(raw);
  if (feed.rss?.channel === undefined && feed.feed === undefined) throw new Error('Feed schema changed');
  const value = x => (typeof x === 'object' && x ? (x['#text'] ?? x.__cdata ?? '') : x);
  return array(feed.rss?.channel?.item || feed.feed?.entry).map(x => ({
    title: text(value(x.title), 300),
    body: text(value(x.description) || value(x.summary) || value(x.content), 1200),
    at: iso(x.pubDate || x.published || x.updated || x['dc:date']),
    link: feedLink(x.link),
    categories: array(x.category).map(c => String(value(c)).toLowerCase())
  }));
}
const feedIncident = (item, service, impact = 'degraded', kind = 'incident') => ({
  id: '',
  kind,
  title: item.title,
  body: item.body,
  status: null,
  impact,
  startedAt: item.at,
  updatedAt: item.at,
  url: item.link || link(service.homepage),
  components: [],
  componentCount: 0
});

// Azure's feed lists only active incidents, so an empty feed means no active incidents.
function parseAzure(service, raw) {
  const items = parseFeed(raw),
    incidents = [],
    notices = [];
  for (const item of items) (foreignOnly(item.title, item.body) ? notices : incidents).push(item);
  return {
    status: incidents.length ? 'degraded' : 'operational',
    incidents: incidents.slice(0, 8).map(x => feedIncident(x, service)),
    notices: notices
      .slice(0, 6)
      .map(x => ({ kind: 'region', title: x.title, body: x.body.slice(0, 400), url: x.link }))
  };
}

// IBM publishes incidents beside release notes and announcements; only incidents count.
function parseIbm(service, raw) {
  const items = parseFeed(raw).filter(x => x.categories.includes('incident'));
  const open = items.filter(
    x =>
      !/^(resolved|completed|closed)\b/i.test(x.title) &&
      !/^\s*-?\s*\d{4}-\d\d-\d\d \d\d:\d\d UTC - (resolved|completed)/i.test(x.body)
  );
  const incidents = [],
    notices = [];
  for (const item of open) (foreignOnly(item.title, item.body) ? notices : incidents).push(item);
  return {
    status: incidents.length ? 'degraded' : 'operational',
    incidents: incidents.slice(0, 8).map(x => feedIncident(x, service)),
    notices: notices
      .slice(0, 6)
      .map(x => ({ kind: 'region', title: x.title, body: x.body.slice(0, 400), url: x.link }))
  };
}

// Fastly posts each update as a new feed item with the same title. The newest item
// per title decides whether that event is still open.
function parseFastly(service, raw, now) {
  const latest = new Map();
  for (const item of parseFeed(raw)) {
    const prior = latest.get(item.title);
    if (!prior || Date.parse(item.at) > Date.parse(prior.at)) latest.set(item.title, item);
  }
  const incidents = [],
    notices = [],
    upcoming = [];
  for (const item of latest.values()) {
    const at = Date.parse(item.at),
      maintenance = /maintenance|capacity expansion|new data center|migration|upcoming change/i.test(
        item.title
      );
    const pop = /\([A-Z]{3}\)/.test(item.title) || foreignOnly(item.title);
    if (at > now) {
      if (at - now < 7 * DAY && !pop)
        upcoming.push(feedIncident(item, service, 'maintenance', 'maintenance'));
      continue;
    }
    if (/retrospective|resolved|completed|concluded/i.test(`${item.title} ${item.body.slice(0, 300)}`))
      continue;
    if (now - at > (maintenance ? 6 : 24) * 3600000) continue;
    if (pop) notices.push({ kind: 'pop', title: item.title, body: item.body.slice(0, 400), url: item.link });
    else
      incidents.push(
        feedIncident(
          item,
          service,
          maintenance ? 'maintenance' : 'degraded',
          maintenance ? 'maintenance' : 'incident'
        )
      );
  }
  return {
    status: incidents.length ? worst(incidents.map(x => x.impact)) : 'operational',
    incidents: incidents.slice(0, 8),
    notices: notices.slice(0, 6),
    upcoming: upcoming.slice(0, 5)
  };
}

// Webex's incidents.rss lists only open incidents and maintenance (it is empty when all is
// well). Each description starts with the affected regions, then the newest update as
// "<status> - <text>". Webex Calling is the component that matters most here.
const WEBEX_STAGE =
  /\b(investigating|identified|monitoring|resolved|scheduled|in progress|completed|update)\s+-\s/i;
const WEBEX_US = /\b(?:AMER|Americas|North America|NA|US|USA|United States|Global|All Regions?)\b/i;
export function parseWebex(service, raw) {
  const incidents = [],
    notices = [],
    upcoming = [];
  for (const item of parseFeed(raw)) {
    const stage = WEBEX_STAGE.exec(item.body)?.[1]?.toLowerCase() || 'investigating';
    if (stage === 'resolved' || stage === 'completed') continue;
    const regions =
      /Regions:\s*(.+?)\s+(?:Change #|Affected|\w+(?: \w+)? - )/i.exec(item.body)?.[1]?.trim() || '';
    const calling = /\bCalling\b/i.test(`${item.title} ${item.body}`);
    const maintenance = /maintenance/i.test(item.title) || stage === 'scheduled' || stage === 'in progress';
    const entry = {
      ...feedIncident(
        item,
        service,
        maintenance ? 'maintenance' : 'degraded',
        maintenance ? 'maintenance' : 'incident'
      ),
      status: stage,
      components: calling ? ['Webex Calling'] : [],
      componentCount: calling ? 1 : 0,
      region: regions || null
    };
    if (regions && !WEBEX_US.test(regions))
      notices.push({
        kind: 'region',
        title: item.title,
        body: `${regions}: ${item.body.slice(0, 380)}`,
        url: entry.url
      });
    else if (stage === 'scheduled') upcoming.push(entry);
    else incidents.push(entry);
  }
  // Calling first: it is the phone system.
  incidents.sort((a, b) => b.componentCount - a.componentCount);
  return {
    status: incidents.length ? worst(incidents.map(x => x.impact)) : 'operational',
    incidents: incidents.slice(0, 8),
    notices: notices.slice(0, 6),
    upcoming: upcoming.slice(0, 5)
  };
}

// health.aws.amazon.com/public/currentevents lists open events with region and status.
function parseAws(service, d) {
  if (!Array.isArray(d)) throw new Error('AWS schema changed');
  const incidents = [],
    notices = [];
  for (const e of d) {
    const code = String(e.status);
    if (code === '0') continue;
    const region = /^arn:aws:health:([^:]*):/.exec(e.arn || '')?.[1] || '';
    const log = array(e.event_log)
      .slice()
      .sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
    const services = Object.values(e.impacted_services || {}).map(s => text(s.service_name, 120));
    const item = {
      id: String(e.arn || ''),
      kind: 'incident',
      title: `${text(e.service_name, 120)} · ${text(e.region_name || region, 60)}: ${text(log[0]?.summary || e.summary, 200)}`,
      body: text(log[0]?.message || '', 1200),
      status: null,
      impact: code === '3' ? 'outage' : code === '2' ? 'degraded' : 'operational',
      startedAt: iso(e.date),
      updatedAt: iso(log[0]?.timestamp),
      url: link(service.homepage),
      components: services.slice(0, 8),
      componentCount: services.length,
      region: text(e.region_name || region, 60),
      updates: log.slice(0, 4).map(u => ({ status: null, body: text(u.message, 700), at: iso(u.timestamp) }))
    };
    if (awsRegionRelevant(region, e.region_name)) incidents.push(item);
    else
      notices.push({
        kind: 'region',
        title: `${item.region} region: ${text(log[0]?.summary || e.summary, 200)}`,
        body: `${plural(item.componentCount, 'AWS service')} affected outside the US. ${item.body.slice(0, 300)}`,
        url: item.url
      });
  }
  const states = incidents.map(x => x.impact);
  return {
    status: states.length ? worst(states) : 'operational',
    incidents: incidents.slice(0, 8),
    notices: notices.slice(0, 6)
  };
}

/**
 * Apple's status feed has been served both as plain JSON and wrapped in a JSONP callback.
 * Unwrap only a real callback (a name followed by "(" at the very start): service names such
 * as "iCloud Web Apps (iCloud.com)" contain parentheses too.
 */
export function unwrapCallback(text) {
  if (text.startsWith('{') || text.startsWith('[')) return text;
  const call = /^[A-Za-z_$][\w$.]*\s*\(/.exec(text);
  const close = text.lastIndexOf(')');
  return call && close > call[0].length ? text.slice(call[0].length, close) : text;
}

export function parseProvider(service, raw, now = Date.now()) {
  let d;
  if (!['azure-rss', 'ibm-rss', 'fastly-rss', 'webex-rss'].includes(service.parser)) {
    const text = raw.replace(/^\uFEFF/, '').trim();
    d = JSON.parse(service.parser === 'apple' ? unwrapCallback(text) : text);
  }
  if (service.parser === 'statuspage') return parseStatuspage(service, d, now);
  if (service.parser === 'google') return parseGoogle(service, d);
  if (service.parser === 'apple') return parseApple(service, d, now);
  if (service.parser === 'follett') {
    if (!d.generalStatus) throw new Error('Follett schema changed');
    return {
      status:
        table({ ok: 'operational', issues: 'degraded', maintenance: 'maintenance' })[d.generalStatus] ||
        'unknown',
      incidents: d.systemMessage
        ? [
            {
              kind: 'incident',
              title: 'Provider announcement',
              body: text(d.systemMessage),
              impact: 'degraded',
              url: link(service.homepage),
              components: [],
              componentCount: 0
            }
          ]
        : []
    };
  }
  if (service.parser === 'betterstack') return parseBetterstack(service, d, now);
  if (service.parser === 'statusio') return parseStatusio(service, d);
  if (service.parser === 'aws-health') return parseAws(service, d);
  if (service.parser === 'azure-rss') return parseAzure(service, raw);
  if (service.parser === 'ibm-rss') return parseIbm(service, raw);
  if (service.parser === 'fastly-rss') return parseFastly(service, raw, now);
  if (service.parser === 'webex-rss') return parseWebex(service, raw);
  throw new Error('Unsupported provider');
}

/** A specific, human explanation of why a provider check failed. */
export function describeFailure(error, service, timeout) {
  const host = (() => {
    try {
      return new URL(service.url).host;
    } catch {
      return 'the provider';
    }
  })();
  const http = Number(error.message?.match(/Upstream HTTP (\d{3})/)?.[1]) || null;
  if (error.status === 413)
    return {
      detail: 'response_too_large',
      error: `${host} sent more status data than the ${Math.round((service.limit || 1048576) / 1048576)} MB safety limit allows.`
    };
  if (/Timeout|Abort/.test(error.name))
    return {
      detail: 'timeout',
      error: `${host} did not answer within ${Math.round(timeout / 1000)} seconds.`
    };
  if (http >= 300 && http < 400)
    return {
      detail: 'upstream',
      httpStatus: http,
      error: `${host} redirected the check${error.location ? ` to ${error.location}` : ''} (HTTP ${http}). The provider may have moved its status page.`
    };
  if (http === 401 || http === 403)
    return {
      detail: 'upstream',
      httpStatus: http,
      error: `${host} refused the check (HTTP ${http}). The provider may be blocking automated requests.`
    };
  if (http === 404 || http === 410)
    return {
      detail: 'upstream',
      httpStatus: http,
      error: `${host} no longer serves this status address (HTTP ${http}).`
    };
  if (http === 429)
    return { detail: 'upstream', httpStatus: http, error: `${host} is rate-limiting checks (HTTP 429).` };
  if (http)
    return {
      detail: 'upstream',
      httpStatus: http,
      error: `${host} returned HTTP ${http}; its status page is having trouble.`
    };
  if (/schema|JSON|Unexpected|XML|feed|changed|Unsupported/i.test(error.message || ''))
    return {
      detail: 'schema',
      error: `${host} answered, but in an unexpected format (${text(error.message, 120)}).`
    };
  if (/decode|encoding|utf/i.test(`${error.name} ${error.message}`))
    return { detail: 'schema', error: `${host} answered with text that could not be decoded.` };
  return {
    detail: 'upstream',
    error: `Could not connect to ${host}${error.cause?.code ? ` (${error.cause.code})` : ''}.`
  };
}

export async function collectService(service, fetcher = fetch, env = {}) {
  const checkedAt = new Date().toISOString();
  const timeout = service.timeout || 12000;
  try {
    if (service.parser === 'm365')
      return {
        id: service.id,
        notices: [],
        upcoming: [],
        ...(await fetchM365(service, env, { fetcher, timeout })),
        checkedAt,
        lastSuccessAt: checkedAt
      };
    if (service.parser === 'adobe') {
      // Documented in the migration: do not impersonate a browser to bypass Adobe's WAF.
      const raw = await upstream('https://data.status.adobe.com/adobestatus/StatusEvents', {
        fetcher,
        limit: 16 * 1024 * 1024,
        timeout
      });
      const registry = JSON.parse(await upstream(service.url, { fetcher, limit: 4 * 1024 * 1024, timeout }));
      const cc = Object.values(registry.clouds || {}).find(x => /creative cloud/i.test(x.name));
      if (!cc?.id) throw new Error('Adobe schema changed');
      const events = JSON.parse(raw);
      if (!events.incidentEvent && !events.maintenanceEvent) throw new Error('Adobe schema changed');
      const active = [];
      for (const [kind, items] of [
        ['degraded', events.incidentEvent?.incidents],
        ['maintenance', events.maintenanceEvent?.maintenance]
      ]) {
        for (const item of Object.values(items || {})) {
          if (!item.clouds || !(cc.id in item.clouds)) continue;
          const products = Object.values(item.products || {});
          for (const product of products.length ? products : [item]) {
            if (products.length && !cc.cloudProducts?.includes(product.id)) continue;
            const history = Object.entries(product.history || item.history || {}).sort(
              (a, b) => Number(b[0]) - Number(a[0])
            );
            const latest = history[0]?.[1] || item;
            if (/resolved|closed|completed|dismissed|cancelled|canceled/i.test(latest.status || '')) continue;
            if (!latest.status) throw new Error('Adobe event schema changed');
            if (kind === 'maintenance' && /scheduled|pending|approved/i.test(latest.status)) continue;
            active.push({
              status: kind,
              kind: kind === 'maintenance' ? 'maintenance' : 'incident',
              impact: kind,
              title: text(product.name || item.headline || item.name || 'Adobe Creative Cloud'),
              body: text(latest.description || `${latest.status} · ${latest.operationsImpact || kind}`),
              startedAt: iso(history.at(-1)?.[0]),
              updatedAt: iso(history[0]?.[0]),
              url: link(service.homepage),
              components: [],
              componentCount: 0
            });
          }
        }
      }
      return {
        id: service.id,
        status: active.length ? worst(active.map(x => x.status)) : 'operational',
        incidents: active.slice(0, 8),
        checkedAt,
        lastSuccessAt: checkedAt
      };
    }
    const raw = await upstream(service.url, {
      fetcher,
      timeout,
      limit: service.limit || 1024 * 1024,
      accept: /rss/.test(service.parser)
        ? 'application/rss+xml, application/atom+xml, application/xml, text/xml'
        : '*/*'
    });
    return {
      id: service.id,
      notices: [],
      upcoming: [],
      ...parseProvider(service, raw),
      checkedAt,
      lastSuccessAt: checkedAt
    };
  } catch (error) {
    const failure = describeFailure(error, service, timeout);
    return {
      id: service.id,
      status: 'unknown',
      incidents: [],
      checkedAt,
      httpStatus: null,
      ...failure,
      retryAfterAt: error.retryAfterAt
    };
  }
}
