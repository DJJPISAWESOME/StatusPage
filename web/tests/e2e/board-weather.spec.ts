import { test, expect, fakeClock, openBoard, channel } from './fixtures';

test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1920, height: 1080 }));

test('Warren, RI weather: five pages, each one sentence on the sky', async ({ page }) => {
  const requests: URLSearchParams[] = [];
  page.on('request', r => r.url().includes('/api/weather?') && requests.push(new URL(r.url()).searchParams));
  await openBoard(page);
  await channel(page, 'weather');
  const content = page.locator('#tv-content');
  expect(requests.some(p => p.get('lat') === '41.73' && p.get('lon') === '-71.28')).toBe(true);
  await expect(content.locator('h1')).toHaveText(/^\d+° and partly cloudy\.$/);
  await expect(content).toContainText('Right now in Warren');
  await expect(content.locator('.card')).toHaveCount(6);
  await expect(page.locator('#tv-board')).toHaveAttribute('data-conditions', 'partly-cloudy');
  // The field is the sky, not a state colour.
  expect(
    await page.locator('#tv-board').evaluate(el => (el as HTMLElement).style.getPropertyValue('--sky'))
  ).toMatch(/^#/);

  await page.getByRole('button', { name: '02 Hour by hour', exact: true }).click();
  await expect(content.locator('.tv-hour')).toHaveCount(6);
  await expect(content.locator('.tv-hour svg[role=img]')).toHaveCount(6);
  await expect(content.locator('.tv-hour .icon-unknown')).toHaveCount(0);
  await expect(content.locator('.tv-hour[aria-current=time]')).toHaveCount(1);

  await page.getByRole('button', { name: '03 AI temperature outlook', exact: true }).click();
  await expect(content.locator('h1')).toHaveText(/^AI models (agree|disagree)/);
  await expect(content.locator('.model-chart svg path').first()).toBeAttached();
  await expect(content.locator('.model-chart')).toContainText('NOW');
  await expect(content.locator('.card').first()).toBeVisible();

  await page.getByRole('button', { name: '04 The week ahead', exact: true }).click();
  await expect(content.locator('.tv-extended-day')).toHaveCount(7);
  await expect(content.locator('h1')).toHaveText(/^Windy/);

  await page.getByRole('button', { name: '05 Alerts & sky', exact: true }).click();
  await expect(content.locator('h1')).toHaveText('No weather alerts.');
  await expect(content).toContainText(/Air quality[\s\S]*UV max today[\s\S]*Sunrise[\s\S]*Sunset/);
  await expect(content).not.toContainText(/tide|wave/i);
});

test('snow falls behind a snowy page, and stops under reduced motion', async ({ page }) => {
  await page.route('**/api/weather?**', async route => {
    const data = await (await route.fetch()).json();
    data.conditions.current.weather_code = 73;
    for (const i of data.conditions.hourly.weather_code.keys()) data.conditions.hourly.weather_code[i] = 73;
    await route.fulfill({ json: data });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openBoard(page);
  await channel(page, 'weather');
  await expect(page.locator('#tv-content h1')).toHaveText(/and snowing\.$/);
  await expect(page.locator('#tv-content svg.sky circle').first()).toBeAttached();
  expect(
    await page
      .locator('#tv-content svg.sky circle')
      .first()
      .evaluate(el => getComputedStyle(el).animationName)
  ).toBe('none');
});

test('the "now" card follows the clock into the next hour', async ({ page }) => {
  await fakeClock(page);
  await openBoard(page);
  await channel(page, 'weather');
  await page.getByRole('button', { name: '02 Hour by hour', exact: true }).click();
  const start = Number(await page.locator('#tv-content .tv-hour').first().getAttribute('data-hour'));
  // Jump to a second before the next hour and hold the clock there. The rotation has moved on
  // meanwhile, so come back to the page.
  await page.clock.pauseAt((start + 3599) * 1000);
  await page.keyboard.press('Shift');
  await page.getByRole('button', { name: 'Show weather channel', exact: true }).click();
  await page.getByRole('button', { name: '02 Hour by hour', exact: true }).click();
  await page.clock.runFor(2_000);
  await expect(page.locator('#tv-content .tv-hour[aria-current=time]')).toHaveAttribute(
    'data-hour',
    String(start + 3600)
  );
});
