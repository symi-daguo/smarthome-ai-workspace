import { api } from './api';
import { DEFAULT_LAYOUT_ORDER, DEFAULT_WIDGETS, type DashboardWidgetMeta } from './widgetOrder';

export { DEFAULT_LAYOUT_ORDER, DEFAULT_WIDGETS, moveWidget, type DashboardWidgetMeta } from './widgetOrder';

/**
 * 首页看板自定义布局（1.8.2）。
 *
 * 事实源在服务端（`GET/PUT /api/dashboard/layout`，按登录用户存 `UserPreference`）：
 * 换浏览器、换设备、清 localStorage 后布局不丢；同租户其他成员不受影响；
 * Agent 也通过同一对接口读/写这份偏好，所以「首页布局」同样是可协作管理的板块。
 */

export interface DashboardLayout {
  /** 卡片显示顺序（始终是全部卡片 id 的一个排列） */
  order: string[];
  /** 被隐藏的卡片 id */
  hidden: string[];
}

export interface DashboardLayoutPayload {
  layout: DashboardLayout;
  widgets: DashboardWidgetMeta[];
}

export function defaultLayout(): DashboardLayoutPayload {
  return { layout: { order: [...DEFAULT_LAYOUT_ORDER], hidden: [] }, widgets: DEFAULT_WIDGETS };
}

export async function fetchDashboardLayout(): Promise<DashboardLayoutPayload> {
  const res = await api<DashboardLayoutPayload>('/api/dashboard/layout');
  if (!res || !res.layout || !Array.isArray(res.layout.order)) return defaultLayout();
  return {
    layout: {
      order: Array.isArray(res.layout.order) ? res.layout.order : [...DEFAULT_LAYOUT_ORDER],
      hidden: Array.isArray(res.layout.hidden) ? res.layout.hidden : [],
    },
    widgets: Array.isArray(res.widgets) && res.widgets.length > 0 ? res.widgets : DEFAULT_WIDGETS,
  };
}

export async function saveDashboardLayout(layout: DashboardLayout): Promise<DashboardLayoutPayload> {
  return api<DashboardLayoutPayload>('/api/dashboard/layout', {
    method: 'PUT',
    body: JSON.stringify({ order: layout.order, hidden: layout.hidden }),
  });
}
