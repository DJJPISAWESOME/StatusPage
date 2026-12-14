import {
  WARREN,
  currentHour,
  localDayIndex,
  localConditions,
  weatherEffect,
  restOfDay,
  weekWatch
} from './board-weather.js';
import { weatherIcon } from './weather-icons.js';
import { modelDays, outlookSummary } from './ai-outlook.js';
import { node, number, condition } from './board-dom.js';

// The Weather channel: five pages for Warren, RI.
export function createWeatherChannel(core) {
  const { api, store, screen, content, title } = core;
  let weatherVersion = 0,
    renderedWeatherHour;
  const weatherPages = [
    'Local conditions',
    'Hour by hour',
    'AI model outlook',
    'The week ahead',
    'Alerts & sky'
  ];

  const localTime = stamp =>
    new Date(stamp * 1000).toLocaleTimeString([], { hour: 'numeric', timeZone: WARREN.timezone });

  function metric(label, value, className = 'tv-network-card') {
    const card = node('div', className);
    card.append(node('span', '', label), node('strong', '', value));
    return card;
  }
  function weather() {
    const weatherPage = core.page();
    renderedWeatherHour = Math.floor(Date.now() / 3600000);
    title(weatherPages[weatherPage], WARREN.label);
    screen.dataset.weatherPage = String(weatherPage);
    [weatherCurrent, weatherHourly, weatherModels, weatherDays, weatherAlertsSky][weatherPage]();
    const alerts = store.forecast?.alerts?.items || [];
    if (alerts.length && weatherPage !== 4)
      content.append(
        node(
          'p',
          'tv-weather-alert',
          `WEATHER ALERT · ${alerts
            .slice(0, 2)
            .map(a => a.event)
            .join(' · ')}`
        )
      );
    else if (store.forecast?.alerts?.available === false)
      content.append(node('p', 'tv-muted', 'Weather alerts could not be checked.'));
    const stamp = store.forecast?.conditions?.fetchedAt;
    content.append(
      node(
        'p',
        'tv-muted',
        `${store.forecast?.refreshFailed ? 'Refresh unavailable · showing last received report · ' : ''}Forecast estimates · °F / mph · ${stamp ? 'updated ' + new Date(stamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: WARREN.timezone }) : 'update time unavailable'} · pages change every ${core.pageMs('weather') / 1000} seconds`
      )
    );
  }
  const detailedTime = stamp =>
    Number.isFinite(stamp)
      ? new Date(stamp * 1000).toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: WARREN.timezone
        })
      : '—';
  function weatherCurrent() {
    const resolved = localConditions(store.forecast?.conditions),
      data = resolved.current;
    if (!Number.isFinite(data.temperature_2m)) {
      content.append(node('p', 'tv-empty', 'Local conditions are unavailable.'));
      return;
    }
    screen.dataset.conditions = weatherEffect(data.weather_code, data.is_day);
    const effect = node('div', 'tv-weather-effects');
    effect.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 16; i++) {
      const particle = node('i', '');
      particle.style.setProperty('--i', i);
      effect.append(particle);
    }
    content.append(effect);
    if (resolved.fallbackFields.length)
      content.append(
        node('p', 'tv-muted', 'Some details use this hour’s forecast where current readings are unavailable.')
      );
    const daily = store.forecast.conditions.daily,
      day = localDayIndex(daily?.time, WARREN.timezone);
    const main = node('div', 'tv-current-stage'),
      hero = node('div', 'tv-weather-now');
    hero.append(
      node('span', 'tv-now-kicker', 'RIGHT NOW · WARREN, RI'),
      node('div', 'tv-temperature', number(data.temperature_2m, '°')),
      weatherIcon(data.weather_code, 'tv-weather-symbol'),
      node('h2', '', condition(data.weather_code)),
      node('p', 'tv-feels', `Feels like ${number(data.apparent_temperature, '°F')}`)
    );
    const range = node('div', 'tv-today-range');
    range.append(
      metric('Today’s high', number(daily?.temperature_2m_max?.[day], '°')),
      metric('Today’s low', number(daily?.temperature_2m_min?.[day], '°'))
    );
    hero.append(range);
    const metrics = node('div', 'tv-current-metrics');
    const wind = Number.isFinite(data.wind_direction_10m)
      ? ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(data.wind_direction_10m / 45) % 8]
      : '';
    const pressure = Number.isFinite(data.pressure_msl)
      ? `${(data.pressure_msl * 0.02953).toFixed(2)} in`
      : '—';
    const visibility = Number.isFinite(data.visibility)
      ? `${Math.min(10, Math.round(data.visibility / 1609.34))} mi`
      : '—';
    const uv = Number.isFinite(data.uv_index)
      ? `${Math.round(data.uv_index)} · ${data.uv_index < 3 ? 'low' : data.uv_index < 6 ? 'moderate' : data.uv_index < 8 ? 'high' : 'very high'}`
      : '—';
    metrics.append(
      metric('Wind', `${wind} ${number(data.wind_speed_10m, ' mph')}`.trim()),
      metric('Wind gusts', number(data.wind_gusts_10m, ' mph')),
      metric('Humidity', number(data.relative_humidity_2m, '%')),
      metric('Dew point', number(data.dew_point_2m, '°F')),
      metric('Pressure', pressure),
      metric('Visibility', visibility),
      metric('UV index', uv),
      metric('Cloud cover', number(data.cloud_cover, '%')),
      metric('Today’s rain chance', number(daily?.precipitation_probability_max?.[day], '%'))
    );
    const side = node('aside', 'mc-weather-side');
    const parts = restOfDay(store.forecast.conditions.hourly);
    if (parts.length) {
      const box = node('section', 'mc-weather-box');
      box.append(node('h3', '', 'Rest of today & tomorrow'));
      for (const part of parts) {
        const row = node('div', 'mc-part');
        row.append(
          node('span', '', part.tomorrow ? `Tomorrow ${part.name.toLowerCase()}` : part.name),
          node('b', '', condition(part.code)),
          node('strong', '', number(part.temperature, '°')),
          node('small', '', `${number(part.rain, '%')} rain`)
        );
        box.append(row);
      }
      side.append(box);
    }
    main.append(hero, metrics);
    if (side.childElementCount) main.append(side);
    content.append(main);
    const length = Number.isFinite(daily?.daylight_duration?.[day])
      ? `${Math.floor(daily.daylight_duration[day] / 3600)} h ${Math.round((daily.daylight_duration[day] % 3600) / 60)} m`
      : '—';
    const air = store.forecast.air?.available
      ? `${Math.round(store.forecast.air.aqi)} · ${store.forecast.air.aqi <= 50 ? 'good' : store.forecast.air.aqi <= 100 ? 'moderate' : store.forecast.air.aqi <= 150 ? 'unhealthy for sensitive groups' : 'unhealthy'}`
      : 'Unavailable';
    const daylight = node('div', 'tv-daylight');
    daylight.append(
      metric('Sunrise', detailedTime(daily?.sunrise?.[day])),
      metric('Sunset', detailedTime(daily?.sunset?.[day])),
      metric('Daylight', length),
      metric('Air quality (US AQI)', air)
    );
    content.append(daylight);
  }
  function weatherHourly() {
    const hourly = store.forecast?.conditions?.hourly;
    const indices = (hourly?.time || [])
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t >= Math.floor(Date.now() / 3600000) * 3600)
      .slice(0, 6);
    if (!indices.length) {
      content.append(node('p', 'tv-empty', 'Hourly forecast is unavailable.'));
      return;
    }
    const grid = node('div', 'tv-hourly');
    for (const { t, i } of indices) {
      const isNow = currentHour(t);
      const card = node('article', isNow ? 'tv-hour tv-hour-now' : 'tv-hour');
      card.dataset.hour = String(t);
      if (isNow) card.setAttribute('aria-current', 'time');
      card.append(node('span', 'tv-hour-label', isNow ? 'NOW' : 'FORECAST'));
      card.append(
        node('h2', '', localTime(t)),
        weatherIcon(hourly.weather_code?.[i] ?? hourly.weathercode?.[i]),
        node('strong', 'tv-hour-temp', number(hourly.temperature_2m?.[i], '°')),
        node('p', '', condition(hourly.weather_code?.[i] ?? hourly.weathercode?.[i])),
        node('span', '', `${number(hourly.precipitation_probability?.[i], '%')} precip.`),
        node('small', '', `Wind ${number(hourly.wind_speed_10m?.[i], ' mph')}`)
      );
      grid.append(card);
    }
    content.append(grid);
  }
  function weatherDays() {
    const daily = store.forecast?.conditions?.daily;
    if (!daily?.time?.length) {
      content.append(node('p', 'tv-empty', 'Daily forecast is unavailable.'));
      return;
    }
    const first = Math.max(0, localDayIndex(daily.time, WARREN.timezone)),
      days = daily.time
        .slice(first, first + 7)
        .map((stamp, offset) => ({ stamp, i: first + offset, offset }));
    const lows = days.map(d => daily.temperature_2m_min?.[d.i]).filter(Number.isFinite),
      highs = days.map(d => daily.temperature_2m_max?.[d.i]).filter(Number.isFinite);
    const floor = Math.floor((Math.min(...lows, 50) - 3) / 5) * 5,
      ceiling = Math.ceil((Math.max(...highs, 50) + 3) / 5) * 5,
      scale = v => ((v - floor) / (ceiling - floor)) * 100;
    const layout = node('div', 'mc-week-layout'),
      list = node('div', 'mc-days');
    for (const { stamp, i, offset } of days) {
      const row = node('article', offset ? 'tv-extended-day mc-day' : 'tv-extended-day mc-day mc-today');
      const lo = daily.temperature_2m_min?.[i],
        hi = daily.temperature_2m_max?.[i];
      const range = node('span', 'mc-range');
      const fill = node('i', '');
      if (Number.isFinite(lo) && Number.isFinite(hi)) {
        fill.style.left = `${scale(lo)}%`;
        fill.style.width = `${Math.max(2, scale(hi) - scale(lo))}%`;
      }
      range.append(fill);
      row.append(
        node(
          'h2',
          '',
          offset
            ? new Date(stamp * 1000).toLocaleDateString([], {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                timeZone: WARREN.timezone
              })
            : 'Today'
        ),
        weatherIcon(daily.weather_code?.[i]),
        node('p', '', condition(daily.weather_code?.[i])),
        node('span', 'tv-day-low', number(lo, '°')),
        range,
        node('strong', 'tv-day-high', number(hi, '°')),
        node(
          'small',
          '',
          `${number(daily.precipitation_probability_max?.[i], '%')} rain${daily.precipitation_sum?.[i] >= 0.05 ? ` · ${daily.precipitation_sum[i].toFixed(2)} in` : ''}`
        ),
        node('small', 'mc-gust', `gusts ${number(daily.wind_gusts_10m_max?.[i], ' mph')}`)
      );
      list.append(row);
    }
    const side = node('aside', 'mc-weather-side'),
      box = node('section', 'mc-weather-box');
    box.append(node('h3', '', 'Watch for'));
    const notes = weekWatch({
      ...daily,
      time: days.map(d => d.stamp),
      wind_gusts_10m_max: days.map(d => daily.wind_gusts_10m_max?.[d.i]),
      temperature_2m_min: days.map(d => daily.temperature_2m_min?.[d.i]),
      precipitation_probability_max: days.map(d => daily.precipitation_probability_max?.[d.i]),
      precipitation_sum: days.map(d => daily.precipitation_sum?.[d.i]),
      uv_index_max: days.map(d => daily.uv_index_max?.[d.i])
    });
    if (notes.length)
      for (const note of notes) {
        const row = node('div', 'mc-note');
        row.append(node('b', '', note.title), node('span', '', note.detail));
        box.append(row);
      }
    else box.append(node('p', 'mc-quiet', 'Nothing unusual in the week ahead.'));
    side.append(box);
    layout.append(list, side);
    content.append(layout);
  }
  // The AI model outlook: what the models say (plain-language lines), each model's daily high
  // and low as lines, its rain and snow as bars, and whether the models agree, for up to 15 days.
  function weatherModels() {
    const models = store.forecast?.models || [];
    const rows = modelDays(models, WARREN.timezone);
    const legend = node('div', 'tv-model-legend');
    models.forEach((m, i) => {
      const days = rows.filter(r => r.models[i]).length;
      legend.append(node('span', `tv-model-${i}`, `${m.name} · ${days ? `${days} days` : 'unavailable'}`));
    });
    content.append(legend);
    if (!rows.length) {
      content.append(node('p', 'tv-empty', 'AI forecasts are unavailable. No substitute model is shown.'));
      return;
    }
    const lines = node('ul', 'mc-outlook');
    lines.setAttribute('aria-label', 'What the AI models say');
    for (const line of outlookSummary(rows))
      lines.append(node('li', `mc-outlook-${line.tone} mc-outlook-${line.kind}`, line.text));
    content.append(lines);
    const svg = (tag, attrs = {}, text) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
      if (text !== undefined) el.textContent = text;
      return el;
    };
    const names = models.map(m => m.name).join(' and ');
    const chart = svg('svg', {
      viewBox: '0 0 1100 455',
      role: 'img',
      'aria-label': `Daily highs, lows, rain and snow for the next ${rows.length} days from ${names}`,
      class: 'tv-model-chart tv-outlook-chart'
    });
    const temps = rows.flatMap(r => r.models.flatMap(d => (d ? [d.high, d.low] : [])));
    const low = Math.floor((Math.min(...temps) - 3) / 5) * 5,
      high = Math.ceil((Math.max(...temps) + 3) / 5) * 5;
    const wet = rows.flatMap(r => r.models.flatMap(d => (d ? [d.precipitation ?? 0, d.snowfall ?? 0] : [])));
    const wetTop = Math.max(0.5, ...wet);
    const step = 980 / rows.length,
      x = i => 85 + step * (i + 0.5),
      y = v => 40 + ((high - v) / (high - low)) * 210,
      bar = v => (Math.min(v, wetTop) / wetTop) * 90;
    for (let i = 0; i <= 3; i++) {
      const v = low + ((high - low) * i) / 3;
      chart.append(
        svg('line', { x1: 85, x2: 1065, y1: y(v), y2: y(v), class: 'tv-chart-grid' }),
        svg('text', { x: 72, y: y(v) + 7, 'text-anchor': 'end' }, `${Math.round(v)}°`)
      );
    }
    chart.append(
      svg('line', { x1: 85, x2: 1065, y1: 370, y2: 370, class: 'tv-chart-grid' }),
      svg('text', { x: 72, y: 372, 'text-anchor': 'end', class: 'tv-outlook-axis' }, '0 in'),
      svg(
        'text',
        { x: 72, y: 290, 'text-anchor': 'end', class: 'tv-outlook-axis' },
        `${wetTop.toFixed(1)} in`
      )
    );
    rows.forEach((row, i) => {
      chart.append(svg('text', { x: x(i), y: 405, 'text-anchor': 'middle' }, row.weekday));
      // Rain bars, with snow (as its own depth) beside them; one pair per model.
      row.models.forEach((d, m) => {
        if (!d) return;
        const width = Math.max(4, step / (models.length * 2 + 1)),
          left = x(i) - (models.length * width * 2) / 2 + m * width * 2;
        const rain = bar(d.precipitation ?? 0),
          snow = bar(d.snowfall ?? 0);
        if (rain > 0.5)
          chart.append(
            svg('rect', {
              x: left,
              y: 370 - rain,
              width,
              height: rain,
              class: `tv-outlook-rain tv-model-${m}`
            })
          );
        if (snow > 0.5)
          chart.append(
            svg('rect', {
              x: left + width,
              y: 370 - snow,
              width,
              height: snow,
              class: `tv-outlook-snow tv-model-${m}`
            })
          );
      });
    });
    models.forEach((m, mi) => {
      for (const [key, cls] of [
        ['high', 'tv-model-line'],
        ['low', 'tv-model-line tv-model-low']
      ]) {
        let path = '',
          pen = false;
        rows.forEach((row, i) => {
          const v = row.models[mi]?.[key];
          if (!Number.isFinite(v)) {
            pen = false;
            return;
          }
          path += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)} `;
          pen = true;
        });
        if (path) chart.append(svg('path', { d: path, class: `${cls} tv-model-${mi}`, pathLength: 1 }));
      }
    });
    // One dot a day under its name: do the models agree on temperature, rain and snow?
    rows.forEach((row, i) => {
      const dot = svg('circle', {
        cx: x(i) - 16,
        cy: 437,
        r: 7,
        class: `tv-agree tv-agree-${row.agreement.toLowerCase().replace(/\s+/g, '-')}`
      });
      dot.append(
        svg(
          'title',
          {},
          `${row.weekday}: ${row.agreement}${row.rain === 'split' ? ' · rain split' : ''}${row.snow === 'split' ? ' · snow split' : ''}`
        )
      );
      chart.append(
        dot,
        svg(
          'text',
          { x: x(i) - 4, y: 444, class: 'tv-outlook-axis' },
          row.gap === null ? '—' : `${Math.round(row.gap)}°`
        )
      );
    });
    content.append(chart);
    content.append(
      node(
        'p',
        'tv-muted',
        'Lines: daily high (solid) and low (dashed). Bars: rain (left) and snowfall (right) per model. Dots: models agree (green), some spread (yellow) or split (red), with the gap between their highs.'
      )
    );
    updateWeatherTime();
  }
  function weatherAlertsSky() {
    const layout = node('div', 'mc-alerts-sky');
    const alertsBox = node('section', 'mc-weather-box mc-alerts');
    alertsBox.append(node('h3', '', 'National Weather Service'));
    const alerts = store.forecast?.alerts?.items || [];
    if (alerts.length)
      for (const alert of alerts.slice(0, 3)) {
        const item = node('article', 'mc-alert');
        item.append(
          node('b', '', alert.event),
          node('span', '', alert.headline || ''),
          node(
            'small',
            '',
            [
              alert.severity,
              alert.expires
                ? `until ${new Date(alert.expires).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: WARREN.timezone })}`
                : null
            ]
              .filter(Boolean)
              .join(' · ')
          )
        );
        alertsBox.append(item);
      }
    else
      alertsBox.append(
        node(
          'p',
          'mc-quiet',
          store.forecast?.alerts?.available === false
            ? 'Weather alerts could not be checked.'
            : 'No active alerts for Warren, RI.'
        )
      );
    const daily = store.forecast?.conditions?.daily,
      day = localDayIndex(daily?.time, WARREN.timezone);
    const skyBox = node('section', 'mc-weather-box');
    skyBox.append(node('h3', '', 'Sky & air'));
    const sky = node('div', 'mc-tides');
    const daylight = daily?.daylight_duration?.[day];
    for (const [label, value] of [
      ['Air quality', store.forecast?.air?.available ? `${Math.round(store.forecast.air.aqi)} AQI` : '—'],
      [
        'Fine particles',
        store.forecast?.air?.available && Number.isFinite(store.forecast.air.pm2_5)
          ? `${Math.round(store.forecast.air.pm2_5)} µg/m³`
          : '—'
      ],
      ['UV max today', number(daily?.uv_index_max?.[day])],
      ['Gusts up to', number(daily?.wind_gusts_10m_max?.[day], ' mph')],
      ['Sunrise', detailedTime(daily?.sunrise?.[day])],
      ['Sunset', detailedTime(daily?.sunset?.[day])],
      [
        'Daylight',
        Number.isFinite(daylight)
          ? `${Math.floor(daylight / 3600)}h ${Math.round((daylight % 3600) / 60)}m`
          : '—'
      ],
      [
        'Rain today',
        Number.isFinite(daily?.precipitation_sum?.[day])
          ? `${daily.precipitation_sum[day].toFixed(2)} in`
          : '—'
      ]
    ]) {
      const cell = node('div', 'mc-tide');
      cell.append(node('small', '', label), node('b', '', value));
      sky.append(cell);
    }
    skyBox.append(sky);
    // With no alerts the sky readings take two thirds of the page.
    layout.classList.toggle('mc-alerts-quiet', !alerts.length);
    layout.append(alertsBox, skyBox);
    content.append(layout);
  }
  function updateWeatherTime() {
    const chart = content.querySelector('.tv-model-chart'),
      marker = chart?.querySelector('.tv-now-marker');
    if (!marker) return;
    const now = Date.now() / 1000,
      start = Number(chart.dataset.start),
      end = Number(chart.dataset.end);
    marker.setAttribute('visibility', now < start || now > end ? 'hidden' : 'visible');
    marker.setAttribute('transform', `translate(${75 + ((now - start) / (end - start)) * 980},0)`);
    marker.querySelector('text').textContent = `NOW · ${detailedTime(now)}`;
  }

  async function refreshWeather() {
    if (!core.active()) return;
    const version = ++weatherVersion;
    try {
      const data = await api(`/api/weather?lat=${WARREN.latitude}&lon=${WARREN.longitude}`);
      if (!core.active() || version !== weatherVersion) return;
      if (!Number.isFinite(localConditions(data.conditions).current.temperature_2m))
        throw Error('Missing weather');
      store.forecast = data;
      store.forecast.refreshFailed = false;
    } catch {
      if (!core.active() || version !== weatherVersion) return;
      if (store.forecast) store.forecast.refreshFailed = true;
    }
    core.ribbon();
    core.repaint('weather');
  }

  return {
    id: 'weather',
    label: 'Weather',
    pages: () => weatherPages,
    visible: () => true,
    render: weather,
    refresh: refreshWeather,
    refreshEveryMs: 15 * 60_000,
    // Once an hour the whole page is redrawn; in between only the clock text changes.
    tick: () => {
      if (!core.isCurrent('weather')) return;
      if (renderedWeatherHour !== Math.floor(Date.now() / 3600000)) core.repaint('weather');
      else updateWeatherTime();
    },
    stop: () => void ++weatherVersion
  };
}
