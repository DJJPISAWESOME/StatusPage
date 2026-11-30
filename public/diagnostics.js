// Network diagnostics a browser can honestly measure from this display.
// Latency is sampled continuously against this dashboard; DNS resolvers and
// well-known internet endpoints are checked every few minutes. Cross-origin
// requests reveal only total time, so that is all that is reported for them.

export const RESOLVERS = Object.freeze([
  {
    name: 'Cloudflare',
    url: 'https://cloudflare-dns.com/dns-query?name=example.com&type=A',
    headers: { Accept: 'application/dns-json' },
    cors: true
  },
  { name: 'Google', url: 'https://dns.google/resolve?name=example.com&type=A', cors: true },
  // Quad9's standard RFC 8484 endpoint on port 443: a base64url DNS query for example.com A.
  // (Its JSON API listens on port 5053, which many school and office networks block.)
  {
    name: 'Quad9',
    url: 'https://dns.quad9.net/dns-query?dns=AAABAAABAAAAAAAAB2V4YW1wbGUDY29tAAABAAE',
    cors: false
  }
]);
export const ENDPOINTS = Object.freeze([
  { name: 'Google', url: 'https://www.google.com/generate_204' },
  { name: 'Cloudflare', url: 'https://www.cloudflare.com/cdn-cgi/trace' },
  { name: 'Apple', url: 'https://www.apple.com/library/test/success.html' }
]);

/** Median, jitter (mean change between consecutive replies) and loss for latency samples. */
export function latencyStats(samples) {
  const values = samples.filter(s => Number.isFinite(s.ms)).map(s => s.ms);
  const sorted = [...values].sort((a, b) => a - b);
  let jitter = null;
  if (values.length > 1)
    jitter = values.slice(1).reduce((sum, v, i) => sum + Math.abs(v - values[i]), 0) / (values.length - 1);
  return {
    count: samples.length,
    replies: values.length,
    median: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null,
    p95: sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : null,
    jitter,
    loss: samples.length ? ((samples.length - values.length) / samples.length) * 100 : null
  };
}

/**
 * Times a request for a small static file. Static assets are served from Cloudflare's edge for
 * free and do not count against the Workers request allowance, so pinging every few seconds
 * costs nothing. The Date header gives the server's time to the second.
 */
export async function staticProbe(signal, fetcher = (...args) => globalThis.fetch(...args)) {
  const response = await fetcher(`/icon.svg?probe=${Date.now()}`, {
    method: 'HEAD',
    cache: 'no-store',
    signal
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const date = Date.parse(response.headers.get('Date'));
  // The header is truncated to whole seconds, so on average the true time is half a second later.
  return { time: Number.isFinite(date) ? date + 500 : null };
}

export function createDiagnostics({
  probe = staticProbe,
  fetcher = (...args) => globalThis.fetch(...args),
  perf = () => performance.now(),
  clock = () => Date.now(),
  onChange = () => {},
  interval = 5000,
  checkInterval = 5 * 60000
} = {}) {
  let samples = [],
    events = [],
    resolvers = [],
    endpoints = [],
    drift = null,
    timers = [],
    running = false,
    generation = 0;
  const event = text => {
    events = [{ at: clock(), text }, ...events].slice(0, 6);
  };
  async function ping(version) {
    const sent = clock(),
      start = perf();
    try {
      const reply = await probe(AbortSignal.timeout(4000));
      if (version !== generation) return;
      const ms = perf() - start;
      samples = [...samples, { at: sent, ms }].slice(-60);
      // Server time against the midpoint of the request estimates this display's clock error.
      if (Number.isFinite(reply?.time)) drift = sent + ms / 2 - reply.time;
      if (ms > 250) event(`Slow reply · ${Math.round(ms)} ms`);
    } catch {
      if (version !== generation) return;
      samples = [...samples, { at: sent, ms: null }].slice(-60);
      event('Dashboard did not answer');
    }
    onChange();
  }
  async function timed(target) {
    const start = perf();
    try {
      const response = await fetcher(target.url, {
        mode: target.cors ? 'cors' : 'no-cors',
        cache: 'no-store',
        headers: target.headers,
        signal: AbortSignal.timeout(5000),
        credentials: 'omit',
        referrerPolicy: 'no-referrer'
      });
      // An opaque (no-cors) reply proves the host answered; a readable one must also be OK.
      const ok = response.type === 'opaque' || response.ok;
      return { name: target.name, ok, ms: ok ? perf() - start : null };
    } catch {
      return { name: target.name, ok: false, ms: null };
    }
  }
  async function check(version) {
    const [dns, reach] = await Promise.all([
      Promise.all(RESOLVERS.map(timed)),
      Promise.all(ENDPOINTS.map(timed))
    ]);
    if (version !== generation) return;
    for (const item of [...dns, ...reach])
      if (!item.ok && !endpoints.concat(resolvers).some(old => old.name === item.name && !old.ok))
        event(`${item.name} unreachable`);
    resolvers = dns;
    endpoints = reach;
    onChange();
  }
  const onOffline = () => {
    event('Browser went offline');
    onChange();
  };
  const onOnline = () => {
    event('Browser back online');
    onChange();
  };
  return {
    start() {
      if (running) return;
      running = true;
      const version = ++generation;
      void ping(version);
      void check(version);
      timers = [
        setInterval(() => void ping(version), interval),
        setInterval(() => void check(version), checkInterval)
      ];
      globalThis.addEventListener?.('offline', onOffline);
      globalThis.addEventListener?.('online', onOnline);
    },
    stop() {
      running = false;
      generation++;
      timers.forEach(clearInterval);
      timers = [];
      globalThis.removeEventListener?.('offline', onOffline);
      globalThis.removeEventListener?.('online', onOnline);
    },
    get state() {
      return { samples, stats: latencyStats(samples), resolvers, endpoints, drift, events };
    }
  };
}
