// Fixture variants as Playwright route overrides, so the default fixtures (scripts/preview.mjs)
// stay as they are:
// - calm: every service operational, no routing reports, no cloud trouble, no power outages;
// - problem: this display is offline (no network, probes fail) and several services are down.
// Each takes the browser context and must be installed before the page loads.
import type { BrowserContext, Route } from '@playwright/test';

type Json = Record<string, any>;

/** Answers a fixture route with its default JSON, changed by `edit`. */
async function rewrite(context: BrowserContext, path: string, edit: (data: Json) => Json | void) {
  await context.route(
    url => url.pathname === path,
    async (route: Route) => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({ response, json: edit(data) ?? data });
    }
  );
}

const PROBES =
  /^(cloudflare-dns\.com|dns\.google|dns\.quad9\.net|www\.google\.com|www\.cloudflare\.com|www\.apple\.com)$/;

export async function calm(context: BrowserContext): Promise<void> {
  await rewrite(context, '/api/status', data => {
    data.history = [];
    for (const s of data.services) {
      s.status = 'operational';
      s.incidents = [];
      s.consecutiveFailures = 0;
      s.lastSuccessAt = s.checkedAt;
      delete s.held;
      delete s.error;
      delete s.affected;
      delete s.affectedCount;
      delete s.notices;
    }
  });
  await rewrite(context, '/api/network-watch', data => {
    for (const n of data.networks || []) n.events = [];
    if (data.upstream) data.upstream.events = [];
    if (data.northAmerica) data.northAmerica.events = [];
  });
  await rewrite(context, '/api/cloud-health', data => {
    for (const p of data.providers || []) {
      p.active = false;
      p.events = [];
    }
  });
  await rewrite(context, '/api/power', data => {
    data.active = false;
    data.count = 0;
    data.towns = [];
    data.locations = [];
  });
  await local(context, 'calm');
}

/**
 * Local checks (/api/local) in a scenario of the fixture: default, battery (the Bristol building
 * on battery and Aspen down), calm, or off (a 404, as from the Cloudflare Worker).
 */
export async function local(context: BrowserContext, scenario: string): Promise<void> {
  await context.route(
    url => url.pathname === '/api/local',
    async (route: Route) => {
      const url = new URL(route.request().url());
      url.searchParams.set('scenario', scenario);
      await route.fulfill({ response: await route.fetch({ url: url.href }) });
    }
  );
}

/** Names of the services the problem state takes down. */
export const DOWN = ['google-workspace', 'microsoft-365', 'clever', 'seesaw', 'cloudflare'];

export async function problem(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false });
  });
  // Registered after the shared fixture's probe answers, so these win.
  await context.route(
    url => PROBES.test(url.host),
    route => route.abort('internetdisconnected')
  );
  await rewrite(context, '/api/status', data => {
    const now = Date.now();
    for (const s of data.services)
      if (DOWN.includes(s.id)) {
        s.status = 'outage';
        s.incidents = [
          {
            kind: 'incident',
            title: `${s.name} unavailable (synthetic)`,
            body: 'Synthetic outage for the problem state.',
            status: 'investigating',
            impact: 'outage',
            startedAt: new Date(now - 40 * 60000).toISOString(),
            updatedAt: new Date(now - 5 * 60000).toISOString(),
            components: []
          }
        ];
      }
  });
}
