// Shared by the Board's Signal Desk and the dashboard's News section.
export const DESK = Object.freeze({
  security: 'Security',
  updates: 'Release notes',
  vendor: 'From your vendors'
});

// Services behind each vendor the news module recognizes. A breaking story about one of
// these vendors also shows what that vendor's own status page currently says.
export const VENDOR_SERVICES = Object.freeze({
  Apple: ['apple-services', 'apple-developer'],
  Google: ['google-workspace', 'google-cloud'],
  Microsoft: ['microsoft-365', 'azure'],
  Cisco: ['duo', 'meraki', 'webex'],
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
  'Curriculum Associates': ['i-ready'],
  Seesaw: ['seesaw'],
  IncidentIQ: ['incidentiq'],
  Finalsite: ['finalsite'],
  DNSFilter: ['dnsfilter'],
  'Imagine Learning': ['imagine-learning']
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

/** CISA KEV entries in software the district runs (from /api/kev). */
export function ourKev(kev) {
  return kev?.available && Array.isArray(kev.items) ? kev.items.filter(item => item.ours) : [];
}

/** "Google Chromium V8 · CVE-2026-1234 · fix by Dec 15" */
export function kevLine(item) {
  const product = item.product?.toLowerCase().startsWith(item.vendor?.toLowerCase())
    ? item.product
    : [item.vendor, item.product].filter(Boolean).join(' ');
  const due = Date.parse(`${item.dueDate}T12:00:00`);
  return [
    product,
    item.cveID,
    Number.isFinite(due)
      ? `fix by ${new Date(due).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
      : null
  ]
    .filter(Boolean)
    .join(' · ');
}
