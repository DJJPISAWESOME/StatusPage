import assert from 'node:assert/strict';
import AxeBuilder from '@axe-core/playwright';
import { observeMotion } from './observe-motion.mjs';
import { fixtureNews } from '../test/fixtures.mjs';

async function verifySlowPortal(browser) {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const starts = await observeMotion(page);
  try {
    const queueStarted = Promise.withResolvers(),
      queueReady = Promise.withResolvers();
    const oldSearchStarted = Promise.withResolvers(),
      oldSearchReady = Promise.withResolvers();
    let reads = 0;
    await page.route('**/api/requests', async route => {
      ++reads;
      queueStarted.resolve();
      await queueReady.promise;
      await route.fulfill({
        json: {
          current: { id: 'current', title: 'Current track', artist: 'Example artist' },
          playerOnline: true,
          items: [],
          transport: { paused: true },
          playback: { position: 30, duration: 180, paused: true, at: Date.now() },
          searchEnabled: true
        }
      });
    });
    await page.route('**/api/requests/search?**', async route => {
      const title = new URL(route.request().url()).searchParams.get('q');
      if (title === 'First track') {
        oldSearchStarted.resolve();
        await oldSearchReady.promise;
      }
      await route.fulfill({
        json: { results: [{ videoId: 'aaaaaaaaaaa', title, artist: 'Example artist' }] }
      });
    });
    await page.clock.install();
    await page.goto('http://127.0.0.1:4173/requests.html');
    await queueStarted.promise;
    await page.clock.fastForward(10500);
    queueReady.resolve();
    await page.waitForFunction(() => document.getElementById('player-badge').textContent === 'PAUSED');
    assert.equal(reads, 1, 'A slow queue read should survive later polling ticks');
    assert.match(await page.locator('#request-online').textContent(), /paused/);
    assert.equal(await page.locator('#request-elapsed').textContent(), '0:30');
    await page.locator('#request-query').fill('First track');
    await page.locator('#request-submit').click();
    await oldSearchStarted.promise;
    await page.locator('#request-query').fill('Second track');
    assert.match(await page.locator('#request-youtube-search').getAttribute('href'), /Second%20track$/);
    await page.locator('#request-submit').click();
    await page.getByRole('heading', { name: 'Second track' }).waitFor();
    const oldResponse = page.waitForResponse('**/search?q=First%20track');
    oldSearchReady.resolve();
    await (await oldResponse).finished();
    await page.clock.runFor(100);
    assert.deepEqual(await page.locator('#request-results h3').allTextContents(), ['Second track']);
    assert.equal(await starts('page-enter'), 0, 'Reduced motion skips portal entrances');
    assert.equal(await starts('data-change'), 0, 'Reduced motion skips search and playback effects');
  } finally {
    await page.close();
  }
}

export async function verifyRequests(browser) {
  await verifySlowPortal(browser);
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } }),
    errors = [];
  let blockNextAdd = false,
    quotaMode = 'valid',
    submitted = 0,
    current = null,
    items = [],
    online = false,
    transport = null,
    playback = null,
    remoteVolume = null,
    radioSettings = { station: null, level: 1, revision: 0 },
    radio = null,
    pollHandler = null,
    hourlyLimit = false;
  const song = {
      videoId: 'dQw4w9WgXcQ',
      title:
        'A requested song from the winter concert with the full orchestra and special guests (extended live recording)',
      artist: 'Example artist'
    },
    second = { videoId: 'aaaaaaaaaaa', title: 'Second request', artist: 'Another artist' };
  const radioTitle = `The radio session · ${song.title}`;
  await context.route('**/api/radio?station=*', route =>
    route.fulfill({ json: { available: true, title: radioTitle } })
  );
  await context.route('**/api/requests**', async route => {
    const req = route.request(),
      url = new URL(req.url());
    let data;
    if (pollHandler && (await pollHandler(route))) return;
    if (hourlyLimit && req.method() === 'POST' && url.pathname === '/api/requests') {
      hourlyLimit = false;
      await route.fulfill({
        status: 429,
        json: { error: 'You have used all 6 requests this hour. Your next slot opens in 60 minute(s).' }
      });
      return;
    }
    if (url.pathname.endsWith('/search')) data = { results: [song] };
    else if (req.method() === 'POST') {
      const body = req.postDataJSON();
      if (blockNextAdd && url.pathname === '/api/requests') {
        blockNextAdd = false;
        await route.fulfill({
          status: 429,
          json: {
            error:
              'You already have 2 songs in a row. Let someone else request a song, wait for your songs to play, or remove one of your queued songs.'
          }
        });
        return;
      }
      if (url.pathname.endsWith('/remove')) {
        items = items.filter(item => item.id !== body.id);
        submitted--;
      } else if (url.pathname.endsWith('/control')) {
        assert.equal(req.headers().authorization, undefined);
        if (['claim', 'takeover'].includes(body.action)) {
          online = true;
          if (!current) current = items.shift() || null;
        }
        if (body.action === 'release') online = false;
        if (body.action === 'heartbeat' && body.radioSettingsRevision === radioSettings.revision)
          radioSettings.station = body.station;
        if (body.action === 'heartbeat')
          radio = body.radio
            ? { ...body.radio, name: body.radio.station === 'river' ? '92.5 The River' : '105.7 WROR' }
            : null;
        if (body.action === 'heartbeat' && body.id === current?.id)
          playback = { ...body.playback, at: Date.now() };
        if (body.action === 'next' && (current?.id || null) === (body.id || null))
          current = items.shift() || null;
      } else if (url.pathname.endsWith('/remote')) {
        if (body.command === 'skip') {
          current = items.shift() || null;
          transport = null;
          playback = null;
        } else if (['station', 'radioLevel'].includes(body.command)) {
          assert.equal(body.playerRevision, 1);
          radioSettings = {
            ...radioSettings,
            revision: radioSettings.revision + 1,
            ...(body.command === 'station'
              ? { station: body.station, stationRevision: (radioSettings.stationRevision || 0) + 1 }
              : { level: body.radioLevel })
          };
        } else if (body.command === 'volume')
          remoteVolume = { value: body.volume, revision: (remoteVolume?.revision || 0) + 1 };
        else {
          const t = transport || { revision: 0, paused: false, rewind: 0 };
          transport = {
            revision: t.revision + 1,
            paused: body.command === 'pause' ? true : body.command === 'resume' ? false : t.paused,
            rewind: t.rewind + (body.command === 'rewind' ? 1 : 0)
          };
        }
      } else {
        assert.equal(req.headers().authorization, undefined);
        submitted++;
        items.push({
          ...(!items.length && !current ? song : second),
          id: crypto.randomUUID(),
          canRemove: true
        });
      }
    }
    if (quotaMode === 'error' && req.method() === 'GET' && url.pathname === '/api/requests') {
      await route.fulfill({ status: 503, json: { error: 'Temporary test interruption' } });
      return;
    }
    await route.fulfill({
      json: data || {
        requester:
          quotaMode === 'missing'
            ? undefined
            : {
                used: submitted,
                limit: 6,
                remaining: Math.max(0, 6 - submitted),
                consecutive: Math.min(3, submitted),
                consecutiveLimit: 3,
                nextResetAt: submitted ? Date.now() + 3600000 : null,
                serverTime: Date.now()
              },
        queueLimit: 36,
        playerRevision: 1,
        radioSettings,
        radio,
        current,
        items,
        transport,
        playback,
        remoteVolume,
        playerOnline: online,
        searchEnabled: true,
        playerEnabled: true
      }
    });
  });
  await context.addInitScript(() => {
    // Exercise Board layouts in a resizable window (also supported when fullscreen is unavailable).
    Element.prototype.requestFullscreen = async () => {};
    localStorage.setItem('signal:youtubeTrim', '0.1');
    HTMLMediaElement.prototype.play = function () {
      this.testPaused = false;
      this.testPlayCount = (this.testPlayCount || 0) + 1;
      this.dispatchEvent(new Event('playing'));
      return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function () {
      this.testPaused = true;
      this.dispatchEvent(new Event('pause'));
    };
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
      get() {
        return this.testPaused !== false;
      }
    });

    window.YT = {
      Player: class {
        constructor(mount, options) {
          this.options = options;
          this.frame = document.createElement('iframe');
          this.frame.title = 'YouTube video player';
          this.frame.width = '356';
          this.frame.height = '200';
          mount.replaceWith(this.frame);
          window.testYT = this;
          setTimeout(() => options.events.onReady({ target: this }), 0);
        }
        getCurrentTime() {
          return this.position || 0;
        }
        getDuration() {
          return 180;
        }
        getPlayerState() {
          return this.state;
        }
        pauseVideo() {
          this.state = 2;
        }
        playVideo() {
          this.state = 1;
        }
        seekTo(n) {
          this.position = n;
        }
        setVolume(n) {
          this.volume = n;
        }
        loadVideoById(id) {
          (this.starts ||= []).push(this.volume);
          this.id = id;
          this.position = 30;
          this.state = 1;
          this.options.events.onStateChange({ data: 1 });
        }
        getVideoData() {
          return { video_id: this.id };
        }
        stopVideo() {}
        destroy() {
          this.frame.remove();
        }
        finish() {
          this.options.events.onStateChange({ data: 0 });
        }
      }
    };
  });
  const portal = await context.newPage();
  const starts = await observeMotion(portal);
  portal.on('pageerror', e => errors.push(e.message));
  await portal.goto('http://127.0.0.1:4173/requests.html');
  await portal.getByText('0 / 36 songs', { exact: true }).waitFor();
  assert.ok(await starts('page-enter', '.request-compose'), 'The request form has a desktop entrance');
  assert.equal(
    await starts('data-change', '#request-current'),
    0,
    'Initial queue data establishes a baseline'
  );
  await portal.locator('#request-query').fill('song');
  await portal.locator('#request-submit').click();
  await portal.getByRole('button', { name: 'Add to queue', exact: true }).click();
  await portal.waitForFunction(() => document.getElementById('request-count').textContent === '1 / 36 songs');
  assert.equal(await portal.locator('.queue-remove').count(), 1);
  assert.equal(await starts('data-change', '.track-copy'), 1, 'The newly queued song is highlighted');
  let releaseOld, oldStarted, oldFinished;
  const oldReady = new Promise(resolve => (oldStarted = resolve)),
    oldDone = new Promise(resolve => (oldFinished = resolve)),
    oldGate = new Promise(resolve => (releaseOld = resolve));
  let held = false;
  const stalePoll = async route => {
    if (
      route.request().method() !== 'GET' ||
      new URL(route.request().url()).pathname !== '/api/requests' ||
      held
    )
      return false;
    held = true;
    const stale = {
      items: structuredClone(items),
      current: null,
      playerOnline: false,
      searchEnabled: true,
      queueLimit: 36,
      requester: {
        used: 1,
        remaining: 5,
        limit: 6,
        consecutive: 1,
        serverTime: Date.now(),
        nextResetAt: Date.now() + 3600000
      }
    };
    oldStarted();
    await oldGate;
    await route.fulfill({ json: stale });
    oldFinished();
    return true;
  };
  pollHandler = stalePoll;
  await portal.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await oldReady;
  await portal.locator('#request-query').fill('https://music.youtube.com/watch?v=aaaaaaaaaaa');
  await portal.locator('#request-submit').click();
  await portal.waitForFunction(() => document.getElementById('request-count').textContent === '2 / 36 songs');
  await portal.clock.install();
  releaseOld();
  await oldDone;
  pollHandler = null;
  await portal.clock.runFor(100);
  assert.equal(await portal.locator('.queue-remove').count(), 2);
  assert.equal(await portal.locator('#request-queue li').count(), 2);
  await portal.clock.resume();
  // A server refresh can advance or reorder the queue while a listener is using its controls.
  const originalOrder = [...items];
  const followQueue = async order => {
    items = order;
    await portal.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await portal.waitForFunction(
      ids =>
        [...document.querySelectorAll('#request-queue > li')].map(row => row.dataset.requestId).join(',') ===
        ids,
      order.map(item => item.id).join(',')
    );
  };
  await portal.locator('.queue-remove').last().focus();
  await followQueue([...originalOrder].reverse());
  assert.equal(
    await portal.evaluate(() => document.activeElement.closest('li')?.dataset.requestId),
    originalOrder[1].id
  );
  assert.ok(
    await starts('queue-reorder', '#request-queue > li'),
    'Moving tracks glide into their queue positions'
  );
  await followQueue([originalOrder[0]]);
  assert.equal(
    await portal.evaluate(() => document.activeElement.closest('li')?.dataset.requestId),
    originalOrder[0].id,
    'When a focused track leaves remotely, keyboard focus follows the queue'
  );
  await portal.emulateMedia({ reducedMotion: 'reduce' });
  const moves = await starts('queue-reorder');
  await followQueue(originalOrder);
  await followQueue([...originalOrder].reverse());
  assert.equal(await starts('queue-reorder'), moves, 'Reduced motion keeps reordered rows still');
  await followQueue(originalOrder);
  await portal.emulateMedia({ reducedMotion: 'no-preference' });
  blockNextAdd = true;
  await portal.locator('#request-query').fill('https://youtu.be/bbbbbbbbbbb');
  await portal.locator('#request-submit').click();
  await portal.waitForFunction(() => document.getElementById('request-limit-dialog').open);
  assert.match(await portal.locator('#request-limit-message').innerText(), /2 songs in a row/);
  await portal.screenshot({ path: 'artifacts/request-limit-popup.png', animations: 'disabled' });
  await portal.keyboard.press('Escape');
  assert.equal(await portal.locator('#request-limit-dialog').evaluate(el => el.open), false);
  hourlyLimit = true;
  await portal.locator('#request-query').fill('https://youtu.be/bbbbbbbbbbb');
  await portal.locator('#request-submit').click();
  await portal.waitForFunction(() => document.getElementById('request-limit-dialog').open);
  assert.match(await portal.locator('#request-limit-title').innerText(), /hourly limit/);
  assert.match(await portal.locator('#request-limit-availability').innerText(), /Next hourly slot in/);
  await portal.locator('#request-limit-close').click();

  assert.deepEqual(
    (
      await new AxeBuilder({ page: portal }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
    ).violations.map(v => ({
      id: v.id,
      nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary }))
    })),
    []
  );
  assert.equal(await portal.locator('.music-sidebar').count(), 0);
  assert.equal(await portal.getByRole('link', { name: 'Signal Local home', exact: true }).isVisible(), true);
  for (const mode of ['missing', 'error']) {
    quotaMode = mode;
    await portal.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await portal.waitForFunction(
      () => document.getElementById('request-quota').textContent === 'Allowance temporarily unavailable'
    );
    assert.equal(await portal.locator('#request-quota-meter').isVisible(), false);
    quotaMode = 'valid';
    await portal.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await portal.waitForFunction(() =>
      document.getElementById('request-quota').textContent.includes('4 remaining')
    );
  }
  assert.match(await portal.locator('#request-quota').innerText(), /2 \/ 6 used · 4 remaining/);
  assert.equal(await portal.locator('#request-quota-meter').evaluate(el => el.value / el.max), 2 / 6);
  assert.equal(await portal.locator('#request-streak-meter').evaluate(el => el.value / el.max), 2 / 3);
  assert.equal(await portal.locator('#request-quota-meter').isVisible(), true);
  assert.match(await portal.locator('#request-reset').innerText(), /Next slot in/);
  assert.match(await portal.locator('#request-streak').innerText(), /2 \/ 3 consecutive songs/);
  assert.equal(await portal.getByRole('link', { name: /dashboard/i }).count(), 0);
  await portal.setViewportSize({ width: 1366, height: 768 });
  assert.equal(await portal.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(
    await portal.locator('.request-now').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight),
    true
  );
  await portal.screenshot({ path: 'artifacts/request-portal.png', fullPage: true });
  await portal.setViewportSize({ width: 390, height: 844 });
  assert.equal(await portal.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await portal.screenshot({ path: 'artifacts/request-portal-mobile.png', fullPage: true });
  await portal.locator('[data-music-tab="queue"]').click();
  assert.ok(
    (await starts('page-enter', '.request-up-next')) > 1,
    'Opening the mobile queue introduces its panel'
  );
  assert.equal(await portal.locator('#request-queue li').count(), 2);
  assert.equal(await portal.locator('.queue-remove').count(), 2);
  await portal.getByRole('button', { name: 'Remove Second request from queue', exact: true }).click();
  await portal.waitForFunction(() => document.querySelectorAll('#request-queue li').length === 1);
  assert.match(await portal.locator('#queue-feedback').innerText(), /Song removed/);
  assert.ok(
    await portal.locator('.queue-remove:focus').count(),
    'Removing a request keeps the next action focused'
  );
  await portal.locator('[data-music-tab=search]').click();
  assert.match(await portal.locator('#request-quota').innerText(), /1 \/ 6 used · 5 remaining/);
  await portal.locator('#request-query').fill('https://music.youtube.com/watch?v=aaaaaaaaaaa');
  await portal.locator('#request-submit').click();
  await portal.waitForFunction(() => document.getElementById('request-count').textContent === '2 / 36 songs');
  await portal.locator('[data-music-tab=queue]').click();
  assert.equal(await portal.locator('.request-compose').isVisible(), false);
  await portal.locator('#mini-open').click();
  assert.equal(await portal.locator('#mobile-player-sheet').evaluate(e => e.open), true);
  await portal
    .locator('#mobile-player-sheet')
    .evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  assert.deepEqual(
    (
      await new AxeBuilder({ page: portal }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
    ).violations.map(v => ({
      id: v.id,
      nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary }))
    })),
    []
  );
  await portal.screenshot({ path: 'artifacts/mobile-full-player.png', fullPage: true });
  await portal.keyboard.press('Escape');
  assert.equal(await portal.locator('#mobile-player-sheet').evaluate(e => e.open), false);
  // The portal already installed the context-wide clock; new pages inherit it.
  const board = await context.newPage();
  const news = fixtureNews();
  news.lead.title =
    'The regional weekend forecast brings warmer temperatures and clearing skies, with afternoon showers along the coast';
  await board.route('**/api/news', route =>
    route.fulfill({
      json: { ...news, breaking: [], sections: {}, national: [], local: [] }
    })
  );
  board.on('pageerror', e => errors.push(e.message));
  await board.goto('http://127.0.0.1:4173');
  await board.waitForSelector('.service-card');
  assert.equal(
    await board.getByRole('link', { name: 'Song requests', exact: true }).getAttribute('href'),
    '/requests.html'
  );
  await board.locator('#board').click();
  const originalBar = await board.locator('.radio-bar').boundingBox();
  const headlines = board.locator('#tv-ticker-window');
  assert.ok(
    (await headlines.boundingBox()).width >= 2 * originalBar.width,
    'Headlines get most of the footer'
  );
  assert.ok(originalBar.height < 200, 'Idle radio uses the compact footer');
  assert.equal(await board.locator('#station option[value=requests]').count(), 0);
  assert.equal(await board.locator('input[type=password]').count(), 0);
  await board.locator('#tv-queue-here').click();
  await board.waitForFunction(() => window.testYT?.id === 'dQw4w9WgXcQ');
  assert.equal(current.title, song.title);
  const longTitle = board.locator('#radio-state[data-overflow] > .song-title');
  await longTitle.waitFor();
  assert.equal(await longTitle.textContent(), song.title);
  assert.notEqual(await longTitle.evaluate(el => getComputedStyle(el).animationName), 'none');
  const desktopViewport = board.viewportSize();
  await board.setViewportSize({ width: 3840, height: 2160 });
  await board.waitForFunction(() => document.getElementById('tv-board').style.zoom === '2');
  await board.clock.runFor(50);
  assert.ok(
    await longTitle.evaluate(
      title =>
        Math.abs(
          parseFloat(title.style.getPropertyValue('--song-shift')) +
            title.offsetWidth -
            title.parentElement.clientWidth
        ) <= 1
    ),
    'On a 4K display the last letters stop at the end of the title window'
  );
  const fittingTicker = await headlines.evaluate(view => ({
    fits: view.querySelector('.tv-ticker-group').offsetWidth <= view.clientWidth,
    moving: view.parentElement.hasAttribute('data-overflow')
  }));
  assert.deepEqual(
    fittingTicker,
    { fits: true, moving: false },
    'A headline that fits stays still at 2× Board zoom'
  );
  await board.setViewportSize(desktopViewport);
  await board.emulateMedia({ reducedMotion: 'reduce' });
  const titleText = board.locator('#radio-state > .song-title');
  assert.equal(await titleText.evaluate(el => getComputedStyle(el).animationName), 'none');
  assert.equal(await titleText.textContent(), song.title);
  await board.waitForFunction(() => document.getElementById('radio-state').tabIndex === 0);
  assert.ok(
    await board.locator('#radio-state').evaluate(el => {
      el.scrollLeft = el.scrollWidth;
      return el.scrollLeft > 0;
    }),
    'Long titles can be read manually with reduced motion'
  );
  await board.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await board.getByRole('link', { name: 'Request a song', exact: true }).count(), 0);
  assert.equal(await board.locator('.board-request-qr').count(), 0);
  assert.equal(await board.locator('#tv-level-audio, #audio-level-dialog').count(), 0);
  assert.equal(await board.locator('#station-site').isVisible(), false);
  await board.clock.runFor(1200);
  assert.equal(await board.evaluate(() => window.testYT.volume), 40);
  await board.clock.fastForward(4100);
  await board.waitForFunction(() => getComputedStyle(document.querySelector('.tv-actions')).opacity === '0');
  await board.mouse.move(500, 200);
  const requestBar = await board.locator('.radio-bar').boundingBox();
  const frame = await board.locator('.request-video iframe').boundingBox();
  assert.ok((await headlines.boundingBox()).width > requestBar.width, 'Headlines stay wider during requests');
  assert.ok(frame.width >= 200 && frame.height >= 200, 'Video has room for the YouTube player controls');
  assert.ok(
    frame.x >= requestBar.x &&
      frame.y >= requestBar.y &&
      frame.x + frame.width <= requestBar.x + requestBar.width &&
      frame.y + frame.height <= requestBar.y + requestBar.height,
    'Video stays inside the radio bar'
  );
  assert.equal(await board.locator('#audio').evaluate(a => a.paused), true);
  await board.screenshot({ path: 'artifacts/board-request-mode.png', animations: 'disabled' });
  await board.setViewportSize({ width: 1280, height: 720 });
  assert.equal(await board.locator('#tv-content .mc-layer').count(), 4);
  assert.equal(await board.locator('#tv-content .mc-layer .tv-tile').count(), 32);
  assert.equal(await board.locator('#tv-content .mc-spotlight').count(), 1);
  const clipped = await board.locator('#tv-content .mc-layer').evaluateAll(layers =>
    layers.flatMap(layer => {
      const row = layer.getBoundingClientRect();
      const heading = layer.querySelector('header').getBoundingClientRect();
      return [...layer.querySelectorAll('.tv-tile')]
        .filter(tile => {
          const bounds = tile.getBoundingClientRect();
          return (
            bounds.top < row.top - 1 ||
            bounds.bottom > row.bottom + 1 ||
            bounds.left < row.left - 1 ||
            bounds.right > row.right + 1 ||
            (bounds.left < heading.right - 1 &&
              bounds.top < heading.bottom - 1 &&
              bounds.bottom > heading.top + 1)
          );
        })
        .map(tile => tile.textContent);
    })
  );
  assert.deepEqual(
    clipped,
    [],
    'Provider chips fit inside their own layer beside or below its heading during video playback'
  );
  const actionTray = await board.locator('.tv-actions').boundingBox();
  const dock = await board.locator('#tv-radio-dock').boundingBox();
  assert.ok(
    actionTray.y >= 0 && actionTray.y + actionTray.height <= dock.y,
    'Video leaves Board controls accessible'
  );
  for (const width of [390, 320]) {
    await board.setViewportSize({ width, height: 844 });
    const mobileFrame = await board.locator('.request-video iframe').boundingBox();
    const mobileTicker = await board.locator('#tv-ticker').boundingBox();
    const mobileRadio = await board.locator('.radio-bar').boundingBox();
    assert.ok(
      mobileTicker.y >= mobileRadio.y + mobileRadio.height && mobileTicker.width >= mobileRadio.width - 1,
      'Phone headlines run across their own row below the player'
    );
    assert.ok(mobileFrame.width >= 200 && mobileFrame.height >= 200);
    assert.ok(mobileFrame.x >= 0 && mobileFrame.x + mobileFrame.width <= width, 'Phone video fits the Board');
    assert.equal(await board.getByRole('link', { name: 'Request a song', exact: true }).count(), 0);
  }
  await board.setViewportSize({ width: 1440, height: 1100 });
  await board.evaluate(() => {
    const slider = document.getElementById('volume');
    slider.value = 0.1;
    slider.dispatchEvent(new Event('input'));
  });
  await board.waitForFunction(() => window.testYT.volume === 10);
  assert.equal(await board.locator('.request-skip').count(), 0);
  await board.clock.fastForward(5100);
  await portal.reload();
  await portal.waitForFunction(() => document.getElementById('request-duration').textContent === '3:00');
  await portal.locator('#mini-open').click();
  quotaMode = 'error';
  await portal.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await portal.waitForFunction(() => document.getElementById('player-badge').textContent === 'RECONNECTING');
  for (const id of ['request-rewind', 'request-pause', 'request-skip', 'request-volume', 'mini-pause'])
    assert.equal(await portal.locator(`#${id}`).isDisabled(), true);
  assert.equal(await portal.locator('.request-now').getAttribute('data-online'), 'false');
  await portal.screenshot({ path: 'artifacts/request-reconnecting.png', animations: 'disabled' });
  quotaMode = 'valid';
  await portal.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await portal.waitForFunction(() => !document.getElementById('request-pause').disabled);
  assert.equal(await portal.locator('#request-control-status').innerText(), '');
  await portal.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await portal.locator('html').evaluate(el => getComputedStyle(el).scrollBehavior), 'auto');
  await portal.emulateMedia({ reducedMotion: 'no-preference' });
  await portal.getByRole('button', { name: 'Pause', exact: true }).click();
  await portal.waitForFunction(() => !document.getElementById('request-pause').disabled);
  await board.clock.fastForward(5100);
  await board.waitForFunction(() => window.testYT.state === 2);
  await portal.getByRole('button', { name: 'Resume', exact: true }).click();
  await portal.waitForFunction(() => !document.getElementById('request-pause').disabled);
  await board.clock.fastForward(5100);
  await board.waitForFunction(() => window.testYT.state === 1);
  await portal.getByRole('button', { name: 'Restart current song', exact: true }).click();
  await portal.waitForFunction(() => !document.getElementById('request-pause').disabled);
  await board.clock.fastForward(5100);
  await board.waitForFunction(() => window.testYT.position === 0);
  await portal.locator('#request-volume').fill('0.25');
  await portal.locator('#request-volume').dispatchEvent('change');
  await portal.waitForFunction(() => !document.getElementById('request-volume').disabled);
  await board.clock.fastForward(5100);
  await board.waitForFunction(() => window.testYT.volume === 25);
  assert.equal(await board.evaluate(() => JSON.parse(localStorage.getItem('signal:volume'))), 0.25);
  await portal.locator('.request-radio-settings summary').click();
  // Radio controls are available in the mobile full-player sheet during a request.
  assert.equal(await portal.locator('#request-station').isVisible(), true);
  const queuedBefore = structuredClone(items),
    playingBefore = current.id;
  await portal.locator('#request-station').selectOption('wror');
  await portal.waitForFunction(() => !document.getElementById('request-station').disabled);
  await board.clock.fastForward(5100);
  await board.waitForFunction(() => document.getElementById('station').value === 'wror');
  assert.equal(current.id, playingBefore);
  assert.deepEqual(items, queuedBefore);
  assert.equal(await board.evaluate(() => window.testYT.volume), 25);
  assert.equal(await board.evaluate(() => JSON.parse(localStorage.getItem('signal:station'))), 'wror');
  await board.locator('#station').selectOption('hjy'); // Local selection has not reached the next heartbeat yet.
  await portal.locator('#request-radio-level').fill('0.5');
  await portal.locator('#request-radio-level').dispatchEvent('change');
  await portal.waitForFunction(() => !document.getElementById('request-radio-level').disabled);
  await board.clock.fastForward(5100);
  await board.clock.runFor(1200);
  assert.equal(
    await board.evaluate(() => window.testYT.volume),
    25,
    'Balance leaves requested songs unchanged'
  );
  assert.equal(
    await board.locator('#station').inputValue(),
    'hjy',
    'Balance command cannot revert a newer local station choice'
  );
  await portal.screenshot({ path: 'artifacts/request-radio-controls-mobile.png', animations: 'disabled' });
  assert.deepEqual(
    (
      await new AxeBuilder({ page: portal }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
    ).violations.map(v => v.id),
    []
  );
  await portal.locator('#request-station').selectOption('river');
  await portal.waitForFunction(() => !document.getElementById('request-station').disabled);
  await board.clock.fastForward(5100);
  await portal.getByRole('button', { name: 'Skip', exact: false }).click();
  await portal.waitForFunction(() => !document.getElementById('request-pause').disabled);
  await board.clock.fastForward(5100);
  await board.waitForFunction(
    title => document.querySelector('#radio-state > .song-title')?.textContent === title,
    second.title
  );
  assert.equal(await board.locator('#radio-state').getAttribute('data-overflow'), null);
  await board.waitForFunction(() => window.testYT.id === 'aaaaaaaaaaa');
  assert.deepEqual(await board.evaluate(() => window.testYT.starts), [0, 0]);
  await board.evaluate(() => window.testYT.finish());
  await board.waitForFunction(
    () => !document.getElementById('audio').paused && document.querySelector('.request-panel').hidden
  );
  await board.waitForFunction(
    title => document.querySelector('#radio-state[data-overflow] > .song-title')?.textContent === title,
    radioTitle
  );
  assert.equal(current, null);
  assert.equal(await board.locator('#audio').evaluate(a => a.paused), false);
  assert.equal(await board.locator('.request-panel').isVisible(), false);
  assert.equal(await board.locator('#station').inputValue(), 'river');
  await board.clock.fastForward(5100);
  await portal.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await portal.waitForFunction(() =>
    document.getElementById('request-online').textContent.includes('92.5 The River')
  );
  assert.equal(await board.locator('#station option:checked').innerText(), '92.5 The River');
  await board.clock.runFor(1200);
  assert.equal(
    await board.locator('#audio').evaluate(a => a.volume),
    0.125,
    'Radio returns at calibrated balance'
  );
  await portal.locator('#request-station').selectOption('wror');
  await portal.waitForFunction(() => !document.getElementById('request-station').disabled);
  await board.clock.fastForward(5100);
  await board.waitForFunction(
    () => document.getElementById('station').value === 'wror' && !document.getElementById('audio').paused
  );
  await board.clock.runFor(1200);
  assert.equal(await board.locator('#station').inputValue(), 'wror');
  assert.equal(await board.locator('#audio').evaluate(a => a.volume), 0.125);
  await portal.locator('#request-station').selectOption('river');
  await portal.waitForFunction(() => !document.getElementById('request-station').disabled);
  await board.clock.fastForward(5100);
  await portal.reload();
  await portal.locator('#request-query').waitFor();
  await portal.locator('#mobile-player').click();
  await portal.locator('.request-radio-settings summary').click();
  assert.equal(
    await portal.locator('#request-radio-level').inputValue(),
    '0.5',
    'Portal reload retains the saved balance'
  );
  await portal.locator('#request-radio-level').fill('1');
  await portal.locator('#request-radio-level').dispatchEvent('change');
  await portal.waitForFunction(() => !document.getElementById('request-radio-level').disabled);
  await board.clock.fastForward(5100);
  await board.clock.runFor(1200);
  const radioStarts = await board.locator('#audio').evaluate(a => a.testPlayCount);
  await board.clock.fastForward(5100);
  assert.equal(
    await board.locator('#audio').evaluate(a => a.testPlayCount),
    radioStarts,
    'An empty queue does not repeatedly restart radio'
  );
  await board.evaluate(() =>
    fetch('/api/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://youtu.be/dQw4w9WgXcQ', requestId: crypto.randomUUID() })
    })
  );
  await board.clock.fastForward(11000);
  await board.waitForFunction(
    () => window.testYT.id === 'dQw4w9WgXcQ' && document.getElementById('audio').paused
  );
  assert.equal(await board.locator('.request-panel').isVisible(), true);
  assert.equal(await board.locator('#station option:checked').innerText(), 'Song Request');
  await board.locator('#station').selectOption('wror');
  assert.equal(await board.locator('#station option:checked').innerText(), 'Song Request');
  assert.equal(current.videoId, 'dQw4w9WgXcQ');
  await board.evaluate(() => window.testYT.finish());
  await board.waitForFunction(() => !document.getElementById('audio').paused);
  await board.locator('#radio-play').click();
  assert.equal(await board.locator('#audio').evaluate(a => a.paused), true);
  await board.locator('#radio-play').click();
  await board.waitForFunction(() => !document.getElementById('audio').paused);
  await board.locator('#station').selectOption('wror');
  await board.waitForFunction(() => document.querySelector('.request-panel').hidden);
  assert.equal(
    await board.locator('.request-video iframe').count(),
    0,
    'Starting with an empty queue only loads radio'
  );
  assert.equal(await board.getByRole('link', { name: 'Request a song', exact: true }).count(), 0);
  assert.equal(await board.locator('#station option:checked').innerText(), '105.7 WROR');
  await board.clock.runFor(1200);
  assert.equal(await board.locator('#audio').evaluate(a => a.volume), 0.25);
  const released = board.waitForResponse(
    response =>
      response.url().endsWith('/api/requests/control') &&
      response.request().postDataJSON()?.action === 'release'
  );
  await board.locator('#radio-play').click();
  await released;
  await board.reload();
  await board.waitForSelector('.service-card');
  assert.ok(await board.getByRole('link', { name: 'Request a song', exact: true }).isVisible());
  assert.equal(await board.locator('#volume').inputValue(), '0.25');
  assert.equal(await board.locator('#audio').evaluate(a => a.volume), 0.25);
  assert.deepEqual(errors, []);
  await context.close();
  console.log(
    'Request mode checks passed: portal search/link submissions, shared queue, Board playback contract, skip/end, volume, and station cleanup.'
  );
}
