// Screenshot regression tests for the Board. Every scene is rendered at a frozen time with fixed data,
// compared with the baseline in test/visual/, and fails when too many pixels differ.
//   npm run test:visual            compare with the baselines
//   UPDATE=1 npm run test:visual   write new baselines (review the images before committing them)
// VISUAL_MAX_DIFF is the share of pixels allowed to differ (default 0.01) after both images are blurred, to absorb
// anti-aliasing differences between machines. Failures leave <scene>.actual.png and <scene>.diff.png in artifacts/visual/.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { stubExternalProbes } from './stub-network.mjs';

const FIXED = Date.parse('2026-03-12T15:00:00Z'); // Thursday 11:00 in Warren, RI
const port = process.env.VISUAL_PORT || '4175';
const maxDiff = Number(process.env.VISUAL_MAX_DIFF || 0.01);
const update = Boolean(process.env.UPDATE);
// Both images are blurred a little before the comparison and small colour changes are ignored, so differences in
// how a machine anti-aliases text do not count, while moved, resized or recoloured elements still do.
const blurPx = Number(process.env.VISUAL_BLUR || 2);
const tolerance = Number(process.env.VISUAL_TOLERANCE || 28);
const baselines = new URL('../test/visual/', import.meta.url);
const outputs = new URL('../artifacts/visual/', import.meta.url);

const scenes = [
  { name: 'services-1080', channel: 'services', size: [1920, 1080], incident: true },
  { name: 'services-calm-1080', channel: 'services', size: [1920, 1080], calm: true },
  { name: 'outlook-1080', channel: 'outlook', size: [1920, 1080] },
  { name: 'weather-1080', channel: 'weather', size: [1920, 1080] },
  { name: 'network-1080', channel: 'network', size: [1920, 1080] },
  { name: 'news-1080', channel: 'news', size: [1920, 1080] },
  { name: 'services-768', channel: 'services', size: [1366, 768], incident: true },
  { name: 'weather-768', channel: 'weather', size: [1366, 768] },
  { name: 'services-4k', channel: 'services', size: [3840, 2160], incident: true },
  { name: 'services-phone', channel: 'services', size: [390, 844], incident: true }
];
// Things that change on every run or only exist while a person is near the screen.
const hide = `
  #tv-clock, #tv-date, #tv-next, #tv-countdown, #tv-ticker, #tv-radio-dock .radio-bar,
  .tv-actions, #tv-display, #tv-notifications { visibility: hidden !important; }
`;

// The app asks for Inter and a handful of system fonts, which differ from machine to machine. The tests ship
// their own Inter and use it for every family, so text is drawn identically on a laptop and on a CI runner.
const fontFiles = [
  [400, 'Visual Inter', 'Inter-Regular'],
  [500, 'Visual Inter', 'Inter-Medium'],
  [600, 'Visual Inter', 'Inter-SemiBold'],
  [700, 'Visual Inter', 'Inter-Bold'],
  [800, 'Visual Inter', 'Inter-ExtraBold']
];
const fontCss =
  fontFiles
    .map(
      ([weight, family, file]) =>
        `@font-face { font-family: '${family}'; font-weight: ${weight}; font-display: block; src: url(/__visual-fonts/${file}.woff2) format('woff2'); }`
    )
    .join('\n') + '\n.tv-board, .tv-board * { font-family: "Visual Inter", sans-serif !important; }';

const preview = spawn(process.execPath, ['--import', './scripts/freeze-time.mjs', 'scripts/preview.mjs'], {
  env: { ...process.env, PORT: port }
});
const deadline = setTimeout(() => {
  preview.kill();
  console.error('Visual suite exceeded 240 seconds');
  process.exit(1);
}, 240000);
let browser;
const failures = [];
try {
  await new Promise((resolve, reject) => {
    preview.stdout.once('data', resolve);
    preview.once('error', reject);
    preview.once('exit', code => reject(new Error(`Preview exited: ${code}`)));
  });
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: [
      '--mute-audio',
      '--font-render-hinting=none',
      ...(process.env.VISUAL_EXTRA_ARGS?.split(' ') ?? []),
      ...(process.env.CHROME_PATH ? ['--no-sandbox'] : [])
    ]
  });
  await mkdir(baselines, { recursive: true });
  await mkdir(outputs, { recursive: true });
  const judge = await browser.newPage();

  async function compare(name, actual) {
    const file = new URL(`${name}.png`, baselines);
    const expected = await readFile(file).catch(() => null);
    if (update || !expected) {
      if (!update) failures.push(`${name}: no baseline (run UPDATE=1 npm run test:visual)`);
      else await writeFile(file, actual);
      console.log(`${update ? 'wrote' : 'missing'} ${name}`);
      return;
    }
    const result = await judge.evaluate(
      async ([a, b, blur, tolerance]) => {
        const load = src =>
          new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = reject;
            image.src = `data:image/png;base64,${src}`;
          });
        const [one, two] = await Promise.all([load(a), load(b)]);
        if (one.width !== two.width || one.height !== two.height)
          return { sizeMismatch: [one.width, one.height, two.width, two.height] };
        const read = image => {
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          context.filter = `blur(${blur}px)`;
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height);
        };
        const x = read(one),
          y = read(two),
          out = new ImageData(x.width, x.height);
        let differing = 0;
        for (let i = 0; i < x.data.length; i += 4) {
          const delta = Math.max(
            Math.abs(x.data[i] - y.data[i]),
            Math.abs(x.data[i + 1] - y.data[i + 1]),
            Math.abs(x.data[i + 2] - y.data[i + 2])
          );
          const bad = delta > tolerance;
          if (bad) differing++;
          out.data.set(
            bad ? [255, 0, 80, 255] : [y.data[i] >> 2, y.data[i + 1] >> 2, y.data[i + 2] >> 2, 255],
            i
          );
        }
        const canvas = document.createElement('canvas');
        canvas.width = x.width;
        canvas.height = x.height;
        canvas.getContext('2d').putImageData(out, 0, 0);
        return { share: differing / (x.data.length / 4), diff: canvas.toDataURL('image/png').split(',')[1] };
      },
      [expected.toString('base64'), actual.toString('base64'), blurPx, tolerance]
    );
    if (result.sizeMismatch) {
      failures.push(
        `${name}: size changed ${result.sizeMismatch.slice(0, 2)} -> ${result.sizeMismatch.slice(2)}`
      );
    } else if (result.share > maxDiff) {
      await writeFile(new URL(`${name}.actual.png`, outputs), actual);
      await writeFile(new URL(`${name}.diff.png`, outputs), Buffer.from(result.diff, 'base64'));
      failures.push(
        `${name}: ${(result.share * 100).toFixed(2)}% of pixels differ (limit ${maxDiff * 100}%)`
      );
    }
    console.log(`${name}: ${((result.share || 0) * 100).toFixed(3)}% differ`);
  }

  for (const scene of scenes) {
    const context = await browser.newContext({
      viewport: { width: scene.size[0], height: scene.size[1] },
      deviceScaleFactor: 1,
      locale: 'en-US',
      timezoneId: 'America/New_York',
      colorScheme: 'dark',
      reducedMotion: 'reduce'
    });
    await stubExternalProbes(context);
    await context.route('**/__visual-fonts/*.woff2', route =>
      route.fulfill({
        contentType: 'font/woff2',
        body: readFileSync(
          new URL(`fonts/${new URL(route.request().url()).pathname.split('/').pop()}`, baselines)
        )
      })
    );
    await context.clock.setFixedTime(FIXED);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (scene.calm)
      await page.route('**/api/status', async route => {
        const response = await route.fetch();
        const data = await response.json();
        for (const service of data.services) {
          service.status = 'operational';
          service.incidents = [];
          service.affected = [];
          service.held = false;
        }
        await route.fulfill({ response, json: data });
      });
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForSelector('.service-card');
    await page.locator('#board').click();
    await page.waitForSelector('#tv-content .mc-services');
    await page.addStyleTag({ content: hide + fontCss });
    await page.evaluate(
      weights => Promise.all(weights.map(w => document.fonts.load(`${w} 16px 'Visual Inter'`))),
      fontFiles.map(f => f[0])
    );
    if (!scene.incident && (await page.locator('#tv-incident-resume').isVisible()))
      await page.locator('#tv-incident-resume').click();
    if (scene.channel !== 'services')
      await page.locator(`[data-tv-channel=${scene.channel}] .tv-channel-name`).click();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(1500);
    await page.evaluate(() => document.fonts.ready);
    await compare(scene.name, await page.screenshot({ animations: 'disabled' }));
    assert.deepEqual(errors, [], `${scene.name} logged page errors`);
    await context.close();
  }
  assert.deepEqual(failures, [], `Visual differences:\n  ${failures.join('\n  ')}`);
  console.log(`Visual regression passed: ${scenes.length} scenes${update ? ' (baselines updated)' : ''}.`);
} finally {
  clearTimeout(deadline);
  await browser?.close();
  preview.kill();
}
