import { test, expect, openDashboard } from './fixtures';

test('the band says how things are in one sentence, in the state colour', async ({ page }) => {
  await openDashboard(page);
  const band = page.locator('header.band');
  await expect(band).toHaveAttribute('data-field', 'attention');
  await expect(band.locator('h1')).toHaveText('Cloudflare is down.');
  await expect(band).toContainText('4 things need attention');
  await expect(band).toContainText('Akamai and OpenAI are slow.');
  await expect(band.getByRole('link', { name: 'Open Cloudflare status' })).toHaveAttribute('href', /^https:/);
  await expect(page.locator('#nav-count')).toHaveText('32');
  await expect(page.locator('#nav-breaking')).toBeVisible();
  await expect(page.locator('#connection-label')).toHaveText(/Reconnecting|Connecting/);
});

test('today’s cards, the preview notice and breaking news', async ({ page }) => {
  await openDashboard(page);
  await expect(page.locator('#notice')).toContainText('DESIGN PREVIEW');
  const cards = page.locator('#health .card');
  await expect(cards.filter({ hasText: 'Services' })).toContainText('27 of 32 working');
  await expect(cards.filter({ hasText: 'Schools today' })).toContainText('2 Hour Delay');
  await expect(cards.filter({ hasText: 'Network' })).toContainText('Edge BOS');
  await expect(page.locator('#breaking')).toContainText(
    /BREAKING[\s\S]*browser emergency update[\s\S]*Google Workspace: Operational/
  );
});

test('theme switches and is remembered', async ({ page }) => {
  await openDashboard(page);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.locator('#theme').click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');
});

test('settings: density, section order and component scope persist', async ({ page }) => {
  await openDashboard(page);
  await page.locator('#settings-button').click();
  await page.getByLabel('Density', { exact: true }).selectOption('compact');
  await page.getByRole('button', { name: 'Move Forecast up', exact: true }).click();
  await page.locator('#settings-dialog summary').filter({ hasText: 'OpenAI' }).click();
  await page.getByLabel('United States', { exact: true }).check();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('.service-card').first()).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-density', 'compact');
  const order = await page.locator('main > section').evaluateAll(els => els.map(e => e.id));
  expect(order.indexOf('forecast')).toBeLessThan(order.indexOf('services'));
  await page.locator('#settings-button').click();
  await page.locator('#settings-dialog summary').filter({ hasText: 'OpenAI' }).click();
  await expect(page.getByLabel('United States', { exact: true })).toBeChecked();
});

test('integration health, history and CSV export', async ({ page }) => {
  await openDashboard(page);
  await page.getByLabel('Find an integration', { exact: true }).fill('OpenAI');
  await expect(page.locator('#health-results tbody tr')).toHaveCount(1);
  await page.locator('#history-refresh').click();
  await expect(page.locator('#history-results tbody tr').first()).toBeVisible();
  await expect(page.locator('#history-message')).toContainText('Confirmed coverage');
  await page.locator('#history-service').selectOption('cloudflare');
  await expect(page.locator('#history-results tbody tr').first()).toContainText('Cloudflare');
  const download = page.waitForEvent('download');
  await page.locator('#history-export').click();
  expect((await download).suggestedFilename()).toBe('signal-observations.csv');
});

test('connection details, latency check, activity and diagnostics with version', async ({ page }) => {
  await openDashboard(page);
  await expect(page.locator('#network-details')).toContainText('BOS');
  await page.locator('#test-connection').click();
  await expect(page.locator('#latency-result')).toContainText('median');
  await expect(page.locator('#activity')).toContainText('Operational → Degraded');
  await page.locator('#diagnostics').scrollIntoViewIfNeeded();
  await expect(page.locator('#diagnostics-state')).toHaveText('Live');
  await expect(page.locator('#diagnostics .diag-facts')).toBeVisible();
  await expect(page.locator('#diagnostics .version')).toContainText(/Signal [0-9a-f]{8}[\s\S]*page load/);
  await expect(page.locator('#diagnostics [role=img]')).toBeVisible();
});

test('network watch shows this display and the launch state', async ({ page }) => {
  await openDashboard(page);
  await page.locator('#watch').scrollIntoViewIfNeeded();
  await expect(page.locator('#watch .watch-route')).toBeVisible();
  await expect(page.locator('#watch')).toContainText(
    /This display · AS25710[\s\S]*AS402280[\s\S]*Launch pending/
  );
});

test('the train runs from typed letters, never from a text field', async ({ page }) => {
  await openDashboard(page);
  await page.locator('header.band h1').click();
  await page.keyboard.type('train');
  await expect(page.locator('.train-egg .train-car').first()).toBeAttached();
  await expect(page.locator('.train')).toContainText('Cloudflare');
  await page.evaluate(() =>
    document
      .querySelector('.train')
      ?.getAnimations()
      .forEach(a => a.finish())
  );
  await expect(page.locator('.train-egg')).toHaveCount(0);
  await page.locator('#service-search').fill('train');
  await expect(page.locator('.train-egg')).toHaveCount(0);
});

test('a possible cause is shown in the service’s details', async ({ page }) => {
  const status = await (await page.request.get('/api/status')).json();
  const openai = status.services.find((s: { id: string }) => s.id === 'openai');
  openai.causes = [{ provider: 'Azure', title: 'Increased errors in East US' }];
  await page.route('**/api/status', route => route.fulfill({ json: status }));
  await openDashboard(page);
  await page.locator('#service-search').fill('OpenAI');
  await page.locator('.service-open').click();
  await expect(page.locator('#service-dialog .cause')).toHaveText(
    'Possible cause: Azure — Increased errors in East US'
  );
});
