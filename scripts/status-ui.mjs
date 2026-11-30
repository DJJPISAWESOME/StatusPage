// Focused HTTP/WebSocket race regression. Uses only a fresh, isolated test browser.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { fixtureStatus } from '../test/fixtures.mjs';
import { observeMotion } from './observe-motion.mjs';

// Sample the browser's rendered geometry and paint after layout, at consistent points in the real effect.
function boardMotionFrames(locator, id) {
  return locator.evaluate((element, id) => {
    const { animation } = window.motionStarts.findLast(
      start => start.element === element && start.animation.id === id
    );
    const { delay, duration } = animation.effect.getTiming();
    const boardContent = document.getElementById('tv-content');
    animation.pause();
    const frames = [0, 120, duration].map(elapsed => {
      animation.currentTime = delay + elapsed;
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      return {
        left: bounds.left,
        trailingEdgeVisible: element.contains(
          document.elementFromPoint(bounds.left + bounds.width * 0.85, bounds.top + bounds.height / 2)
        ),
        shadow: style.boxShadow,
        horizontalOverflow: boardContent.scrollWidth - boardContent.clientWidth,
        height: boardContent.scrollHeight
      };
    });
    animation.finish();
    return frames;
  }, id);
}

async function verifyBoardReveal(page) {
  const [opening, moving, settled] = await boardMotionFrames(page.locator('.tv-verdict'), 'page-enter');
  assert.ok(settled.left - opening.left >= 8, 'The incoming panel visibly slides into place');
  assert.ok(
    moving.left > opening.left && moving.left < settled.left - 1,
    'The reveal is still visible at 120ms'
  );
  assert.ok(
    !opening.trailingEdgeVisible && settled.trailingEdgeVisible,
    'The reveal exposes the trailing part of the panel'
  );
  for (const frame of [opening, moving, settled]) {
    assert.ok(frame.horizontalOverflow <= 1 && frame.height <= settled.height + 1, 'Motion fits the Board');
  }
}

const port = '4174';
const preview = spawn(process.execPath, ['scripts/preview.mjs'], { env: { ...process.env, PORT: port } });
let browser;
const deadline = setTimeout(() => {
  preview.kill();
  process.exit(1);
}, 30000);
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
  const starts = await observeMotion(page);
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
  const [highlight, holding, restored] = await boardMotionFrames(page.locator(chip), 'data-change');
  assert.match(highlight.shadow, /inset/, 'The changed reading has a painted inset accent');
  assert.equal(highlight.shadow, holding.shadow, 'The accent holds at full strength before fading');
  assert.notEqual(holding.shadow, restored.shadow, 'The accent remains visible long enough to read');
  changed.updatedAt = new Date(base + 120000).toISOString();
  socket.send(JSON.stringify(changed));
  await page.waitForFunction(
    () => document.getElementById('last-updated').textContent === 'Checked Just now'
  );
  assert.equal(await starts('data-change', '.tv-tile'), 1, 'A later identical status does not replay');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Show weather channel', exact: true }).click();
  await page.locator('.mc-local-now').waitFor();
  assert.equal(
    await starts('page-enter', '.mc-local-now'),
    0,
    'Reduced motion applies on the next Board view'
  );
  assert.equal(
    await page.locator('.mc-local-now').evaluate(el => getComputedStyle(el).clipPath),
    'none',
    'Reduced motion shows the full conditions panel immediately'
  );
  await page.locator('#tv-exit').click();
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#board').click();
  assert.equal(await page.evaluate(() => innerWidth), 390);
  await verifyBoardReveal(page);
  const direct = await browser.newPage({ viewport: { width: 390, height: 844 } });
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
  assert.match(
    await direct.locator('.tv-channel-blade').evaluate(el => getComputedStyle(el).clipPath),
    /^polygon/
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
  await direct.locator('#tv-exit').click();
  await direct.locator('#board').waitFor();
  assert.equal(direct.url(), `http://127.0.0.1:${port}/?source=preview#services`);
  await direct.close();
  assert.deepEqual(errors, []);
  console.log(
    'Status browser regression passed: delayed HTTP and older live snapshots rejected; new outage and unknown accepted in dashboard and Board.'
  );
} finally {
  clearTimeout(deadline);
  await browser?.close();
  preview.kill();
}
