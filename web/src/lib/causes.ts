// "Possible cause": when a SaaS service is degraded and an infrastructure provider it depends on
// has an active incident, the status snapshot lists it under `service.causes`. Signal does not
// prove the link; it shows the overlap. The exact shape is set by the Worker, so this reads the
// likely field names and ignores anything it cannot describe.
import type { Json } from './api';

export interface Cause {
  provider: string;
  title: string;
  state?: string;
}

export function causesOf(service: Json): Cause[] {
  const list: Json[] = Array.isArray(service?.causes) ? service.causes : [];
  return list.flatMap(cause => {
    const provider =
      cause?.provider || cause?.name || cause?.service?.name || cause?.serviceName || cause?.serviceId;
    const title =
      cause?.title || cause?.incident?.title || (typeof cause?.incident === 'string' ? cause.incident : '');
    return provider
      ? [{ provider: String(provider), title: String(title || ''), state: cause?.status || cause?.state }]
      : [];
  });
}

export const causeText = (cause: Cause): string =>
  `Possible cause: ${cause.provider}${cause.title ? ` — ${cause.title}` : ''}`;
