// School and organization closings and delays from the Rhode Island Broadcasters Association:
// the list Rhode Island TV and radio stations read on air. The page is a plain table with a
// "UPDATED ..." time, section rows (SCHOOLS, GOVERNMENT, ...) and one row per closing: the
// town, then "Organization: status".
import { upstream } from './security.js';

export const CLOSINGS_URL = 'https://www.ribroadcasters.com/news_and_events/closings_delays/';
// The East Bay is home: these towns are shown first and announced on the Board.
export const HOME_TOWNS = ['Bristol', 'Warren', 'Barrington'];
const HOME_NAMES = /Bristol[\s-]*Warren|\bBWRSD\b|Mt\.? Hope|Roger Williams University|Barrington/i;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const text = html =>
  String(html || '')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (whole, code) =>
      code[0] === '#'
        ? String.fromCodePoint(
            code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
          )
        : (ENTITIES[code.toLowerCase()] ?? whole)
    )
    .replace(/\s+/g, ' ')
    .trim();

/** closed, delayed, early (dismissal) or notice, from the status text. */
export function closingKind(status) {
  if (/\bdelay/i.test(status)) return 'delayed';
  if (/early (release|dismissal)|dismiss(ing|al)? early|close[sd]? early/i.test(status)) return 'early';
  if (/\bclos(ed|ing|ure)\b|\bcancel/i.test(status)) return 'closed';
  return 'notice';
}

export function parseClosings(html) {
  const updated = /UPDATED\s+([A-Z]+,\s+[A-Z]{3}\s+\d{1,2}\s+AT\s+\d{1,2}:\d{2}\s*[AP]M)/i.exec(
    text(html)
  )?.[1];
  // Fail closed: a redesigned page must read as unavailable, never as "no closings".
  if (!updated || !/<table\b/i.test(html)) throw Error('Unexpected closings page');
  const entries = [];
  let section = '';
  for (const [, row] of String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<tr\b|<\/table>)/gi)) {
    const cells = [...row.matchAll(/<td\b([^>]*)>([\s\S]*?)(?=<td\b|<\/tr>|$)/gi)];
    if (cells.length === 1 && /orgname/i.test(cells[0][1]) && text(cells[0][2])) section = text(cells[0][2]);
    if (cells.length !== 2) continue;
    const town = text(cells[0][2]),
      body = cells[1][2];
    const name =
      text(/class="?orgname"?[^>]*>([\s\S]*?)<\/font>/i.exec(body)?.[1]) || text(body).split(': ')[0];
    const status =
      text(/:\s*<font\b[^>]*class="?status"?[^>]*>([\s\S]*?)<\/font>/i.exec(body)?.[1]) ||
      text(body).split(': ').slice(1).join(': ');
    if (!name || !status) continue;
    entries.push({
      section,
      town,
      name: name.slice(0, 160),
      status: status.slice(0, 240),
      kind: closingKind(status),
      home: HOME_TOWNS.some(t => t.toLowerCase() === town.toLowerCase()) || HOME_NAMES.test(name)
    });
  }
  return { updated: updated.replace(/\s+/g, ' '), entries };
}

export async function closings(fetcher = fetch) {
  const checkedAt = new Date().toISOString();
  try {
    const { updated, entries } = parseClosings(
      await upstream(CLOSINGS_URL, { fetcher, accept: 'text/html', limit: 2 * 1024 * 1024 })
    );
    const schools = entries.filter(e =>
      /school|college|universit|academy|day ?care|pre-?k/i.test(`${e.section} ${e.name}`)
    );
    return {
      available: true,
      source: 'Rhode Island Broadcasters Association',
      url: CLOSINGS_URL,
      updated,
      count: entries.length,
      schoolCount: schools.length,
      home: entries.filter(e => e.home),
      entries: entries.slice(0, 300),
      checkedAt,
      fetchedAt: checkedAt
    };
  } catch (error) {
    return {
      available: false,
      source: 'Rhode Island Broadcasters Association',
      url: CLOSINGS_URL,
      reason: error.message?.slice(0, 120) || 'Closings unavailable',
      home: [],
      entries: [],
      checkedAt,
      fetchedAt: checkedAt
    };
  }
}
