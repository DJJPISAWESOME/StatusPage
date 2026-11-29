// When a breaking story may make sound on the Board, and how loudly.
// Adjust SOUND_SCHEDULE to the school's bell schedule.
import { WARREN, localParts } from './board-weather.js';

export const SOUND_SCHEDULE = Object.freeze({
  timezone: WARREN.timezone,
  // Before and after school: full sting and voice.
  dayStart: [6, 30], dayEnd: [17, 0],
  // Class time: a soft chime, no voice.
  classStart: [7, 45], classEnd: [14, 30]
});

const minutes = ([h, m]) => h * 60 + m;

/** 'full', 'chime' or 'silent' for this moment. Nights and weekends are silent. */
export function breakingMode(now = Date.now(), schedule = SOUND_SCHEDULE) {
  const local = localParts(now / 1000, schedule.timezone), at = local.hour * 60 + local.minute;
  if (['Sat', 'Sun'].includes(local.weekday)) return 'silent';
  if (at < minutes(schedule.dayStart) || at >= minutes(schedule.dayEnd)) return 'silent';
  if (at >= minutes(schedule.classStart) && at < minutes(schedule.classEnd)) return 'chime';
  return 'full';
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
