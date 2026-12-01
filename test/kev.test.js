import test from 'node:test';
import assert from 'node:assert/strict';
import { kev, parseKev, parseStack, inStack, KEV_URL } from '../src/kev.js';
import { kevLine, ourKev } from '../shared/news-desk.js';

const now = Date.parse('2026-12-01T15:00:00Z');
const entry = (cveID, vendorProject, product, dateAdded, extra = {}) => ({
  cveID,
  vendorProject,
  product,
  vulnerabilityName: `${vendorProject} ${product} Vulnerability`,
  dateAdded,
  dueDate: '2026-12-15',
  knownRansomwareCampaignUse: 'Unknown',
  ...extra
});

test('the KEV catalog keeps the last 30 days, newest first, and marks the district stack', () => {
  const result = parseKev(
    {
      catalogVersion: '2026.12.01',
      vulnerabilities: [
        entry('CVE-2026-1111', 'Google', 'Chromium V8', '2026-11-28'),
        entry('CVE-2026-2222', 'Drupal', 'Core', '2026-11-30', { knownRansomwareCampaignUse: 'Known' }),
        entry('CVE-2026-3333', 'Microsoft', 'Exchange Server', '2026-11-29'),
        entry('CVE-2026-4444', 'Microsoft', 'Windows', '2026-11-29'),
        entry('CVE-2026-5555', 'Apple', 'Multiple Products', '2026-10-01'),
        entry('not-a-cve', 'Apple', 'iOS', '2026-11-30')
      ]
    },
    { now }
  );
  assert.deepEqual(
    result.items.map(i => [i.cveID, i.ours]),
    [
      ['CVE-2026-2222', false],
      ['CVE-2026-4444', true],
      ['CVE-2026-3333', false],
      ['CVE-2026-1111', true]
    ]
  );
  assert.deepEqual(result.items[0], {
    cveID: 'CVE-2026-2222',
    vendor: 'Drupal',
    product: 'Core',
    name: 'Drupal Core Vulnerability',
    dateAdded: '2026-11-30',
    dueDate: '2026-12-15',
    ransomware: true,
    ours: false
  });
  assert.throws(() => parseKev({}, { now }));
});

test('the cap of 40 never drops a flaw in software the district runs', () => {
  const many = Array.from({ length: 60 }, (_, i) =>
    entry(`CVE-2026-${String(10000 + i)}`, 'Other', 'Thing', '2026-11-30')
  );
  const result = parseKev(
    { vulnerabilities: [...many, entry('CVE-2026-0001', 'Cisco', 'Meraki MX', '2026-11-05')] },
    { now }
  );
  assert.equal(result.items.length, 40);
  assert.equal(result.items.at(-1).cveID, 'CVE-2026-0001');
});

test('the stack is configurable as Vendor or Vendor:product', () => {
  const stack = parseStack('Cisco, Google:Chrom , ');
  assert.equal(inStack('Cisco', 'Meraki MX', stack), true);
  assert.equal(inStack('Google', 'Chromium Mojo', stack), true);
  assert.equal(inStack('Google', 'Android', stack), false);
  assert.equal(parseStack('').length > 5, true, 'empty falls back to the default');
});

test('KEV fetches one catalog and reports failure as unavailable', async () => {
  const urls = [];
  const ok = await kev(
    { KEV_STACK: 'Drupal' },
    async url => {
      urls.push(url);
      return Response.json({ vulnerabilities: [entry('CVE-2026-2222', 'Drupal', 'Core', '2026-11-30')] });
    },
    now
  );
  assert.deepEqual(urls, [KEV_URL]);
  assert.equal(ok.items[0].ours, true);
  const down = await kev({}, async () => new Response('no', { status: 403 }), now);
  assert.equal(down.available, false);
  assert.deepEqual(down.items, []);
});

test('the Board and Signal Desk show only flaws in the district stack', () => {
  const items = [
    { cveID: 'CVE-2026-1', vendor: 'Google', product: 'Chromium V8', dueDate: '2026-12-15', ours: true },
    { cveID: 'CVE-2026-2', vendor: 'Drupal', product: 'Core', dueDate: '2026-12-15', ours: false }
  ];
  assert.deepEqual(
    ourKev({ available: true, items }).map(i => i.cveID),
    ['CVE-2026-1']
  );
  assert.equal(ourKev(null).length, 0);
  assert.equal(kevLine(items[0]), 'Google Chromium V8 · CVE-2026-1 · fix by Dec 15');
});
