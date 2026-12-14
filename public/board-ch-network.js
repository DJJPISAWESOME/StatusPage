import { createDiagnostics } from './diagnostics.js';
import { WARREN } from './board-weather.js';
import { appendNetworkFeed, visibleNetworkASNs, launchTransitions, launchPending } from './network-report.js';
import {
  renderVerdict,
  renderPath,
  renderTimeline,
  renderLaunch,
  timelineSection
} from './network-channel.js';

// The Network channel: this display, the path to the internet, the routing timeline and launch control.
export function createNetworkChannel(core) {
  const { api, store, screen, content, title } = core;
  let watchVersion = 0,
    watchMoreTimer,
    nameTimer,
    namesBusy = false,
    reportDeadline = 0;
  const attemptedNames = new Set();
  const reportPages = { 2: 0 };
  const reportSize = () => (window.innerWidth < 700 || window.innerHeight < 850 ? 1 : 2);
  // Launch control is shown until every configured network is announced.
  const networkPages = () => [
    'At a glance',
    'The path',
    'Routing timeline',
    ...(!store.watchReport || store.watchReport.error || store.watchReport.networks?.some(launchPending)
      ? ['Launch control']
      : [])
  ];

  // Continuous diagnostics from this display feed the first two Network pages.
  const diag = createDiagnostics({
    onChange: () => {
      if (core.active() && core.isCurrent('network') && core.page() < 2 && !core.busy()) connection();
    }
  });
  function connection() {
    const pages = networkPages();
    screen.dataset.networkPage = String(core.page());
    const context = { online: navigator.onLine, network: store.network, timeZone: WARREN.timezone };
    const subtitles = [
      'NETWORK · This display, our networks and beyond',
      'NETWORK · How this display reaches the internet · BGP from RIPE RIS',
      'RIPE + RADAR · Routing events in the last 7 days',
      'NETWORK LAUNCH · Shown until the new network is announced'
    ];
    title(pages[core.page()], subtitles[core.page()]);
    if (core.page() === 0) renderVerdict(content, store.watchReport, diag.state, context);
    else if (core.page() === 1) renderPath(content, store.watchReport, diag.state, context);
    else if (core.page() === 2)
      renderTimeline(content, store.watchReport, {
        index: reportPages[2] || 0,
        size: reportSize(),
        onTurn: turnReport,
        timeZone: WARREN.timezone
      });
    else renderLaunch(content, store.watchReport);
    void loadVisibleNames();
  }
  async function loadVisibleNames() {
    if (
      namesBusy ||
      !core.active() ||
      !core.isCurrent('network') ||
      !store.watchReport ||
      store.watchReport.error
    )
      return;
    const events = timelineSection(store.watchReport).events,
      start = (reportPages[2] || 0) * reportSize();
    const ids = [
      ...visibleNetworkASNs(store.watchReport, 1),
      ...(store.watchReport.networks || []).flatMap(n => (n.upstream || []).slice(0, 8)),
      ...(store.watchReport.route
        ? [store.watchReport.route.asn, ...(store.watchReport.route.upstreams || []).map(u => u.asn)]
        : []),
      ...(core.page() === 2
        ? events.slice(start, start + reportSize()).flatMap(e => e.asns)
        : events.slice(0, 1).flatMap(e => e.asns))
    ]
      .filter(Boolean)
      .filter(asn => !store.watchReport.names?.[asn] && !attemptedNames.has(asn))
      .slice(0, 20);
    if (!ids.length) return;
    namesBusy = true;
    ids.forEach(asn => attemptedNames.add(asn));
    const version = watchVersion;
    try {
      const data = await api(`/api/asn-names?asns=${ids.join(',')}`);
      if (core.active() && version === watchVersion) {
        store.watchReport.names = { ...store.watchReport.names, ...data.names };
        core.repaint('network');
      }
    } catch {
    } finally {
      namesBusy = false;
    }
    clearTimeout(nameTimer);
    if (core.active()) nameTimer = setTimeout(() => void loadVisibleNames(), 1800);
  }
  function turnReport(direction = 1) {
    const count = Math.max(1, Math.ceil(timelineSection(store.watchReport).events.length / reportSize()));
    reportDeadline = Date.now() + 15000;
    if (count === 1) return;
    reportPages[core.page()] = ((reportPages[core.page()] || 0) + direction + count) % count;
    core.changePage(connection);
  }
  function rememberNextReport() {
    if (core.page() === 2) reportPages[2] = (reportPages[2] || 0) + 1;
  }
  async function loadMoreWatch(version) {
    if (!core.active() || version !== watchVersion) return;
    const feed = store.watchReport?.feeds?.find(f => f.nextPage && !f.loadFailed);
    if (!feed) return;
    let patch;
    try {
      patch = await api(
        `/api/network-watch-page?${new URLSearchParams({ kind: feed.kind, asn: feed.asn, page: feed.nextPage, at: store.watchReport.at })}`
      );
    } catch {
      patch = { kind: feed.kind, asn: feed.asn, available: false, events: [], nextPage: feed.nextPage };
    }
    if (!core.active() || version !== watchVersion) return;
    store.watchReport = appendNetworkFeed(store.watchReport, patch);
    core.repaint('network');
    if (store.watchReport.loadingMore) watchMoreTimer = setTimeout(() => void loadMoreWatch(version), 1800);
  }
  async function refreshWatch() {
    if (!core.active()) return;
    clearTimeout(watchMoreTimer);
    const version = ++watchVersion;
    try {
      const [data, route] = await Promise.all([
        api('/api/network-watch'),
        api('/api/network-route').catch(() => null)
      ]);
      if (!core.active() || version !== watchVersion) return;
      // Routing security (RPKI, IRR) for networks being launched; the server caches it for an hour.
      const security = Object.fromEntries(
        await Promise.all(
          (data.networks || [])
            .filter(n => n.launch)
            .map(async n => [n.asn, await api(`/api/routing-security?asn=${n.asn}`).catch(() => null)])
        )
      );
      if (!core.active() || version !== watchVersion) return;
      const routeNames = route?.asn && route.organization ? { [route.asn]: route.organization } : {};
      store.watchReport = {
        ...data,
        route: route || store.watchReport?.route || null,
        security,
        names: { ...store.watchReport?.names, ...routeNames, ...data.names }
      };
      attemptedNames.clear();
      for (const network of launchTransitions(data.networks)) core.launchNotice(network);
    } catch {
      if (!core.active() || version !== watchVersion) return;
      store.watchReport =
        store.watchReport && !store.watchReport.error
          ? { ...store.watchReport, refreshFailed: true }
          : { error: true };
    }
    // The launch page leaves the rotation once the new network is announced.
    core.pagesChanged();
    core.repaint('network');
    if (store.watchReport.loadingMore) watchMoreTimer = setTimeout(() => void loadMoreWatch(version), 1800);
  }

  return {
    id: 'network',
    label: 'Network',
    pages: networkPages,
    visible: () => true,
    render: connection,
    refresh: refreshWatch,
    refreshEveryMs: 5 * 60_000,
    start: () => diag.start(),
    // The routing timeline turns its own sub-pages every 15 seconds.
    enter: page => {
      reportDeadline = Date.now() + 15000;
      if (page !== 2) reportPages[2] = reportPages[2] || 0;
    },
    leave: page => {
      if (page === 2) rememberNextReport();
    },
    tick: now => {
      if (core.isCurrent('network') && core.page() === 2 && now >= reportDeadline) turnReport();
    },
    stop: () => {
      diag.stop();
      clearTimeout(nameTimer);
      clearTimeout(watchMoreTimer);
      watchVersion++;
    }
  };
}
