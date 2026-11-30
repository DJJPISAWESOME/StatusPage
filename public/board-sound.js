// When a breaking story may make sound on the Board. There is no bell schedule:
// sound plays on weekdays during the day and stays silent at night and on weekends.
import { WARREN, localParts } from './board-weather.js';

export const SOUND_SCHEDULE = Object.freeze({ timezone: WARREN.timezone, start: [7, 0], end: [18, 0] });

const minutes = ([h, m]) => h * 60 + m;

/** 'full' (sting and spoken headline) or 'silent' for this moment. */
export function breakingMode(now = Date.now(), schedule = SOUND_SCHEDULE) {
  const local = localParts(now / 1000, schedule.timezone), at = local.hour * 60 + local.minute;
  if (['Sat', 'Sun'].includes(local.weekday)) return 'silent';
  return at >= minutes(schedule.start) && at < minutes(schedule.end) ? 'full' : 'silent';
}

/**
 * Decides which breaking stories are announced: each story once, at most one every
 * 15 minutes and three an hour, and only while the story is still fresh.
 */
export function createBreakingGate({ storage = globalThis.localStorage, maxPerHour = 3, cooldownMs = 15 * 60000, freshMs = 2 * 3600000 } = {}) {
  let seen = [], played = [];
  try { seen = JSON.parse(storage?.getItem('signal:breaking-seen') || '[]').filter(x => typeof x === 'string').slice(-50); } catch {}
  const remember = url => { seen = [...seen.filter(x => x !== url), url].slice(-50); try { storage?.setItem('signal:breaking-seen', JSON.stringify(seen)); } catch {} };
  return {
    /** Returns the story to announce now, if any, and records it. */
    pick(stories = [], now = Date.now()) {
      played = played.filter(at => now - at < 3600000);
      if (played.length >= maxPerHour || played.some(at => now - at < cooldownMs)) return null;
      const story = stories.find(item => item?.url && !seen.includes(item.url) && now - Date.parse(item.publishedAt) < freshMs);
      for (const item of stories) if (item?.url && now - Date.parse(item.publishedAt) >= freshMs) remember(item.url);
      if (!story) return null;
      remember(story.url); played.push(now); return story;
    }
  };
}

/**
 * Ship's bells for the top of the hour, in pairs: the count cycles every four hours, so 12:00
 * and 4:00 ring four pairs (eight bells) and 1:00 and 5:00 ring one pair. Returns the number of
 * strikes, or 0 when it is not the first minute of an hour.
 */
export function hourBells(now = Date.now(), timezone = SOUND_SCHEDULE.timezone) {
  const local = localParts(now / 1000, timezone);
  if (local.minute !== 0) return 0;
  return ((local.hour % 4) || 4) * 2;
}
