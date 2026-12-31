import type { UserProfile } from '../store/AuthContext';

/**
 * 前端权限映射（唯一真源：菜单显隐、路由守卫、页面内的按权限请求都读这一份）。
 *
 * 为什么要单独抽出来：1.3.3 之前菜单、路由、页面三处各判各的 ——
 * 菜单按 A 权限显示、页面进去调 B 权限的接口，于是只读成员点开就是 403。
 * 现在「能不能进这个路由」「菜单显不显示」「页面里这个区块请求不请求」用同一张表。
 */
export const IMPLIED_BY_WRITE: Record<string, string> = {
  'quote:write': 'quote:read', 'quote:delete': 'quote:read',
  'order:write': 'order:read', 'order:delete': 'order:read',
  'content:generate': 'content:read', 'content:delete': 'content:read',
  'benchmark:write': 'benchmark:read', 'benchmark:delete': 'benchmark:read',
  'cs:write': 'cs:read', 'cs:delete': 'cs:read',
  'knowledge:manage': 'knowledge:read', 'knowledge:delete': 'knowledge:read',
  'content:extract': 'content:read',
  // 平台管理员天然能看额度账本（后端 seed 里两者同时发放，这里对齐避免菜单/页面不一致）
  'platform:billing:manage': 'tenant:billing:view',
};

/** 当前租户的有效权限（写/删/管理隐含读） */
export function effectivePermissions(user: UserProfile | null | undefined): Set<string> {
  const active = user?.activeTenantId;
  // 1.6.3：只按 activeTenantId 精确命中，**不再回退 memberships[0]**（与后端 B2 同一口径）。
  // activeTenantId 为空（profile 还没到）或查不到对应成员关系时返回空集 ——
  // 宁可页面暂时少几个入口，也不能把别的租户/别的成员的身份当成当前租户来授权。
  const membership = active
    ? user?.memberships.find((m) => m.tenantId === active)
    : undefined;
  const set = new Set(membership?.permissions ?? []);
  for (const [action, read] of Object.entries(IMPLIED_BY_WRITE)) if (set.has(action)) set.add(read);
  return set;
}

/**
 * 路由 → 进入该页所需的权限点（与后端 @RequirePermissions 同一个 action）。
 * undefined = 人人可见（工作台 / 个人中心 / 开源说明）。
 * 少一条的后果不是「多一个入口」，而是「能进页面、表单全渲染、一保存就 403」。
 */
export const ROUTE_PERMISSIONS: Record<string, string | undefined> = {
  '/': undefined,
  '/tokens': undefined,
  '/quota': undefined,
  '/feedback': 'cs:read',
  '/agents': 'content:read',
  '/image': 'content:read',
  '/canvas': 'content:read',
  '/video': 'content:read',
  '/plan': 'content:read',
  '/biography': 'content:read',
  '/treasure': 'content:read',
  '/device-layout': 'content:read',
  '/floorplan': 'content:read',
  '/page-images': 'content:read',
  '/lighting': 'content:read',
  '/lighting-diagnosis': 'content:read',
  '/works': 'content:read',
  '/benchmark': 'benchmark:read',
  '/order': 'order:read',
  '/customers': 'order:read',
  '/projects/new': 'order:read',
  '/projects/:id': 'order:read',
  '/quote': 'quote:read',
  '/products': 'quote:read',
  '/knowledge': 'knowledge:read',
  '/content': 'content:extract',
  '/tasks': 'content:read',
  '/team': 'tenant:member:manage',
  '/audit': 'platform:audit:view',
  '/model-config': 'platform:billing:manage',
  // 1.8.1：迭代路线图是静态说明页，所有登录成员可见
  '/roadmap': undefined,
};