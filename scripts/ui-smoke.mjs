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
  console.error('Browser suite exceeded 180 seconds');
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
  await page.locator('#services-more').click();
  assert.equal(await page.locator('.service-card').count(), fixtureStatus().services.length);
  await page.locator('#services-more').click();
  assert.match(await page.locator('#location-name').innerText(), /Providence/);
  assert.equal(await page.locator('#station option').count(), 5);
  assert.equal(await page.locator('#station').inputValue(), 'river');
  // Closings: the East Bay delay first, then the rest, above the news.
  await page.locator('#closings:not([hidden])').waitFor();
  assert.match(
    await page.locator('#closings').innerText(),
    /Closings & delays[\s\S]*Monday, Nov 30 at 6:09 AM[\s\S]*Delayed[\s\S]*Example Bristol Warren schools \(preview\) \(Bristol\): 2 Hour Delay[\s\S]*Closed/i
  );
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
  await page.locator('.service-open').click();
  assert.match(await page.locator('#service-dialog-title').innerText(), /OpenAI/);
  // Where it runs, with the public source. (Scoped to the US here, OpenAI is operational, so
  // there is no possible cause to show; the Board's ticker shows one below.)
  assert.match(await page.locator('#service-dialog-body').innerText(), /Runs on azure \(source: /);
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
  assert.equal(await page.locator('#news-desk .news-sections .news-column').count(), 3);
  // CISA KEV: only flaws in the district's software, at the top of Security.
  await page.locator('#news-desk .news-kev').waitFor();
  assert.match(
    await page.locator('#news-desk .news-kev').innerText(),
    /Exploited flaws in software you run[\s\S]*Google Chromium V8 · CVE-2026-90001 · fix by[\s\S]*Cisco Meraki MX/i
  );
  assert.doesNotMatch(await page.locator('#news-desk .news-kev').innerText(), /CVE-2026-90002/);
  // The AI model outlook on the dashboard forecast.
  assert.match(
    await page.locator('#ai-outlook').innerText(),
    /AI model outlook[\s\S]*AI models agree: [\d.–]+ in\. of snow/
  );
  assert.match(
    await page.locator('#news-desk .news-world').innerText(),
    /National[\s\S]*winter storm[\s\S]*Rhode Island[\s\S]*Warren harbor/i
  );
  assert.match(await page.locator('#news-desk .news-watch').innerText(), /Patch Tuesday/);
  assert.equal((await page.locator('#news-desk a[href^="https:"]').count()) > 0, true);
  assert.equal(await page.locator('#weather-more > div').count(), 6);
  assert.match(await page.locator('#weather-more').innerText(), /Air quality[\s\S]*Good/);
  assert.match(await page.locator('#sky-panel').innerText(), /SKY & AIR[\s\S]*Sunrise/i);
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
  await page.waitForFunction(() => /CLOSINGS/.test(document.getElementById('tv-ticker').textContent));
  assert.match(
    await page.locator('#tv-ticker').textContent(),
    /CLOSINGS\s*Example Bristol Warren schools \(preview\) · 2 Hour Delay\s*1 more closing or delay statewide/
  );
  await page.waitForFunction(
    expected => document.getElementById('tv-board').dataset.scene === expected,
    'services'
  );
  assert.equal(await page.locator('#tv-content .tv-tile').count(), fixtureStatus().services.length);
  assert.equal(await page.locator('#tv-content .tv-issue').count(), 1);
  await page.waitForFunction(() => /EXPLOITED FLAWS/.test(document.getElementById('tv-ticker').textContent));
  assert.match(
    await page.locator('#tv-ticker').textContent(),
    /OpenAI · Possible cause: Azure · Traffic anomaly[\s\S]*EXPLOITED FLAWS IN SOFTWARE YOU RUN\s*Google Chromium V8 · CVE-2026-90001[\s\S]*VENDOR & SECURITY/
  );
  assert.equal(await page.locator('#tv-content .mc-layer').count(), 4);
  assert.match(
    await page.locator('#tv-content .mc-focus').innerText(),
    /Cloudflare[\s\S]*Outage[\s\S]*Network & DNS layer[\s\S]*Open for/i
  );
  assert.equal(await page.locator('#tv-content .mc-layer-hot').count(), 3);
  assert.match(
    await page.locator('#tv-content .mc-layer[data-layer=apps] .mc-layer-count').innerText(),
    /8 of 8 operational/
  );
  assert.equal(await page.locator('#tv-content .mc-tally li').count(), 5);
  assert.equal(await page.locator('#tv-content .mc-tally-outage b').innerText(), '1');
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
  // A new East Bay closing is announced once when the Board starts.
  await page.locator('.tv-notice-closings').waitFor();
  assert.match(
    await page.locator('.tv-notice-closings').innerText(),
    /CLOSINGS & DELAYS[\s\S]*Delayed · Example Bristol Warren schools \(preview\)[\s\S]*2 Hour Delay/i
  );
  await page.locator('.tv-notice-closings .tv-notice-close').click();
  await page.waitForFunction(() => !document.querySelector('.tv-notice'));
  await page.clock.fastForward(5000);
  assert.equal(await page.locator('#tv-board').evaluate(el => el.classList.contains('tv-idle')), true);
  assert.equal(
    await page.locator('#tv-content .tv-paging').evaluate(el => getComputedStyle(el).display),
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
  const firstPage = await page.locator('#tv-content .tv-issue-service').allTextContents();
  await page.getByRole('button', { name: 'Next issue', exact: true }).click();
  assert.notDeepEqual(await page.locator('#tv-content .tv-issue-service').allTextContents(), firstPage);
  assert.equal(await page.locator('#tv-radio-dock #station').isVisible(), true);
  await page.locator('#station').selectOption({ index: 1 });
  assert.equal(await page.locator('#tv-radio-dock #radio-state').isVisible(), true);
  await page.locator('#tv-exit').click();
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.locator('#board').click();
  // This test moves the clock almost an hour ahead, which the watchdog would treat as dead data and reload the
  // page for. A reload that "just happened" keeps it quiet.
  await page.evaluate(() =>
    sessionStorage.setItem('signal:board-watchdog-reload', String(Date.now() + 24 * 3600 * 1000))
  );
  // The fixture has an outage, so the board starts in incident mode: it stays on Services and says why.
  await page.locator('#tv-incident:not([hidden])').waitFor();
  assert.match(await page.locator('#tv-incident').innerText(), /Incident mode · 1 outage/);
  assert.equal(await page.locator('#tv-board').getAttribute('data-incident'), 'outage');
  await page.locator('#tv-skip').press('Enter');
  assert.equal(await page.locator('#tv-board').getAttribute('data-scene'), 'services', 'rotation is paused');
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
      .evaluateAll(tracks => tracks.every(track => Number(track.dataset.duration) >= 15000)),
    true
  );
  await page.getByRole('button', { name: 'Show weather channel', exact: true }).press('Enter');
  assert.equal(await page.locator('#tv-board').getAttribute('data-scene'), 'weather');
  assert.equal(
    await page
      .getByRole('button', { name: 'Show weather channel', exact: true })
      .evaluate(el => el === document.activeElement),
    true
  );
  await page.clock.fastForward(5000);
  const remaining = await page.locator('#tv-next').textContent();
  await page.getByRole('button', { name: 'Show weather channel', exact: true }).press('Enter');
  assert.equal(await page.locator('#tv-next').textContent(), remaining);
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
    assert.ok((await page.locator('.tv-outgoing').count()) <= 1);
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
  // Rotation resumes only after a person snoozes incident mode.
  if (await page.locator('#tv-incident').isVisible())
    await page.locator('#tv-incident-resume').press('Enter');
  await page.locator('#tv-incident[hidden]').waitFor({ state: 'attached' });
  await page.locator('#tv-skip').press('Enter');
  await page.waitForFunction(
    expected => document.getElementById('tv-board').dataset.scene === expected,
    'outlook'
  );
  await page.locator('#tv-content .tv-outlook-row').first().waitFor();
  assert.ok(
    (await page.locator('#tv-content .tv-day').count()) >= 34 * 7,
    'a cell for every service and day'
  );
  assert.match(await page.locator('#tv-content .tv-outlook-lead').innerText(), /clean week/);
  if (await page.locator('#tv-incident').isVisible())
    await page.locator('#tv-incident-resume').press('Enter');
  await page.locator('#tv-skip').press('Enter');
  await page.waitForFunction(
    expected => document.getElementById('tv-board').dataset.scene === expected,
    'weather'
  );
  await page.locator('#tv-content .tv-current-metrics').waitFor();
  assert.match(await page.locator('#tv-content .tv-subtitle').innerText(), /Warren, RI/);
  assert.equal(
    boardWeatherRequests.some(params => params.get('lat') === '41.73' && params.get('lon') === '-71.28'),
    true
  );
  assert.equal(
    await page.locator('[data-tv-channel].selected .tv-channel-progress').getAttribute('data-duration'),
    '180000'
  );
  assert.equal(await page.locator('#tv-content .tv-current-metrics .tv-network-card').count(), 9);
  assert.equal(await page.locator('#tv-board').getAttribute('data-conditions'), 'partly-cloudy');
  await page.screenshot({ path: 'artifacts/board-weather.png', animations: 'disabled' });
  await page.getByRole('button', { name: '01 Local conditions', exact: true }).click();
  for (let weatherIndex = 0; weatherIndex < 5; weatherIndex++) {
    await page.clock.fastForward(35000);
    assert.equal(await page.locator('#tv-board').getAttribute('data-weather-page'), String(weatherIndex));
    assert.equal(await page.locator('#tv-board').getAttribute('data-scene'), 'weather');
    await page.clock.fastForward(1000);
  }
  assert.equal(await page.locator('#tv-board').getAttribute('data-scene'), 'power');
  await page.keyboard.press('Shift');
  for (const expectedChannel of ['network', 'news', 'services', 'outlook', 'weather']) {
    if (await page.locator('#tv-incident').isVisible())
      await page.locator('#tv-incident-resume').press('Enter');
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
      assert.equal(await page.locator('#tv-content .mc-section').count(), 3);
      assert.match(
        await page.locator('#tv-content .mc-kev').innerText(),
        /Exploited flaws in software you run[\s\S]*CVE-2026-90001/i
      );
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
  assert.equal(await page.locator('#tv-board').getAttribute('data-weather-page'), '1');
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
  await page.getByRole('button', { name: '03 AI model outlook' }).click();
  // Highs and lows per model, rain and snow bars, one agreement dot a day.
  assert.equal(await page.locator('#tv-content .tv-model-line').count(), 4);
  assert.equal((await page.locator('#tv-content .tv-outlook-snow').count()) >= 2, true);
  assert.equal((await page.locator('#tv-content circle.tv-agree').count()) >= 14, true);
  assert.match(
    await page.locator('#tv-content .mc-outlook').innerText(),
    /AI models agree: [\d.–]+ in\. of snow[\s\S]*AI models split on [\w ,]+ rain/
  );
  await page.screenshot({ path: 'artifacts/board-models.png', animations: 'disabled' });
  await page.getByRole('button', { name: '04 The week ahead' }).click();
  assert.equal(await page.locator('#tv-content .tv-extended-day').count(), 7);
  assert.match(await page.locator('#tv-content .mc-weather-box').innerText(), /Watch for[\s\S]*Windy/i);
  await page.screenshot({ path: 'artifacts/board-days.png', animations: 'disabled' });
  await page.getByRole('button', { name: '05 Alerts & sky' }).click();
  await page.locator('#tv-content .mc-alerts-sky').waitFor();
  assert.match(
    await page.locator('#tv-content .mc-alerts-sky').innerText(),
    /No active alerts[\s\S]*Air quality[\s\S]*Sunrise[\s\S]*Daylight/i
  );
  await page.screenshot({ path: 'artifacts/board-alerts-sky.png', animations: 'disabled' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: '02 Hour by hour' }).click();
  assert.equal(await page.locator('.tv-outgoing').count(), 0);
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
  await page.clock.fastForward(2000);
  assert.equal(
    await page.locator('#tv-content .tv-hour[aria-current=time]').getAttribute('data-hour'),
    String(hourStart + 3600)
  );
  if (await page.locator('#tv-incident').isVisible())
    await page.locator('#tv-incident-resume').press('Enter');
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
  if (await page.locator('#tv-incident').isVisible())
    await page.locator('#tv-incident-resume').press('Enter');
  await page.locator('#tv-skip').press('Enter');
  await page.waitForFunction(
    expected => document.getElementById('tv-board').dataset.scene === expected,
    'network'
  );
  await page.locator('#tv-content .net-verdict').waitFor();
  assert.equal(await page.locator('#tv-content .net-group').count(), 3);
  assert.match(
    await page.locator('#tv-content .net-columns').innerText(),
    /AS25710 · Example network AS25710[\s\S]*AS402280[\s\S]*launch pending/
  );
  await page.screenshot({ path: 'artifacts/board-network.png', animations: 'disabled' });
  assert.equal(
    await page.locator('[data-tv-channel].selected .tv-channel-progress').getAttribute('data-duration'),
    '180000'
  );
  await page.clock.fastForward(46000);
  assert.equal(await page.locator('#tv-board').getAttribute('data-network-page'), '1');
  await page.locator('#tv-content .net-hop').first().waitFor();
  assert.equal(await page.locator('#tv-content .net-hop').count(), 5);
  assert.match(
    await page.locator('#tv-content .net-hop[data-kind=upstream]').innerText(),
    /AS65002 · Example upstream\s+70%/
  );
  assert.match(
    await page.locator('#tv-content .net-hop[data-kind=network]').innerText(),
    /AS25710[\s\S]*198\.51\.100\.0\/22 · seen by 312 collector paths/
  );
  await page.screenshot({ path: 'artifacts/board-path.png', animations: 'disabled' });
  await page.keyboard.press('Shift');
  await page.getByRole('button', { name: '03 Routing timeline' }).click();
  assert.equal(await page.locator('#tv-content .net-lane').count(), 5);
  assert.match(
    await page.locator('#tv-content .net-lane-pending').innerText(),
    /AS402280[\s\S]*Not yet announced/
  );
  assert.match(await page.locator('#tv-content .tv-watch-events').innerText(), /Synthetic ISP/);
  assert.match(
    await page.locator('#tv-content .tv-watch-events').innerText(),
    /AS65002 · Example upstream[\s\S]*observer-side neighbour of AS25710/
  );
  assert.equal(
    await page.locator('#tv-content .tv-watch-events').evaluate(el => {
      for (const a of el.getAnimations({ subtree: true }))
        if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
      const box = el.getBoundingClientRect();
      return [...el.children].every(card => card.getBoundingClientRect().bottom <= box.bottom + 1);
    }),
    true,
    'Timeline reports overflow their panel'
  );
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
  await page.screenshot({ path: 'artifacts/board-timeline.png', animations: 'disabled' });
  await page.getByRole('button', { name: '04 Launch control' }).click();
  assert.equal(await page.locator('#tv-content .net-step').count(), 7);
  assert.match(await page.locator('#tv-content .net-steps').innerText(), /Routes announced[\s\S]*Waiting/);
  assert.match(
    await page.locator('#tv-content .net-steps').innerText(),
    /Route authorizations \(RPKI\)[\s\S]*204\.29\.171\.0\/24[\s\S]*2 ROAs[\s\S]*Routing registry \(IRR\)[\s\S]*OK/
  );
  assert.match(
    await page.locator('#tv-content .net-change').innerText(),
    /BWRSD registered with ARIN on 2026-03-11/
  );
  await page
    .locator('#tv-content')
    .evaluate(el =>
      Promise.all(el.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})))
    );
  assert.equal(
    await page.locator('#tv-content').evaluate(el => el.scrollHeight <= el.clientHeight + 1),
    true,
    'Launch control overflows'
  );
  await page.screenshot({ path: 'artifacts/board-launch.png', animations: 'disabled' });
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
  if (await page.locator('#tv-incident').isVisible())
    await page.locator('#tv-incident-resume').press('Enter');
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
  // A deploy changes /version.json: a visible page says so and reloads 30 seconds later,
  // and a Board comes back as a Board.
  {
    const updating = await context.newPage();
    let served = 'deploy-a';
    await updating.route('**/version.json*', route => route.fulfill({ json: { version: served } }));
    await updating.clock.install();
    await updating.goto('http://127.0.0.1:4173');
    await updating.waitForSelector('.service-card');
    await updating.locator('#board').click();
    await updating.waitForFunction(() => document.body.classList.contains('board-mode'));
    served = 'deploy-b';
    const reloaded = updating.waitForEvent('load', { timeout: 60000 });
    // The regular check runs every five minutes. A visible page announces the update and waits
    // 30 seconds; a hidden one (some headless browsers report hidden) reloads at once.
    await updating.clock.fastForward(5 * 60000 + 1000);
    if (!(await updating.evaluate(() => document.hidden))) {
      await updating.waitForFunction(() =>
        /new version of Signal/.test(document.getElementById('update-notice').textContent)
      );
      await updating.clock.fastForward(31000);
    }
    await reloaded;
    await updating.waitForFunction(() => document.body.classList.contains('board-mode'));
    assert.equal(await updating.locator('#tv-board').isVisible(), true, 'the Board resumes after an update');
    await updating.close();
  }
  // While the radio plays, an update swaps the page in place instead of reloading it:
  // the same <audio> element keeps playing and the new version takes it over.
  {
    const swapping = await context.newPage();
    let served = 'deploy-a';
    await swapping.route('**/version.json*', route => route.fulfill({ json: { version: served } }));
    // Two minutes of quiet 8 kHz audio stands in for the station's stream.
    const rate = 8000,
      samples = rate * 120,
      wav = Buffer.alloc(44 + samples * 2);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + samples * 2, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(200 * Math.sin(i / 9)), 44 + i * 2);
    await swapping.route('https://stream.aiir.com/**', route =>
      route.fulfill({ status: 200, contentType: 'audio/wav', body: wav })
    );
    await swapping.clock.install();
    await swapping.goto('http://127.0.0.1:4173');
    await swapping.waitForSelector('.service-card');
    await swapping.locator('#station').selectOption('river');
    await swapping.locator('#radio-play').click();
    await swapping.waitForFunction(() => !document.getElementById('audio').paused);
    await swapping.locator('#board').click();
    await swapping.waitForFunction(() => document.body.classList.contains('board-mode'));
    await swapping.evaluate(() => {
      window.signalNotReloaded = true;
      document.getElementById('audio').dataset.original = 'yes';
    });
    served = 'deploy-b';
    let reloads = 0,
      swapped = false;
    swapping.on('load', () => reloads++);
    swapping.on('request', r => {
      if (r.method() === 'GET' && r.url().endsWith('/v/deploy-b/app.js')) swapped = true;
    });
    // The regular check runs every five minutes. A visible page then waits 30 seconds, and longer
    // while a sounder plays; a hidden one (some headless browsers report hidden) updates at once.
    await swapping.clock.fastForward(5 * 60000 + 1000);
    for (let i = 0; i < 40 && !swapped; i++) {
      await swapping.clock.fastForward(10000);
      await swapping.waitForTimeout(250);
    }
    if (!swapped)
      assert.fail(
        `No hot swap happened: ${JSON.stringify(
          await swapping.evaluate(() => {
            const audio = document.getElementById('audio');
            return {
              reloaded: window.signalNotReloaded !== true,
              hidden: document.hidden,
              notice: document.getElementById('update-notice').textContent,
              radio: document.getElementById('radio-state').textContent,
              control: document.getElementById('radio-play').getAttribute('aria-label'),
              paused: audio.paused,
              readyState: audio.readyState,
              error: audio.error?.code ?? null
            };
          })
        )}`
      );
    // The new version's modules came from /v/deploy-b/; its page renders fully.
    await swapping.waitForFunction(() => document.querySelector('.service-card'));
    await swapping.waitForFunction(() => document.body.classList.contains('board-mode'));
    const after = await swapping.evaluate(() => ({
      notReloaded: window.signalNotReloaded === true,
      sameAudio: document.getElementById('audio').dataset.original === 'yes',
      audios: document.querySelectorAll('audio').length,
      // The radio is still on in the same element. (The stand-in stream is a finished file, so with
      // this much simulated time the radio may have moved on to a backup source.)
      control: document.getElementById('radio-play').getAttribute('aria-label'),
      notice: document.getElementById('update-notice').hidden
    }));
    assert.deepEqual(after, {
      notReloaded: true,
      sameAudio: true,
      audios: 1,
      control: 'Stop radio',
      notice: true
    });
    assert.equal(reloads, 0, 'the page must not reload while the radio plays');
    assert.equal(
      await swapping.locator('#tv-board').isVisible(),
      true,
      'the Board stays on after a hot swap'
    );
    // The new version works: stopping the radio from the new controls stops the same element.
    await swapping.keyboard.press('Shift');
    await swapping.locator('#radio-play').click();
    await swapping.waitForFunction(() => document.getElementById('audio').paused);
    await swapping.close();
  }
  await context.close();
  const isolated = await browserType.launch({
    timeout: 30000,
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: browserArgs
  });
  try {
    await verifyNetworkStates(isolated);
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
