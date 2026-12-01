import { test, expect, openBoard } from './fixtures';

test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1920, height: 1080 }));

test('the overview: one sentence on the attention field, with the day in cards', async ({ page }) => {
  await openBoard(page);
  const board = page.locator('#tv-board');
  await expect(board).toHaveAttribute('data-field', 'attention');
  const content = page.locator('#tv-content');
  await expect(content.locator('h1')).toHaveText('Cloudflare is down.');
  await expect(content).toContainText('4 things need attention');
  await expect(content).toContainText('Akamai and OpenAI are slow.');
  const cards = content.locator('.card');
  await expect(cards.filter({ hasText: 'Services' })).toContainText('27 of 32 working');
  await expect(cards.filter({ hasText: 'Schools' })).toContainText('2 Hour Delay');
  await expect(content.locator('.queue button')).toHaveCount(4);
  await expect(page.locator('#tv-overview')).toHaveText(/4 need attention · Cloudflare/);
  await expect(page.locator('[data-tv-channel=services] .tv-channel-segment')).toHaveCount(6);
});

test('one page per issue, with what it affects; the queue jumps to one', async ({ page }) => {
  await openBoard(page);
  await page.getByRole('button', { name: 'Show Duo', exact: true }).click();
  const content = page.locator('#tv-content');
  await expect(content.locator('h1')).toHaveText('Duo is in maintenance.');
  await expect(page.locator('#tv-board')).toHaveAttribute('data-field', 'calm');
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await expect(content.locator('h1')).toHaveText('OpenAI is slow.');
  await expect(content).toContainText(/3 of 4 · Identity, devices & productivity layer/);
  await page.getByRole('button', { name: 'Show Cloudflare', exact: true }).click();
  await expect(content.locator('.card').filter({ hasText: 'Open for' })).toBeVisible();
  await expect(content.locator('.card').filter({ hasText: 'Affects' })).toContainText('Workers');
});

test('a possible cause is named on the issue page', async ({ page }) => {
  const status = await (await page.request.get('/api/status')).json();
  const openai = status.services.find((s: { id: string }) => s.id === 'openai');
  openai.causes = [{ provider: 'Azure', title: 'Increased errors in East US' }];
  await page.route('**/api/status', route => route.fulfill({ json: status }));
  await openBoard(page);
  await page.getByRole('button', { name: 'Show OpenAI', exact: true }).click();
  const content = page.locator('#tv-content');
  await expect(content).toContainText('Likely cause: Azure is having trouble — Increased errors in East US.');
  await expect(content.locator('.card').filter({ hasText: 'Possible cause' })).toContainText('Azure');
});

test('the Uptime page shows seven days per service from history', async ({ page }) => {
  await openBoard(page);
  await page.getByRole('button', { name: /^06 Uptime/ }).click();
  const content = page.locator('#tv-content');
  await expect(content.locator('h1')).toHaveText(/^\d+\.\d% uptime this week\.$/);
  await expect(content).toContainText('Lowest:');
  await expect(content.locator('.uptime-chart')).toHaveCount(2);
  await expect(content.locator('.uptime-chart svg').first()).toBeAttached();
  const rows = content.locator('table.sr-only tbody tr');
  await expect(rows).toHaveCount(32);
  await expect(rows.filter({ hasText: 'Cloudflare' })).toContainText(/\d+(\.\d)?%/);
});

test('a service changing state pops up and is spoken', async ({ page }) => {
  await openBoard(page);
  await expect(page.locator('#tv-content h1')).toHaveText('Cloudflare is down.');
  await page
    .getByRole('button', { name: 'Dismiss closings' })
    .click()
    .catch(() => {});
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
