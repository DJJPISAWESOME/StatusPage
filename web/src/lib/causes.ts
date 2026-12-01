// "Possible cause": a troubled app whose cloud (its `runsOn`, from the server catalog) has an
// active incident on its status page, or a network disruption seen by Cloudflare Radar
// (/api/cloud-health). The rule is public/dependencies.js; it is a hint, never a diagnosis.
import { possibleCause, causeText as legacyText } from '$legacy/dependencies.js';
import type { Json } from './api';

export interface Cause {
  id: string;
  name: string;
  title: string;
  source: string;
}
export type CauseOf = (service: Json) => Cause | null;

/** A resolver for the services in a snapshot, with their effective states and cloud health. */
export function causeResolver(services: Json[], cloud: Json, stateOf: (s: Json) => string): CauseOf {
  return service => possibleCause(service, services, { stateOf, cloud });
}

/** "Possible cause: Azure · Traffic anomaly on MICROSOFT-CORP" */
export const causeText = (cause: Cause | null): string => legacyText(cause);
