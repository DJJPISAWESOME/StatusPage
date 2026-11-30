// Writes public/version.json: a hash of every browser and Worker file. Connected pages fetch it
// (a free static asset) and reload themselves when it changes after a deploy.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const OUT = 'public/version.json';

function files(dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

export function appVersion(roots = ['public', 'src']) {
  const hash = createHash('sha256');
  for (const file of roots
    .flatMap(files)
    .filter(file => relative('.', file) !== OUT)
    .sort()) {
    hash.update(file);
    hash.update(readFileSync(file));
  }
  return hash.digest('hex').slice(0, 16);
}

export function writeVersion() {
  const version = appVersion();
  writeFileSync(OUT, `${JSON.stringify({ version }, null, 2)}\n`);
  return version;
}
