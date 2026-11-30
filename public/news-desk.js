// Shared by the Board's Signal Desk and the dashboard's News section.
export const DESK = Object.freeze({
  ai: 'AI',
  security: 'Security',
  updates: 'Software updates',
  industry: 'Industry'
});

// Services behind each vendor the news module recognizes. A breaking story about one of
// these vendors also shows what that vendor's own status page currently says.
export const VENDOR_SERVICES = Object.freeze({
  Apple: ['apple-services', 'apple-developer'],
  Google: ['google-workspace', 'google-cloud'],
  Microsoft: ['azure'],
  Cisco: ['duo', 'meraki'],
  Amazon: ['aws'],
  Cloudflare: ['cloudflare'],
  OpenAI: ['openai'],
  Adobe: ['adobe-cc'],
  Akamai: ['akamai'],
  Fastly: ['fastly'],
  Oracle: ['oracle-cloud'],
  IBM: ['ibm-cloud'],
  Jamf: ['jamf'],
  Tailscale: ['tailscale'],
  Mimecast: ['mimecast'],
  Quad9: ['quad9'],
  Clever: ['clever'],
  Follett: ['follett'],
  HMH: ['hmh'],
  'Curriculum Associates': ['i-ready']
});

/** Status-page state of the services behind the vendors a story names. */
export function relatedServices(item, services = [], stateOf = s => s.status, names = {}) {
  const ids = new Set((item?.vendors || []).flatMap(vendor => VENDOR_SERVICES[vendor] || []));
  return services
    .filter(service => ids.has(service.id))
    .map(service => {
      const state = stateOf(service),
        incident = service.incidents?.[0];
      return {
        service,
        state,
        text: `${service.name}: ${names[state] || state}${state !== 'operational' && incident?.title ? ` · ${incident.title}` : ''}`
      };
    });
}

/** Days until the next Patch Tuesday (a YYYY-MM-DD date), or null. */
export function daysUntil(date, now = Date.now()) {
  const day = Date.parse(`${date}T12:00:00`);
  return Number.isFinite(day) ? Math.max(0, Math.round((day - now) / 86400000)) : null;
}
