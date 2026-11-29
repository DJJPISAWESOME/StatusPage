export const WARREN = Object.freeze({latitude:41.73,longitude:-71.28,label:'Warren, RI',timezone:'America/New_York'});
export function currentHour(stamp, now=Date.now()) {
  return Number.isFinite(stamp) && stamp*1000<=now && now<(stamp+3600)*1000;
}
export function localDayIndex(times=[], timezone=WARREN.timezone, now=Date.now()) {
  const date=new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'});
  const today=date.format(now);
  return times.findIndex(stamp=>Number.isFinite(stamp)&&date.format(stamp*1000)===today);
}
// Use the containing hour only; never borrow a future or yesterday's value.
export function localConditions(conditions, now=Date.now()) {
  const hourly=conditions?.hourly, i=hourly?.time?.findIndex(t=>currentHour(t,now)) ?? -1;
  const current={...conditions?.current}, fallbackFields=[];
  for(const field of ['temperature_2m','apparent_temperature','relative_humidity_2m','wind_speed_10m','wind_direction_10m','wind_gusts_10m','dew_point_2m','cloud_cover','weather_code','is_day']) {
    if(!Number.isFinite(current[field])&&i>=0&&Number.isFinite(hourly[field]?.[i])){current[field]=hourly[field][i];fallbackFields.push(field);}
  }
  return {current,fallbackFields};
}
export function weatherEffect(code,isDay=1){
  if(!Number.isFinite(code))return 'neutral';
  if(code>=95)return 'storm';
  if([71,73,75,77,85,86].includes(code))return 'snow';
  if([51,53,55,56,57,61,63,65,66,67,80,81,82].includes(code))return 'rain';
  if([45,48].includes(code))return 'fog';
  if(code===3)return 'cloudy';
  if(code===1||code===2)return isDay===0?'night-cloudy':'partly-cloudy';
  return isDay===0?'night':'sunny';
}

// School-day moments for the weather outlook. Adjust these to the district's schedule.
export const SCHOOL_DAY = Object.freeze([
  { label: 'Buses', hour: 7, minute: 0 },
  { label: 'Lunch & recess', hour: 12, minute: 0 },
  { label: 'Dismissal', hour: 14, minute: 30 }
]);

/** Local calendar parts of a Unix time (seconds) in a time zone. */
export function localParts(stamp, timezone = WARREN.timezone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(stamp * 1000).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute), weekday: parts.weekday };
}

const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;
const most = values => { const counts = new Map(); for (const v of values) if (Number.isFinite(v)) counts.set(v, (counts.get(v) || 0) + 1); return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0]; };

/** The next four parts of the day (morning, afternoon, evening, overnight) from the hourly forecast. */
export function restOfDay(hourly, now = Date.now(), timezone = WARREN.timezone) {
  const part = hour => hour >= 6 && hour < 12 ? 'Morning' : hour >= 12 && hour < 17 ? 'Afternoon' : hour >= 17 && hour < 21 ? 'Evening' : 'Overnight';
  const groups = [];
  (hourly?.time || []).forEach((stamp, i) => {
    if ((stamp + 3600) * 1000 <= now) return;
    const local = localParts(stamp, timezone), name = part(local.hour);
    // Overnight spans midnight, so it belongs to the evening's date.
    const key = `${name}-${name === 'Overnight' ? localParts(stamp - 21600, timezone).date : local.date}`;
    let group = groups.at(-1);
    if (!group || group.key !== key) { if (groups.length === 4) return; group = { key, name, temps: [], rain: [], codes: [] }; groups.push(group); }
    group.temps.push(hourly.temperature_2m?.[i]); group.rain.push(hourly.precipitation_probability?.[i]); group.codes.push(hourly.weather_code?.[i]);
  });
  return groups.map(g => ({ name: g.name, temperature: mean(g.temps.filter(Number.isFinite)), rain: Math.max(-Infinity, ...g.rain.filter(Number.isFinite)), code: most(g.codes) }))
    .map(g => ({ ...g, rain: Number.isFinite(g.rain) ? g.rain : NaN }));
}

/** Forecast at each school-day moment for the next weekday whose dismissal hasn't passed. */
export function schoolDayOutlook(hourly, now = Date.now(), timezone = WARREN.timezone, schedule = SCHOOL_DAY) {
  const times = hourly?.time || [];
  for (let offset = 0; offset < 8; offset++) {
    const day = localParts(now / 1000 + offset * 86400, timezone);
    if (['Sat', 'Sun'].includes(day.weekday)) continue;
    const last = schedule.at(-1);
    if (offset === 0 && (day.hour > last.hour || day.hour === last.hour && day.minute >= last.minute)) continue;
    const moments = schedule.map(moment => {
      const i = times.findIndex(stamp => { const local = localParts(stamp, timezone); return local.date === day.date && local.hour === moment.hour; });
      return i < 0 ? null : { ...moment, temperature: hourly.temperature_2m?.[i], rain: hourly.precipitation_probability?.[i], wind: hourly.wind_speed_10m?.[i], code: hourly.weather_code?.[i] };
    });
    if (moments.some(m => !m)) return null;
    return { label: offset === 0 ? 'Today' : day.weekday, moments };
  }
  return null;
}

/** Each AI model's daily high for the next days, with how far apart the models are. */
export function modelDailyHighs(models = [], timezone = WARREN.timezone, now = Date.now(), days = 5) {
  const today = localParts(now / 1000, timezone).date, byDay = new Map();
  models.forEach((model, m) => (model.available ? model.hourly?.time || [] : []).forEach((stamp, i) => {
    const value = model.hourly.temperature_2m?.[i]; if (!Number.isFinite(value)) return;
    const local = localParts(stamp, timezone); if (local.date <= today) return;
    const row = byDay.get(local.date) || { date: local.date, weekday: local.weekday, highs: models.map(() => -Infinity) };
    row.highs[m] = Math.max(row.highs[m], value); byDay.set(local.date, row);
  }));
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(0, days).map(row => {
    const highs = row.highs.map(v => Number.isFinite(v) ? v : null), known = highs.filter(v => v !== null);
    const gap = known.length > 1 ? Math.max(...known) - Math.min(...known) : null;
    return { ...row, highs, gap, agreement: gap === null ? 'One model' : gap <= 2 ? 'Close' : gap <= 5 ? 'Some spread' : 'Uncertain' };
  });
}

/** Plain-language things worth noticing in the week ahead. */
export function weekWatch(daily, timezone = WARREN.timezone) {
  const notes = [];
  (daily?.time || []).forEach((stamp, i) => {
    const day = localParts(stamp + 43200, timezone).weekday;
    if (daily.wind_gusts_10m_max?.[i] >= 35) notes.push({ day, title: `Windy ${day}`, detail: `Gusts near ${Math.round(daily.wind_gusts_10m_max[i])} mph` });
    if (daily.temperature_2m_min?.[i] <= 32) notes.push({ day, title: `Freezing ${day} morning`, detail: `Low ${Math.round(daily.temperature_2m_min[i])}° · icy spots possible` });
    if (daily.precipitation_probability_max?.[i] >= 70 && daily.precipitation_sum?.[i] >= 0.5) notes.push({ day, title: `Soaking rain ${day}`, detail: `${daily.precipitation_sum[i].toFixed(1)} in expected` });
    if (daily.uv_index_max?.[i] >= 6) notes.push({ day, title: `High UV ${day}`, detail: `UV index ${Math.round(daily.uv_index_max[i])}` });
  });
  return notes.slice(0, 4);
}
