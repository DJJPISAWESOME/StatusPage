// What "On our network" says, from /api/local (the Rust server's checks inside the district).
// The server already names one root cause per problem ("The Bristol building is on battery
// power.") and folds checks that depend on it into "unreachable because …". Here that becomes
// the page's sentence, and it joins the services sentence at the top of the screen: a problem
// on our own network outranks anything in the cloud, a smaller local matter outranks only
// slow services.
import { list, verb, type Field, type Sentence } from './types';
import type { Json } from '../api';

/** A check's state as a status tone the shared components understand. */
export const TONE: Record<string, string> = {
  ok: 'ok',
  attention: 'watch',
  problem: 'bad',
  unknown: 'unknown'
};

const ORDER: Record<string, number> = { problem: 0, attention: 1, unknown: 2, ok: 3 };

/** Checks in a group, those needing attention first (stable otherwise). */
export function ordered(checks: Json[]): Json[] {
  return checks
    .map((c, i) => [c, i] as const)
    .sort(([a, i], [b, j]) => (ORDER[a.state] ?? 3) - (ORDER[b.state] ?? 3) || i - j)
    .map(([c]) => c);
}

/** The short value beside a check: what someone glancing across the room needs. */
export function shortValue(check: Json): string {
  if (check.cause) return 'Unreachable';
  const detail = (label: string) => check.details?.find((d: Json) => d.label === label)?.value;
  if (check.kind === 'ups') {
    const power = detail('Power');
    return power === 'Battery' ? 'On battery' : power || '—';
  }
  if (check.kind === 'reach' && check.state !== 'ok')
    return check.state === 'problem' ? 'Fails' : check.state === 'attention' ? 'Slow' : 'Unknown';
  if (check.kind === 'dnsdist') return detail('Queries') || (check.state === 'ok' ? 'Up' : '—');
  if (check.state === 'attention' && Number.isFinite(check.certDaysLeft))
    return `Cert ${check.certDaysLeft} ${check.certDaysLeft === 1 ? 'day' : 'days'}`;
  if (check.state === 'problem') return 'Down';
  if (Number.isFinite(check.latencyMs))
    return `${check.latencyMs < 10 ? Math.round(check.latencyMs * 10) / 10 : Math.round(check.latencyMs)} ms`;
  return check.state === 'unknown' ? 'Unknown' : 'OK';
}

/** Everything the report checks, flattened. */
export const allChecks = (report: Json): Json[] => (report?.groups || []).flatMap((g: Json) => g.checks);

/** The page's sentence ("On our network"). */
export function localSentence(report: Json): Sentence {
  const kicker = 'On our network';
  if (!report)
    return {
      field: 'neutral',
      kicker,
      headline: 'Checking our network…',
      detail: 'Results appear here within a minute.'
    };
  const checks = allChecks(report);
  const causes: Json[] = report.rootCauses || [];
  const unknown = checks.filter(c => c.state === 'unknown' && !c.cause).length;
  if (!causes.length) {
    if (checks.length && unknown === checks.length)
      return {
        field: 'neutral',
        kicker,
        headline: 'Our network checks are starting.',
        detail: 'Each check runs twice before it reports, so give it a minute or two.'
      };
    const groups = (report.groups || []).map((g: Json) => g.name);
    return {
      field: 'calm',
      kicker: `${kicker} · all clear`,
      headline: 'Everything on our network is working.',
      detail: `${checks.length - unknown} checks across ${list(groups)} are normal.${
        unknown ? ` ${unknown} can’t be checked right now.` : ''
      }`
    };
  }
  const [lead, ...rest] = causes;
  const affects: string[] = lead.affects || [];
  const detail = [
    lead.reason,
    affects.length ? `${list(affects)} ${verb(affects, 'is', 'are')} unreachable because of it.` : '',
    rest.length ? `Also: ${rest[0].headline}` : ''
  ]
    .filter(Boolean)
    .join(' ');
  return {
    field: lead.state === 'problem' ? 'problem' : 'attention',
    kicker: `${kicker} · ${causes.length} ${causes.length === 1 ? 'thing needs' : 'things need'} attention`,
    headline: lead.headline,
    detail
  };
}

// Lower ranks lead the top sentence.
const LOCAL_RANK: Record<string, number> = { problem: 0, attention: 2 };
function cloudRank(summary: Json): number {
  if (summary?.counts?.outage) return 1;
  if (summary?.counts?.degraded) return 3;
  return 5;
}

/**
 * The top sentence with local checks folded in. A local root cause leads when it outranks the
 * services (a local problem always does; a local matter needing attention beats slow services
 * but not an outage). Otherwise the services sentence stays and says how many local things
 * need a look.
 */
export function withLocal(cloud: Sentence, summary: Json, report: Json): Sentence {
  const causes: Json[] = report?.rootCauses || [];
  const lead = causes[0];
  if (!lead) return cloud;
  const total = (summary?.issues?.length || 0) + causes.length;
  if ((LOCAL_RANK[lead.state] ?? 9) < cloudRank(summary)) {
    const field: Field = lead.state === 'problem' ? 'problem' : 'attention';
    const also = cloudRank(summary) < 5 ? `Also: ${cloud.headline}` : '';
    return {
      field,
      kicker: `${total} ${total === 1 ? 'thing needs' : 'things need'} attention`,
      headline: lead.headline,
      detail: [lead.reason, also].filter(Boolean).join(' ')
    };
  }
  const n = causes.length;
  return {
    ...cloud,
    detail:
      `${cloud.detail} On our network, ${n === 1 ? 'one thing needs' : `${n} things need`} a look.`.trim()
  };
}
