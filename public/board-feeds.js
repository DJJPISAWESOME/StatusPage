import { closingsSummary, newHomeClosings, closingText } from './closings.js';
import { breakingMode, createBreakingGate } from './board-sound.js';
import { DESK, relatedServices as storyServices, ourKev, kevLine } from './news-desk.js';
import { possibleCause, causeText } from './dependencies.js';
import { $, node, names } from './board-dom.js';

// The feeds behind the news channel and the ticker: news, exploited flaws, school closings and cloud health.
export function createFeeds(core) {
  const { api, store, sound, status } = core;
  // The Signal Desk: vendor and security news from /api/news. Breaking stories come only from official and
  // news sources; service outages are shown on the Services channel and in alerts instead.
  // School closings and delays: the ticker shows them, and new East Bay ones are announced.
  async function refreshClosings() {
    if (!core.active()) return;
    try {
      const data = await api('/api/closings');
      if (!core.active()) return;
      store.closings = data;
      const fresh = newHomeClosings(data);
      if (fresh.length) core.closingsNotice(fresh);
    } catch {}
    paintTicker();
  }

  let newsVersion = 0;
  const breakingGate = createBreakingGate();
  // CISA's exploited flaws in the district's software, refreshed with the news (cached an hour).
  let kevAt = 0;
  async function refreshKev() {
    if (Date.now() - kevAt < 30 * 60_000) return;
    try {
      store.kev = await api('/api/kev');
      kevAt = Date.now();
    } catch {
      /* The Security column works without it. */
    }
  }
  // Cloud network health from Cloudflare Radar, for possible causes.
  async function refreshCloud() {
    if (!core.active()) return;
    try {
      store.cloud = await api('/api/cloud-health');
      if (core.active()) paintTicker();
    } catch {
      /* Status pages alone still give possible causes. */
    }
  }
  async function refreshNews() {
    if (!core.active()) return;
    const version = ++newsVersion;
    try {
      const [data] = await Promise.all([api('/api/news'), refreshKev()]);
      if (!core.active() || version !== newsVersion) return;
      store.news = data;
      // Only major breaking stories get the sounder, within sound hours and limits.
      const story = breakingGate.pick((store.news.breaking || []).filter(item => item.major)),
        mode = breakingMode();
      if (story && mode !== 'silent') sound.breaking(story, mode);
    } catch {
      if (!core.active() || version !== newsVersion) return;
      store.news = store.news && !store.news.error ? { ...store.news, refreshFailed: true } : { error: true };
    }
    paintTicker();
    core.repaint('news');
  }
  const relatedServices = item => storyServices(item, store.snapshot?.services || [], status, names);
  function deskItems() {
    return store.news && !store.news.error
      ? [store.news.lead, ...Object.keys(DESK).flatMap(key => store.news.sections?.[key] || [])].filter(
          Boolean
        )
      : [];
  }
  function paintTicker() {
    // Breaking news comes only from official and news sources, never from service status.
    const ticker = $('tv-ticker');
    ticker.replaceChildren();
    const urgent = store.news && !store.news.error ? store.news.breaking?.[0] : null;
    if (urgent) {
      ticker.append(
        node('b', 'mc-breaking-label', urgent.desk === 'local' ? 'BREAKING · RI' : 'BREAKING'),
        node('span', '', `${urgent.title} · ${urgent.source}`)
      );
      for (const related of relatedServices(urgent))
        ticker.append(node('span', '', `Your status page · ${related.text}`));
    }
    // Apps in trouble whose cloud is in trouble too.
    for (const service of store.snapshot?.services || []) {
      const cause = possibleCause(service, store.snapshot.services, { stateOf: status, cloud: store.cloud });
      if (cause) ticker.append(node('span', '', `${service.name} · ${causeText(cause)}`));
    }
    const shut = closingsSummary(store.closings);
    if (shut?.count) {
      ticker.append(node('b', shut.home.length ? 'mc-breaking-label' : '', 'CLOSINGS'));
      for (const entry of shut.home.slice(0, 4)) ticker.append(node('span', '', closingText(entry)));
      const rest = shut.count - shut.home.length;
      if (rest)
        ticker.append(
          node(
            'span',
            '',
            `${rest} ${shut.home.length ? 'more ' : ''}${rest === 1 ? 'closing or delay' : 'closings and delays'} statewide`
          )
        );
    }
    const flaws = ourKev(store.kev);
    if (flaws.length) {
      ticker.append(node('b', 'mc-breaking-label', 'EXPLOITED FLAWS IN SOFTWARE YOU RUN'));
      for (const item of flaws.slice(0, 4)) ticker.append(node('span', '', kevLine(item)));
    }
    const items = deskItems().filter(item => item.url !== urgent?.url);
    ticker.append(node('b', '', 'VENDOR & SECURITY'));
    if (!items.length && !urgent) {
      ticker.append(
        node('span', '', store.news?.error ? 'headlines unavailable right now' : 'loading headlines…')
      );
      return;
    }
    for (const item of items.slice(0, 6))
      ticker.append(node('span', '', `${DESK[item.category]} · ${item.title}`));
    for (const [label, list] of [
      ['NATIONAL', store.news?.national],
      ['RHODE ISLAND', store.news?.local]
    ]) {
      const top = (list || []).filter(item => item.url !== urgent?.url).slice(0, 2);
      if (top.length) {
        ticker.append(node('b', '', label));
        for (const item of top) ticker.append(node('span', '', item.title));
      }
    }
  }

  return {
    deskItems,
    relatedServices,
    paintTicker,
    // Each feed refreshes on its own schedule while the board is open.
    refreshers: [
      { run: refreshNews, everyMs: 2 * 60_000 },
      { run: refreshClosings, everyMs: 5 * 60_000 },
      { run: refreshCloud, everyMs: 10 * 60_000 }
    ],
    stop: () => void ++newsVersion
  };
}
