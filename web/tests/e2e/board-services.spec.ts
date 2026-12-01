import { test, expect, openBoard } from './fixtures';

test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1920, height: 1080 }));

test('the verdict, the layer stack and the spotlight', async ({ page }) => {
  await openBoard(page);
  const content = page.locator('#tv-content');
  await expect(content.locator('h1')).toHaveText('1 outage and 2 degraded services');
  await expect(content.locator('.tv-tile')).toHaveCount(32);
  await expect(content.locator('[data-layer]')).toHaveCount(4);
  await expect(content.locator('[data-layer].tone-hot')).toHaveCount(3);
  await expect(content.locator('[data-layer=apps] .why')).toHaveText('All 8 operational');
  await expect(content.locator('.tv-issue')).toContainText(/Cloudflare[\s\S]*Outage[\s\S]*Network & DNS layer[\s\S]*Open for/i);
  await expect(content.locator('.queue button')).toHaveCount(4);
  await expect(content.locator('.queue')).toHaveAttribute('aria-label', 'Issues · 1 of 4');
  await expect(content.locator('.tv-tile.s-unknown .tv-tile-name')).toHaveText(['IBM Cloud']);
  await expect(content.locator('.tv-note.tone-unknown')).toContainText(/IBM Cloud[\s\S]*did not answer within 12 seconds/);
  await expect(page.locator('#tv-overview')).toHaveText(/4 need attention · Cloudflare/);
});

test('issues page one at a time; the queue jumps to one', async ({ page }) => {
  await openBoard(page);
  const service = page.locator('#tv-content .tv-issue-service');
  const first = await service.textContent();
  await page.getByRole('button', { name: 'Next issue', exact: true }).click();
  await expect(service).not.toHaveText(first!);
  await page.getByRole('button', { name: 'Show Duo', exact: true }).click();
  await expect(service).toHaveText('Duo');
  await expect(page.locator('[data-tv-channel=services] .tv-channel-segment')).toHaveCount(5);
});

test('the Uptime page shows seven days per service from history', async ({ page }) => {
  await openBoard(page);
  await page.getByRole('button', { name: /^05 Uptime/ }).click();
  const content = page.locator('#tv-content');
  await expect(content.locator('h1')).toHaveText('Uptime · the last 7 days');
  await expect(content.locator('.uptime-chart')).toHaveCount(2);
  await expect(content.locator('.uptime-chart svg').first()).toBeAttached();
  // The accessible table carries the same numbers.
  const rows = content.locator('table.sr-only tbody tr');
  await expect(rows).toHaveCount(32);
  await expect(rows.filter({ hasText: 'Cloudflare' })).toContainText(/\d+(\.\d)?%/);
  await expect(content.locator('h1 + p, header p')).toContainText('Lowest:');
});

test('a service changing state pops up and is spoken', async ({ page }) => {
  await openBoard(page);
  await expect(page.locator('#tv-content .tv-tile')).toHaveCount(32);
  await page.getByRole('button', { name: 'Dismiss closings' }).click().catch(() => {});
  const changed = await (await page.request.get('/api/status')).json();
  for (const s of changed.services) s.staleAfterMs = 86_400_000;
  changed.services[0].status = 'outage';
  changed.updatedAt = new Date(Date.now() + 1000).toISOString();
  await page.route('**/api/status', route => route.fulfill({ json: changed }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const notice = page.locator('.tv-notice').filter({ hasText: 'SERVICE UPDATE' });
  await expect(notice).toContainText(/Service outage[\s\S]*i-Ready[\s\S]*Operational → Outage/);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.join(' ')))
    .toContain('i-Ready. Status changed from operational to an outage.');
});
