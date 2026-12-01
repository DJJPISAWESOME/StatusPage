// Every Board page fits the screen exactly: no scrolling and nothing outside the viewport, at a
// laptop/small TV size and at the 1080p design size. The headline stays at least 72px.
import { test, expect, openBoard, channel } from './fixtures';
import { boardOverflow, dismissNotices, headlineSize } from './layout';

// No page transitions, so every box is where it rests.
test.use({ reducedMotion: 'reduce' });

const CHANNELS = ['services', 'weather', 'power', 'network', 'news'];

for (const [width, height] of [
  [1280, 720],
  [1366, 768],
  [1920, 1080]
]) {
  for (const id of CHANNELS)
    test(`${id}: every page fits ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openBoard(page);
      await dismissNotices(page);
      await channel(page, id);
      const segments = page.locator(`[data-tv-channel=${id}] .tv-channel-segment`);
      const count = await segments.count();
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) {
        await segments.nth(i).click();
        await dismissNotices(page);
        await expect.poll(() => boardOverflow(page), { message: `${id} page ${i + 1}` }).toEqual([]);
        expect(await headlineSize(page), `${id} page ${i + 1} headline`).toBeGreaterThanOrEqual(71.5);
      }
    });
}

test('4K draws the same layout at twice the size', async ({ page }) => {
  await page.setViewportSize({ width: 3840, height: 2160 });
  await openBoard(page);
  await dismissNotices(page);
  await expect(page.locator('#tv-board')).toHaveAttribute('data-scale', '2');
  await expect.poll(() => boardOverflow(page)).toEqual([]);
  // 150px at 1080p; the fit may trim a few percent to keep the block inside its box.
  expect(await headlineSize(page)).toBeGreaterThan(280);
});
