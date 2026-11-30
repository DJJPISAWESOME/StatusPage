// ABC News on the hour: while a major national or tech story is breaking and ABC News is
// covering it, the Board plays ABC's newest newscast at the top or bottom of the hour,
// once per newscast, during sound hours. The radio is muted while it plays.

const HALF_HOUR = 30 * 60000;

/** The start of the current :00 or :30 slot. */
export const slotStart = now => Math.floor(now / HALF_HOUR) * HALF_HOUR;

/**
 * The newscast to play now, or null. A newscast is due when:
 * - a major national or tech breaking story from the last three hours is covered by ABC News,
 * - the newest episode was published during this half-hour slot and less than 20 minutes ago,
 * - and that episode has not been played on this display.
 */
export function newscastDue(news, { now = Date.now(), played = [] } = {}) {
  const cast = news?.newscast;
  if (!cast?.audio || played.includes(cast.audio)) return null;
  const published = Date.parse(cast.publishedAt);
  if (!Number.isFinite(published) || published < slotStart(now) || now - published > 20 * 60000) return null;
  const story = (news.breaking || []).find(
    item =>
      item.major &&
      item.abc &&
      ['national', 'tech'].includes(item.desk) &&
      now - Date.parse(item.publishedAt) < 3 * 3600000
  );
  return story ? { ...cast, story } : null;
}

/** Remembers played newscasts in this browser so a reload doesn't replay one. */
export function createNewscastLog(storage = globalThis.localStorage) {
  let played = [];
  try {
    played = JSON.parse(storage?.getItem('signal:newscasts-played') || '[]')
      .filter(x => typeof x === 'string')
      .slice(-20);
  } catch {}
  return {
    get played() {
      return played;
    },
    remember(url) {
      played = [...played.filter(x => x !== url), url].slice(-20);
      try {
        storage?.setItem('signal:newscasts-played', JSON.stringify(played));
      } catch {}
    }
  };
}
