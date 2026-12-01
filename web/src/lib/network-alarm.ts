// Network alert for the Board: when the Network channel's verdict (networkVerdict in
// shared/network-board.js) has been "bad" for three minutes straight, the Board plays a tone and
// speaks it once; when it recovers after that, it says so once. It never repeats while the
// network stays bad, and a short blip under three minutes says nothing at all.
export const HOLD_MS = 3 * 60000;

export type AlarmEvent = { kind: 'down' | 'recovered'; since: number };

export function createNetworkAlarm(holdMs = HOLD_MS) {
  let badSince: number | null = null,
    alerted = false;
  return {
    /** Feed the current verdict tone; returns an event when one should be announced. */
    update(tone: string, now = Date.now()): AlarmEvent | null {
      if (tone === 'bad') {
        badSince ??= now;
        if (!alerted && now - badSince >= holdMs) {
          alerted = true;
          return { kind: 'down', since: badSince };
        }
        return null;
      }
      // Unknown (still measuring) neither starts nor ends an outage.
      if (tone === 'unknown') return null;
      const since = badSince;
      badSince = null;
      if (alerted) {
        alerted = false;
        return { kind: 'recovered', since: since ?? now };
      }
      return null;
    },
    get alerted() {
      return alerted;
    },
    reset() {
      badSince = null;
      alerted = false;
    }
  };
}

/** What the Board says aloud for a network alert. */
export function spokenNetwork(event: AlarmEvent, title: string, detail: string, now = Date.now()): string {
  const minutes = Math.max(1, Math.round((now - event.since) / 60000));
  const strip = (text: string) => text.replace(/[.\s]+$/, '');
  return event.kind === 'down'
    ? ['Network alert', strip(title), detail ? strip(detail) : null, `For ${minutes} minutes`]
        .filter(Boolean)
        .join('. ') + '.'
    : `Network recovered after ${minutes} minutes.`;
}
