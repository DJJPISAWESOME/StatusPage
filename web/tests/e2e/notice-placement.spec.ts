// A Board pop-up never covers the headline: it has a slot at the top right and the sentence
// wraps shorter beside it, at every Board size.
import { test, expect, openBoard } from './fixtures';
import { boardOverflow, intersects } from './layout';

test.use({ reducedMotion: 'reduce' });

for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
  [3840, 2160]
]) {
  test(`notices sit clear of the headline at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openBoard(page);
    const headline = page.locator('#tv-content h1');
    // The closings pop-up shows on opening (a new East Bay closing in the fixtures).
    const closings = page.locator('.tv-notice').filter({ hasText: 'CLOSINGS & DELAYS' });
    await expect(closings).toBeVisible();
    await expect
      .poll(async () => intersects((await closings.boundingBox())!, (await headline.boundingBox())!))
      .toBe(false);
    await expect.poll(() => boardOverflow(page)).toEqual([]);
    // A status alert takes the same slot.
    await page.getByRole('button', { name: 'Dismiss closings', exact: true }).click();
    await page.locator('#tv-test-alert').click();
    const alert = page.locator('.tv-notice');
    await expect(alert).toBeVisible();
    await expect
      .poll(async () => intersects((await alert.boundingBox())!, (await headline.boundingBox())!))
      .toBe(false);
  });
}
