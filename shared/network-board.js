// What the Network channel says, kept separate from how it is drawn so the rules can be tested.
// Every line carries a tone: ok, watch, bad, wait (planned or pending) or unknown. Missing data is
// always "unknown", never "ok", so the verdict cannot call the network healthy without evidence.
import { asnLabel, launchPending, networkReportState } from './network-report.js';

const DAY = 86400000;
export const WINDOW = 7 * DAY;
const shortName = (report, asn) => asnLabel(report, asn).replace(/^AS\d+ · /, '');
const ms = value => `${Math.round(value)} ms`;

/** A Radar report still in progress (no end, not finished). */
export const ongoing = event => /^(Ongoing|No end reported)$/.test(event?.state || '');
const at = event => Date.parse(event?.lastSeen || event?.start) || 0;
const recent = (event, now) => ongoing(event) || now - at(event) < DAY;

/** This display's own measurements. */
export function displayRows(diag, { online = true, network = null } = {}) {
  const stats = diag?.stats || {};
  const reach = diag?.endpoints || [],
    dns = diag?.resolvers || [];
  const count = list => list.filter(item => item.ok).length;
  const rows = [];
  rows.push(
    !online
      ? {
          label: 'Browser network',
          detail: 'This display reports no connection',
          value: 'Offline',
          tone: 'bad'
        }
      : stats.median == null
        ? { label: 'Latency to Signal', detail: 'Measuring…', value: '—', tone: 'unknown' }
        : {
            label: 'Latency to Signal',
            detail: `median of ${stats.replies} replies · jitter ${Math.round(stats.jitter ?? 0)} ms`,
            value: ms(stats.median),
            tone: stats.median > 400 ? 'bad' : stats.median > 150 ? 'watch' : 'ok'
          }
  );
  rows.push(
    stats.loss == null
      ? { label: 'Packet loss', detail: 'Measuring…', value: '—', tone: 'unknown' }
      : {
          label: 'Packet loss',
          detail: `${stats.count} checks, every 5 seconds`,
          value: `${Math.round(stats.loss)}%`,
          tone: stats.loss >= 20 ? 'bad' : stats.loss > 0 ? 'watch' : 'ok'
        }
  );
  rows.push(
    !reach.length
      ? { label: 'Internet reachability', detail: 'Checking…', value: '—', tone: 'unknown' }
      : {
          label: 'Internet reachability',
          detail: reach.filter(r => !r.ok).length
            ? `${reach
                .filter(r => !r.ok)
                .map(r => r.name)
                .join(', ')} not answering`
            : reach.map(r => r.name).join(' · '),
          value: `${count(reach)} / ${reach.length}`,
          tone: count(reach) === reach.length ? 'ok' : count(reach) ? 'watch' : 'bad'
        }
  );
  rows.push(
    !dns.length
      ? { label: 'DNS over HTTPS', detail: 'Checking…', value: '—', tone: 'unknown' }
      : {
          label: 'DNS over HTTPS',
          detail: dns.filter(r => !r.ok).length
            ? `${dns
                .filter(r => !r.ok)
                .map(r => r.name)
                .join(', ')} not answering`
            : dns.map(r => r.name).join(' · '),
          value: `${count(dns)} / ${dns.length}`,
          // Many school and office networks block DNS over HTTPS on purpose, so on its own it is only
          // worth watching; it is a problem only when the internet is unreachable too.
          tone: count(dns) === dns.length ? 'ok' : count(dns) || count(reach) ? 'watch' : 'bad'
        }
  );
  if (network?.colo)
    rows.push({
      label: 'Cloudflare edge',
      detail: [network.protocol, network.tls].filter(Boolean).join(' · ') || 'Connected',
      value: network.colo,
      tone: 'ok'
    });
  return rows;
}

/** The networks Signal watches: are they announced, and is anything reported against them? */
export function networkRows(report) {
  if (!report || report.error)
    return [
      {
        label: 'Our networks',
        detail: report?.error ? 'Network report unavailable · retrying' : 'Loading the network report…',
        value: '—',
        tone: 'unknown'
      }
    ];
  return (report.networks || []).map(network => {
    const label = asnLabel(report, network.asn);
    if (launchPending(network))
      return { label, detail: 'Not announced yet · launch pending', value: 'Soon', tone: 'wait' };
    if (!network.routingAvailable)
      return { label, detail: 'Route observations unavailable', value: '?', tone: 'unknown' };
    if (!network.announced)
      return { label, detail: 'RIPE observers see no routes', value: 'Down', tone: 'bad' };
    const open = (network.events || []).filter(ongoing);
    const ups = network.upstream?.length || 0;
    const links =
      network.upstreamSource === 'bgp'
        ? `${ups} ${ups === 1 ? 'upstream' : 'upstreams'} in BGP`
        : ups
          ? `${ups} ${ups === 1 ? 'neighbour' : 'neighbours'}`
          : 'upstreams unknown';
    if (open.length)
      return {
        label,
        detail: `${open.length} open ${open.length === 1 ? 'report names' : 'reports name'} this network · ${links}`,
        value: 'Watch',
        tone: 'watch'
      };
    return { label, detail: `Routes visible · ${links}`, value: 'OK', tone: 'ok' };
  });
}

/** Providers beyond our networks and the wider region, from Radar. */
export function beyondRows(report, now = Date.now()) {
  if (!report || report.error) return [];
  const state = networkReportState(report, report.upstream);
  if (state === 'disconnected')
    return [
      { label: 'Incident reports', detail: 'Radar feeds are not connected', value: '—', tone: 'unknown' }
    ];
  if (state === 'stale')
    return [{ label: 'Incident reports', detail: 'Report is stale · retrying', value: '?', tone: 'unknown' }];
  const upstream = (report.upstream?.events || []).filter(e => recent(e, now));
  const region = (report.northAmerica?.events || []).filter(e => ongoing(e));
  const rows = [];
  rows.push(
    !report.upstream?.available && !upstream.length
      ? { label: 'Upstream reports', detail: 'Coverage incomplete', value: '?', tone: 'unknown' }
      : upstream.length
        ? {
            label: `${upstream[0].type} · ${shortName(report, upstream[0].via?.[0]?.asn || upstream[0].asns[0])}`,
            detail: `${upstream.length} upstream ${upstream.length === 1 ? 'report' : 'reports'} in 24 h · local impact unconfirmed`,
            value: 'Watch',
            tone: 'watch'
          }
        : {
            label: 'Upstream reports',
            detail: 'Nothing involving our upstreams in 24 h',
            value: 'None',
            tone: 'ok'
          }
  );
  rows.push(
    !report.northAmerica?.available && !region.length
      ? { label: 'North America', detail: 'Coverage incomplete', value: '?', tone: 'unknown' }
      : {
          label: 'North America',
          detail: region.length ? 'Open Radar reports in the region' : 'No open Radar reports',
          value: region.length ? String(region.length) : 'None',
          tone: region.length ? 'watch' : 'ok'
        }
  );
  return rows;
}

/** One sentence for the whole picture. */
export function networkVerdict(groups) {
  const all = groups.flatMap(g => g.rows);
  const where = tone => groups.filter(g => g.rows.some(r => r.tone === tone)).map(g => g.title.toLowerCase());
  const watch = all.filter(r => r.tone === 'watch').length;
  if (where('bad').length)
    return {
      tone: 'bad',
      title:
        { 'this display': 'Problem at this display', 'our networks': 'Problem with our networks' }[
          where('bad')[0]
        ] || 'Problem upstream',
      detail: all
        .filter(r => r.tone === 'bad')
        .map(r => `${r.label}: ${r.detail}`)
        .join(' · ')
    };
  if (!all.length || all.every(r => r.tone === 'unknown'))
    return { tone: 'unknown', title: 'Checking the network…', detail: 'Measurements are still coming in.' };
  const unknown = where('unknown');
  const names = all.filter(r => r.tone === 'watch').map(r => r.label.split(' · ')[0]);
  const parts = [
    watch
      ? `Watch: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` +${names.length - 4} more` : ''}`
      : null,
    unknown.length ? `not yet known: ${unknown.join(', ')}` : null
  ].filter(Boolean);
  if (watch)
    return { tone: 'watch', title: 'Network working · keep an eye on it', detail: parts.join(' · ') };
  if (unknown.length) return { tone: 'unknown', title: 'Network working so far', detail: parts.join(' · ') };
  return {
    tone: 'ok',
    title: 'Network looks healthy',
    detail: 'This display is online, our networks announce normally and nothing is reported upstream.'
  };
}

/** The hops from this display to the internet, as far as a browser and BGP can tell. */
export function pathHops(report, diag, { online = true, network = null } = {}) {
  const stats = diag?.stats || {},
    route = report?.route,
    reach = diag?.endpoints || [];
  const hops = [
    {
      kind: 'display',
      title: 'This display',
      value: !online ? 'Offline' : stats.median == null ? '—' : ms(stats.median),
      detail: [
        network?.ipVersion,
        stats.loss == null ? null : `${Math.round(stats.loss)}% loss`,
        stats.jitter == null ? null : `jitter ${Math.round(stats.jitter)} ms`
      ]
        .filter(Boolean)
        .join(' · '),
      tone: !online
        ? 'bad'
        : stats.median == null
          ? 'unknown'
          : stats.loss >= 20
            ? 'bad'
            : stats.loss > 0
              ? 'watch'
              : 'ok'
    }
  ];
  const asn = route?.asn || network?.asn;
  hops.push({
    kind: 'network',
    title: 'Our network',
    value: asn ? `AS${asn}` : '—',
    detail: asn
      ? `${shortName(report, asn)}${route?.prefix ? ` · ${route.prefix}` : ''}${route?.peers ? ` · seen by ${route.peers} collector paths` : ''}`
      : 'Network unavailable',
    tone: !asn ? 'unknown' : route?.available ? 'ok' : 'unknown'
  });
  const ups = route?.available ? route.upstreams || [] : [];
  const total = ups.reduce((sum, u) => sum + (u.peers || 0), 0);
  const upstreamEvents = (report?.upstream?.events || []).filter(e => recent(e, Date.now()));
  hops.push({
    kind: 'upstream',
    title: 'Upstreams in BGP',
    value: ups.length ? `${ups.length}` : '—',
    detail: ups.length ? '' : 'Could not be read from BGP right now',
    list: ups.slice(0, 3).map(u => ({
      name: asnLabel(report, u.asn),
      share: total ? `${Math.round(((u.peers || 0) / total) * 100)}%` : '',
      flagged: upstreamEvents.some(e => e.asns.includes(u.asn))
    })),
    tone: !ups.length
      ? 'unknown'
      : upstreamEvents.some(e => ups.some(u => e.asns.includes(u.asn)))
        ? 'watch'
        : 'ok'
  });
  hops.push({
    kind: 'edge',
    title: 'Cloudflare edge',
    value: network?.colo || '—',
    detail: [network?.protocol, network?.tls].filter(Boolean).join(' · ') || 'Edge unknown',
    tone: network?.colo ? 'ok' : 'unknown'
  });
  const up = reach.filter(r => r.ok).length;
  hops.push({
    kind: 'internet',
    title: 'The internet',
    value: reach.length ? `${up}/${reach.length}` : '—',
    detail: reach.length
      ? `${reach.map(r => r.name).join(' · ')}${up === reach.length ? ' reachable' : ''}`
      : 'Checking…',
    tone: !reach.length ? 'unknown' : up === reach.length ? 'ok' : up ? 'watch' : 'bad'
  });
  return hops;
}

/**
 * Seven days of Radar reports as lanes. Outages are bars from start to end (or now while open);
 * leaks and hijacks are markers at their first detection.
 */
export function timelineLanes(report, now = Date.now()) {
  if (!report || report.error) return [];
  const from = now - WINDOW;
  const place = event => {
    const start = Date.parse(event.start);
    if (!Number.isFinite(start)) return null;
    const end = ongoing(event) ? now : Date.parse(event.endAt || event.lastSeen) || start;
    if (end < from) return null;
    const left = Math.max(0, (start - from) / WINDOW),
      right = Math.min(1, (end - from) / WINDOW);
    const outage = /outage|anomaly/i.test(event.type);
    return {
      id: event.id,
      kind: outage ? 'bar' : 'mark',
      left,
      width: outage ? Math.max(0.006, right - left) : 0,
      open: ongoing(event),
      label: `${event.type} · ${event.state}`
    };
  };
  const items = events =>
    [...new Map((events || []).map(e => [e.id, e])).values()].map(place).filter(Boolean);
  const lanes = (report.networks || []).map(network => ({
    title: asnLabel(report, network.asn),
    detail: launchPending(network) ? 'launch pending' : 'our network',
    pending: launchPending(network),
    items: launchPending(network) ? [] : items(network.events)
  }));
  const upstreams = [...new Set((report.networks || []).flatMap(n => n.upstream || []))];
  lanes.push({
    title: 'Our upstreams',
    detail: upstreams.length
      ? upstreams
          .slice(0, 3)
          .map(asn => shortName(report, asn))
          .join(' · ') + (upstreams.length > 3 ? ` +${upstreams.length - 3}` : '')
      : 'upstreams unknown',
    items: items(report.upstream?.events)
  });
  lanes.push({
    title: 'North America',
    detail: 'Radar outages and routing',
    items: items(report.northAmerica?.events)
  });
  return lanes;
}

/** Day labels across the bottom of the timeline, oldest first. */
export function timelineDays(now = Date.now(), timeZone) {
  return Array.from({ length: 7 }, (_, i) =>
    new Date(now - (6 - i) * DAY).toLocaleDateString('en-US', { weekday: 'short', timeZone })
  );
}

/** Reports for the timeline's detail list: upstream context first, then the region. */
export function timelineReports(report) {
  const seen = new Set();
  return [...(report?.upstream?.events || []), ...(report?.northAmerica?.events || [])].filter(
    e => !seen.has(e.id) && seen.add(e.id)
  );
}

/** A combined section for the timeline's report list and its empty states. */
export function timelineSection(report) {
  return {
    available: !!report?.upstream?.available && !!report?.northAmerica?.available,
    limited: !!report?.upstream?.limited || !!report?.northAmerica?.limited,
    events: timelineReports(report)
  };
}

/** Why a network feed is unavailable, in words. */
export function feedDiagnostic(feed) {
  if (!feed) return 'Missing feed';
  const reasons = {
    http_401: 'Authentication rejected (401)',
    http_403: 'Access denied (403)',
    http_429: 'Rate limited (429)',
    timeout: 'Source timed out',
    invalid_response: 'Invalid source response',
    response_too_large: 'Source response too large',
    request_failed: 'Source request failed',
    worker_request_limit: 'Worker request budget exceeded'
  };
  return reasons[feed.detail] || feed.reason || 'Unavailable';
}

/** Launch control: the steps a pending network goes through, ticked from live data. */
/**
 * Routing security from /api/routing-security: route authorizations (RPKI ROAs) and routing
 * registry (IRR) objects before launch, and RPKI validity of what is announced after it.
 */
export function securitySteps(security) {
  if (!security?.available)
    return [
      {
        title: 'Routing security',
        detail: security ? 'RIPEstat could not be reached · retrying hourly' : 'Checking RIPEstat…',
        state: 'waiting',
        value: '—'
      }
    ];
  const roas = security.roas || [],
    irr = security.irr || [],
    announced = security.announced || [];
  const missing = irr.filter(i => i.available && !i.matches).map(i => i.prefix);
  const unchecked = irr.filter(i => !i.available).length;
  const invalid = announced.filter(a => a.status === 'invalid').map(a => a.prefix);
  const notFound = announced.filter(a => a.status === 'unknown').map(a => a.prefix);
  const steps = [
    {
      title: 'Route authorizations (RPKI)',
      detail: roas.length
        ? roas.map(r => r.prefix).join(' · ')
        : security.roasAvailable
          ? 'No ROAs published for this AS: providers that validate RPKI may treat routes as unknown'
          : 'ROA list unavailable right now',
      state: roas.length ? 'done' : security.roasAvailable ? 'blocked' : 'waiting',
      value: roas.length
        ? `${roas.length} ROA${roas.length === 1 ? '' : 's'}`
        : security.roasAvailable
          ? 'None'
          : '—'
    },
    {
      title: 'Routing registry (IRR)',
      detail: !irr.length
        ? 'Checked once ROAs exist'
        : missing.length
          ? `No route object with this origin for ${missing.join(', ')}`
          : unchecked
            ? `${unchecked} prefix${unchecked === 1 ? '' : 'es'} could not be checked`
            : 'A route object with this origin exists for every authorized prefix',
      state: !irr.length ? 'waiting' : missing.length ? 'blocked' : unchecked ? 'waiting' : 'done',
      value: !irr.length ? '—' : missing.length ? `${missing.length} missing` : unchecked ? '?' : 'OK'
    }
  ];
  if (announced.length)
    steps.push({
      title: 'Announcements RPKI-valid',
      detail: invalid.length
        ? `RPKI-invalid: ${invalid.join(', ')} · many networks drop these routes`
        : notFound.length
          ? `No ROA covers ${notFound.join(', ')}`
          : `${announced.length} announced prefix${announced.length === 1 ? '' : 'es'} valid`,
      state: invalid.length ? 'blocked' : notFound.length ? 'waiting' : 'done',
      value: invalid.length ? 'Invalid' : notFound.length ? 'Unknown' : 'Valid'
    });
  return steps;
}

export function launchSteps(report, network) {
  const live = network?.launch?.phase === 'live';
  const bgp = network?.bgp;
  return [
    {
      title: 'Incident feeds connected',
      detail: 'Cloudflare Radar outages, leaks and hijacks',
      state: report?.radarConfigured ? 'done' : 'blocked',
      value: report?.radarConfigured ? 'Ready' : 'Not connected'
    },
    ...securitySteps(report?.security?.[network?.asn]),
    {
      title: 'Routes announced',
      detail: live
        ? 'RIPE RIS collectors see routes'
        : network?.routingAvailable === false
          ? 'Route observations unavailable right now'
          : 'RIPE RIS collectors see no routes yet',
      state: live ? 'done' : 'waiting',
      value: live ? 'Live' : 'Waiting'
    },
    {
      title: 'Prefixes visible',
      detail:
        live && bgp?.prefixes?.length ? bgp.prefixes.slice(0, 3).join(' · ') : 'Listed once routes appear',
      state: live && bgp?.peers ? 'done' : 'waiting',
      value: live && bgp?.peers ? `${bgp.peers} paths` : '—'
    },
    {
      title: 'Upstreams in BGP',
      detail:
        live && network.upstream?.length
          ? network.upstream
              .slice(0, 3)
              .map(asn => asnLabel(report, asn))
              .join(' · ')
          : network?.launch?.planned?.length
            ? `Planned: ${network.launch.planned.map(asn => asnLabel(report, asn)).join(' · ')}`
            : 'Read from live AS paths after launch',
      state: live && network.upstream?.length ? 'done' : 'waiting',
      value: live && network.upstream?.length ? String(network.upstream.length) : '—'
    },
    {
      title: 'Launch alert armed',
      detail: 'Pop-up and spoken announcement on every board',
      state: 'done',
      value: live ? 'Sent' : 'Armed'
    }
  ];
}
