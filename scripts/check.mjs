// Build checks for the Worker, the shared modules and the scripts. The web app is built by its own
// toolchain first (npm run build:web); its build writes web/dist, including web/dist/version.json.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { SERVICES } from '../src/catalog.js';
for (const dir of ['src', 'shared', 'scripts', 'functions/api'])
  for (const file of readdirSync(dir))
    if (/\.(m?js)$/.test(file)) execFileSync(process.execPath, ['--check', `${dir}/${file}`]);
if (new Set(SERVICES.map(x => x.id)).size !== SERVICES.length) throw new Error('Duplicate service ID');
for (const s of SERVICES)
  if (!s.url.startsWith('https://') || !s.homepage.startsWith('https://'))
    throw new Error('Insecure provider URL');
if (/mbta/i.test(readFileSync('src/catalog.js', 'utf8'))) throw new Error('Transit integration remains');
// What Cloudflare serves: the built app with its headers, Pages routing and version file.
for (const file of [
  'index.html',
  'public.html',
  '_headers',
  '_routes.json',
  'version.json',
  'sw.js',
  'icon.svg',
  'help.html'
])
  if (!existsSync(`web/dist/${file}`)) throw new Error(`web/dist/${file} is missing: run npm run build:web`);
const { version } = JSON.parse(readFileSync('web/dist/version.json', 'utf8'));
if (!/^[0-9a-f]{16}$/.test(version)) throw new Error('web/dist/version.json has no version');
console.log(
  `Build checks passed: ${SERVICES.length} services, web app and Worker modules valid. Version ${version}.`
);
