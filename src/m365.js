// Microsoft 365 (Exchange, Teams, SharePoint, OneDrive, Intune, Entra).
//
// With an app registration (M365_TENANT_ID, M365_CLIENT_ID, M365_CLIENT_SECRET; application
// permission ServiceHealth.Read.All) Signal reads the tenant's own service health from
// Microsoft Graph. Without one it reads Microsoft's public status post for enterprise
// customers (status.cloud.microsoft), which Microsoft updates when a widespread incident
// keeps admins from reaching Service health in the admin center.
import { upstream } from './security.js';

export const M365_PUBLIC = 'https://status.cloud.microsoft/api/posts/mac';
export const M365_WORKLOADS = Object.freeze([
  'Exchange Online',
  'Microsoft Teams',
  'SharePoint Online',
  'OneDrive for Business',
  'Microsoft Intune',
  'Microsoft Entra',
  'Microsoft 365 suite'
]);
const DEGRADED = new Set([
  'investigating',
  'restoringService',
  'verifyingService',
  'serviceDegradation',
  'extendedRecovery'
]);
const clean = (value, max = 1500) =>
  String(value ?? '')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
const iso = value => {
  const t = Date.parse(value);
  return Number.isFinite(t) && t > 0 ? new Date(t).toISOString() : null;
};
/** Graph's serviceHealthStatus as a Signal state. */
export function m365State(status) {
  if (status === 'serviceInterruption') return 'outage';
  return DEGRADED.has(status) ? 'degraded' : 'operational';
}
const RANK = { outage: 0, degraded: 1, maintenance: 2, unknown: 3, operational: 4 };

/** Tenant health from Graph: healthOverviews with their issues expanded. */
export function parseGraphHealth(service, data) {
  if (!Array.isArray(data?.value)) throw new Error('Microsoft Graph schema changed');
  const wanted = data.value.filter(x => M365_WORKLOADS.includes(x.service));
  const components = wanted.map(x => ({
    id: String(x.id || x.service),
    name: x.service,
    status: m365State(x.status)
  }));
  const incidents = [],
    notices = [];
  for (const workload of wanted)
    for (const issue of Array.isArray(workload.issues) ? workload.issues : []) {
      if (issue.isResolved) continue;
      const item = {
        id: String(issue.id || ''),
        kind: 'incident',
        title: clean(`${workload.service}: ${issue.title || issue.id}`, 300),
        body: clean(issue.impactDescription),
        status: clean(issue.status, 40) || null,
        impact: m365State(issue.status) === 'operational' ? 'degraded' : m365State(issue.status),
        startedAt: iso(issue.startDateTime),
        updatedAt: iso(issue.lastModifiedDateTime),
        url: 'https://admin.microsoft.com/#/servicehealth',
        components: [workload.service],
        componentCount: 1
      };
      // Advisories are limited-impact notes; only incidents change the state.
      if (issue.classification === 'advisory')
        notices.push({ kind: 'advisory', title: item.title, body: item.body.slice(0, 400), url: item.url });
      else incidents.push(item);
    }
  const states = components.map(c => c.status);
  return {
    status: states.sort((a, b) => RANK[a] - RANK[b])[0] || 'unknown',
    incidents: incidents.slice(0, 8),
    notices: notices.slice(0, 6),
    components,
    affected: components.filter(c => c.status !== 'operational'),
    affectedCount: components.filter(c => c.status !== 'operational').length,
    scope: 'tenant'
  };
}

/** The public enterprise post: "Available" means no widespread incident. */
export function parsePublicHealth(service, data) {
  if (!data || typeof data.Status !== 'string') throw new Error('Microsoft status schema changed');
  const healthy = /^(available|operational)$/i.test(data.Status.trim());
  const title = clean(data.Title, 300),
    body = clean(data.Message);
  return {
    status: healthy ? 'operational' : 'degraded',
    incidents: healthy
      ? []
      : [
          {
            kind: 'incident',
            title: title || 'Microsoft 365 service issue',
            body,
            status: clean(data.Status, 40),
            impact: 'degraded',
            startedAt: iso(data.AuthoredDateTime),
            updatedAt: iso(data.LastUpdatedTime),
            url: service.homepage,
            components: [],
            componentCount: 0
          }
        ],
    scope: 'public',
    note: 'Public Microsoft status only. Add a Graph app registration for your tenant’s service health.'
  };
}

export const m365Configured = env =>
  !!(env?.M365_TENANT_ID && env?.M365_CLIENT_ID && env?.M365_CLIENT_SECRET);

/** Graph needs a token request and one health request; the public post needs one request. */
export async function fetchM365(service, env, { fetcher = fetch, timeout = 12000 } = {}) {
  if (!m365Configured(env))
    return parsePublicHealth(
      service,
      JSON.parse(await upstream(M365_PUBLIC, { fetcher, timeout, limit: 100000 }))
    );
  if (!/^[\w-]{1,64}$/.test(env.M365_TENANT_ID)) throw new Error('Invalid M365_TENANT_ID');
  const token = JSON.parse(
    await upstream(`https://login.microsoftonline.com/${env.M365_TENANT_ID}/oauth2/v2.0/token`, {
      fetcher,
      timeout,
      limit: 100000,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.M365_CLIENT_ID,
        client_secret: env.M365_CLIENT_SECRET,
        scope: 'https://graph.microsoft.com/.default',
        grant_type: 'client_credentials'
      }).toString()
    })
  ).access_token;
  if (typeof token !== 'string' || !token) throw new Error('Microsoft Graph token schema changed');
  const data = JSON.parse(
    await upstream(
      'https://graph.microsoft.com/v1.0/admin/serviceAnnouncement/healthOverviews?$expand=issues',
      { fetcher, timeout, limit: 4 * 1024 * 1024, headers: { Authorization: `Bearer ${token}` } }
    )
  );
  return parseGraphHealth(service, data);
}
