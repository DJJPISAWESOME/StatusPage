// What the Services channel and the dashboard band say, from boardSummary() in
// public/board-services.js. Outages lead ("Google Workspace is down."), slow services follow in
// the detail ("Clever and Zoom are slow."), and a possible cause is named when the snapshot
// links one ("Likely cause: AWS is having trouble — …").
import type { CauseOf } from '../causes';
import { list, verb, type Sentence } from './types';
import type { Json } from '../api';

const ISSUE_WORD: Record<string, [string, string]> = {
  outage: ['is down', 'are down'],
  degraded: ['is slow', 'are slow'],
  maintenance: ['is in maintenance', 'are in maintenance']
};

function phrase(names: string[], state: string): string {
  const [one, many] = ISSUE_WORD[state];
  return `${list(names)} ${verb(names, one, many)}`;
}

/** "Likely cause: AWS is having trouble — Increased error rates in us-east-1." */
export function causeSentence(services: Json[], causeOf: CauseOf = () => null): string {
  for (const service of services) {
    const cause = causeOf(service);
    if (cause)
      return `Likely cause: ${cause.name} is having trouble${cause.title ? ` — ${cause.title.replace(/\.$/, '')}` : ''}.`;
  }
  return '';
}

export function servicesSentence(summary: Json, causeOf: CauseOf = () => null): Sentence {
  const { counts, issues, total } = summary;
  if (!total)
    return {
      field: 'neutral',
      kicker: 'Connecting',
      headline: 'Checking your services…',
      detail: 'Status appears here within a minute.'
    };
  if (counts.unknown === total)
    return {
      field: 'attention',
      kicker: 'No current status',
      headline: 'Status can’t be confirmed.',
      detail: 'Every check is failing or out of date. The status feed may be unreachable.'
    };
  const byState = (state: string) =>
    issues.filter((x: Json) => x.state === state).map((x: Json) => x.service);
  const down = byState('outage'),
    slow = byState('degraded'),
    work = byState('maintenance');
  const problems = down.length + slow.length;
  if (!problems) {
    const unknown = counts.unknown ? ` ${counts.unknown} can’t be confirmed right now.` : '';
    return {
      field: 'calm',
      kicker: work.length ? `${work.length} in planned maintenance` : 'All clear',
      headline: 'Everything is working.',
      detail: work.length
        ? `${phrase(
            work.map((s: Json) => s.name),
            'maintenance'
          )}.${unknown}`
        : `All ${counts.operational} confirmed services are normal for US users.${unknown}`
    };
  }
  const lead = down.length ? down : slow;
  const leadState = down.length ? 'outage' : 'degraded';
  // Keep the headline to two lines on a TV: name at most three services.
  const named = lead.slice(0, 3).map((s: Json) => s.name);
  const headline =
    lead.length > 3
      ? `${named.join(', ')} and ${lead.length - 3} more ${leadState === 'outage' ? 'are down' : 'are slow'}.`
      : `${phrase(named, leadState)}.`;
  const rest = [
    down.length && slow.length
      ? `${phrase(
          slow.slice(0, 3).map((s: Json) => s.name),
          'degraded'
        )}.`
      : '',
    causeSentence([...lead, ...slow], causeOf)
  ]
    .filter(Boolean)
    .join(' ');
  const first = lead[0];
  const incident = first.incidents?.find((i: Json) => i.impact === leadState) || first.incidents?.[0];
  return {
    field: 'attention',
    kicker: `${issues.length} ${issues.length === 1 ? 'thing needs' : 'things need'} attention`,
    headline,
    detail:
      rest ||
      (incident?.title
        ? `${first.name}: ${incident.title}.`.replace(/\.\.$/, '.')
        : `Everything else is working.`)
  };
}

/** One issue in focus: "Cloudflare is down." with its incident as detail. */
export function issueSentence(
  issue: Json,
  index: number,
  count: number,
  layer: string,
  causeOf: CauseOf = () => null
): Sentence {
  const { service, state } = issue;
  const incidents: Json[] = service.incidents || [];
  const lead =
    incidents.find(i => i.impact === state) ||
    incidents.find(i => i.impact !== 'operational') ||
    incidents[0];
  const cause = causeSentence([service], causeOf);
  return {
    field: state === 'maintenance' ? 'calm' : 'attention',
    kicker: `${index + 1} of ${count} · ${layer} layer`,
    headline: `${phrase([service.name], state)}.`,
    detail: [
      lead?.title ? `${lead.title.replace(/\.$/, '')}.` : 'The provider has not posted details yet.',
      cause
    ]
      .filter(Boolean)
      .join(' ')
  };
}
