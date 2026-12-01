// The Power channel's fixed local map: OpenStreetMap tiles around Warren and Bristol at zoom 13,
// with outage markers placed by Web Mercator projection. Only visible tiles are requested.
// (The same viewport as public/power-map.js, which builds DOM directly.)
export const WIDTH = 900,
  HEIGHT = 600,
  ZOOM = 13;

export function project(lat: number, lon: number): [number, number] {
  const sine = Math.sin((lat * Math.PI) / 180),
    scale = 256 * 2 ** ZOOM;
  return [((lon + 180) / 360) * scale, (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * scale];
}
const center = project(41.7, -71.27);
const left = center[0] - WIDTH / 2,
  top = center[1] - HEIGHT / 2;

/** Tiles covering the viewport, positioned in percent of the map box. */
export function tiles(): { src: string; left: number; top: number; width: number; height: number }[] {
  const list = [];
  for (let x = Math.floor(left / 256); x * 256 < left + WIDTH; x++)
    for (let y = Math.floor(top / 256); y * 256 < top + HEIGHT; y++)
      list.push({
        src: `https://tile.openstreetmap.org/${ZOOM}/${x}/${y}.png`,
        left: ((x * 256 - left) / WIDTH) * 100,
        top: ((y * 256 - top) / HEIGHT) * 100,
        width: (256 / WIDTH) * 100,
        height: (256 / HEIGHT) * 100
      });
  return list;
}

/** Outage markers inside the viewport, positioned in percent. */
export function markers(
  locations: { latitude: number; longitude: number; count: number; town: string }[] = []
): { left: number; top: number; count: number; town: string }[] {
  return locations.flatMap(point => {
    const [x, y] = project(point.latitude, point.longitude);
    if (x < left || x > left + WIDTH || y < top || y > top + HEIGHT) return [];
    return [
      {
        left: ((x - left) / WIDTH) * 100,
        top: ((y - top) / HEIGHT) * 100,
        count: point.count,
        town: point.town
      }
    ];
  });
}
