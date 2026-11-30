// The last seven days of observation history for the Board: totals for the 7-day bars and every
// interval (fetched page by page, 100 rows each) for the per-day Uptime page.
import { api, type Json } from '../api';
import { weekTotals, type HistoryRow, type Totals } from '../uptime';

export class WeekHistoryStore {
  totals = $state.raw<Totals | null>(null);
  rows = $state.raw<HistoryRow[]>([]);
  /** False when the interval list was cut short (too many pages); totals stay exact. */
  complete = $state(true);
  until = $state(0);
  loaded = $state(false);
  failed = $state(false);
  #version = 0;

  async refresh(maxPages = 12): Promise<void> {
    const version = ++this.#version;
    try {
      const first: Json = await api('/api/history?days=7');
      if (version !== this.#version) return;
      let rows: HistoryRow[] = first.rows || [],
        cursor = first.nextCursor,
        pages = 1;
      while (cursor && pages < maxPages) {
        const next: Json = await api(`/api/history?days=7&before=${encodeURIComponent(cursor)}`);
        if (version !== this.#version) return;
        rows = rows.concat(next.rows || []);
        cursor = next.nextCursor;
        pages++;
      }
      this.totals = weekTotals(first);
      this.rows = rows;
      this.complete = !cursor;
      this.until = first.until || Date.now();
      this.loaded = true;
      this.failed = false;
    } catch {
      if (version === this.#version) this.failed = true;
    }
  }
  cancel(): void {
    this.#version++;
  }
}
