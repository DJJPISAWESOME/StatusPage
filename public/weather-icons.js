// Local SVG artwork: no icon font, external asset, or emoji rendering dependency.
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
export function weatherIcon(value, className = 'tv-forecast-symbol', isDay = 1) {
  const { kind, label } = weatherInfo(value);
  const svg = (tag, attrs = {}) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, val] of Object.entries(attrs)) el.setAttribute(key, String(val));
    return el;
  };
  const root = svg('svg', {
    viewBox: '0 0 128 112',
    width: 128,
    height: 112,
    role: 'img',
    'aria-label': label,
    class: `${className} tv-weather-icon tv-icon-${kind}`
  });
  const title = svg('title');
  title.textContent = label;
  root.append(title);
  if (kind === 'unknown') {
    root.append(
      svg('circle', { cx: 64, cy: 52, r: 32, fill: '#284760', stroke: '#aac3d8', 'stroke-width': 3 })
    );
    const mark = svg('text', {
      x: 64,
      y: 66,
      'text-anchor': 'middle',
      fill: '#f2f7fc',
      'font-size': 40,
      'font-family': 'Arial'
    });
    mark.textContent = '?';
    root.append(mark);
    return root;
  }
  if (isDay === 0 && (kind === 'sun' || kind === 'partly')) {
    const night = svg('g', kind === 'partly' ? { transform: 'translate(-14,-8)' } : {});
    night.append(
      svg('path', {
        d: 'M75 19a31 31 0 1 0 24 43A32 32 0 0 1 75 19Z',
        fill: '#d9e9fc',
        stroke: '#edf4ff',
        'stroke-width': 2
      }),
      svg('path', {
        class: 'tv-night-star',
        d: 'M97 17l2.1 6.2 5.9 2-5.9 2-2.1 6.1-2.1-6.1-5.9-2 5.9-2Z',
        fill: '#ffe2a3'
      }),
      svg('circle', { cx: 85, cy: 38, r: 1.7, fill: '#d9e9fc' })
    );
    root.append(night);
  } else if (['sun', 'partly'].includes(kind)) {
    const rays = svg('g', {
        class: 'tv-sun-rays',
        stroke: '#ffd36b',
        'stroke-width': 4,
        'stroke-linecap': 'round'
      }),
      cx = kind === 'sun' ? 64 : 44,
      cy = kind === 'sun' ? 52 : 38;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const length = i % 2 === 0 ? 37 : 32;
      rays.append(
        svg('line', {
          x1: cx + Math.cos(a) * 27,
          y1: cy + Math.sin(a) * 27,
          x2: cx + Math.cos(a) * length,
          y2: cy + Math.sin(a) * length
        })
      );
    }
    root.append(
      rays,
      svg('circle', {
        class: 'tv-sun-halo',
        cx,
        cy,
        r: 24,
        fill: 'none',
        stroke: '#ffdc84',
        'stroke-opacity': 0.5
      }),
      svg('circle', { cx, cy, r: 21, fill: '#ffce5d', stroke: '#ffe6a3', 'stroke-width': 2 })
    );
  }
  if (kind === 'cloud')
    root.append(
      svg('path', {
        class: 'tv-drifting-cloud',
        d: 'M53 53C36 52 38 34 51 33C52 16 74 12 83 25C96 21 105 31 102 40C116 40 117 53 107 54Z',
        fill: '#92b2cd',
        stroke: '#b5cfe2',
        'stroke-width': 2
      })
    );
  if (kind !== 'sun')
    root.append(
      svg('path', {
        class: kind === 'partly' ? 'tv-cloud-shape tv-drifting-cloud' : 'tv-cloud-shape',
        d:
          kind === 'partly'
            ? 'M39 81C23 81 22 61 38 58C38 37 66 30 77 49C90 43 101 51 101 61C117 63 116 81 104 81Z'
            : 'M28 76C9 76 8 49 28 47C28 21 65 15 76 40C94 30 110 43 107 57C124 61 119 78 104 78H28Z',
        fill: '#e4eff7',
        stroke: '#c4d8e8',
        'stroke-width': 2
      })
    );
  if (['rain', 'sleet', 'storm'].includes(kind)) {
    const drops = svg('g', {
      class: 'tv-rain-drops',
      stroke: '#79cfff',
      'stroke-width': 5,
      'stroke-linecap': 'round'
    });
    for (const x of kind === 'rain' ? [35, 65, 95] : [35, 95])
      drops.append(svg('line', { x1: x, y1: 87, x2: x - 5, y2: 99 }));
    root.append(drops);
  }
  if (kind === 'storm')
    root.append(
      svg('path', {
        d: 'M69 54L52 84H65L57 105L88 72H73L84 54Z',
        fill: '#ffcf5e',
        stroke: '#fff0ab',
        'stroke-width': 1
      })
    );
  if (['snow', 'sleet'].includes(kind)) {
    const snow = svg('g', {
      class: 'tv-snow-flakes',
      stroke: '#e4f4ff',
      'stroke-width': 2,
      'stroke-linecap': 'round'
    });
    for (const x of kind === 'snow' ? [35, 65, 95] : [65]) {
      snow.append(
        svg('path', { d: `M${x - 5} 94H${x + 5}M${x} 89V99M${x - 4} 90L${x + 4} 98M${x + 4} 90L${x - 4} 98` })
      );
    }
    root.append(snow);
  }
  if (kind === 'fog') {
    const fog = svg('g', {
      class: 'tv-fog-lines',
      stroke: '#aacbdc',
      'stroke-width': 4,
      'stroke-linecap': 'round'
    });
    for (const y of [87, 98]) fog.append(svg('line', { x1: 24, x2: 106, y1: y, y2: y }));
    root.append(fog);
  }
  return root;
}
