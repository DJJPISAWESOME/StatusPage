import { test, expect, advance, fakeClock, openBoard, channel } from './fixtures';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await fakeClock(page);
});

test('every channel airs for three minutes, in order, with Power while outages are reported', async ({
  page
}) => {
  await openBoard(page);
  const board = page.locator('#tv-board');
  await expect(board).toHaveAttribute('data-scene', 'services');
  await expect(page.locator('.tv-channel-progress')).toHaveCount(5);
  for (const track of await page.locator('.tv-channel-progress').all())
    await expect(track).toHaveAttribute('data-duration', '180000');
  for (const next of ['weather', 'power', 'network', 'news', 'services']) {
    await advance(page, 180_000);
    await expect(board).toHaveAttribute('data-scene', next);
  }
});

test('weather pages turn every 36 seconds and hold on the last', async ({ page }) => {
  await openBoard(page);
  await channel(page, 'weather');
  await expect(page.locator('[data-tv-channel=weather] .tv-channel-segment')).toHaveCount(5);
  for (let i = 0; i < 5; i++) {
    await expect(page.locator('#tv-board')).toHaveAttribute('data-weather-page', String(i));
    await expect(page.locator('[data-tv-channel=weather] [aria-current=step]')).toHaveAttribute(
      'aria-label',
      /^0\d /
    );
    await advance(page, 36_000);
  }
  await expect(page.locator('#tv-board')).toHaveAttribute('data-scene', 'power');
});

test('network pages turn every 45 seconds; news every 90', async ({ page }) => {
  await openBoard(page);
  await channel(page, 'network');
  // Ticks come once a second, so read each page a moment after it is due.
  await advance(page, 1_000);
  const seen = new Set<string>();
  for (let i = 0; i < 4; i++) {
    seen.add((await page.locator('#tv-board').getAttribute('data-network-page'))!);
    await advance(page, 45_000);
  }
  expect(seen.size).toBe(4);
  await expect(page.locator('#tv-board')).toHaveAttribute('data-scene', 'news');
  await expect(page.locator('#tv-board')).toHaveAttribute('data-news-page', '0');
  await advance(page, 90_000);
  await expect(page.locator('#tv-board')).toHaveAttribute('data-news-page', '1');
});

test('selecting the channel on air keeps its timer; segments jump within a channel', async ({ page }) => {
  await openBoard(page);
  await page.getByRole('button', { name: 'Show weather channel', exact: true }).press('Enter');
  await expect(page.locator('#tv-board')).toHaveAttribute('data-scene', 'weather');
  await expect(page.getByRole('button', { name: 'Show weather channel', exact: true })).toBeFocused();
  await advance(page, 5_000);
  const remaining = await page.locator('#tv-next').textContent();
  await page.getByRole('button', { name: 'Show weather channel', exact: true }).press('Enter');
  await expect(page.locator('#tv-next')).toHaveText(remaining!);
  await page.getByRole('button', { name: '04 The week ahead', exact: true }).click();
  await expect(page.locator('#tv-board')).toHaveAttribute('data-weather-page', '3');
  await expect(page.locator('#tv-next')).toHaveText('Next channel in 1:12');
});

test('Next channel and Exit board; controls fade when idle and return on input', async ({ page }) => {
  await openBoard(page);
  await page.locator('#tv-skip').click();
  await expect(page.locator('#tv-board')).toHaveAttribute('data-scene', 'weather');
  await page.mouse.move(10, 10);
  await advance(page, 5_000);
  await expect(page.locator('#tv-board')).toHaveClass(/idle/);
  await page.keyboard.press('Shift');
  await expect(page.locator('#tv-board')).not.toHaveClass(/idle/);
  await page.locator('#tv-exit').click();
  await expect(page.locator('#tv-board')).toHaveCount(0);
  await expect(page.locator('#board')).toHaveAttribute('aria-pressed', 'false');
});

test('Power leaves the rotation when no outages are reported; Test power shows it anyway', async ({
  page
}) => {
  await page.route('**/api/power?**', route =>
    route.fulfill({
      json: {
        available: true,
        active: false,
        count: 0,
        towns: [{ name: 'Warren', count: 0 }],
        locations: [],
        locationsAvailable: true
      }
    })
  );
  await openBoard(page);
  await expect(page.locator('[data-tv-channel=power]')).toHaveCount(0);
  await page.locator('#tv-test-power').click();
  await expect(page.locator('#tv-board')).toHaveAttribute('data-scene', 'power');
  await expect(page.locator('.tv-power-count')).toHaveText('0 customers affected');
  await expect(page.locator('#tv-content')).toContainText('Test view');
  await expect(page.locator('#tv-content h1')).toHaveText('The power is on.');
  await page.locator('#tv-skip').click();
  await expect(page.locator('#tv-board')).toHaveAttribute('data-scene', 'network');
  await expect(page.locator('[data-tv-channel=power]')).toHaveCount(0);
});

test('reduced motion: pages change without animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openBoard(page);
  await channel(page, 'weather');
  await page.getByRole('button', { name: '02 Hour by hour', exact: true }).click();
  await advance(page, 100);
  expect(
    await page
      .locator('#tv-content')
      .evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length)
  ).toBe(0);
});
