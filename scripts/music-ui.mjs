import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { verifyRequests } from './request-ui.mjs';
import { verifyAudio } from './audio-ui.mjs';

const preview = spawn(process.execPath, ['scripts/preview.mjs'], { env: { ...process.env, PORT: '4173' } });
let browser;
try {
  await new Promise((resolve, reject) => {
    preview.stdout.once('data', resolve);
    preview.once('error', reject);
    preview.once('exit', code => reject(new Error(`Preview exited: ${code}`)));
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--mute-audio']
  });
  await mkdir('artifacts', { recursive: true });
  await verifyRequests(browser);
  await verifyAudio(browser);
} finally {
  await browser?.close();
  preview.kill();
}
