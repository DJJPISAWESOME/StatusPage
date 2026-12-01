// The Board and the dashboard in a calm state (everything operational) and a problem state (this
// display offline, several services down), from route overrides on the default fixtures.
import { test, expect, openBoard, openDashboard, channel } from './fixtures';
import { calm, problem } from './states';
import { boardOverflow, dismissNotices, headlineSize } from './layout';

test.use({ reducedMotion: 'reduce', viewport: { width: 1366, height: 768 } });

test('calm: green field, one plain sentence, and it fits', async ({ page, context }) => {
  await calm(context);
  await openBoard(page);
  await dismissNotices(page);
  const board = page.locator('#tv-board');
  await expect(board).toHaveAttribute('data-field', 'calm');
  await expect(page.locator('#tv-content h1')).toHaveText('Everything is working.');
  await expect(page.locator('#tv-overview')).toHaveText(/All 34 services operational/);
  await expect.poll(() => boardOverflow(page)).toEqual([]);
  // Network routing with no reports reads as a quiet week, not an error.
  await channel(page, 'network');
  await page.locator('[data-tv-channel=network] .tv-channel-segment').nth(2).click();
  await expect(page.locator('#tv-content h1')).toHaveText('No routing trouble this week.');
  await expect(page.locator('.tv-watch-empty')).toContainText('No relevant recent detections');
  await expect.poll(() => boardOverflow(page)).toEqual([]);
});

test('problem: offline display on the red field; long outage headline still fits', async ({
  page,
  context
}) => {
  await problem(context);
  await openBoard(page);
  await dismissNotices(page);
  const content = page.locator('#tv-content');
  await expect(content.locator('h1')).toContainText('are down.');
  await expect.poll(() => boardOverflow(page)).toEqual([]);
  expect(await headlineSize(page)).toBeGreaterThanOrEqual(71.5);
  await channel(page, 'network');
  await expect(page.locator('#tv-board')).toHaveAttribute('data-field', 'problem');
  await expect(content.locator('h1')).toHaveText('This building is offline.');
  await expect.poll(() => boardOverflow(page)).toEqual([]);
});

test('problem: the dashboard band takes the problem colour and names the outage', async ({
  page,
  context
}) => {
  await problem(context);
  await openDashboard(page);
  await expect(page.locator('header.band h1')).toContainText('are down.');
  await expect(page.locator('header.band')).toHaveAttribute('data-field', /attention|problem/);
});
