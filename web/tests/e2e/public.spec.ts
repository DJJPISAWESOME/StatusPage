// The public status page (/public) for families and staff, and the dashboard's "local monitor
// silent" state. The page reads /api/public (?scenario= picks the synthetic answer).
import type { BrowserContext, Page, Route } from '@playwright/test';
import { test, expect, axe, openDashboard } from './fixtures';
import { calm } from './states';

const SHOTS = process.env.SIGNAL_SHOTS;

async function scenario(context: BrowserContext, name: string): Promise<void> {
  await context.route(
    url => url.pathname === '/api/public',
    async (route: Route) => {
      const url = new URL(route.request().url());
      url.searchParams.set('scenario', name);
      await route.fulfill({ response: await route.fetch({ url: url.href }) });
    }
  );
}

async function open(page: Page): Promise<void> {
  await page.goto('/public');
  await expect(page.locator('#headline')).not.toHaveText('Checking…');
}

async function shot(page: Page, name: string, browserName: string): Promise<void> {
  if (!SHOTS || browserName !== 'chromium') return;
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const [label, viewport] of [
    ['phone', { width: 390, height: 844 }],
    ['desktop', { width: 1280, height: 900 }]
  ] as const) {
    test(`calm, ${scheme}, ${label}: one sentence and every row working`, async ({
      page,
      context,
      browserName
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(viewport);
      await scenario(context, 'calm');
      await open(page);
      await expect(page.locator('#headline')).toHaveText('Everything is working.');
      await expect(page.locator('header.band')).toHaveAttribute('data-field', 'calm');
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
      const services = page.locator('#services .row');
      await expect(services).toHaveCount(5);
      await expect(services.first()).toContainText('Internet');
      await expect(services.first()).toContainText('Working normally');
      await expect(page.locator('#schools .row')).toHaveCount(4);
      await expect(page.locator('#history')).toContainText('Aspen was slow to sign in');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        viewport.width
      );
      expect(await axe(page)).toEqual([]);
      await shot(page, `public-calm-${label}-${scheme}`, browserName);
    });
  }
}

for (const scheme of ['light', 'dark'] as const) {
  test(`a problem, ${scheme}: what is wrong, where, and what the district says`, async ({
    page,
    context,
    browserName
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await scenario(context, 'problem');
    await open(page);
    await expect(page.locator('#headline')).toHaveText('Wi-Fi is having problems at Mt. Hope High School.');
    await expect(page.locator('header.band')).toHaveAttribute('data-field', 'problem');
    await expect(page.locator('#detail')).toContainText(
      'Latest update: Wi-Fi is down at Mt. Hope High School'
    );
    const wifi = page.locator('#services .row', { hasText: 'Wi-Fi' });
    await expect(wifi).toHaveAttribute('data-state', 'outage');
    await expect(wifi).toContainText('Having problems');
    await expect(wifi).toContainText(/since \d{1,2}:\d{2}/);
    await expect(page.locator('#services .row', { hasText: 'Phones' })).toContainText('Slower than usual');
    await expect(page.locator('#open-title')).toHaveText('What we’re working on');
    await expect(page.locator('.update[data-state=identified]')).toContainText('Cause found');
    expect(await axe(page)).toEqual([]);
    await shot(page, `public-problem-phone-${scheme}`, browserName);
    await page.setViewportSize({ width: 1280, height: 900 });
    await shot(page, `public-problem-desktop-${scheme}`, browserName);
  });

  test(`planned work, ${scheme}: calm, with the time it ends`, async ({ page, context, browserName }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await scenario(context, 'planned');
    await open(page);
    await expect(page.locator('#headline')).toHaveText(
      /^Planned work on Phones until \d{1,2}:\d{2}\s?[AP]M\.$/
    );
    await expect(page.locator('header.band')).toHaveAttribute('data-field', 'calm');
    await expect(page.locator('#services .row', { hasText: 'Phones' })).toContainText(/Planned work until/);
    await expect(page.locator('#planned')).toContainText('Phones may drop calls for a few minutes');
    expect(await axe(page)).toEqual([]);
    await shot(page, `public-planned-phone-${scheme}`, browserName);
    await page.setViewportSize({ width: 1280, height: 900 });
    await shot(page, `public-planned-desktop-${scheme}`, browserName);
  });

  test(`delayed, ${scheme}: never stale green`, async ({ page, context, browserName }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await scenario(context, 'delayed');
    await open(page);
    await expect(page.locator('#headline')).toHaveText('Status updates are delayed.');
    await expect(page.locator('header.band')).toHaveAttribute('data-field', 'neutral');
    await expect(page.locator('#detail')).toContainText(/haven’t heard from the district’s systems since/);
    await expect(page.locator('main')).not.toContainText('Working normally');
    await expect(page.locator('#services .row').first()).toContainText('Not available right now');
    expect(await axe(page)).toEqual([]);
    await shot(page, `public-delayed-phone-${scheme}`, browserName);
    await page.setViewportSize({ width: 1280, height: 900 });
    await shot(page, `public-delayed-desktop-${scheme}`, browserName);
  });
}

test('no answer at all: says so plainly instead of guessing', async ({ page, context }) => {
  await context.route(
    url => url.pathname === '/api/public',
    route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' })
  );
  await open(page);
  await expect(page.locator('#headline')).toHaveText('Status information isn’t available right now.');
  await expect(page.locator('main')).not.toContainText('Working normally');
});

test('the page loads nothing from anywhere else', async ({ page, context }) => {
  const outside: string[] = [];
  page.on('request', r => {
    const u = new URL(r.url());
    if (u.hostname !== '127.0.0.1') outside.push(r.url());
  });
  await scenario(context, 'calm');
  await open(page);
  await page.waitForLoadState('networkidle');
  expect(outside).toEqual([]);
  // A small entry of its own: no radio, no Board, no charts.
  await expect(page.locator('audio')).toHaveCount(0);
  const scripts = await page.locator('script[src]').evaluateAll(s => s.map(x => x.getAttribute('src')));
  expect(scripts.some(s => /echarts|index-/.test(String(s)))).toBe(false);
});

test('dashboard: the district’s local monitor gone quiet is a matter needing attention', async ({
  page,
  context,
  browserName
}) => {
  // A calm day otherwise, so the silence leads (an outage would keep the lead).
  await calm(context);
  await context.route(
    url => url.pathname === '/api/status',
    async (route: Route) => {
      const url = new URL(route.request().url());
      url.searchParams.set('monitor', 'silent');
      await route.fallback({ url: url.href });
    }
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDashboard(page);
  const band = page.locator('header.band');
  await expect(band.locator('.headline')).toHaveText(
    /^The district’s local monitor hasn’t reported since \d{1,2}:\d{2}\s?[AP]M\.$/
  );
  await expect(band).toHaveAttribute('data-field', 'attention');
  await expect(band).toContainText('IT was emailed at');
  if (SHOTS && browserName === 'chromium')
    await band.screenshot({ path: `${SHOTS}/cloudflare-dashboard-local-monitor-silent.png` });
});
