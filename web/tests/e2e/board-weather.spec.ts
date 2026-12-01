import { test, expect, advance, fakeClock, openBoard, channel } from './fixtures';

test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1920, height: 1080 }));

test('Warren, RI weather: five pages with their content', async ({ page }) => {
  const requests: URLSearchParams[] = [];
  page.on('request', r => r.url().includes('/api/weather?') && requests.push(new URL(r.url()).searchParams));
  await openBoard(page);
  await channel(page, 'weather');
  const content = page.locator('#tv-content');
  await expect(content.locator('header p').first()).toHaveText('Warren, RI');
  expect(requests.some(p => p.get('lat') === '41.73' && p.get('lon') === '-71.28')).toBe(true);
  await expect(content.locator('.current-metrics .metric')).toHaveCount(9);
  await expect(page.locator('#tv-board')).toHaveAttribute('data-conditions', 'partly-cloudy');

  await page.getByRole('button', { name: '02 Hour by hour', exact: true }).click();
  await expect(content.locator('.tv-hour')).toHaveCount(6);
  await expect(content.locator('.tv-hour svg[role=img]')).toHaveCount(6);
  await expect(content.locator('.tv-hour .icon-unknown')).toHaveCount(0);
  await expect(content.locator('.tv-hour[aria-current=time]')).toHaveCount(1);

  await page.getByRole('button', { name: '03 AI temperature outlook', exact: true }).click();
  await expect(content.locator('.model-chart svg path').first()).toBeAttached();
  await expect(content.locator('.model-chart')).toContainText('NOW');
  await expect(content.locator('table.highs tbody tr').first()).toBeVisible();

  await page.getByRole('button', { name: '04 The week ahead', exact: true }).click();
  await expect(content.locator('.tv-extended-day')).toHaveCount(7);
  await expect(content.locator('.box')).toContainText(/Watch for[\s\S]*Windy/i);

  await page.getByRole('button', { name: '05 Alerts, coast & sky', exact: true }).click();
  await expect(content.locator('.tide-high').first()).toBeVisible();
  await expect(content).toContainText(/No active alerts[\s\S]*High tide[\s\S]*Now[\s\S]*Air quality/i);
});

test('the "now" card follows the clock into the next hour', async ({ page }) => {
  await fakeClock(page);
  await openBoard(page);
  await channel(page, 'weather');
  await page.getByRole('button', { name: '02 Hour by hour', exact: true }).click();
  const start = Number(await page.locator('#tv-content .tv-hour').first().getAttribute('data-hour'));
  await page.clock.setSystemTime((start + 3599) * 1000);
  // Re-select the page so the channel timer starts from the new time.
  await page.getByRole('button', { name: '02 Hour by hour', exact: true }).click();
  await advance(page, 2_000);
  await expect(page.locator('#tv-content .tv-hour[aria-current=time]')).toHaveAttribute('data-hour', String(start + 3600));
});
