import { WARREN } from './board-weather.js';
import { renderPowerMap } from './power-map.js';
import { node, number } from './board-dom.js';

// The Power channel appears only while Rhode Island Energy reports outages in Warren or Bristol (or in a test view).
export function createPowerChannel(core) {
  const { api, store, content, title } = core;
  let powerVersion = 0,
    test = false;
  const powerTest = () => test;
  function outage() {
    const report = store.power || {};
    title(
      'Warren & Bristol power',
      powerTest()
        ? 'TEST VIEW · live data when available · no simulated outages'
        : 'Rhode Island Energy · local outage report'
    );
    const layout = node('div', 'tv-power-layout'),
      details = node('aside', 'tv-power-details');
    details.append(
      node('span', 'tv-power-label', powerTest() ? 'POWER CHANNEL PREVIEW' : 'LOCAL OUTAGE REPORT'),
      node(
        'p',
        'tv-power-count',
        report.available ? `${number(report.count)} customers affected` : 'Status unavailable'
      ),
      node('p', 'tv-power-region', 'Warren & Bristol, RI')
    );
    for (const town of report.towns || [])
      details.append(node('p', 'tv-power-town', `${town.name} · ${number(town.count)} affected`));
    details.append(
      node(
        'p',
        'tv-muted',
        `Last checked ${report.checkedAt ? new Date(report.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: WARREN.timezone }) : 'unavailable'}`
      )
    );
    details.append(
      node(
        'p',
        'tv-muted',
        report.available && report.count === 0
          ? 'No outages reported in these two towns.'
          : 'Utility reports may be delayed. Markers show approximate outage locations, not individual homes.'
      )
    );
    const link = node('a', 'tv-map-link', 'Open Rhode Island Energy map ↗');
    link.href = 'https://outagemap.rienergy.com/OMAP';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    details.append(link);
    layout.append(details, renderPowerMap(report));
    content.append(layout);
  }

  async function refreshPower() {
    if (!core.active()) return;
    const version = ++powerVersion;
    try {
      const data = await api(`/api/power?lat=${WARREN.latitude}&lon=${WARREN.longitude}&region=RI`);
      if (!core.active() || version !== powerVersion) return;
      // When the outage ends while it is on screen, move on before the channel disappears.
      if (core.isCurrent('power') && !test && !data.active) core.next();
      store.power = data;
    } catch {
      if (version !== powerVersion) return;
      if (core.isCurrent('power') && !test) core.next();
      store.power = null;
    }
    core.repaint('power');
  }

  return {
    id: 'power',
    label: 'Power',
    pages: () => ['Local outages'],
    visible: () => test || !!(store.power?.available && store.power.active),
    render: outage,
    refresh: refreshPower,
    refreshEveryMs: 5 * 60_000,
    get test() {
      return test;
    },
    set test(value) {
      test = value;
    },
    stop: () => {
      test = false;
      powerVersion++;
    }
  };
}
