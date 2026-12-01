import { test, expect, advance, fakeClock, openDashboard, channel } from './fixtures';
import type { Page } from '@playwright/test';

// A deploy is simulated by changing /version.json. For the hot swap, the new index.html points at
// a new entry address (as a real deploy's hashed file names would), so the new code is loaded
// and evaluated afresh.
async function deploy(page: Page) {
  const state = { version: 'deploy-a', swapped: false };
  await page.route('**/version.json*', route => route.fulfill({ json: { version: state.version } }));
  await page.route(
    url => url.pathname === '/',
    async route => {
      const response = await route.fetch();
      let html = await response.text();
      if (state.version !== 'deploy-a')
        html = html.replace(/(<script type="module"[^>]*src="[^"?]+)"/, '$1?deploy=b"');
      await route.fulfill({ response, body: html });
    }
  );
  page.on('request', r => {
    if (/\/assets\/index-[\w-]+\.js\?deploy=b$/.test(r.url())) state.swapped = true;
  });
  return state;
}

test('with the radio on, an update swaps the app in place and the music keeps playing', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const state = await deploy(page);
  await fakeClock(page);
  await openDashboard(page);
  await page.locator('#radio-play').click();
  await expect
    .poll(() => page.evaluate(() => !(document.getElementById('audio') as HTMLAudioElement).paused))
    .toBe(true);
  // Some headless machines have no audio output, so the browser cannot play the stand-in stream
  // for long (Firefox reports a media sink error). The swap needs a radio that stays on.
  await page.waitForTimeout(1500);
  const sinkless = await page.evaluate(() => !!(document.getElementById('audio') as HTMLAudioElement).error);
  test.skip(sinkless, 'This browser has no audio output on this machine');
  await page.locator('#board').click();
  await expect(page.locator('#tv-board')).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { notReloaded: boolean }).notReloaded = true;
    document.getElementById('audio')!.dataset.original = 'yes';
  });
  let loads = 0;
  page.on('load', () => loads++);
  state.version = 'deploy-b';
  // The check runs every five minutes; a visible page then waits 30 seconds (a hidden one updates at once).
  await advance(page, 5 * 60_000 + 1000);
  for (let i = 0; i < 20 && !state.swapped; i++) await advance(page, 5_000);
  expect(state.swapped).toBe(true);
  // The new entry is requested (preloaded) before the old copy retires; the new copy is the one
  // without the update notice.
  await page.waitForFunction(
    () => !!document.querySelector('#radio-play') && !document.querySelector('#tv-notifications .update')
  );
  await expect(page.locator('#tv-board')).toBeVisible();
  const after = await page.evaluate(() => ({
    notReloaded: (window as unknown as { notReloaded?: boolean }).notReloaded === true,
    sameAudio: document.getElementById('audio')!.dataset.original === 'yes',
    audios: document.querySelectorAll('audio').length,
    playing: !(document.getElementById('audio') as HTMLAudioElement).paused,
    control: document.getElementById('radio-play')!.getAttribute('aria-label'),
    apps: document.querySelectorAll('#app > *').length > 0
  }));
  expect(after).toEqual({
    notReloaded: true,
    sameAudio: true,
    audios: 1,
    playing: true,
    control: 'Stop radio',
    apps: true
  });
  expect(loads).toBe(0);
  // The new copy knows it arrived by hot swap and which version it runs.
  await channel(page, 'network');
  await expect(page.locator('#tv-content .version')).toHaveAttribute('data-how', 'hot swap');
  await expect(page.locator('#tv-content .version')).toContainText(/Signal deploy-b[\s\S]*by hot swap/);
  // The new controls drive the same element.
  await page.keyboard.press('Shift');
  await page.locator('#radio-play').click();
  await expect
    .poll(() => page.evaluate(() => (document.getElementById('audio') as HTMLAudioElement).paused))
    .toBe(true);
});

test('with the radio off, an update reloads the page and a Board comes back as a Board', async ({ page }) => {
  const state = await deploy(page);
  await fakeClock(page);
  await openDashboard(page);
  await page.locator('#board').click();
  await expect(page.locator('#tv-board')).toBeVisible();
  state.version = 'deploy-b';
  const reloaded = page.waitForEvent('load', { timeout: 30_000 });
  await advance(page, 5 * 60_000 + 1000);
  // A visible page says so on the Board, then reloads 30 seconds later (a hidden one at once).
  if (!(await page.evaluate(() => document.hidden))) {
    await expect(page.locator('#tv-notifications .update')).toContainText('A new version of Signal is ready');
    await advance(page, 31_000).catch(() => {});
  }
  await reloaded;
  await expect(page.locator('#tv-board')).toBeVisible();
});
