import { verifyRequests } from './request-ui.mjs';
import { verifyAudio } from './audio-ui.mjs';
import { verifyNetworkStates } from './network-ui.mjs';
import { fixtureStatus } from '../test/fixtures.mjs';
import AxeBuilder from '@axe-core/playwright';
import { chromium, firefox, webkit } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { stubExternalProbes } from './stub-network.mjs';
let preview;
const suiteDeadline = setTimeout(() => {
  preview?.kill();
  console.error('Browser suite exceeded three minutes');
  process.exit(1);
}, 180000);
if (process.env.SIGNAL_START_PREVIEW) {
  preview = spawn(process.execPath, ['scripts/preview.mjs']);
  await new Promise((resolve, reject) => {
    preview.stdout.once('data', resolve);
    preview.once('error', reject);
  });
}
const browserType = { chromium, firefox, webkit }[process.env.BROWSER || 'chromium'];
const browserArgs =
  browserType === chromium
    ? ['--mute-audio', ...(process.env.CHROME_PATH ? ['--no-sandbox', '--disable-dev-shm-usage'] : [])]
    : [];
const browser = await browserType
  .launch({
    timeout: 30000,
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: browserArgs
  })
  .catch(error => {
    preview?.kill();
    throw error;
  });
await mkdir('artifacts', { recursive: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, colorScheme: 'dark' });
  await stubExternalProbes(context);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://127.0.0.1:4173');
  await page.waitForSelector('.service-card');
  await page.waitForSelector('#forecast-chart svg');
  assert.equal(await page.locator('.service-card').count(), 12);
  assert.equal(await page.locator('#service-total').innerText(), '12 of 32 shown');
  await page.locator('#services-more').click();
  assert.equal(await page.locator('#service-total').innerText(), '32 shown');
  assert.equal(await page.locator('.service-card').count(), 32);
  await page.locator('#services-more').click();
  assert.match(await page.locator('#location-name').innerText(), /Providence/);
  assert.equal(await page.locator('#station option').count(), 3);
  assert.equal(await page.locator('#station').inputValue(), 'river');
  await page.locator('#settings-button').click();
  const settingsA11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  assert.deepEqual(
    settingsA11y.violations.map(v => v.id),
    []
  );
  await page.getByLabel('Density', { exact: true }).selectOption('compact');
  await page.getByRole('button', { name: 'Move Forecast up', exact: true }).click();

  await page.locator('#settings-body summary').filter({ hasText: 'OpenAI' }).click();
  await page.getByLabel('United States', { exact: true }).check();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForSelector('#forecast-chart svg');
  assert.equal(await page.locator('body').getAttribute('data-density'), 'compact');
  await page.locator('#settings-button').click();
  assert.equal(await page.getByLabel('United States', { exact: true }).isChecked(), true);
  await page.locator('#settings-body summary').filter({ hasText: 'OpenAI' }).click();
  await page.getByLabel('United States', { exact: true }).uncheck();
  await page.getByLabel('Density', { exact: true }).selectOption('comfortable');
  await page.getByRole('button', { name: 'Move Forecast down', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByLabel('Find an integration', { exact: true }).fill('OpenAI');
  assert.equal(await page.locator('#health-results tbody tr').count(), 1);
  await page.getByLabel('Find an integration', { exact: true }).fill('');
  await page.locator('#history-refresh').click();
  await page.waitForSelector('#history-results tbody tr');
  await page.locator('#history-service').selectOption('openai');
  await page.waitForFunction(() =>
    document.querySelector('#history-message').textContent.includes('Confirmed coverage')
  );
  await page.locator('#coastal-button').click();
  await page.waitForFunction(() => document.querySelector('#local-outlook').textContent.includes('Sea grid'));
  // Firefox 159 (Playwright 1.65) crashes the tab when axe reads Element.ariaLabelledByElements after a
  // <select> in a closed modal <dialog> had focus. Pages never read it; a reload clears the state.
  if (browserType === firefox) {
    await page.reload();
    await page.waitForSelector('#forecast-chart svg');
  }
  const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  assert.deepEqual(
    accessibility.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })),
    []
  );
  await page.evaluate(() => {
    document.activeElement?.blur();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  await page.screenshot({ path: 'artifacts/desktop.png', fullPage: true });
  await page.locator('#service-search').fill('OpenAI');
  assert.equal(await page.locator('.service-card').count(), 1);
  assert.equal(await page.locator('#service-total').innerText(), '1 of 32 shown');
  await page.locator('.service-open').click();
  assert.match(await page.locator('#service-dialog-title').innerText(), /OpenAI/);
  await page.keyboard.press('Escape');
  await page.locator('.star').click();
  assert.equal(await page.locator('.star').getAttribute('aria-pressed'), 'true');
  await page.locator('#service-search').fill('');
  await page.locator('#location-button').click();
  await page.locator('#place-query').fill('Newport');
  await page.locator('#place-form button').click();
  await page.locator('.place-result').click();
  assert.match(await page.locator('#location-name').innerText(), /Newport/);
  await page.reload();
  await page.waitForSelector('#forecast-chart svg');
  assert.match(await page.locator('#location-name').innerText(), /Newport/);
  await page.locator('#location-button').click();
  await page.locator('#use-ip').click();
  await page.waitForSelector('#forecast-chart svg');
  await page.locator('#breaking:not([hidden])').waitFor();
  assert.match(
    await page.locator('#breaking').innerText(),
    /BREAKING[\s\S]*browser emergency update[\s\S]*Google Workspace: Operational/
  );
  assert.equal(await page.locator('#nav-breaking').isVisible(), true);
  await page.locator('#news-desk .news-lead').waitFor();
  assert.equal(await page.locator('#news-desk .news-sections .news-column').count(), 4);
  assert.match(
    await page.locator('#news-desk .news-world').innerText(),
    /National[\s\S]*winter storm[\s\S]*Rhode Island[\s\S]*Warren harbor/i
  );
  assert.match(await page.locator('#news-desk .news-watch').innerText(), /Patch Tuesday/);
  assert.equal((await page.locator('#news-desk a[href^="https:"]').count()) > 0, true);
  assert.equal(await page.locator('#weather-more > div').count(), 6);
  assert.match(await page.locator('#weather-more').innerText(), /Air quality[\s\S]*Good/);
  await page.locator('#sky-panel .tide-row').waitFor();
  assert.equal(await page.locator('#daily-forecast .daily-row').count(), 7);
  await page.locator('#network-watch').scrollIntoViewIfNeeded();
  await page.locator('#watch .watch-route').waitFor();
  assert.match(
    await page.locator('#watch').innerText(),
    /This display · AS25710[\s\S]*AS402280[\s\S]*Launch pending/
  );
  await page.waitForFunction(() => document.getElementById('diagnostics-state').textContent === 'Live');
  await page.locator('#diagnostics .diag-facts').waitFor();
  const dashA11y = await new AxeBuilder({ page })
    .include('#news')
    .include('#network-watch')
    .include('#breaking')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  assert.deepEqual(
    dashA11y.violations.map(v => v.id),
    []
  );
  await page.locator('.page-heading h1').click();
  await page.keyboard.type('train');
  await page.locator('.train-egg .train-car').first().waitFor({ state: 'attached' });
  assert.match(await page.locator('.train').innerText(), /Cloudflare/);
  await page.evaluate(() =>
    document
      .querySelector('.train')
      ?.getAnimations()
      .forEach(a => a.finish())
  );
  await page.locator('.train-egg').waitFor({ state: 'detached' });
  await page.locator('#service-search').fill('train');
  assert.equal(await page.locator('.train-egg').count(), 0, 'typing in a field never calls the train');
  await page.locator('#service-search').fill('');
  await page.locator('#test-connection').click();
  await page.waitForFunction(() => document.getElementById('latency-result').textContent.includes('median'));
  await page.locator('#mobile-theme').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await page.screenshot({ path: 'artifacts/light.png', fullPage: true });
  await page.locator('#mobile-theme').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'artifacts/mobile.png', fullPage: true });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
    'Mobile horizontal overflow'
  );
  await page.clock.install();
  const boardWeatherRequests = [];
  page.on('request', request => {
    if (request.url().includes('/api/weather?'))
      boardWeatherRequests.push(new URL(request.url()).searchParams);
  });
  await page.locator('#board').click();
  assert.equal(await page.locator('#board').getAttribute('aria-pressed'), 'true');
  await page.waitForFunction(
    expected => document.getElementById('tv-board').dataset.scene === expected,
    'services'
  );
  assert.equal(await page.getByRole('link', { name: 'Request a song', exact: true }).count(), 0);
  const tickerTrack = page.locator('#tv-ticker-track');
  await page.locator('#tv-ticker[data-overflow]').waitFor();
  assert.match(
    await tickerTrack.locator('.tv-ticker-group').first().innerText(),
    /NATIONAL[\s\S]*RHODE ISLAND/
  );
  assert.equal(await tickerTrack.locator('[aria-hidden=true]').count(), 1);
  await page.getByRole('button', { name: 'Pause headlines' }).press('Enter');
  assert.equal(await tickerTrack.evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
  await page.getByRole('button', { name: 'Resume headlines' }).press('Enter');
  assert.equal(await tickerTrack.evaluate(el => getComputedStyle(el).animationPlayState), 'running');
  assert.equal(await page.locator('#tv-content .tv-tile').count(), fixtureStatus().services.length);
  assert.equal(await page.locator('#tv-content .tv-issue').count(), 1);
  assert.equal(await page.locator('#tv-content .mc-layer').count(), 4);
  assert.match(
    await page.locator('#tv-content .mc-focus').innerText(),
    /Cloudflare[\s\S]*Outage[\s\S]*Network & DNS layer[\s\S]*Open for/i
  );
  assert.equal(await page.locator('#tv-content .mc-layer-hot').count(), 3);
  assert.match(
    await page.locator('#tv-content .mc-layer[data-layer=apps] .mc-layer-health').innerText(),
    /All 8 operational/
  );
  assert.equal(
    await page.locator('#tv-content [data-layer="cloud"] .mc-layer-health').innerText(),
    '1 degraded · 1 unconfirmed'
  );
  assert.equal(await page.locator('#tv-content .mc-queue button').count(), 4);
  assert.match(
    await page.locator('#tv-content .tv-verdict .tv-title').innerText(),
    /1 outage and 2 degraded services/
  );
  await page.waitForFunction(() =>
    document.getElementById('tv-overview').textContent.includes('need attention')
  );
  assert.match(await page.locator('#tv-overview').textContent(), /4 need attention · Cloudflare/);
  assert.equal(
    await page.locator('#tv-overview').evaluate(el => el.getBoundingClientRect().width >= 120),
    true,
    'Status pill is squeezed'
  );
  assert.match(
    await page.locator('#tv-content .tv-note-unknown').innerText(),
    /IBM Cloud[\s\S]*did not answer within 12 seconds/
  );
  assert.equal(await page.locator('.tv-notice').count(), 0);
  await page.clock.fastForward(5000);
  assert.equal(await page.locator('#tv-board').evaluate(el => el.classList.contains('tv-idle')), true);
  assert.equal(
    await page.locator('#tv-content .tv-paging').evaluate(el => getComputedStyle(el).pointerEvents),
    'none'
  );
  assert.match(await page.locator('#tv-content .mc-queue').getAttribute('aria-label'), /^Issues · 1 of 4$/);
  await page.keyboard.press('Shift');
  assert.equal(await page.locator('#tv-board').evaluate(el => el.classList.contains('tv-idle')), false);
  const beforeTest = await page.locator('#tv-overview').innerText();
  await page.getByRole('button', { name: 'Test alert', exact: true }).click();
  assert.match(
    await page.locator('.tv-notice').innerText(),
    /TEST ALERT[\s\S]*Test service[\s\S]*Operational → Outage/
  );
  assert.equal(await page.locator('#tv-overview').innerText(), beforeTest);
  for (const expected of ['Degraded', 'Maintenance', 'Operational', 'Unconfirmed', 'Outage']) {
    await page.getByRole('button', { name: 'Dismiss service update', exact: true }).click();
    await page.locator('.tv-notice').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Test alert', exact: true }).click();
    assert.match(await page.locator('.tv-notice-row span').innerText(), new RegExp(`→ ${expected}$`));
  }
  await page.getByRole('button', { name: 'Dismiss service update', exact: true }).click();
  await page.locator('.tv-notice').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.tv-notice').count(), 0);
  const serviceLayer = await page.locator('#tv-content .mc-layer').first().elementHandle();
  const firstPage = await page.locator('#tv-content .tv-issue-service').allTextContents();
  await page.getByRole('button', { name: 'Next issue', exact: true }).click();
  assert.notDeepEqual(await page.locator('#tv-content .tv-issue-service').allTextContents(), firstPage);
  assert.ok(
    await serviceLayer.evaluate(layer => layer.isConnected),
    'Rotating an issue keeps the service stack mounted'
  );
  assert.equal(await page.locator('#tv-radio-dock #station').isVisible(), true);
  await page.locator('#station').selectOption({ index: 1 });
  assert.equal(await page.locator('#tv-radio-dock #radio-state').isVisible(), true);
  await page.getByRole('button', { name: 'Show weather channel' }).press('Enter');
  const localConditionsPage = page.locator('#tv-content');
  await localConditionsPage.getByText('Dew point', { exact: true }).waitFor();
  for (const label of ['Humidity', 'Visibility', 'Cloud cover']) {
    assert.ok(await localConditionsPage.getByText(label, { exact: true }).isVisible());
  }
  assert.ok(await localConditionsPage.locator('.mc-wind-compass').isVisible());
  assert.doesNotMatch(
    await localConditionsPage.innerText(),
    /Upcoming forecast|Today['’]s (?:high|low|rain chance)|Sunrise|Sunset|Daylight|Air quality|US AQI/i
  );
  assert.ok(
    await page.locator('#tv-content').evaluate(el => el.scrollWidth <= el.clientWidth + 1),
    'Phone conditions fit horizontally'
  );
  await page.getByRole('button', { name: '04 The week ahead' }).press('Enter');
  await page.locator('#tv-content .mc-day').first().waitFor();
  assert.equal(await page.locator('#tv-content .mc-day-wind:visible').count(), 7);
  assert.equal(await page.locator('#tv-content .mc-day-rain:visible').count(), 7);
  assert.ok(
    await page.locator('#tv-content').evaluate(el => el.scrollWidth <= el.clientWidth + 1),
    'Phone forecast fits horizontally'
  );
  await page.locator('#tv-exit').click();
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.locator('#board').click();
  await page.getByRole('button', { name: 'Next issue', exact: true }).click();
  assert.equal(await page.locator('#tv-content .tv-tile').count(), fixtureStatus().services.length);
  assert.equal(
    (await page
      .locator('#tv-content .tv-issue .tv-issue-facts')
      .filter({ hasText: 'last check failed' })
      .count()) +
      (await page.locator('#tv-content .tv-issue').count()) >
      0,
    true
  );
  const boardA11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  assert.deepEqual(
    boardA11y.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })),
    []
  );

  // Direct channel navigation is keyboard reachable and preserves the active timer.
  assert.equal(
    await page
      .locator('.tv-channel-progress')
      .evaluateAll(tracks => tracks.every(track => track.dataset.duration === '180000')),
    true
  );
  await page.getByRole('button', { name: 'Show weather channel', exact: true }).press('Enter');
  assert.equal(await page.locator('[data-tv-channel].selected').getAttribute('data-tv-channel'), 'weather');
  await page.locator('#tv-board[data-scene="weather"] .mc-local-now').waitFor();
  assert.equal(
    await page
      .getByRole('button', { name: 'Show weather channel', exact: true })
      .evaluate(el => el === document.activeElement),
    true
  );
  await page.clock.fastForward(5000);
  assert.equal(await page.locator('#tv-countdown, #tv-next').count(), 0);
  await page.getByRole('button', { name: 'Show weather channel', exact: true }).press('Enter');
  // Five seconds had already elapsed. The second page must arrive 31 seconds later.
  await page.clock.fastForward(31000);
  assert.equal(
    await page.locator('[data-tv-channel=weather] [aria-current=step]').getAttribute('aria-label'),
    '02 Hour by hour'
  );
  await page.mouse.move(500, 200);
  await page.clock.runFor(100);
  // Separate hover from mouse-down while the test controls the animation clock.
  // Keep real pointer activation and record enough context to diagnose a lost event.
  await page.evaluate(() => {
    window.__signalNavigationEvents = [];
    for (const type of ['pointerdown', 'pointerup', 'click'])
      document.addEventListener(
        type,
        event => {
          const button = event.target.closest?.('button');
          window.__signalNavigationEvents.push({
            type,
            target: button?.getAttribute('aria-label') || button?.id || event.target.tagName,
            scene: document.getElementById('tv-board').dataset.scene
          });
          if (window.__signalNavigationEvents.length > 64) window.__signalNavigationEvents.shift();
        },
        true
      );
  });
  for (const channel of ['network', 'power', 'weather', 'services']) {
    const select = page.getByRole('button', { name: `Show ${channel} channel`, exact: true });
    await select.hover();
    await page.clock.runFor(100);
    await select.click({ delay: 100 });
    await page.clock.runFor(100);
    try {
      await page.waitForFunction(
        channel => document.getElementById('tv-board').dataset.scene === channel,
        channel
      );
    } catch (error) {
      console.error(
        'Channel navigation failure',
        JSON.stringify({
          target: channel,
          ...(await page.evaluate(() => ({
            scene: document.getElementById('tv-board').dataset.scene,
            events: window.__signalNavigationEvents
          })))
        })
      );
      throw error;
    }
    assert.equal(await page.locator('#tv-board').getAttribute('data-scene'), channel);
    assert.equal(
      await page.locator('[data-tv-channel].selected').getAttribute('data-tv-channel'),
      channel,
      'The highlighted channel matches the report on screen'
    );
  }
  await page
    .locator('#tv-content')
    .evaluate(el =>
      Promise.all(el.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})))
    );
  await page.screenshot({ path: 'artifacts/board-services.png', animations: 'disabled' });
  const servicePagesTotal = Number(
    (await page.locator('#tv-content .mc-queue').getAttribute('aria-label'))?.match(/of (\d+)/)?.[1] || 1
  );
  assert.equal(
    await page.locator('[data-tv-channel=services] .tv-channel-segment').count(),
    servicePagesTotal
  );
  assert.equal(await page.locator('#tv-content .tv-tile').count(), fixtureStatus().services.length); // Every service appears once; unconfirmed ones are marked, never shown as healthy.
  assert.deepEqual(await page.locator('#tv-content .tv-tile.tv-unknown .tv-tile-name').allTextContents(), [
    'IBM Cloud'
  ]);
  await page.locator('[data-tv-channel=services] .tv-channel-segment').first().click();
  const changed = fixtureStatus();
  for (const service of changed.services) service.staleAfterMs = 24 * 60 * 60 * 1000;
  changed.demo = false;
  changed.services[0].status = 'outage';
  await page.route('**/api/status', route => route.fulfill({ json: changed }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('.tv-notice').waitFor();
  assert.match(await page.locator('.tv-notice').innerText(), /Outage/);
  await page.screenshot({ path: 'artifacts/board-notification.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Dismiss service update', exact: true }).click();
  await page.locator('.tv-notice').waitFor({ state: 'detached' }); // Keep the status fixture stable during channel navigation.
  await page.locator('#tv-skip').press('Enter');
  await page.waitForFunction(
    expected => document.getElementById('tv-board').dataset.scene === expected,
    'weather'
  );
  await localConditionsPage.getByText('Dew point', { exact: true }).waitFor();
  assert.match(await page.locator('#tv-content .tv-subtitle').innerText(), /Warren, RI/);
  assert.equal(
    boardWeatherRequests.some(params => params.get('lat') === '41.73' && params.get('lon') === '-71.28'),
    true
  );
  assert.equal(
    await page.locator('[data-tv-channel].selected .tv-channel-progress').getAttribute('data-duration'),
    '180000'
  );
  const currentReadings = await localConditionsPage.innerText();
  for (const reading of [
    /68°/,
    /Feels like\s*67°/i,
    /Humidity\s*62%/i,
    /Dew point\s*55°/i,
    /Cloud cover\s*40%/i,
    /From SW · 225°/i,
    /Gusts\s*14 mph/i,
    /Sea-level pressure\s*30\.08 inHg/i,
    /Precipitation · past 15 min\s*0\.01 in/i
  ]) {
    assert.match(currentReadings, reading);
  }
  assert.equal(await page.locator('#tv-board').getAttribute('data-conditions'), 'partly-cloudy');
  await page.screenshot({ path: 'artifacts/board-weather.png', animations: 'disabled' });
  await page.getByRole('button', { name: '01 Local conditions', exact: true }).click();
  // Sample the middle of each 36-second report. Rendering and Playwright assertions
  // consume wall time too, especially on WebKit, so keep one fixed airing origin.
  const weatherStart = await page.evaluate(() => Date.now());
  async function advanceWeather(elapsed) {
    const now = await page.evaluate(() => Date.now());
    await page.clock.fastForward(Math.max(0, weatherStart + elapsed - now));
  }
  for (let weatherIndex = 0; weatherIndex < 5; weatherIndex++) {
    await advanceWeather(weatherIndex * 36000 + 18000);
    await page.locator(`#tv-board[data-scene="weather"][data-weather-page="${weatherIndex}"]`).waitFor();
  }
  await advanceWeather(181000);
  await page.locator('#tv-board[data-scene="power"] .tv-power-count').waitFor();
  await page.keyboard.press('Shift');
  for (const expectedChannel of ['network', 'news', 'services', 'weather']) {
    await page.locator('#tv-skip').press('Enter');
    await page.waitForFunction(
      expected => document.getElementById('tv-board').dataset.scene === expected,
      expectedChannel
    );
    if (expectedChannel === 'news') {
      await page.locator('#tv-content .mc-lead h2').waitFor();
      assert.match(await page.locator('#tv-content .mc-breaking').innerText(), /BREAKING[\s\S]*preview/);
      assert.match(
        await page.locator('#tv-content .mc-related').innerText(),
        /Status pages[\s\S]*Google Workspace: Operational/i
      );
      assert.equal(await page.locator('#tv-content .mc-section').count(), 4);
      await page.screenshot({ path: 'artifacts/board-news.png', animations: 'disabled' });
      await page.keyboard.press('Shift');
      await page.getByRole('button', { name: '02 National & Rhode Island' }).click();
      await page.locator('#tv-content .mc-world-columns').waitFor();
      assert.match(
        await page.locator('#tv-content .mc-world-columns').innerText(),
        /National[\s\S]*winter storm[\s\S]*Rhode Island[\s\S]*Warren harbor[\s\S]*East Bay/i
      );
      await page.screenshot({ path: 'artifacts/board-news-world.png', animations: 'disabled' });
    }
  }
  await page.clock.fastForward(46000);
  await page.locator('#tv-board[data-weather-page="1"] #tv-content .tv-hour').first().waitFor();
  assert.equal(await page.locator('#tv-content .tv-hour').count(), 6);
  assert.equal(await page.locator('#tv-content .tv-hour svg[role=img]').count(), 6);
  assert.equal(await page.locator('#tv-content .tv-hour .tv-icon-unknown').count(), 0);
  assert.equal(await page.locator('#tv-content .tv-hour[aria-current=time]').count(), 1);
  await page.screenshot({ path: 'artifacts/board-hourly.png', animations: 'disabled' });
  assert.equal(await page.locator('[data-tv-channel=weather] .tv-channel-progress').isVisible(), true);
  assert.equal(await page.locator('[data-tv-channel=weather] .tv-channel-segment').count(), 5);
  assert.equal(
    await page
      .locator('.tv-channel-progress')
      .evaluateAll(tracks =>
        tracks.every(track =>
          Array.from(track.children).every(
            segment => segment.getBoundingClientRect().right <= track.getBoundingClientRect().right + 1
          )
        )
      ),
    true
  );
  assert.equal(
    await page.locator('[data-tv-channel=weather] [aria-current=step]').getAttribute('aria-label'),
    '02 Hour by hour'
  );
  await page.keyboard.press('Shift');
  await page.getByRole('button', { name: '03 AI temperature outlook' }).click();
  await page.locator('#tv-content .tv-model-line').first().waitFor();
  assert.equal(await page.locator('#tv-content .tv-model-line').count(), 2);
  assert.match(await page.locator('#tv-content .tv-now-marker text').textContent(), /NOW/);
  const markerPosition = await page.locator('#tv-content .tv-now-marker').getAttribute('transform');
  await page.clock.fastForward(2000);
  assert.notEqual(await page.locator('#tv-content .tv-now-marker').getAttribute('transform'), markerPosition);
  await page.screenshot({ path: 'artifacts/board-models.png', animations: 'disabled' });
  await page.getByRole('button', { name: '04 The week ahead' }).click();
  await page.locator('#tv-content .tv-extended-day').first().waitFor();
  assert.equal(await page.locator('#tv-content .tv-extended-day').count(), 7);
  assert.equal(await page.locator('#tv-content .mc-day-wind:visible').count(), 7);
  assert.equal(await page.locator('#tv-content .mc-day-rain:visible').count(), 7);
  assert.match(await page.locator('#tv-content .mc-weather-box').innerText(), /Watch for[\s\S]*Windy/i);
  await page.screenshot({ path: 'artifacts/board-days.png', animations: 'disabled' });
  await page.getByRole('button', { name: '05 Alerts, coast & sky' }).click();
  await page.locator('#tv-content .mc-tide-high').first().waitFor();
  assert.match(
    await page.locator('#tv-content .mc-coast').innerText(),
    /No active alerts[\s\S]*High tide[\s\S]*Now[\s\S]*Air quality/i
  );
  assert.match(await page.locator('#tv-content .mc-coast').innerText(), /Daylight\s*9\s*h\s*20\s*m/i);
  await page.screenshot({ path: 'artifacts/board-coast.png', animations: 'disabled' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.getElementById('tv-ticker-window').tabIndex === 0);
  assert.equal(await tickerTrack.evaluate(el => el.getAnimations().length), 0);
  assert.equal(await tickerTrack.locator('[aria-hidden=true]').isVisible(), false);
  await page.getByRole('button', { name: '02 Hour by hour' }).click();
  assert.equal(
    await page.locator('#tv-content').evaluate(el => el.getAnimations({ subtree: true }).length),
    0
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const weatherA11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  assert.deepEqual(
    weatherA11y.violations.map(v => v.id),
    []
  );
  const hourStart = Number(await page.locator('#tv-content .tv-hour').first().getAttribute('data-hour'));
  await page.clock.setSystemTime((hourStart + 3599) * 1000);
  await page.getByRole('button', { name: '02 Hour by hour' }).click();
  // Drive every clock tick across the boundary; a skipped interval can run
  // before the new hour when a browser coalesces a fast-forward.
  await page.clock.runFor(2500);
  await page.locator(`#tv-content .tv-hour[aria-current=time][data-hour="${hourStart + 3600}"]`).waitFor();
  await page.locator('#tv-skip').press('Enter');
  await page.waitForFunction(
    expected => document.getElementById('tv-board').dataset.scene === expected,
    'power'
  );
  assert.match(await page.locator('#tv-content .tv-power-count').innerText(), /42 customers/);
  assert.equal(await page.locator('.tv-local-map').count(), 1);
  assert.equal(await page.locator('.tv-map-panel iframe').count(), 0);
  assert.equal(
    await page.locator('.tv-map-link').getAttribute('href'),
    'https://outagemap.rienergy.com/OMAP'
  );
  await page
    .waitForFunction(
      () => Array.from(document.querySelectorAll('.tv-local-map img')).every(img => img.complete),
      null,
      { timeout: 8000 }
    )
    .catch(() => {});
  assert.equal(
    await page
      .locator('.tv-map-attribution')
      .evaluate(
        el =>
          el.getBoundingClientRect().bottom <=
          document.getElementById('tv-radio-dock').getBoundingClientRect().top
      ),
    true
  );
  await page.screenshot({ path: 'artifacts/board-power.png', animations: 'disabled' });
  await page.locator('#tv-skip').press('Enter');
  await page.waitForFunction(
    expected => document.getElementById('tv-board').dataset.scene === expected,
    'network'
  );
  await page.getByRole('button', { name: 'Run again', exact: true }).waitFor();
  assert.match(await page.locator('#tv-content .tv-probe-metrics').innerText(), /5 \/ 5/);
  assert.ok(
    await page
      .locator('#tv-content .mc-diag')
      .evaluate(el =>
        Array.from(el.querySelectorAll('section')).every(
          panel => panel.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1
        )
      ),
    'Connection diagnostics stay inside their grid above the response check'
  );
  await page.screenshot({ path: 'artifacts/board-network.png', animations: 'disabled' });
  assert.equal(
    await page.locator('[data-tv-channel].selected .tv-channel-progress').getAttribute('data-duration'),
    '180000'
  );
  await page.clock.fastForward(46000);
  await page.locator('#tv-board[data-network-page="1"]').waitFor();
  await page.locator('#tv-content .tv-asn-card').first().waitFor();
  assert.equal(await page.locator('#tv-content .tv-asn-card').count(), 3);
  await page.screenshot({ path: 'artifacts/board-asns.png', animations: 'disabled' });
  await page.keyboard.press('Shift');
  await page.getByRole('button', { name: '03 Upstream watch' }).click();
  assert.match(
    await page.locator('#tv-content .tv-watch-events').innerText(),
    /observer-side neighbour of AS25710/
  );
  assert.match(
    await page.locator('#tv-content .tv-watch-route').innerText(),
    /This display · AS25710[\s\S]*Upstream in BGP: AS65002 · Example upstream \(204 of 312 collector paths\)/
  );
  assert.match(
    await page.locator('#tv-content .tv-watch-path.tv-asn-launch').textContent(),
    /AS402280[\s\S]*Launch pending[\s\S]*Upstreams to be determined/
  );
  await page.screenshot({ path: 'artifacts/board-upstream.png', animations: 'disabled' });
  assert.equal(
    await page.locator('#tv-content .tv-watch-events').evaluate(el => {
      for (const a of el.getAnimations({ subtree: true }))
        if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
      const box = el.getBoundingClientRect();
      return [...el.children].every(card => card.getBoundingClientRect().bottom <= box.bottom + 1);
    }),
    true,
    'Upstream reports overflow their panel'
  );
  await page.getByRole('button', { name: '04 North America' }).click();
  await page.locator('#tv-board[data-network-page="3"] #tv-content .tv-watch-events').waitFor();
  assert.match(await page.locator('#tv-content .tv-watch-events').innerText(), /Synthetic ISP/);
  assert.match(await page.locator('#tv-content .tv-watch-events').innerText(), /AS65002 · Example upstream/);
  const reportFirst = await page.locator('#tv-content .tv-watch-events').innerText();
  const reportPageCount = Math.ceil(13 / (await page.locator('#tv-content .tv-watch-event').count()));
  await page.clock.fastForward(16000);
  assert.notEqual(await page.locator('#tv-content .tv-watch-events').innerText(), reportFirst);
  assert.match(
    await page.locator('#tv-content .tv-report-paging').innerText(),
    new RegExp(`PAGE 2 OF ${reportPageCount}`)
  );
  await page.keyboard.press('Shift');
  for (let nextPage = 3; nextPage <= reportPageCount; nextPage++) {
    await page.getByRole('button', { name: 'Next report page', exact: true }).click();
    assert.match(
      await page.locator('#tv-content .tv-report-paging').innerText(),
      new RegExp(`PAGE ${nextPage} OF ${reportPageCount}`)
    );
  }
  await page.getByRole('button', { name: 'Next report page', exact: true }).click();
  assert.match(
    await page.locator('#tv-content .tv-report-paging').innerText(),
    new RegExp(`PAGE 1 OF ${reportPageCount}`)
  );
  await page.screenshot({ path: 'artifacts/board-north-america.png', animations: 'disabled' });
  await page.route('**/api/power?**', route =>
    route.fulfill({
      json: {
        available: true,
        active: false,
        count: 0,
        towns: [
          { name: 'Warren', count: 0 },
          { name: 'Bristol', count: 0 }
        ],
        locations: [],
        locationsAvailable: true
      }
    })
  );
  await page.keyboard.press('Shift');
  await page.locator('#tv-test-power').click();
  await page.waitForFunction(
    () => document.querySelector('.tv-power-count')?.textContent === '0 customers affected'
  );
  assert.match(await page.locator('#tv-content > .tv-heading .tv-subtitle').innerText(), /TEST VIEW/);
  await page.locator('#tv-skip').press('Enter');
  await page.waitForFunction(() => document.getElementById('tv-board').dataset.scene === 'network');
  await page.locator('#tv-exit').click();
  assert.equal(await page.locator('#tv-board').isHidden(), true);
  assert.equal(await page.locator('.content #station').isVisible(), true);
  assert.equal(await page.locator('audio').count(), 1);
  // Stored scripts/HTML from upstream must remain inert text.
  await page.route('**/api/status', route =>
    route.fulfill({
      json: {
        services: [
          {
            id: 'xss',
            name: '<img src=x onerror=alert(1)>',
            homepage: 'https://example.com',
            status: 'degraded',
            incidents: [],
            staleAfterMs: 720000,
            checkedAt: new Date().toISOString()
          }
        ],
        history: []
      }
    })
  );
  await page.reload();
  await page.waitForSelector('.service-card');
  assert.equal(await page.locator('.service-card img').count(), 0);
  await context.close();
  const isolated = await browserType.launch({
    timeout: 30000,
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: browserArgs
  });
  try {
    await verifyNetworkStates(isolated);
    if (browserType === chromium) {
      await verifyRequests(isolated);
      await verifyAudio(isolated);
    }
  } finally {
    await isolated.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    'Browser checks passed: desktop/mobile, filters, details, favorites, persistent location, IP reset, theme, board, radio catalog, latency, text-only upstream rendering.'
  );
} finally {
  clearTimeout(suiteDeadline);
  await browser.close();
  preview?.kill();
}
