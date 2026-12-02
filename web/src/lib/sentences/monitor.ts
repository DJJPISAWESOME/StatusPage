// The district's local server checks in with this Worker every minute (`localMonitor` in
// /api/status). When it has gone quiet, the top sentence says so as a matter needing attention:
// it leads over slow services and a calm day, never over an outage, which then mentions it.
import type { Sentence } from './types';
import type { Json } from '../api';
import { clockTime } from '../format';

export function monitorSilent(monitor: Json): boolean {
  return monitor?.state === 'silent' && !!monitor.since;
}

/** "The district's local monitor hasn't reported since 9:42 AM." */
export function monitorHeadline(monitor: Json): string {
  return `The district’s local monitor hasn’t reported since ${clockTime(monitor.since)}.`;
}

function monitorDetail(monitor: Json): string {
  const email = monitor.email || {};
  const told = email.alertSentAt
    ? ` IT was emailed at ${clockTime(email.alertSentAt)}.`
    : email.configured === false
      ? ' No email was sent: email isn’t set up on Cloudflare.'
      : '';
  return `The server inside the district checks in every minute; either it or the district’s internet connection is down. The public status page says updates are delayed.${told}`;
}

export function withMonitor(said: Sentence, monitor: Json): Sentence {
  if (!monitorSilent(monitor)) return said;
  if (said.field === 'problem')
    return { ...said, detail: `${said.detail} Also: ${monitorHeadline(monitor)}`.trim() };
  return {
    field: 'attention',
    kicker: said.field === 'attention' ? said.kicker : '1 thing needs attention',
    headline: monitorHeadline(monitor),
    detail: [monitorDetail(monitor), said.field === 'attention' ? `Also: ${said.headline}` : '']
      .filter(Boolean)
      .join(' ')
  };
}
