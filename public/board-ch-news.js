import { ago } from './board-services.js';
import { WARREN } from './board-weather.js';
import { DESK, ourKev, kevLine } from './news-desk.js';
import { node } from './board-dom.js';

// The News channel: The Signal Desk (vendor and security) and national and Rhode Island headlines.
export function createNewsChannel(core) {
  const { store, screen, content } = core;
  const newsPages = ['Vendor & security news', 'National & Rhode Island'];
  const deskItems = () => core.feeds.deskItems();
  const relatedServices = item => core.feeds.relatedServices(item);
  const storyMeta = item =>
    [
      item.source,
      item.publishedAt ? ago(item.publishedAt) : null,
      item.vendors?.length ? `Your vendor: ${item.vendors.join(', ')}` : null
    ]
      .filter(Boolean)
      .join(' · ');
  function newsDesk() {
    delete screen.dataset.conditions;
    screen.dataset.newsPage = String(core.page());
    if (core.page() === 1) {
      newsWorld();
      return;
    }
    const paper = node('div', 'mc-paper');
    const masthead = node('header', 'tv-heading mc-masthead');
    masthead.append(
      node('h1', 'tv-title', 'The Signal Desk'),
      node(
        'p',
        'tv-subtitle',
        `Vendor & security briefing for IT · ${new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', timeZone: WARREN.timezone })}`
      )
    );
    const chips = node('div', 'mc-chips');
    for (const [key, label] of Object.entries(DESK))
      chips.append(node('span', `mc-chip mc-chip-${key}`, label));
    masthead.append(chips);
    paper.append(masthead);
    const breaking = store.news && !store.news.error ? store.news.breaking?.[0] : null;
    if (breaking) {
      const strip = node('div', 'mc-breaking');
      strip.append(
        node('b', '', 'BREAKING'),
        node('span', '', breaking.title),
        node('small', '', storyMeta(breaking))
      );
      paper.append(strip);
      // What the vendor's own status page says, alongside the reporting.
      const related = relatedServices(breaking);
      if (related.length) {
        const context = node('div', 'mc-related');
        context.append(node('b', '', 'Status pages'));
        for (const item of related) context.append(node('span', `mc-related-${item.state}`, item.text));
        paper.append(context);
      }
    }
    deskFront(paper);
    content.replaceChildren(paper);
  }
  // National and Rhode Island top stories, with any non-tech breaking story on top.
  function newsWorld() {
    const paper = node('div', 'mc-paper mc-world');
    const masthead = node('header', 'tv-heading mc-masthead');
    masthead.append(
      node('h1', 'tv-title', 'National & Rhode Island'),
      node('p', 'tv-subtitle', 'ABC News · CBS News · NBC News · WPRI 12')
    );
    paper.append(masthead);
    const urgent =
      store.news && !store.news.error ? (store.news.breaking || []).find(item => item.desk !== 'tech') : null;
    if (urgent) {
      const strip = node('div', 'mc-breaking');
      strip.append(
        node('b', '', urgent.desk === 'local' ? 'BREAKING · RHODE ISLAND' : 'BREAKING'),
        node('span', '', urgent.title),
        node('small', '', storyMeta(urgent))
      );
      paper.append(strip);
    }
    if (!store.news || store.news.error) {
      paper.append(
        node(
          'p',
          'tv-empty mc-paper-empty',
          !store.news
            ? 'Loading the news…'
            : 'News is unavailable right now. Feeds are retried every few minutes.'
        )
      );
      content.replaceChildren(paper);
      return;
    }
    const columns = node('div', 'mc-world-columns');
    for (const [key, label, list] of [
      ['national', 'National', store.news.national || []],
      ['local', 'Rhode Island', store.news.local || []]
    ]) {
      const column = node('section', `mc-section mc-world-${key}`);
      column.append(node('h3', '', label));
      if (!list.length) column.append(node('p', 'mc-none', 'No stories right now.'));
      for (const item of list.slice(0, 5)) {
        const story = node('div', `mc-story${item.home ? ' mc-home' : ''}`);
        story.append(node('strong', '', item.title));
        // A line or two of the feed's own summary makes the story readable from across the room.
        if (item.summary) story.append(node('p', 'mc-story-summary', item.summary));
        story.append(
          node(
            'small',
            '',
            [item.home ? 'East Bay' : null, item.source, item.publishedAt ? ago(item.publishedAt) : null]
              .filter(Boolean)
              .join(' · ')
          )
        );
        column.append(story);
      }
      columns.append(column);
    }
    paper.append(columns);
    content.replaceChildren(paper);
  }
  function deskFront(paper) {
    if (!store.news || store.news.error || !store.news.lead) {
      paper.append(
        node(
          'p',
          'tv-empty mc-paper-empty',
          !store.news
            ? 'Loading the news…'
            : 'News is unavailable right now. Feeds are retried every few minutes.'
        )
      );
      return;
    }
    const top = node('div', 'mc-front');
    const lead = node('article', 'mc-lead');
    lead.append(
      node(
        'span',
        `mc-kicker mc-kicker-${store.news.lead.category}`,
        `${DESK[store.news.lead.category]} · Lead story`
      ),
      node('h2', '', store.news.lead.title)
    );
    if (store.news.lead.summary) lead.append(node('p', '', store.news.lead.summary));
    lead.append(node('small', '', storyMeta(store.news.lead)));
    const watch = node('aside', 'mc-watch');
    watch.append(node('h3', '', 'Watch list'));
    const watched = deskItems()
      .filter(item => item !== store.news.lead && item.vendors?.length)
      .slice(0, 3);
    for (const item of watched) {
      const row = node('div', 'mc-watch-item');
      row.append(node('b', '', item.vendors.join(', ')), node('span', '', item.title));
      watch.append(row);
    }
    if (store.news.patchTuesday) {
      const day = Date.parse(`${store.news.patchTuesday}T12:00:00`),
        days = Math.round((day - Date.now()) / 86400000);
      const row = node('div', 'mc-watch-item');
      row.append(
        node('b', '', 'Patch Tuesday'),
        node(
          'span',
          '',
          `${new Date(day).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: WARREN.timezone })} · ${days <= 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`}`
        )
      );
      watch.append(row);
    }
    if (watch.childElementCount === 1)
      watch.append(node('p', '', 'No stories mention your vendors right now.'));
    top.append(lead, watch);
    paper.append(top);
    const sections = node('div', 'mc-sections');
    for (const [key, label] of Object.entries(DESK)) {
      const column = node('section', `mc-section mc-section-${key}`);
      column.append(node('h3', '', label));
      const items = store.news.sections?.[key] || [];
      // CISA KEV entries in the district's software lead the Security column.
      const flaws = key === 'security' ? ourKev(store.kev) : [];
      if (flaws.length) {
        const box = node('div', 'mc-kev');
        box.append(node('b', '', 'Exploited flaws in software you run'));
        for (const item of flaws.slice(0, 3)) box.append(node('span', '', kevLine(item)));
        column.append(box);
      }
      if (!items.length && !flaws.length) column.append(node('p', 'mc-none', 'No new stories.'));
      for (const item of items.slice(0, flaws.length ? 2 : 4)) {
        const story = node('div', 'mc-story');
        story.append(node('strong', '', item.title), node('small', '', storyMeta(item)));
        column.append(story);
      }
      sections.append(column);
    }
    paper.append(sections);
    const ok = (store.news.sources || []).filter(source => source.ok).length,
      failed = (store.news.sources || []).filter(source => !source.ok).map(source => source.name);
    paper.append(
      node(
        'p',
        'mc-paper-foot',
        `${store.news.refreshFailed ? 'Refresh failed · showing earlier headlines · ' : ''}${ok} of ${store.news.sources?.length || 0} sources${failed.length ? ` (unavailable: ${[...new Set(failed)].join(', ')})` : ''} · updated ${store.news.fetchedAt ? new Date(store.news.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: WARREN.timezone }) : 'recently'} · refreshes every 15 minutes`
      )
    );
  }

  return { id: 'news', label: 'News', pages: () => newsPages, visible: () => true, render: newsDesk };
}
