// The browser modules reachable from public/app.js, in load order. Used by the build check and a
// test to keep index.html's <link rel="modulepreload"> list in step with the real imports.
import { readFileSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';

const PUBLIC = resolve('public');
const IMPORT = /\bimport\s+(?:[^'"]*?\s+from\s+)?['"](\.\/[^'"]+)['"]/g;

export function moduleGraph(entry = 'app.js') {
  const seen = new Set(),
    order = [];
  (function visit(file) {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(resolve(PUBLIC, file), 'utf8');
    for (const [, spec] of source.matchAll(IMPORT))
      visit(relative(PUBLIC, resolve(dirname(resolve(PUBLIC, file)), spec)));
    order.push(file);
  })(entry);
  return order;
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(moduleGraph().join('\n'));
