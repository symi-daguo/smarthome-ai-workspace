import { getBranding } from './branding';
import { PAGE_TITLES } from '../data/pageTitles';

/**
 * 浏览器标签标题的唯一出口（1.5.8）。
 *
 * ## 为什么需要它
 *
 * MainLayout 的 effect 按路由把标题设成「菜单名 · 品牌名」，而方案页要根据**当前方案**
 * 动态设置标题。组件 effect 的执行顺序是「子先父后」，于是子页面刚写上方案名，
 * 父布局的 effect 紧接着又把它覆盖成品牌名 —— 表现就是新建方案页/已有方案页的标签
 * 一律只剩品牌名，刷新后也不对。
 *
 * 修法不是调执行顺序（React 不保证这个顺序长期稳定），而是让两边写**同一处状态**：
 * - 页面用 `setPageTitle(标题)` 声明自己的动态标题；
 * - 布局在路由变化时调 `applyRouteTitle()`，它优先用动态标题，没有才回落到路由标题。
 *
 * 动态标题带路由记录：换到别的页面后旧值自动失效，不会把「方案名」串到订单页上。
 */

let dynamic: { path: string; title: string } | null = null;

function compose(): string {
  const path = window.location.pathname;
  const name = dynamic && dynamic.path === path ? dynamic.title : PAGE_TITLES[path];
  const brand = getBranding().name;
  return name ? `${name} · ${brand}` : brand;
}

/** 按当前路由重算并写入标题；MainLayout 在路由或品牌变化时调用 */
export function applyRouteTitle(): void {
  document.title = compose();
}

/**
 * 页面声明自己的动态标题（如方案名）；传 null 清除。
 *
 * 写入时记下当前路由：离开该路由后这条动态标题不再生效，
 * 这样即使页面卸载时没来得及清理，也不会影响到别的页面。
 */
export function setPageTitle(title: string | null): void {
  dynamic = title ? { path: window.location.pathname, title } : null;
  applyRouteTitle();
}
