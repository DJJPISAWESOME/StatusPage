// Which version of Signal this display is running, when it last updated and how: a page load
// or an in-place hot swap. Shown on the Network channel's first page and in dashboard diagnostics.
import { api } from './api';

export interface RunningVersion {
  version: string | null;
  since: number;
  how: 'page load' | 'hot swap';
}

export class VersionStore {
  version = $state<string | null>(null);
  since = $state(Date.now());
  how = $state<'page load' | 'hot swap'>('page load');

  constructor(initial?: Partial<RunningVersion>) {
    if (initial?.version) this.version = initial.version;
    if (initial?.since) this.since = initial.since;
    if (initial?.how) this.how = initial.how;
  }

  /** A page load reads /version.json once; a hot swap already knows the version it swapped to. */
  async load(): Promise<void> {
    if (this.version) return;
    try {
      const data = await api<{ version?: string }>(`/version.json?t=${Date.now()}`);
      if (typeof data.version === 'string') this.version = data.version;
    } catch {
      // Development servers have no version file.
    }
  }

  get label(): string {
    return this.version ? this.version.slice(0, 8) : 'development build';
  }

  /** "Updated 2:41 PM by hot swap" / "Loaded 9:02 AM". */
  describe(timeZone?: string): string {
    const at = new Date(this.since);
    const sameDay = at.toDateString() === new Date().toDateString();
    const when = at.toLocaleString([], {
      ...(sameDay ? {} : { weekday: 'short' }),
      hour: 'numeric',
      minute: '2-digit',
      ...(timeZone ? { timeZone } : {})
    });
    return this.how === 'hot swap' ? `Updated ${when} by hot swap` : `Loaded ${when} (page load)`;
  }
}
