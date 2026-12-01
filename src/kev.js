// CISA's Known Exploited Vulnerabilities catalog: flaws attackers are using right now, each
// with a federal remediation due date. Signal shows the ones added in the last 30 days and
// marks those in software the district runs ("ours").
//
// The catalog is one ~2 MB JSON file, so in the Worker it runs as a job in the Jobs Durable
// Object (src/jobs.js), cached for an hour.
import { upstream } from './security.js';

export const KEV_URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';

// The district's stack as "Vendor" or "Vendor:product" (case-insensitive; the product part
// matches anywhere in CISA's product name). Override with KEV_STACK, comma-separated.
export const DEFAULT_STACK = Object.freeze([
  'Google:Chrom',
  'Apple',
  'Microsoft:Windows',
  'Microsoft:Edge',
  'Cisco',
  'Fortinet',
  'Mozilla',
  'Adobe',
  'Ivanti',
  'SonicWall',
  'VMware',
  'Zyxel',
  'Jamf'
]);

/** Parses "Vendor" / "Vendor:product" entries; empty input gives the default stack. */
export function parseStack(value) {
  const entries = (typeof value === 'string' ? value.split(',') : value || DEFAULT_STACK)
    .map(entry => String(entry).trim())
    .filter(Boolean)
    .slice(0, 100)
    .map(entry => {
      const [vendor, product = ''] = entry.split(':').map(x => x.trim().toLowerCase());
      return { vendor, product };
    })
    .filter(x => x.vendor);
  return entries.length ? entries : parseStack(DEFAULT_STACK);
}

/** True when CISA's vendor and product match an entry of the stack. */
export function inStack(vendor, product, stack) {
  const v = String(vendor || '').toLowerCase(),
    p = String(product || '').toLowerCase();
  return stack.some(x => v.includes(x.vendor) && (!x.product || p.includes(x.product)));
}

const clip = (value, max) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The catalog's entries added in the last 30 days, newest first, at most 40. */
export function parseKev(data, { now = Date.now(), stack = parseStack() } = {}) {
  if (!Array.isArray(data?.vulnerabilities)) throw new Error('KEV schema changed');
  const since = new Date(now - 30 * 86400000).toISOString().slice(0, 10);
  const recent = data.vulnerabilities
    .filter(v => DATE.test(v.dateAdded) && v.dateAdded >= since && /^CVE-\d{4}-\d{4,7}$/.test(v.cveID))
    .sort((a, b) => b.dateAdded.localeCompare(a.dateAdded) || b.cveID.localeCompare(a.cveID));
  // Flaws in the district's own software are always kept; the rest fill up to 40.
  const ours = recent.filter(v => inStack(v.vendorProject, v.product, stack)).slice(0, 40);
  const kept = new Set([...ours, ...recent.filter(v => !ours.includes(v)).slice(0, 40 - ours.length)]);
  const items = recent
    .filter(v => kept.has(v))
    .map(v => ({
      cveID: v.cveID,
      vendor: clip(v.vendorProject, 80),
      product: clip(v.product, 120),
      name: clip(v.vulnerabilityName, 200),
      dateAdded: v.dateAdded,
      dueDate: DATE.test(v.dueDate) ? v.dueDate : null,
      ransomware: String(v.knownRansomwareCampaignUse).toLowerCase() === 'known',
      ours: inStack(v.vendorProject, v.product, stack)
    }));
  return {
    available: true,
    catalogVersion: clip(data.catalogVersion, 40) || null,
    items
  };
}

export async function kev(env = {}, fetcher = fetch, now = Date.now()) {
  const checkedAt = new Date(now).toISOString();
  try {
    const raw = await upstream(KEV_URL, { fetcher, timeout: 15000, limit: 8 * 1024 * 1024 });
    return { ...parseKev(JSON.parse(raw), { now, stack: parseStack(env.KEV_STACK) }), checkedAt };
  } catch {
    return { available: false, items: [], error: 'CISA KEV catalog unavailable', checkedAt };
  }
}
