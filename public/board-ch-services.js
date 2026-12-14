import { issuePages, elapsed, ago, until, servicesByLayer, layerOf } from './board-services.js';
import { WARREN } from './board-weather.js';
import { possibleCause, causeText } from './dependencies.js';
import { node, names, STATUS_ICON, sentence, duration } from './board-dom.js';

// The Services channel: a verdict, the 34 services by layer with their 7-day bars, and one issue in the
// spotlight at a time. Every issue is a page, so the rotation engine pages through them.
export function createServicesChannel(core) {
  const { api, store, screen, content, summary, status } = core;
  // Each issue card needs room for its title, latest update and facts.
  // The spotlight shows one issue per page.
  const pageSize = () => 1;
  const pagedServices = () => issuePages(summary().issues, pageSize());
  const pageCount = () => pagedServices().length;
  const turnPage = direction => core.turn(direction, { wrap: true });

  function noteBox(title, tone, rows, more) {
    const box = node('section', `tv-note tv-note-${tone}`);
    box.append(node('h3', '', title));
    const list = node('ul', '');
    for (const [name, textValue] of rows) {
      const row = node('li', '');
      row.append(node('strong', '', name), node('span', '', textValue));
      list.append(row);
    }
    box.append(list);
    if (more) box.append(node('p', 'tv-note-more', more));
    return box;
  }

  // 7-day history per service for the reliability bars. Missing history is shown as no data, never as uptime.
  let weekVersion = 0;
  async function refreshWeek() {
    if (!core.active()) return;
    const version = ++weekVersion;
    try {
      const data = await api('/api/history?days=7&daily=1');
      if (!core.active() || version !== weekVersion) return;
      const totals = {};
      for (const row of data.totals || []) (totals[row.service_id] ||= {})[row.status] = row.duration_ms;
      store.week = totals;
      store.daily = data.daily || null;
      core.repaint('services');
      core.repaint('outlook');
    } catch {}
  }
  const WEEK_STATES = ['operational', 'degraded', 'outage', 'maintenance', 'unknown'];
  function weekBar(id) {
    const totals = store.week?.[id],
      bar = node('span', 'mc-week');
    bar.setAttribute('aria-hidden', 'true');
    const sum = totals ? WEEK_STATES.reduce((total, state) => total + (totals[state] || 0), 0) : 0;
    if (!sum) return { bar, label: '—' };
    for (const state of WEEK_STATES) {
      const share = (totals[state] || 0) / sum;
      if (share <= 0) continue;
      const segment = node('i', `mc-week-${state}`);
      segment.style.width = `${share * 100}%`;
      bar.append(segment);
    }
    const confirmed = sum - (totals.unknown || 0);
    return {
      bar,
      label: confirmed > 0 ? `${Math.round(((totals.operational || 0) / confirmed) * 100)}%` : '—'
    };
  }
  function resolvedThisWeek(list) {
    if (!store.week) return [];
    return list
      .filter(service => status(service) === 'operational')
      .map(service => {
        const totals = store.week[service.id] || {};
        return {
          service,
          state: totals.outage ? 'outage' : 'degraded',
          ms: (totals.outage || 0) + (totals.degraded || 0)
        };
      })
      .filter(item => item.ms >= 5 * 60000)
      .sort((a, b) => b.ms - a.ms);
  }

  function services() {
    delete screen.dataset.conditions;
    const view = summary(),
      list = store.snapshot?.services || [];
    const servicePage = core.page() % pageCount();
    const wall = node('div', 'mc-services mc-stack-view');

    // Top: the verdict, with paging between spotlighted issues.
    const verdict = node('header', `tv-heading tv-verdict tv-tone-${view.verdict.tone}`);
    const icon = node('span', 'tv-verdict-icon', STATUS_ICON[view.verdict.tone]);
    icon.setAttribute('aria-hidden', 'true');
    const words = node('div', 'tv-verdict-words');
    const checked = list.map(s => Date.parse(s.lastSuccessAt)).filter(Number.isFinite);
    const freshest = checked.length ? new Date(Math.max(...checked)).toISOString() : null;
    words.append(
      node('h1', 'tv-title', view.verdict.title),
      node(
        'p',
        'tv-subtitle',
        [view.verdict.detail, freshest ? `checked ${ago(freshest)}` : null].filter(Boolean).join(' · ')
      )
    );
    verdict.append(icon, words);
    // Five big numbers you can read from across the room.
    const tally = node('ul', 'mc-tally');
    tally.setAttribute('aria-label', 'Services by state');
    for (const state of ['outage', 'degraded', 'maintenance', 'unknown', 'operational']) {
      const item = node('li', `mc-tally-${state}${view.counts[state] ? '' : ' mc-tally-zero'}`);
      item.append(node('b', '', String(view.counts[state] || 0)), node('span', '', names[state]));
      tally.append(item);
    }
    verdict.append(tally);
    if (pageCount() > 1) {
      const paging = node('div', 'tv-paging');
      const previous = node('button', '', '←');
      previous.type = 'button';
      previous.setAttribute('aria-label', 'Previous issue');
      previous.onclick = () => turnPage(-1);
      const nextPage = node('button', '', '→');
      nextPage.type = 'button';
      nextPage.setAttribute('aria-label', 'Next issue');
      nextPage.onclick = () => turnPage();
      paging.append(previous, nextPage);
      verdict.append(paging);
    }

    // Left: the layer stack. A layer lights up when anything in it is affected.
    const issueOf = new Map(view.issues.map(issue => [issue.service.id, issue]));
    const stack = node('section', 'mc-stack');
    stack.setAttribute('aria-label', 'Services by layer');
    const spotId = pagedServices()[servicePage]?.[0]?.service.id;
    for (const { layer, services: members } of servicesByLayer(list)) {
      const affected = members.filter(service => issueOf.has(service.id));
      const unknown = members.filter(service => status(service) === 'unknown');
      const worst = ['outage', 'degraded', 'maintenance'].find(state =>
        affected.some(service => issueOf.get(service.id).state === state)
      );
      const row = node('section', `mc-layer${worst ? ` mc-layer-hot tv-${worst}` : ''}`);
      row.dataset.layer = layer.id;
      const head = node('header', 'mc-layer-head');
      const healthy = members.filter(service => status(service) === 'operational').length;
      head.title = layer.detail;
      head.append(node('h2', '', layer.name));
      const meter = node('div', 'mc-meter');
      meter.setAttribute('aria-hidden', 'true');
      for (const service of members) meter.append(node('i', `tv-${status(service)}`));
      head.append(
        meter,
        node(
          'strong',
          `mc-layer-count${healthy === members.length ? ' mc-count-ok' : ''}`,
          `${healthy} of ${members.length} operational`
        )
      );
      row.append(head);
      const chips = node('ul', 'mc-chips-row');
      for (const service of members) {
        const state = status(service),
          chip = node('li', `tv-tile mc-chip-svc tv-${state}${service.id === spotId ? ' mc-spot' : ''}`);
        const dot = node('i', 'mc-dot', STATUS_ICON[state]);
        dot.setAttribute('aria-hidden', 'true');
        const history = weekBar(service.id);
        chip.append(dot, node('span', 'tv-tile-name', service.name));
        if (state !== 'operational') chip.append(history.bar);
        chip.title = `${names[state]}${history.label ? ` · 7 days ${history.label}` : ''}${service.incidents?.[0]?.title ? ` · ${service.incidents[0].title}` : ''}`;
        chips.append(chip);
      }
      row.append(chips);
      const lead = service => {
        const issue = issueOf.get(service.id),
          incident = (service.incidents || []).find(i => i.impact === issue.state) || service.incidents?.[0];
        return `${service.name}: ${incident?.title || names[issue.state]}`;
      };
      const summaryText = affected.length
        ? affected.map(lead).join(' · ')
        : unknown.length
          ? `${unknown.map(s => s.name).join(', ')} unconfirmed · others operational`
          : '';
      if (summaryText)
        row.append(node('p', `mc-layer-why${affected.length ? '' : ' mc-why-unknown'}`, summaryText));
      stack.append(row);
    }
    stack.append(
      node(
        'p',
        'mc-foot',
        store.week
          ? 'Layers show where trouble sits, not proven cause. Bars under a name: its last 7 days.'
          : 'Layers show where trouble sits, not proven cause. Loading 7-day history…'
      )
    );

    // Right: the spotlight on one issue at a time, with the queue of the others.
    const spot = node('section', 'mc-spotlight tv-issues');
    spot.setAttribute('aria-label', 'Issue in focus');
    const focus = pagedServices()[servicePage]?.[0];
    if (focus) {
      const { service, state } = focus,
        incidents = service.incidents || [];
      const lead =
        incidents.find(i => i.impact === state) ||
        incidents.find(i => i.impact !== 'operational') ||
        incidents[0];
      const card = node('article', `tv-issue mc-focus tv-${state}`);
      const top = node('header', 'mc-focus-top');
      top.append(node('strong', 'tv-issue-service', service.name), node('span', 'tv-pill', names[state]));
      card.append(top, node('p', 'mc-focus-layer', `${layerOf(service).name} layer`));
      const affectedNames = (service.affected || []).map(c => c.name);
      card.append(
        node(
          'h3',
          'tv-issue-title',
          lead?.title ||
            (affectedNames.length
              ? `${affectedNames.slice(0, 3).join(', ')} ${state === 'maintenance' ? 'in maintenance' : 'affected'}`
              : `${names[state]} reported by the provider`)
        )
      );
      const body =
        lead?.body ||
        (lead
          ? ''
          : affectedNames.length
            ? `The provider marks ${affectedNames.join(', ')} as ${names[state].toLowerCase()} but has not posted an incident.`
            : 'The provider has not posted details yet.');
      if (body) card.append(node('blockquote', 'tv-issue-body mc-quote', body));
      const facts = node('dl', 'mc-focus-facts');
      const fact = (label, value) => {
        if (!value) return;
        const item = node('div', '');
        item.append(node('dt', '', label), node('dd', '', value));
        facts.append(item);
      };
      fact(
        lead?.kind === 'maintenance' ? 'Window' : 'Open for',
        lead?.startedAt ? elapsed(lead.startedAt) : null
      );
      fact('Stage', sentence(lead?.status));
      const parts = lead?.components?.length ? lead.components : affectedNames;
      const total = lead?.componentCount || service.affectedCount || parts.length;
      fact(
        'Affects',
        parts.length
          ? `${parts.slice(0, 3).join(', ')}${total > Math.min(3, parts.length) ? ` +${total - Math.min(3, parts.length)}` : ''}`
          : null
      );
      fact(
        'Updated',
        lead?.updatedAt
          ? ago(lead.updatedAt)
          : service.lastSuccessAt
            ? `checked ${ago(service.lastSuccessAt)}`
            : null
      );
      if (service.held) fact('Check', `failed · status from ${ago(service.lastSuccessAt)}`);
      card.append(facts);
      const cause = possibleCause(service, store.snapshot?.services || [], {
        stateOf: status,
        cloud: store.cloud
      });
      if (cause) card.append(node('p', 'mc-cause', causeText(cause)));
      spot.append(card);
    } else {
      const calm = node('div', 'tv-calm');
      const blind = list.length && view.counts.unknown === list.length;
      calm.classList.toggle('tv-calm-unknown', !!blind || !list.length);
      calm.append(
        node(
          'strong',
          '',
          !list.length
            ? 'Waiting for the first status check'
            : blind
              ? 'No current status to show'
              : view.counts.unknown
                ? 'No active incidents among confirmed services'
                : 'No active incidents affecting US users'
        ),
        node(
          'span',
          '',
          !list.length
            ? 'Status appears here within a minute.'
            : blind
              ? 'Every check is failing or out of date.'
              : `All ${view.counts.operational} confirmed services are operational.`
        )
      );
      spot.append(calm);
    }
    if (view.issues.length > 1) {
      const queue = node('ol', 'mc-queue');
      queue.setAttribute('aria-label', `Issues · ${servicePage + 1} of ${pageCount()}`);
      view.issues.forEach(({ service, state }, i) => {
        const item = node('li', `tv-${state}${i === servicePage ? ' mc-queue-current' : ''}`);
        const button = node('button', '');
        button.type = 'button';
        button.setAttribute('aria-label', `Show ${service.name}`);
        button.append(
          node('i', 'mc-dot', STATUS_ICON[state]),
          node('span', '', service.name),
          node('small', '', names[state])
        );
        button.onclick = () => {
          core.go('services', i);
        };
        item.append(button);
        queue.append(item);
      });
      spot.append(queue);
    }

    // Bottom: context that explains the picture.
    const notes = node('aside', 'mc-context tv-notes');
    const more = (count, shown) => (count > shown ? `+${count - shown} more` : '');
    if (view.upcoming.length)
      notes.append(
        noteBox(
          'Coming up',
          'maintenance',
          view.upcoming
            .slice(0, 2)
            .map(({ service, item }) => [
              service.name,
              `${item.title} · ${until(item.scheduledFor || item.startedAt, Date.now(), WARREN.timezone) || 'time not given'}`
            ]),
          more(view.upcoming.length, 2)
        )
      );
    if (view.unconfirmed.length)
      notes.append(
        noteBox(
          `Can't confirm · ${view.unconfirmed.length}`,
          'unknown',
          view.unconfirmed
            .slice(0, 2)
            .map(({ service }) => [
              service.name,
              `${service.error || 'Last check is too old to trust.'}${service.lastSuccessAt ? ` Last confirmed ${ago(service.lastSuccessAt)}.` : ''}`
            ]),
          more(view.unconfirmed.length, 2)
        )
      );
    const resolved = resolvedThisWeek(list);
    if (resolved.length)
      notes.append(
        noteBox(
          'Resolved this week',
          'resolved',
          resolved
            .slice(0, 2)
            .map(({ service, state, ms }) => [service.name, `${names[state]} ${duration(ms)}`]),
          more(resolved.length, 2)
        )
      );
    if (view.notices.length)
      notes.append(
        noteBox(
          'Outside the US · not counted',
          'abroad',
          view.notices.slice(0, 2).map(({ service, item }) => [service.name, item.title]),
          more(view.notices.length, 2)
        )
      );
    if (!notes.childElementCount)
      notes.append(
        noteBox('All quiet', 'resolved', [
          ['Nothing scheduled', 'No maintenance, notices or failed checks right now.']
        ])
      );

    wall.append(verdict, stack, spot, notes);
    content.replaceChildren(wall);
    // Displays differ in size and scaling: shorten the quoted update until the spotlight fits.
    for (const step of ['tv-tight', 'tv-tighter']) {
      if (!core.active() || spot.scrollHeight <= spot.clientHeight + 1) break;
      spot.classList.add(step);
    }
  }

  return {
    id: 'services',
    label: 'Services',
    pages: () => pagedServices().map((_, i) => `Issue ${i + 1}`),
    visible: () => true,
    render: services,
    refresh: refreshWeek,
    refreshEveryMs: 30 * 60_000
  };
}
