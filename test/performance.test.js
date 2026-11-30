import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { moduleGraph } from '../scripts/module-graph.mjs';

test('index.html preloads exactly the modules app.js imports', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const preloaded = [...html.matchAll(/<link rel="modulepreload" href="\/([^"]+)"/g)].map(m => m[1]).sort();
  const imported = moduleGraph()
    .filter(file => file !== 'app.js')
    .sort();
  assert.deepEqual(
    preloaded,
    imported,
    'Update the modulepreload list in public/index.html (npm run modules prints it)'
  );
});

test('Board styles do not block the dashboard first paint', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const sheet of ['tv.css', 'mission-control.css'])
    assert.match(html, new RegExp(`href="/${sheet}" media="print" data-board-css`));
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /link\[data-board-css\]/);
  assert.match(app, /sheet\.media = 'all'/);
});
