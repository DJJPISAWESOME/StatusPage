// Apache ECharts, tree-shaken: only the charts and components Signal draws are bundled.
import * as echarts from 'echarts/core';
import { LineChart, BarChart, HeatmapChart, CustomChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, MarkLineComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';

echarts.use([
  LineChart,
  BarChart,
  HeatmapChart,
  CustomChart,
  GridComponent,
  TooltipComponent,
  MarkLineComponent,
  SVGRenderer
]);

export { echarts };
export type ChartOption = echarts.EChartsCoreOption;

/**
 * Current values of design tokens, so charts follow the theme like everything else. `px(n)` is n
 * design pixels on the Board (--u, see Board.svelte), so chart text and spacing follow the
 * screen size like the rest of the page; elsewhere it is n.
 */
export function tokens(element: Element) {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim();
  const u = parseFloat(read('--u')) || 1;
  return {
    u,
    // The box's height, for charts that draw less when short of room.
    height: (element as HTMLElement).clientHeight || 0,
    px: (n: number, floor = 0) => Math.max(floor, Math.round(n * u)),
    text: read('--text'),
    muted: read('--text-muted'),
    faint: read('--text-faint'),
    grid: read('--chart-grid'),
    ink: read('--chart-ink'),
    a: read('--chart-a'),
    b: read('--chart-b'),
    c: read('--chart-c'),
    d: read('--chart-d'),
    fill: read('--chart-fill'),
    surface: read('--surface-2'),
    border: read('--border'),
    operational: read('--status-operational'),
    degraded: read('--status-degraded'),
    outage: read('--status-outage'),
    maintenance: read('--status-maintenance'),
    unknown: read('--status-unknown'),
    font: read('--font-sans')
  };
}
export type Tokens = ReturnType<typeof tokens>;
