import { test, expect, openDashboard, openBoard } from './fixtures';

test('dashboard: East Bay closings first, above the news, with the full-list link', async ({ page }) => {
  await openDashboard(page);
  const strip = page.locator('#closings');
  await expect(strip).toContainText(
    /Closings & delays[\s\S]*Monday, Nov 30 at 6:09 AM[\s\S]*Delayed[\s\S]*Example Bristol Warren schools \(preview\) \(Bristol\): 2 Hour Delay[\s\S]*Closed/i
  );
  await expect(strip.locator('a')).toHaveAttribute('href', /ribroadcasters\.com/);
});

test('board: the ticker carries closings; a new East Bay closing is announced once', async ({ page }) => {
  await openBoard(page);
  await expect(page.locator('#tv-ticker')).toContainText(
    /CLOSINGS\s*Example Bristol Warren schools \(preview\) · 2 Hour Delay\s*1 more closing or delay statewide/
  );
  const notice = page.locator('.tv-notice').filter({ hasText: 'CLOSINGS & DELAYS' });
  await expect(notice).toContainText(
    /Delayed · Example Bristol Warren schools \(preview\)[\s\S]*2 Hour Delay/
  );
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.join(' ')))
    .toContain('School delay. Example Bristol Warren schools (preview): 2 Hour Delay.');
  await page.getByRole('button', { name: 'Dismiss closings', exact: true }).click();
  await expect(notice).toHaveCount(0);
  // Announced today already: leaving and returning does not repeat it.
  await page.locator('#tv-exit').click();
  await page.locator('#board').click();
  await expect(page.locator('#tv-ticker')).toContainText('CLOSINGS');
  await page.waitForTimeout(1000);
  await expect(page.locator('.tv-notice').filter({ hasText: 'CLOSINGS & DELAYS' })).toHaveCount(0);
});
