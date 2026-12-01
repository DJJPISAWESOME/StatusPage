// Shared setup for every browser test:
// - external probes (DNS over HTTPS, reachability) and map tiles are answered locally, so results
//   never depend on the test machine's network;
// - the radio stream is a quiet local WAV;
// - speech is recorded instead of spoken (window.__spoken);
// - any page error or Content Security Policy violation fails the test.
import { test as base, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const PROBES =
  /^(cloudflare-dns\.com|dns\.google|dns\.quad9\.net|www\.google\.com|www\.cloudflare\.com|www\.apple\.com)$/;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

/** Two minutes of quiet 8 kHz audio that stands in for a station's stream. */
export function wav(seconds = 120): Buffer {
  const rate = 8000,
    samples = rate * seconds,
    out = Buffer.alloc(44 + samples * 2);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + samples * 2, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) out.writeInt16LE(Math.round(200 * Math.sin(i / 9)), 44 + i * 2);
  return out;
}
const STREAM = wav();

export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ context, page }, use) => {
      await context.route(
        url => PROBES.test(url.host),
        route =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'Access-Control-Allow-Origin': '*' },
            body: '{"Status":0,"Answer":[]}'
          })
      );
      await context.route('https://tile.openstreetmap.org/**', route =>
        route.fulfill({ status: 200, contentType: 'image/png', body: PNG })
      );
      for (const host of [
        'https://stream.aiir.com/**',
        'https://nebcoradio.com:8443/**',
        'https://playerservices.streamtheworld.com/**',
        'https://stream.revma.ihrhls.com/**'
      ])
        await context.route(host, route =>
          route.fulfill({ status: 200, contentType: 'audio/wav', body: STREAM })
        );
      await context.addInitScript(() => {
        const w = window as unknown as { __spoken: string[]; __csp: string[]; __realNow: () => number };
        w.__realNow = performance.now.bind(performance);
        w.__spoken = [];
        w.__csp = [];
        document.addEventListener('securitypolicyviolation', e =>
          w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)
        );
        // Real fullscreen would resize the page to the (headless) screen in some engines, so the
        // Board's own layout is tested at the viewport size instead.
        Element.prototype.requestFullscreen = () => Promise.resolve();
        // A stand-in speech engine: every engine (and headless browsers without one) records the
        // words and finishes at once.
        class Utterance {
          text: string;
          lang = '';
          rate = 1;
          pitch = 1;
          voice = null;
          onstart: (() => void) | null = null;
          onend: (() => void) | null = null;
          onerror: (() => void) | null = null;
          constructor(text: string) {
            this.text = text;
          }
        }
        const speech = {
          speak(u: Utterance) {
            w.__spoken.push(u.text);
            setTimeout(() => {
              u.onstart?.();
              u.onend?.();
            }, 10);
          },
          cancel() {},
          getVoices: () => []
        };
        Object.defineProperty(window, 'speechSynthesis', { value: speech, configurable: true });
        Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance, configurable: true });
      });
      const problems: string[] = [];
      page.on('pageerror', e => {
        // WebKit reports a request cancelled by a reload as an error; the app never sees it.
        if (/due to access control checks/.test(e.message)) return;
        problems.push(`pageerror: ${e.message}`);
      });
      page.on('console', m => {
        if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text()))
          problems.push(`csp: ${m.text()}`);
      });
      await use(problems);
      const csp = await page
        .evaluate(() => (window as unknown as { __csp?: string[] }).__csp || [])
        .catch(() => []);
      expect([...problems, ...csp.map(c => `csp: ${c}`)]).toEqual([]);
    },
    { auto: true }
  ]
});
export { expect };

/**
 * Installs Playwright's fake clock. Pass realLatency to keep performance.now() real, so the
 * diagnostics' latency samples are not stretched by jumps in fake time.
 */
export async function fakeClock(page: Page, { realLatency = false } = {}): Promise<void> {
  await page.clock.install();
  if (realLatency)
    await page.addInitScript(() => {
      performance.now = (window as unknown as { __realNow: () => number }).__realNow;
    });
}

/**
 * Moves fake time forward in small steps. API requests are real, so between steps they get a
 * moment to settle instead of timing out inside one long jump.
 */
export async function advance(page: Page, ms: number, step = 2000): Promise<void> {
  for (let done = 0; done < ms; done += step) {
    await page.clock.runFor(Math.min(step, ms - done));
    await page.waitForTimeout(5);
  }
}

/** Opens the dashboard and waits for the first status snapshot. */
export async function openDashboard(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.service-card').first()).toBeVisible();
}

/** Opens the Board from the dashboard. */
export async function openBoard(page: Page): Promise<void> {
  await openDashboard(page);
  await page.locator('#board').click();
  await expect(page.locator('#tv-board')).toBeVisible();
}

/** Selects a Board channel by name. */
export async function channel(page: Page, id: string): Promise<void> {
  await page.getByRole('button', { name: `Show ${id} channel`, exact: true }).click();
  await expect(page.locator('#tv-board')).toHaveAttribute('data-scene', id);
}

/** WCAG 2.0/2.1 A and AA rule IDs violated on the page (or a part of it). */
export async function axe(
  page: Page,
  include?: string
): Promise<{ id: string; targets: string[]; why: string }[]> {
  // Let charts and first requests settle: Firefox can crash the tab when axe walks a page that
  // is still drawing (a browser bug, not a page error).
  await page.waitForLoadState('networkidle').catch(() => {});
  // Firefox 159 (Playwright 1.65) also crashes the tab when axe reads
  // Element.ariaLabelledByElements. The app never reads it; hiding it from axe in the test page
  // makes axe use the aria-labelledby attribute, which it checks the same way.
  if (page.context().browser()?.browserType().name() === 'firefox')
    await page.evaluate(() =>
      Object.defineProperty(Element.prototype, 'ariaLabelledByElements', {
        configurable: true,
        get: () => undefined
      })
    );
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']);
  if (include) builder = builder.include(include);
  const result = await builder.analyze();
  return result.violations.map(v => ({
    id: v.id,
    targets: v.nodes.map(n => n.target.join(' ')),
    why: v.nodes[0]?.any[0]?.message || v.help
  }));
}

/** A CISA KEV answer (/api/kev) for tests: one flaw in software we run, one elsewhere. */
export const KEV = {
  available: true,
  checkedAt: new Date().toISOString(),
  items: [
    {
      cveID: 'CVE-2026-0001',
      vendor: 'Google',
      product: 'Chrome',
      name: 'Example use-after-free in Chrome (preview)',
      dateAdded: '2026-11-28',
      dueDate: '2026-12-19',
      ransomware: 'Unknown',
      ours: true
    },
    {
      cveID: 'CVE-2026-0002',
      vendor: 'Example',
      product: 'Router',
      name: 'Example router flaw (preview)',
      dateAdded: '2026-11-29',
      dueDate: '2026-12-20',
      ransomware: 'Known',
      ours: false
    }
  ]
};
