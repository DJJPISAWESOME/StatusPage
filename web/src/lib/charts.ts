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

/** Current values of design tokens, so charts follow the theme like everything else. */
export function tokens(element: Element): Record<string, string> {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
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
