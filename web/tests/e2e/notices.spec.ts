import { test, expect, advance, fakeClock, openBoard } from './fixtures';

const spoken = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.join(' | '));

test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1920, height: 1080 }));

test('Test alert cycles through every kind of alert without changing live status', async ({ page }) => {
  await openBoard(page);
  await page.getByRole('button', { name: 'Dismiss closings', exact: true }).click();
  const before = await page.locator('#tv-overview').textContent();
  for (const expected of ['Outage', 'Degraded', 'Maintenance', 'Operational', 'Unconfirmed']) {
    await page.getByRole('button', { name: 'Test alert', exact: true }).click();
    await expect(page.locator('.tv-notice')).toContainText('TEST ALERT');
    await expect(page.locator('.tv-notice-row span')).toHaveText(new RegExp(`→ ${expected}$`));
    await page.getByRole('button', { name: 'Dismiss service update', exact: true }).click();
    await expect(page.locator('.tv-notice')).toHaveCount(0);
  }
  await expect(page.locator('#tv-overview')).toHaveText(before!);
});

test('Sound alerts can be switched off and stay off', async ({ page }) => {
  await openBoard(page);
  await page.locator('#tv-audio').click();
  await expect(page.locator('#tv-audio')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#tv-audio')).toHaveText('Sound alerts off');
  await page.locator('#tv-exit').click();
  await page.locator('#board').click();
  await expect(page.locator('#tv-audio')).toHaveText('Sound alerts off');
  await page.locator('#tv-audio').click();
});

test('network alert: three minutes of a bad verdict sounds once, and recovery once', async ({ page }) => {
  const base = await (await page.request.get('/api/network-watch')).json();
  let down = true;
  await page.route('**/api/network-watch', route => {
    const report = structuredClone(base);
    // RIPE sees no routes from a live network: the verdict is "Problem with our networks".
    if (down) report.networks[0].announced = false;
    return route.fulfill({ json: { ...report, checkedAt: new Date().toISOString() } });
  });
  await fakeClock(page, { realLatency: true });
  await openBoard(page);
  await page.getByRole('button', { name: 'Dismiss closings', exact: true }).click();
  await advance(page, 2 * 60_000);
  await expect(page.locator('.tv-notice').filter({ hasText: 'NETWORK ALERT' })).toHaveCount(0);
  await advance(page, 61_000);
  const alert = page.locator('.tv-notice').filter({ hasText: 'NETWORK ALERT' });
  await expect(alert).toContainText('Problem with our networks');
  await expect
    .poll(() => spoken(page))
    .toMatch(/Network alert\. Problem with our networks\. .*For 3 minutes\./);
  // Still bad a few minutes later: no repeat.
  await page.getByRole('button', { name: 'Dismiss network alert', exact: true }).click();
  await advance(page, 60_000);
  expect((await spoken(page)).match(/Network alert/g)).toHaveLength(1);
  // The next report (every 5 minutes) is healthy again: one recovery announcement.
  down = false;
  for (let i = 0; i < 40 && !(await spoken(page)).includes('Network recovered'); i++)
    await advance(page, 10_000);
  await expect(page.locator('.tv-notice').filter({ hasText: 'Network recovered' })).toBeVisible();
  await expect.poll(() => spoken(page)).toMatch(/Network recovered after \d+ minutes\./);
  expect((await spoken(page)).match(/Network recovered/g)).toHaveLength(1);
});

test('a network launch is announced once', async ({ page }) => {
  const base = await (await page.request.get('/api/network-watch')).json();
  let launched = false;
  await page.route('**/api/network-watch', route => {
    const report = structuredClone(base);
    if (launched)
      for (const n of report.networks)
        if (n.launch) {
          n.launch.phase = 'live';
          n.announced = true;
        }
    return route.fulfill({ json: { ...report, checkedAt: new Date().toISOString() } });
  });
  await fakeClock(page);
  await openBoard(page);
  await page.getByRole('button', { name: 'Dismiss closings', exact: true }).click();
  launched = true;
  await advance(page, 5 * 60_000 + 1000);
  await expect(page.locator('.tv-notice').filter({ hasText: 'NETWORK LAUNCH' })).toContainText(
    'AS402280 is live'
  );
  await expect.poll(() => spoken(page)).toContain('Network launch. A S 402280 is now announced');
});
