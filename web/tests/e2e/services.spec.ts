import { test, expect, openDashboard } from './fixtures';

test('shows twelve services, then all of them', async ({ page }) => {
  await openDashboard(page);
  await expect(page.locator('.service-card')).toHaveCount(12);
  await page.locator('#services-more').click();
  await expect(page.locator('.service-card')).toHaveCount(32);
  await page.locator('#services-more').click();
  await expect(page.locator('.service-card')).toHaveCount(12);
});

test('search, filters, details and favorites', async ({ page }) => {
  await openDashboard(page);
  await page.getByRole('button', { name: 'Attention', exact: true }).click();
  await expect(page.locator('.service-card').first()).toContainText('Cloudflare');
  await page.getByRole('button', { name: 'All services', exact: true }).click();
  await page.locator('#service-search').fill('OpenAI');
  await expect(page.locator('.service-card')).toHaveCount(1);
  await page.locator('.service-open').click();
  await expect(page.locator('#service-dialog-title')).toHaveText('OpenAI');
  await expect(page.locator('#service-dialog')).toContainText('Example incident');
  await page.keyboard.press('Escape');
  await page.locator('.star').click();
  await expect(page.locator('.star')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await page.getByRole('button', { name: 'Starred', exact: true }).click();
  await expect(page.locator('.service-card')).toHaveCount(1);
});

test('text from upstream is never rendered as markup', async ({ page }) => {
  await page.route('**/api/status', route =>
    route.fulfill({
      json: {
        services: [
          {
            id: 'xss',
            name: '<img src=x onerror=alert(1)>',
            homepage: 'javascript:alert(1)',
            status: 'degraded',
            incidents: [{ title: '<script>alert(1)</script>', url: 'javascript:alert(1)' }],
            staleAfterMs: 720000,
            checkedAt: new Date().toISOString()
          }
        ],
        history: []
      }
    })
  );
  await page.goto('/');
  await expect(page.locator('.service-card')).toHaveCount(1);
  await expect(page.locator('.service-card img')).toHaveCount(0);
  await page.locator('.service-open').click();
  await expect(page.locator('#service-dialog a[href^="javascript:"]')).toHaveCount(0);
});
