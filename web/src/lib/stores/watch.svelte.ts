// Network watch: RIPE RIS routing and Cloudflare Radar reports for our networks, this browser's
// own route in BGP, and AS names fetched as they come into view. Radar history arrives in pages;
// the rest of the seven days is fetched in the background while the report is shown.
import { appendNetworkFeed } from '$shared/network-report.js';
import { api, type Json } from '../api';

export class WatchStore {
  /** null while loading, { error: true } before any report arrived. */
  report = $state.raw<Json | null>(null);
  #version = 0;
  #more: ReturnType<typeof setTimeout> | undefined;
  #attempted = new Set<number>();
  #namesBusy = false;

  /** Fetches the report and this browser's route; returns the new networks for launch checks. */
  async refresh(): Promise<Json[] | null> {
    clearTimeout(this.#more);
    const version = ++this.#version;
    try {
      const [data, route] = await Promise.all([
        api('/api/network-watch'),
        api('/api/network-route').catch(() => null)
      ]);
      if (version !== this.#version) return null;
      // Routing security (RPKI, IRR) for networks being launched; the server caches it for an hour.
      const security = Object.fromEntries(
        await Promise.all(
          ((data.networks || []) as Json[])
            .filter(n => n.launch)
            .map(async n => [n.asn, await api(`/api/routing-security?asn=${n.asn}`).catch(() => null)])
        )
      );
      if (version !== this.#version) return null;
      const routeNames = route?.asn && route.organization ? { [route.asn]: route.organization } : {};
      this.report = {
        ...data,
        route: route || this.report?.route || null,
        security,
        names: { ...this.report?.names, ...routeNames, ...data.names }
      };
      this.#attempted.clear();
      if (this.report.loadingMore) this.#more = setTimeout(() => void this.#loadMore(version), 1800);
      return data.networks || [];
    } catch {
      if (version !== this.#version) return null;
      this.report =
        this.report && !this.report.error ? { ...this.report, refreshFailed: true } : { error: true };
      return null;
    }
  }

  async #loadMore(version: number): Promise<void> {
    if (version !== this.#version) return;
    const report = this.report;
    const feed = report?.feeds?.find((f: Json) => f.nextPage && !f.loadFailed);
    if (!feed) return;
    let patch;
    try {
      patch = await api(
        `/api/network-watch-page?${new URLSearchParams({ kind: feed.kind, asn: feed.asn, page: feed.nextPage, at: report.at })}`
      );
    } catch {
      patch = { kind: feed.kind, asn: feed.asn, available: false, events: [], nextPage: feed.nextPage };
    }
    if (version !== this.#version) return;
    this.report = appendNetworkFeed(this.report, patch);
    if (this.report.loadingMore) this.#more = setTimeout(() => void this.#loadMore(version), 1800);
  }

  /** Looks up names for up to 20 ASNs that are on screen and not yet named. */
  async loadNames(ids: number[]): Promise<void> {
    const report = this.report;
    if (this.#namesBusy || !report || report.error) return;
    const wanted = [...new Set(ids)]
      .filter(asn => asn && !report.names?.[asn] && !this.#attempted.has(asn))
      .slice(0, 20);
    if (!wanted.length) return;
    this.#namesBusy = true;
    wanted.forEach(asn => this.#attempted.add(asn));
    const version = this.#version;
    try {
      const data = await api(`/api/asn-names?asns=${wanted.join(',')}`);
      if (version === this.#version && this.report)
        this.report = { ...this.report, names: { ...this.report.names, ...data.names } };
    } catch {
    } finally {
      this.#namesBusy = false;
    }
  }

  stop(): void {
    this.#version++;
    clearTimeout(this.#more);
  }
}
