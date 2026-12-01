import { test, expect, advance, fakeClock, openBoard, channel } from './fixtures';

test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1920, height: 1080 }));

test('At a glance: one verdict, three groups, and this display’s version and last update', async ({
  page
}) => {
  await openBoard(page);
  await channel(page, 'network');
  const content = page.locator('#tv-content');
  await expect(content.locator('.net-verdict')).toBeVisible();
  await expect(content.locator('h1')).toHaveText('The network is working.');
  await expect(page.locator('#tv-board')).toHaveAttribute('data-field', 'attention');
  await expect(content.locator('.net-group')).toHaveCount(3);
  await expect(content.locator('.net-group').nth(1)).toContainText(
    /AS25710 · Example network AS25710[\s\S]*AS402280[\s\S]*launch pending/
  );
  await expect(content.locator('.version')).toContainText(/Signal [0-9a-f]{8}/);
  await expect(content.locator('.version')).toHaveAttribute('data-how', 'page load');
  await expect(content.locator('.version')).toContainText('(page load)');
});

test('The path: five hops with upstream shares from BGP', async ({ page }) => {
  await openBoard(page);
  await channel(page, 'network');
  await page.getByRole('button', { name: '02 The path', exact: true }).click();
  const content = page.locator('#tv-content');
  await expect(content.locator('.net-hop')).toHaveCount(5);
  await expect(content.locator('.net-hop[data-kind=upstream]')).toContainText(
    /AS65002 · Example upstream\s+70%/
  );
  await expect(content.locator('.net-hop[data-kind=network]')).toContainText(
    /AS25710[\s\S]*198\.51\.100\.0\/22 · seen by 312 collector paths/
  );
});

test('Routing timeline: lanes, paged reports and launch control', async ({ page }) => {
  await fakeClock(page);
  await openBoard(page);
  await channel(page, 'network');
  await page.getByRole('button', { name: '03 Routing timeline', exact: true }).click();
  const content = page.locator('#tv-content');
  // One lane per watched network, plus our upstreams and North America.
  const watch = await (await page.request.get('/api/network-watch')).json();
  await expect(content.locator('.net-lane')).toHaveCount(watch.networks.length + 2);
  await expect(content.locator('.net-lane-pending')).toContainText(/AS402280[\s\S]*Not yet announced/);
  await expect(content.locator('.net-timeline [role=img] svg')).toBeAttached();
  await expect(content.locator('.tv-watch-events')).toContainText('Synthetic ISP');
  await expect(content.locator('.tv-watch-events')).toContainText(
    /AS65002 · Example upstream[\s\S]*observer-side neighbour of AS25710/
  );
  const paging = content.locator('.report-paging');
  await expect(paging).toContainText(/PAGE 1 OF \d+/);
  const pages = Number((await paging.textContent())!.match(/OF (\d+)/)![1]);
  await advance(page, 16_000);
  await expect(paging).toContainText(`PAGE 2 OF ${pages}`);
  await page.getByRole('button', { name: 'Previous report page', exact: true }).click();
  await expect(paging).toContainText(`PAGE 1 OF ${pages}`);
  await page.getByRole('button', { name: '04 Launch control', exact: true }).click();
  expect(await content.locator('.net-step').count()).toBeGreaterThanOrEqual(5);
  await expect(content.locator('.net-steps, .steps')).toContainText(/Routes announced[\s\S]*Waiting/);
});

test('empty, unconnected and failing reports are told apart', async ({ page }) => {
  const base = await (await page.request.get('/api/network-watch')).json();
  let mode = 'empty';
  await page.route('**/api/network-watch', route => {
    if (mode === 'error') return route.fulfill({ status: 503, json: { error: 'down' } });
    const report = structuredClone(base);
    for (const n of report.networks) n.events = [];
    report.upstream.events = [];
    report.northAmerica.events = [];
    report.feeds = report.feeds.map((f: { events: unknown[] }) => ({ ...f, events: [], nextPage: null }));
    if (mode === 'disconnected') {
      report.radarConfigured = false;
      report.northAmerica.available = false;
    }
    return route.fulfill({ json: { ...report, checkedAt: new Date().toISOString() } });
  });
  await openBoard(page);
  await channel(page, 'network');
  await page.getByRole('button', { name: '03 Routing timeline', exact: true }).click();
  await expect(page.locator('.tv-watch-empty')).toHaveAttribute('data-state', 'empty');
  await page.locator('#tv-exit').click();
  mode = 'disconnected';
  await page.locator('#board').click();
  await channel(page, 'network');
  await page.getByRole('button', { name: '03 Routing timeline', exact: true }).click();
  await expect(page.locator('.tv-watch-empty')).toHaveAttribute('data-state', 'disconnected');
  await page.locator('#tv-exit').click();
  mode = 'error';
  await page.reload();
  await page.locator('#board').click();
  await channel(page, 'network');
  await page.getByRole('button', { name: '03 Routing timeline', exact: true }).click();
  await expect(page.locator('.tv-watch-empty')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('.tv-watch-empty')).toContainText('retry automatically');
});
