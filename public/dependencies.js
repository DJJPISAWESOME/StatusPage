// Possible causes. Where a vendor publicly says which cloud it runs on (runsOn, set in the
// server catalog), an app in trouble while that cloud has an active incident, or while
// Cloudflare Radar sees that cloud's network disrupted (/api/cloud-health), gets a
// "possible cause" line. It is a hint, never a diagnosis: the two may be unrelated.
const TROUBLE = new Set(['degraded', 'outage']);

/** The first infrastructure provider in trouble behind a troubled service, or null. */
export function possibleCause(service, services = [], { stateOf = s => s.status, cloud = null } = {}) {
  if (!service?.runsOn?.length || !TROUBLE.has(stateOf(service))) return null;
  for (const id of service.runsOn) {
    const provider = services.find(s => s.id === id);
    if (provider && TROUBLE.has(stateOf(provider))) {
      const incident =
        (provider.incidents || []).find(i => i.kind !== 'maintenance') || provider.incidents?.[0];
      return {
        id,
        name: provider.name,
        title:
          incident?.title || `${stateOf(provider) === 'outage' ? 'Outage' : 'Degraded'} on its status page`,
        source: 'status page'
      };
    }
  }
  for (const id of service.runsOn) {
    const network = cloud?.providers?.find(p => p.id === id && p.active);
    if (network)
      return {
        id,
        name: services.find(s => s.id === id)?.name || network.name,
        title: network.events.find(e => e.ongoing)?.description || 'Network disruption',
        source: 'Cloudflare Radar'
      };
  }
  return null;
}

/** "Possible cause: AWS · Increased error rates in us-east-1" */
export const causeText = cause => (cause ? `Possible cause: ${cause.name} · ${cause.title}` : '');
