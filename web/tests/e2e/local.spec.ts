// "On our network": the Rust server's local checks (/api/local) on the Board's Services channel,
// in the dashboard section and in the top sentence; and nothing at all where the route is
// missing (the Cloudflare Worker answers 404).
import { test, expect, openBoard, openDashboard, axe } from './fixtures';
import { local } from './states';
import { boardOverflow, dismissNotices, headlineSize } from './layout';

test.use({ reducedMotion: 'reduce' });

async function localPage(page: import('@playwright/test').Page): Promise<void> {
  await page.getByRole('button', { name: /^02 On our network/ }).click();
  await expect(page.locator('#tv-content .groups')).toBeVisible();
}

for (const [width, height] of [
  [1920, 1080],
  [1366, 768]
]) {
  test(`Board page: the root cause in one sentence, groups of checks, fits ${width}×${height}`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height });
    await openBoard(page);
    await dismissNotices(page);
    await localPage(page);
    const content = page.locator('#tv-content');
    await expect(content.locator('h1')).toHaveText('Quad9 is down; Cloudflare is answering for us.');
    await expect(page.locator('#tv-board')).toHaveAttribute('data-field', 'attention');
    await expect(content).toContainText('On our network · 2 things need attention');
    await expect(content).toContainText('Also: Staff portal’s certificate expires in 9 days.');
    await expect(content.locator('.group')).toHaveCount(4);
    await expect(content.locator('.group-name')).toHaveText([/^Core/, /^Building/, /^Apps/, /^From here/]);
    const resolvers = content.locator('.check').filter({ hasText: 'Resolvers' });
    await expect(resolvers.locator('.value')).toHaveText('182/s');
    await expect(resolvers.locator('.why')).toContainText('mark Quad9 down');
    await expect(content.locator('.group').first().locator('.check')).toHaveCount(5);
    await expect.poll(() => boardOverflow(page)).toEqual([]);
    expect(await headlineSize(page)).toBeGreaterThanOrEqual(71.5);
  });
}

test('Board: a local problem leads the overview on the problem field', async ({ page, context }) => {
  await local(context, 'battery');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openBoard(page);
  await dismissNotices(page);
  const content = page.locator('#tv-content');
  await expect(content.locator('h1')).toHaveText('The Bristol building is on battery power.');
  await expect(page.locator('#tv-board')).toHaveAttribute('data-field', 'problem');
  await expect(content).toContainText('8 things need attention');
  await expect(content).toContainText('Also: Cloudflare is down.');
  await expect(page.locator('#tv-overview')).toHaveText(/4 need attention · Cloudflare.* · 4 on our network/);
  await expect.poll(() => boardOverflow(page)).toEqual([]);
  await localPage(page);
  await expect(content.locator('h1')).toHaveText('The Bristol building is on battery power.');
  await expect(content.locator('.check').filter({ hasText: 'Bristol UPS' }).locator('.value')).toHaveText(
    'On battery'
  );
  await expect.poll(() => boardOverflow(page)).toEqual([]);
});

test('dashboard: the section follows Today, with every group and check', async ({ page }) => {
  await openDashboard(page);
  const section = page.locator('#local-network');
  await expect(section).toBeVisible();
  const order = await page.locator('main > section').evaluateAll(els => els.map(e => e.id));
  expect(order.slice(0, 2)).toEqual(['overview', 'local-network']);
  await expect(section.locator('#local-badge')).toHaveText('2 to look at');
  await expect(section.locator('.headline')).toHaveText('Quad9 is down; Cloudflare is answering for us.');
  await expect(section.locator('.group .group-name')).toHaveText(['Core', 'Building', 'Apps', 'From here']);
  await expect(section.locator('.group .row')).toHaveCount(15);
  await expect(section.locator('.group .row').filter({ hasText: 'says it’s down' })).toContainText(
    'Cloudflare says it’s down, but it works from here.'
  );
  const portal = section.locator('.row').filter({ hasText: 'Staff portal' });
  await expect(portal).toContainText('Its certificate expires in 9 days');
  await expect(portal.locator('.value')).toHaveText('Cert 9 days');
  // The services sentence still leads (an outage outranks a local matter) and mentions it.
  const band = page.locator('header.band');
  await expect(band.locator('h1')).toHaveText('Cloudflare is down.');
  await expect(band).toContainText('On our network, 2 things need a look.');
  await expect(band.getByRole('link', { name: 'On our network' })).toHaveAttribute('href', '#local-network');
  expect(await axe(page, '#local-network')).toEqual([]);
});

test('dashboard: a local problem takes the band and its colour', async ({ page, context }) => {
  await local(context, 'battery');
  await openDashboard(page);
  const band = page.locator('header.band');
  await expect(band.locator('h1')).toHaveText('The Bristol building is on battery power.');
  await expect(band).toHaveAttribute('data-field', 'problem');
  await expect(band.locator('.actions a').first()).toHaveText('See our network');
  await expect(page.locator('#local-network .say')).toHaveAttribute('data-field', 'problem');
  await expect(page.locator('#local-network .row').filter({ hasText: 'Bristol UPS' })).toContainText(
    'On battery'
  );
});

test('no local checks (a 404, as from the Worker): nothing extra anywhere', async ({ page, context }) => {
  await local(context, 'off');
  const asked: string[] = [];
  page.on('request', r => {
    if (r.url().includes('/api/local')) asked.push(r.url());
  });
  await openDashboard(page);
  await expect(page.locator('#overview')).toBeVisible();
  await expect(page.locator('#local-network')).toHaveCount(0);
  await expect(page.locator('header.band').getByRole('link', { name: 'On our network' })).toHaveCount(0);
  await page.locator('#board').click();
  await expect(page.locator('[data-tv-channel=services] .tv-channel-segment')).toHaveCount(6);
  await expect(page.getByRole('button', { name: /On our network/ })).toHaveCount(0);
  await expect(page.locator('#tv-content h1')).toHaveText('Cloudflare is down.');
  expect(asked.length).toBe(1);
});

test('phone: the section stacks without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDashboard(page);
  const section = page.locator('#local-network');
  await section.scrollIntoViewIfNeeded();
  await expect(section.locator('.group .row')).toHaveCount(15);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const box = (await section.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test('Board: routes from here, with a detour named and the usual way beside it', async ({
  page,
  context
}) => {
  await local(context, 'routes');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openBoard(page);
  await dismissNotices(page);
  await page.getByRole('button', { name: 'Show network channel', exact: true }).click();
  await page.getByRole('button', { name: /^05 Routes from here/ }).click();
  const content = page.locator('#tv-content');
  await expect(content.locator('h1')).toHaveText(
    'DNS to Resolver B is taking the long way: through Chicago via Example Exchange (+22 ms).'
  );
  await expect(page.locator('#tv-board')).toHaveAttribute('data-field', 'attention');
  const changed = content.locator('.target.changed');
  await expect(changed.locator('.usual')).toContainText('Providence → Boston → New York');
  await expect(changed.locator('.now .new')).toHaveText('Chicago');
  await expect(changed.locator('.facts')).toContainText('13 hops (usually 9)');
  await expect(content.locator('.target')).toHaveCount(3);
  await expect(content.locator('.retired')).toContainText('Resolver C was removed from the resolvers at');
  await expect.poll(() => boardOverflow(page)).toEqual([]);
  // The change is a report on the routing timeline and a note on the path.
  await page.getByRole('button', { name: /^03 Routing timeline/ }).click();
  await expect(content.locator('.tv-watch-event').first()).toContainText('Route change · Resolver B');
  await page.getByRole('button', { name: /^02 The path/ }).click();
  await expect(content.locator('.card').filter({ hasText: 'Route change · Resolver B' })).toContainText(
    'since'
  );
  await expect.poll(() => boardOverflow(page)).toEqual([]);
});

test('dashboard: routes from here and reachability beside the status page', async ({ page, context }) => {
  await local(context, 'routes');
  await openDashboard(page);
  const routes = page.locator('#local-routes');
  await routes.scrollIntoViewIfNeeded();
  await expect(routes.locator('.routes-say')).toContainText(
    'DNS to Resolver B is taking the long way: through Chicago via Example Exchange (+22 ms).'
  );
  await expect(routes.locator('.row')).toHaveCount(3);
  await expect(routes.locator('.row').filter({ hasText: 'DNS to Resolver B' }).locator('.value')).toHaveText(
    'Changed'
  );
  await expect(routes.locator('.retired')).toContainText('Resolver C was removed from the resolvers');
  const m365 = page.locator('#local-network .group .row').filter({ hasText: 'status page is green' });
  await expect(m365).toContainText(
    'Microsoft 365’s status page is green, but it’s slow from here (TLS 2.4 s).'
  );
  await expect(m365.locator('.value')).toHaveText('Slow');
  expect(await axe(page, '#local-network')).toEqual([]);
});
