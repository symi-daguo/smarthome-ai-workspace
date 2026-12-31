/**
 * 首页看板卡片顺序的纯逻辑（1.8.2，不依赖网络与 DOM，供 Node 端回归）。
 */

export interface DashboardWidgetMeta {
  id: string;
  label: string;
}

/** 服务端返回异常时的兜底顺序（与服务端 DASHBOARD_WIDGETS 一致；缺少新卡片时服务端会补到末尾） */
export const DEFAULT_LAYOUT_ORDER = ['kpi', 'map', 'pipeline', 'trend', 'pending', 'activity'];

export const DEFAULT_WIDGETS: DashboardWidgetMeta[] = [
  { id: 'kpi', label: '核心指标' },
  { id: 'map', label: '客户地图' },
  { id: 'pipeline', label: '交付进度' },
  { id: 'trend', label: '近 7 / 30 天趋势' },
  { id: 'pending', label: '待处理事项' },
  { id: 'activity', label: '最近动态' },
];

/** 把某个卡片在可见卡片范围内上移 / 下移一位（隐藏项留在原槽位，只重排可见项） */
export function moveWidget(order: string[], id: string, dir: -1 | 1, hidden: string[]): string[] {
  const visible = order.filter((w) => !hidden.includes(w));
  const idx = visible.indexOf(id);
  const target = idx + dir;
  if (idx < 0 || target < 0 || target >= visible.length) return order;
  [visible[idx], visible[target]] = [visible[target], visible[idx]];
  let vi = 0;
  return order.map((w) => (hidden.includes(w) ? w : visible[vi++]));
}
