// Weather codes (WMO) and air quality, in words. The app draws its own icons.
export function weatherInfo(value) {
  const code = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(code)) return { kind: 'unknown', label: 'Conditions unavailable' };
  if (code === 0) return { kind: 'sun', label: 'Clear' };
  if (code === 1) return { kind: 'partly', label: 'Mostly clear' };
  if (code === 2) return { kind: 'partly', label: 'Partly cloudy' };
  if (code === 3) return { kind: 'cloud', label: 'Overcast' };
  if ([45, 48].includes(code)) return { kind: 'fog', label: 'Fog' };
  if ([51, 53, 55].includes(code)) return { kind: 'rain', label: 'Drizzle' };
  if ([56, 57, 66, 67].includes(code)) return { kind: 'sleet', label: 'Freezing rain' };
  if ([61, 63, 65, 80, 81, 82].includes(code))
    return { kind: 'rain', label: code >= 80 ? 'Rain showers' : 'Rain' };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { kind: 'snow', label: 'Snow' };
  if ([95, 96, 99].includes(code))
    return { kind: 'storm', label: code === 95 ? 'Thunderstorms' : 'Thunderstorms / hail' };
  return { kind: 'unknown', label: 'Conditions unavailable' };
}

/** An air-quality index with its US EPA category. */
export const aqiLabel = aqi =>
  !Number.isFinite(aqi)
    ? 'Unavailable'
    : `${Math.round(aqi)} · ${aqi <= 50 ? 'Good' : aqi <= 100 ? 'Moderate' : aqi <= 150 ? 'Unhealthy for sensitive groups' : aqi <= 200 ? 'Unhealthy' : 'Very unhealthy'}`;
