// Exercise live snapshot races, real animation frames and Board navigation in an isolated browser.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { fixtureStatus, fixtureWeather } from '../test/fixtures.mjs';
import { WARREN } from '../public/board-weather.js';
import { observeMotion } from './observe-motion.mjs';

async function boardFrames(locator, id) {
  const frames = await locator.evaluate(
    (el, id) =>
      window.motionStarts.findLast(start => start.element === el && start.animation.id === id)?.frames,
    id
  );
  assert.ok(frames?.length > 2, 'The effect played across actual screen frames');
  return frames;
}

async function verifyBoardReveal(page) {
  const frames = await boardFrames(page.locator('.tv-verdict'), 'page-enter');
  assert.ok(
    frames.every(frame => frame.readable && frame.opacity >= 0.65),
    'The verdict stays readable throughout its entrance'
  );
  assert.ok(
    frames.every(frame => frame.overflow <= 1 && frame.scrollHeight <= frames.at(-1).scrollHeight + 1),
    'The entrance adds no scrollable overflow'
  );
}

async function verifyScrollingCards(page, pushUnchanged) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#services-more').click();
  const card = page.locator('.service-card').last();
  assert.ok(
    await card.evaluate(el => el.getBoundingClientRect().top >= innerHeight),
    'The last service starts offscreen'
  );
  const identity = await card.elementHandle();
  assert.equal(await identity.evaluate(el => window.motionStarts.some(s => s.element === el)), false);
  await card.scrollIntoViewIfNeeded();
  await page.waitForFunction(
    el => window.motionStarts.some(s => s.element === el && s.animation.id === 'page-enter'),
    identity
  );
  await card.locator('.service-open').focus();
  pushUnchanged();
  await page.waitForFunction(() =>
    document.getElementById('activity').textContent.includes('Outage → Maintenance')
  );
  assert.ok(
    await identity.evaluate(el => el.isConnected && el.contains(document.activeElement)),
    'An unchanged poll preserves the focused service card'
  );
  assert.equal(
    await identity.evaluate(
      el => window.motionStarts.filter(s => s.element === el && s.animation.id === 'page-enter').length
    ),
    1
  );
  await page.setViewportSize({ width: 1440, height: 1100 });
}

async function verifySlide(page, backwards = false) {
  const frames = await boardFrames(page.locator('.tv-report-track'), 'board-report-slide');
  const middle = frames.filter(f => Math.abs(f.live) > f.width * 0.05 && Math.abs(f.live) < f.width * 0.95);
  assert.ok(middle.length >= 2, 'Both reports travel across the field on multiple rendered frames');
  for (const f of middle) {
    assert.ok(f.twoReports && (backwards ? f.old > 0 && f.live < 0 : f.old < 0 && f.live > 0));
    assert.ok(Math.abs(Math.abs(f.old - f.live) - f.width) < 1, 'The reports share an edge');
    assert.equal(f.footer, frames[0].footer);
    assert.equal(f.header, frames[0].header);
  }
}
async function verifyForecastOrder(card, count) {
  const result = await card.evaluate(
    el => window.motionStarts.findLast(s => s.element === el && s.animation.id === 'page-enter')?.sequence
  );
  assert.deepEqual(
    result?.order,
    Array.from({ length: count }, (_, index) => index)
  );
  assert.equal(result.simultaneous, 1, 'Only one face turns at a time');
  assert.ok(result.settled, 'Every face finishes flat and fully visible');
}
async function verifyHourlyTurn(page, hourlyData) {
  await page.getByRole('button', { name: 'Show weather channel', exact: true }).press('Enter');
  await page.locator('#tv-content .mc-local-now').waitFor();
  await verifySlide(page);
  const hourly = page.getByRole('button', { name: '02 Hour by hour', exact: true });
  await hourly.press('Enter');
  const card = page.locator('#tv-content .tv-hour').first();
  await card.waitFor();
  // A slow first tile must hold the rest of the strip, even after their
  // nominal cue times have elapsed.
  await card.evaluate(el =>
    el
      .getAnimations()
      .find(a => a.id === 'page-enter')
      .updatePlaybackRate(0.5)
  );
  await verifySlide(page);
  await verifyForecastOrder(card, 6);
  const frames = await boardFrames(card, 'page-enter');
  const stamp = Number(await card.getAttribute('data-hour'));
  const index = hourlyData.time.indexOf(stamp);
  assert.ok(index >= 0);
  const expected = Math.round(hourlyData.temperature_2m[index]) + '°';
  const turns = new Set(frames.map(frame => frame.tilt).filter(tilt => tilt > 0.01));
  assert.ok(
    turns.size > 1 && frames.at(-1).tilt < 0.001,
    'The weather card visibly turns, then rests face up'
  );
  assert.ok(
    frames.every(frame => frame.text === expected) && frames.at(-1).readable && frames.at(-1).opacity === 1,
    'The real forecast lands fully readable and retains its temperature throughout the turn'
  );
  assert.equal(await hourly.evaluate(el => el === document.activeElement), true);
  return { card: await card.elementHandle(), index };
}

async function verifyReportData(page) {
  // Exercise each real report button. The forecast faces carry all their data
  // in a single turn; other reports introduce their individual readings too.
  const rundown = [
    ['services/0', 'Show services channel', '.mc-layer', '.mc-chip-svc'],
    ['weather/0', 'Show weather channel', '.mc-local-now', '.mc-local-temp'],
    ['weather/1', '02 Hour by hour', '.tv-hour'],
    ['weather/2', '03 AI temperature outlook', '.tv-model-chart', '.tv-model-line'],
    ['weather/3', '04 The week ahead', '.mc-day'],
    ['weather/4', '05 Alerts, coast & sky', '.mc-coast > section', '.mc-tide'],
    ['power/0', 'Test power', '.tv-map-panel', '.tv-power-count'],
    ['network/0', 'Show network channel', '.mc-facts-box', '.mc-fact b'],
    ['network/1', '02 Your ASNs', '.tv-asn-card', '.tv-asn-status'],
    ['network/2', '03 Upstream watch', '.tv-watch-path', '.tv-watch-path > strong'],
    ['network/3', '04 North America', '.tv-watch-event'],
    ['news/0', 'Show news channel', '.mc-lead', '.mc-lead h2'],
    ['news/1', '02 National & Rhode Island', '.mc-world-national', '.mc-story strong']
  ];
  for (const [report, name, panel, reading] of rundown) {
    await page.getByRole('button', { name, exact: true }).press('Enter');
    await page.waitForFunction(
      ([report, panel, reading]) => {
        const started = (id, selector) =>
          window.motionStarts.some(
            cue => cue.report === report && cue.animation.id === id && cue.element.matches(selector)
          );
        return (
          document.getElementById('tv-content').dataset.report === report &&
          started('page-enter', panel) &&
          (!reading || started('reading-enter', reading))
        );
      },
      [report, panel, reading]
    );
    if (panel === '.tv-hour' || panel === '.mc-day') {
      await verifyForecastOrder(page.locator('#tv-content ' + panel).first(), panel === '.tv-hour' ? 6 : 7);
    }
  }
  await page.locator('.tv-report-track > [inert]').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: '01 Tech front page', exact: true }).press('Enter');
  await verifySlide(page, true);
}

const port = process.env.SIGNAL_STATUS_PORT || '4174';
const preview = spawn(process.execPath, ['scripts/preview.mjs'], { env: { ...process.env, PORT: port } });
let browser;
const deadline = setTimeout(() => {
  preview.kill();
  process.exit(1);
}, 60000);
try {
  await new Promise((resolve, reject) => {
    preview.stdout.once('data', resolve);
    preview.once('error', reject);
    preview.once('exit', code => reject(new Error(`Preview exited: ${code}`)));
  });
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--mute-audio']
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  const starts = await observeMotion(page, [
    { id: 'page-enter', target: '.tv-verdict', reading: '.tv-title' },
    { id: 'page-enter', target: '.tv-forecast-slot:first-child > .tv-hour', reading: '.tv-hour-temp' },
    { id: 'data-change', target: '.tv-tile[data-service-id=openai]', reading: '.tv-tile-name' }
  ]);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const base = Date.now() - 120000;
  const snapshot = (offset, status) => {
    const data = fixtureStatus();
    data.updatedAt = new Date(base + offset).toISOString();
    data.services = data.services.map(s => ({
      ...s,
      status,
      checkedAt: data.updatedAt,
      incidents: [],
      error: undefined,
      note: undefined
    }));
    return data;
  };
  let release, requestStarted;
  const connected = Promise.withResolvers();
  const started = new Promise(resolve => {
    requestStarted = resolve;
  });
  const pending = new Promise(resolve => {
    release = resolve;
  });
  const weather = fixtureWeather();
  await page.route('**/api/location', route => route.fulfill({ json: WARREN }));
  await page.route('**/api/weather?**', route => route.fulfill({ json: weather }));
  await page.route('**/api/status', async route => {
    requestStarted();
    await pending;
    await route.fulfill({ json: snapshot(-300000, 'unknown') });
  });
  await page.routeWebSocket('**/api/live', ws => connected.resolve(ws));
  await page.goto(`http://127.0.0.1:${port}`);
  await started;
  const socket = await connected.promise;
  await page.waitForFunction(() => window.motionStarts.some(start => start.element.matches('.health-panel')));
  socket.send(JSON.stringify(snapshot(0, 'operational')));
  await page.waitForFunction(() => document.getElementById('healthy-count').textContent === '32');
  release();
  await page.waitForResponse(response => new URL(response.url()).pathname === '/api/status');
  await page.waitForTimeout(100);
  assert.equal(
    await page.locator('#healthy-count').textContent(),
    '32',
    'Delayed HTTP unknown must not overwrite live health'
  );
  assert.ok(await starts('page-enter', '.health-panel'), 'The dashboard overview has an entrance');
  assert.equal(await starts('data-change', '#issue-count'), 0, 'The first reading establishes a baseline');
  socket.send(JSON.stringify(snapshot(1000, 'outage')));
  await page.waitForFunction(() => document.getElementById('issue-count').textContent === '32');
  assert.equal(await starts('data-change', '#issue-count'), 1, 'A live outage highlights the new count');
  socket.send(JSON.stringify(snapshot(0, 'operational')));
  await page.waitForTimeout(100);
  assert.equal(
    await page.locator('#issue-count').textContent(),
    '32',
    'Older recovery must not hide a newer outage'
  );
  socket.send(JSON.stringify(snapshot(2000, 'unknown')));
  await page.waitForFunction(() => document.getElementById('unknown-count').textContent === '32');
  await verifyScrollingCards(page, () => {
    const unchanged = snapshot(2100, 'unknown');
    unchanged.history[0] = { ...unchanged.history[0], from: 'outage', to: 'maintenance' };
    socket.send(JSON.stringify(unchanged));
  });
  await page.locator('#board').click();
  assert.match(await page.locator('#tv-content .tv-verdict .tv-title').textContent(), /can’t be confirmed/);
  assert.equal(await page.locator('#tv-content .tv-tile.tv-unknown').count(), 32);
  assert.equal(
    await page.locator('#tv-content [data-layer="apps"] .mc-layer-health').innerText(),
    '8 unconfirmed'
  );
  assert.match(await page.locator('#tv-overview').textContent(), /32 unconfirmed/);
  await mkdir('artifacts', { recursive: true });
  await page.screenshot({ path: 'artifacts/status-race.png' });
  assert.ok(await starts('page-enter', '.tv-verdict'), 'Opening the Board introduces its Services view');
  await verifyBoardReveal(page);
  const chip = '.tv-tile[data-service-id="openai"]';
  const changed = snapshot(3000, 'unknown');
  changed.services.find(service => service.id === 'openai').status = 'operational';
  socket.send(JSON.stringify(changed));
  await page.waitForSelector(chip + '.tv-operational');
  assert.equal(await starts('data-change', chip), 1, 'A changed service highlights its own Board tile');
  assert.equal(await starts('data-change', '.tv-tile'), 1, 'Other service tiles stay still');
  const chipFrames = await boardFrames(page.locator(chip), 'data-change');
  assert.ok(
    chipFrames.some(frame => frame.paint !== chipFrames.at(-1).paint),
    'The changed service is visibly emphasized'
  );
  assert.ok(
    chipFrames.every(frame => frame.text === 'OpenAI' && frame.readable),
    'The service stays readable during the update'
  );
  changed.updatedAt = new Date(base + 120000).toISOString();
  socket.send(JSON.stringify(changed));
  await page.waitForFunction(
    () => document.getElementById('last-updated').textContent === 'Checked Just now'
  );
  assert.equal(await starts('data-change', '.tv-tile'), 1, 'A later identical status does not replay');
  const { card: currentHour, index } = await verifyHourlyTurn(page, weather.conditions.hourly);
  const turns = await starts('page-enter', '.tv-hour');
  weather.conditions.hourly.temperature_2m[index] = 83;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('.tv-hour-temp').filter({ hasText: /^83°$/ }).first().waitFor();
  assert.ok(
    await currentHour.evaluate(el => el.isConnected),
    'Fresh temperature updates the existing hourly card'
  );
  const same = { ...changed, updatedAt: new Date(base + 150000).toISOString(), history: [] };
  socket.send(JSON.stringify(same));
  await page
    .getByText('No changes recorded yet. New status changes will appear here.')
    .waitFor({ state: 'attached' });
  assert.equal(
    await starts('page-enter', '.tv-hour'),
    turns,
    'Reading and feed updates never replay the forecast turn'
  );

  await page.getByRole('button', { name: 'Show network channel', exact: true }).press('Enter');
  await page.waitForFunction(() =>
    document
      .querySelector('.tv-report-track')
      .getAnimations()
      .some(effect => effect.id === 'board-report-slide' && effect.playState === 'running')
  );
  for (const channel of ['news', 'weather']) {
    await page.getByRole('button', { name: `Show ${channel} channel`, exact: true }).press('Enter');
  }
  const week = page.getByRole('button', { name: '04 The week ahead', exact: true });
  await week.press('Enter');
  await page.locator('#tv-content .mc-day').first().waitFor();
  await verifyForecastOrder(page.locator('#tv-content .mc-day').first(), 7);
  assert.ok(
    await page.evaluate(() =>
      window.motionStarts.every(
        ({ element, animation }) =>
          element.isConnected ||
          animation.id !== 'page-enter' ||
          !['pending', 'running'].includes(animation.playState)
      )
    ),
    'Rapid channel changes release the previous reports'
  );
  // Interrupt a running page change with a queued destination.
  await page.getByRole('button', { name: '02 Hour by hour', exact: true }).press('Enter');
  await page.locator('.tv-report-track > [inert]').waitFor({ state: 'attached' });
  await week.press('Enter');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(
    () =>
      !document
        .querySelector('#tv-content')
        .getAnimations({ subtree: true })
        .some(animation => animation.id === 'page-enter')
  );
  assert.equal(await week.evaluate(el => el === document.activeElement), true);
  assert.ok(
    !(await page.locator('.tv-report-track > [inert]').count()),
    'Reduced motion releases the current transition'
  );
  assert.equal(await page.locator('.mc-day-high strong').first().textContent(), '71°');
  assert.equal(
    await page
      .locator('.mc-day')
      .first()
      .evaluate(el => getComputedStyle(el).transform),
    'none'
  );
  const local = page.getByRole('button', { name: '01 Local conditions', exact: true });
  const before = await starts('page-enter', '.mc-local-now');
  await local.press('Enter');
  await page.locator('.mc-local-now').waitFor();
  assert.equal(
    await starts('page-enter', '.mc-local-now'),
    before,
    'Reduced motion applies to subsequent navigation'
  );
  await page.locator('#tv-exit').click();
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#board').click();
  assert.equal(await page.evaluate(() => innerWidth), 390);
  await verifyBoardReveal(page);
  const direct = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await observeMotion(direct);
  const sheetReady = Promise.withResolvers();
  await direct.route('**/mission-control.css', async route => {
    await sheetReady.promise;
    await route.continue();
  });
  await direct.goto(`http://127.0.0.1:${port}/?source=preview&view=board#services`, {
    waitUntil: 'domcontentloaded'
  });
  await direct.locator('.service-card').first().waitFor({ state: 'attached' });
  assert.ok(await direct.locator('#tv-board').isHidden(), 'The dashboard works while Board styles load');
  sheetReady.resolve();
  await direct.locator('#tv-board').waitFor();
  await direct.getByRole('button', { name: 'Show weather channel', exact: true }).click();
  const localTab = direct.getByRole('button', { name: '01 Local conditions', exact: true });
  assert.ok(
    await localTab.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }),
    'The moving reports leave channel controls reachable'
  );
  assert.equal(
    await direct.locator('.tv-tune-rail').evaluate(el => getComputedStyle(el).pointerEvents),
    'none'
  );
  assert.deepEqual(
    await direct.evaluate(() => ({
      fullscreen: !!document.fullscreenElement,
      playingRadio: !document.getElementById('audio').paused,
      alerts: document.getElementById('tv-audio').getAttribute('aria-pressed'),
      savedAlerts: localStorage.getItem('signal:board-audio')
    })),
    { fullscreen: false, playingRadio: false, alerts: 'false', savedAlerts: null }
  );
  await verifyReportData(direct);
  await direct.locator('#tv-exit').click();
  await direct.locator('#board').waitFor();
  assert.equal(direct.url(), `http://127.0.0.1:${port}/?source=preview#services`);
  await direct.close();
  assert.deepEqual(errors, []);
  console.log('Status and motion browser checks passed on dashboard and Board.');
} finally {
  clearTimeout(deadline);
  await browser?.close();
  preview.kill();
}
