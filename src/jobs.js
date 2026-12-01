// Heavy upstream work: fetching and parsing feeds, routing data and utility pages.
//
// On the Workers Free plan a Worker request may use 10 ms of CPU, but a Durable Object request
// may use 30 seconds. Parsing the news feeds alone takes over 100 ms, so every job here runs in
// the Jobs Durable Object instead of in the Worker.
//
// Two caches keep the work small:
// - The Worker caches each answer per Cloudflare location (Cache API), so most requests never
//   reach the Durable Object.
// - The Jobs object remembers each answer in memory for its time to live and shares one
//   in-flight fetch between simultaneous callers, so upstream sites see at most one fetch per
//   time to live, whichever location asks.
import { HttpError, json, coordinates } from './security.js';
import { cachedJSON, weather } from './weather.js';
import { techNews } from './news.js';
import { networkWatch, networkWatchPage, browserRoute } from './network-watch.js';
import { powerStatus } from './power.js';
import { closings } from './closings.js';
import { routingSecurity } from './routing-security.js';
import { cloudHealth } from './cloud-health.js';
import { kev } from './kev.js';

// Each job: how long an answer stays fresh (seconds) and how to produce it. Jobs run with no
// Cache API of their own (cache = null); the Jobs object's memory and the Worker cache replace it.
export const JOBS = {
  news: { ttl: 180, run: env => techNews(env, fetch, null) },
  'network-watch': { ttl: 300, run: env => networkWatch(env, fetch, null) },
  'network-watch-page': {
    ttl: 300,
    run: (env, args) => networkWatchPage(new URLSearchParams(args), env, fetch, null)
  },
  'network-route': { ttl: 600, run: (env, args) => browserRoute(args, fetch, null) },
  closings: { ttl: 300, run: () => closings(fetch) },
  'cloud-health': { ttl: 600, run: env => cloudHealth(env, fetch) },
  // CISA's catalog is about 2 MB of JSON: more CPU than a Worker request may use.
  kev: { ttl: 3600, run: env => kev(env, fetch) },
  'routing-security': { ttl: 3600, run: (env, { asn }) => routingSecurity(Number(asn), fetch) },
  power: {
    ttl: 300,
    run: (env, { latitude, longitude, region }) =>
      powerStatus(coordinates(latitude, longitude), region, fetch, null)
  },
  weather: {
    ttl: 300,
    run: (env, { latitude, longitude }) => weather(coordinates(latitude, longitude), env, fetch, null)
  }
};

const MEMORY_LIMIT = 200;
const query = args =>
  new URLSearchParams(Object.entries(args).filter(([, value]) => value != null && value !== '')).toString();

/** Runs a job through the Worker cache and the Jobs Durable Object. Used by the Worker's routes. */
export function runJob(env, name, args = {}, cache = globalThis.caches?.default) {
  const job = JOBS[name],
    search = query(args);
  return cachedJSON(
    `job-v1/${name}?${search}`,
    job.ttl,
    async () => {
      const stub = env.JOBS.get(env.JOBS.idFromName(name));
      const response = await stub.fetch(`https://jobs/${name}?${search}`);
      const body = await response.json();
      if (!response.ok) throw new HttpError(response.status, body.error || 'Job failed');
      return body;
    },
    cache
  );
}

/** The Jobs Durable Object: one instance per job name, holding recent answers in memory. */
export class Jobs {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.memory = new Map();
    this.inflight = new Map();
  }
  async fetch(request) {
    const url = new URL(request.url),
      name = url.pathname.slice(1),
      job = Object.hasOwn(JOBS, name) ? JOBS[name] : null;
    if (!job) return json({ error: 'Unknown job' }, 404);
    const key = url.search,
      now = Date.now(),
      held = this.memory.get(key);
    if (held && held.expires > now) return json(held.value);
    try {
      if (!this.inflight.has(key))
        this.inflight.set(
          key,
          Promise.resolve(job.run(this.env, Object.fromEntries(url.searchParams))).finally(() =>
            this.inflight.delete(key)
          )
        );
      const value = await this.inflight.get(key);
      this.memory.set(key, { value, expires: Date.now() + job.ttl * 1000 });
      // Oldest entries go first once memory holds more than a few hundred answers.
      while (this.memory.size > MEMORY_LIMIT) this.memory.delete(this.memory.keys().next().value);
      return json(value);
    } catch (error) {
      return json(
        { error: error instanceof HttpError ? error.message : 'Upstream unavailable' },
        error instanceof HttpError ? error.status : 503
      );
    }
  }
}
