import { Injectable } from '@nestjs/common';
import type { AuthProfile } from '../auth/auth.service.js';
import { shanghaiDateOf, shanghaiDayStart } from '../common/day-range.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { WRITE_IMPLIES_READ } from '../rbac/permissions.js';

/**
 * 工作台首页概览（1.6.0）。
 *
 * 为什么单独一条聚合接口，而不是首页并发打 5 条列表接口：
 *   1. 首页是每次登录的第一屏，5 条请求各自带分页/筛选参数，首屏要多等 5 个往返；
 *   2. 「哪些区块有权限看」这件事必须在**服务端**裁决 —— 前端按权限决定要不要请求，
 *      等于把「请求了才发现 403」变成常态；销售岗没有审计权，每次进首页都弹一次 403，
 *      看起来像系统坏了（这正是本轮要修的问题）。
 * 所以由本服务按调用者的有效权限裁剪：**没权限的区块返回 null**（前端隐藏），
 * 有权限但没数据返回空数组/0（前端显示空态）。两者不能混成一样 ——
 * 「看不到」与「没有」对用户是完全不同的两件事。
 *
 * 口径（与各列表页保持一致，点数字进列表能看到同样的条数）：
 *   - 今日接待 / 今日方案 / 今日报价：按 **updatedAt** 落在今天的记录数
 *     （与 /api/orders、/api/plans、/api/quotes 的日期筛选同口径）
 *   - 生成任务进行中：当前 status=running 的条数
 *   - 生成任务今日完成：status=done 且 **createdAt** 落在今天的条数
 *     （任务中心的日期筛选就是 createdAt，首页点进去必须对得上）
 */

export interface RecentPlanItem {
  id: string;
  title: string;
  customer: string;
  pageCount: number;
  /** draft = 当前版本还没逐页校对；reviewed = 已校对 */
  status: 'draft' | 'reviewed';
  updatedAt: string;
}

export interface RecentQuoteItem {
  id: string;
  quoteNo: string;
  title: string;
  customerName: string;
  status: string;
  grandTotalCents: number;
  updatedAt: string;
}

export interface DashboardActivityItem {
  id: string;
  /** `METHOD /api/path`，与审计列表同一字段 */
  action: string;
  method: string | null;
  path: string | null;
  ok: boolean;
  actorName: string | null;
  createdAt: string;
}

export interface DashboardSummary {
  /** 服务端生成时间：前端显示「刷新于 hh:mm」，也让调用方知道数据新鲜度 */
  generatedAt: string;
  /** 今日所在日历日（Asia/Shanghai），与各列表页 from/to 参数同口径 */
  today: string;
  /**
   * 当前门店与角色。
   *
   * 角色中文名从 Role 表取，而不是让前端抄一份 roleKey→中文 的映射 ——
   * 那份映射已经在团队页有一份，再抄一份必然漂移（改了角色名首页不跟着变）。
   */
  tenant: { id: string; name: string; roleKey: string; roleName: string };
  metrics: {
    ordersToday: number | null;
    plansToday: number | null;
    quotesToday: number | null;
    tasksRunning: number | null;
    tasksDoneToday: number | null;
  };
  recentPlans: RecentPlanItem[] | null;
  recentQuotes: RecentQuoteItem[] | null;
  pending: {
    /** 待跟进线索：销售漏斗里还没确认需求的单（new / qualified） */
    leads: number | null;
    /** 待确认报价：已定稿、等客户回话的单（issued） */
    quotes: number | null;
    /** 失败 / 额度已扣结果未知 / 中断的任务 */
    tasks: number | null;
  };
  /** 今日动态：无 platform:audit:view 权限时为 null（前端整块隐藏，不发第二次请求） */
  activities: DashboardActivityItem[] | null;
}

/** 首页各区块展示条数：再多也只是「最近」，完整列表在对应页面 */
const RECENT_LIMIT = 5;
const ACTIVITY_LIMIT = 8;

/**
 * 当前租户的有效权限集合。
 *
 * 复用 rbac/permissions.ts 的 WRITE_IMPLIES_READ —— 与 PermissionsGuard / 前端菜单
 * 是同一份「写隐含读」规则。这里再写一遍的话，三种判定迟早漂移。
 *
 * **fail-closed**：activeTenantId 找不到对应成员关系时返回空集合，不回退到
 * `memberships[0]`。回退等于「拿另一个租户的角色来授权」，而前端
 * effectivePermissions 在这种情况下是空集 —— 两端不一致会造出
 * 「首页看得到、菜单里没有」的幽灵权限（1.6.1 修正）。
 */
function permissionsOf(user: AuthProfile): Set<string> {
  const membership = user.memberships.find((m) => m.tenantId === user.activeTenantId);
  const set = new Set(membership?.permissions ?? []);
  for (const [action, read] of Object.entries(WRITE_IMPLIES_READ)) if (set.has(action)) set.add(read);
  return set;
}

/** 首页看板的六张卡片（1.8.2）：布局只能由 id 引用这些卡片，避免前端写死顺序 */
export const DASHBOARD_WIDGETS = [
  { id: 'kpi', label: '核心指标' },
  { id: 'map', label: '客户地图' },
  { id: 'pipeline', label: '交付进度' },
  { id: 'trend', label: '近 7 / 30 天趋势' },
  { id: 'pending', label: '待处理事项' },
  { id: 'activity', label: '最近动态' },
] as const;

export type DashboardWidgetId = (typeof DASHBOARD_WIDGETS)[number]['id'];

const DASHBOARD_LAYOUT_KEY = 'dashboard.layout';
const WIDGET_IDS: readonly string[] = DASHBOARD_WIDGETS.map((w) => w.id);

export interface DashboardLayout {
  /** 卡片显示顺序；未列出的卡片按默认顺序补在末尾（以后新增卡片旧布局也能正常显示） */
  order: string[];
  /** 被隐藏的卡片 id */
  hidden: string[];
}

interface StoredLayout {
  order?: unknown;
  hidden?: unknown;
}

/** 把任意输入规整成合法布局：未知 id 忽略、重复去除、缺失补末尾；顺序恒为全部卡片的一个排列 */
export function normalizeDashboardLayout(input: StoredLayout | null | undefined): DashboardLayout {
  const rawOrder = Array.isArray(input?.order) ? input!.order : [];
  const rawHidden = Array.isArray(input?.hidden) ? input!.hidden : [];
  const order: string[] = [];
  for (const id of rawOrder) {
    if (typeof id === 'string' && WIDGET_IDS.includes(id) && !order.includes(id)) order.push(id);
  }
  for (const id of WIDGET_IDS) if (!order.includes(id)) order.push(id);
  const hidden = WIDGET_IDS.filter((id) => rawHidden.some((h) => h === id));
  return { order, hidden };
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /** 读当前用户自己的首页布局；没存过返回默认顺序（不写库，首次读取零副作用） */
  async layout(userId: string): Promise<{ layout: DashboardLayout; widgets: { id: string; label: string }[] }> {
    const row = await this.prisma.userPreference.findUnique({
      where: { userId_key: { userId, key: DASHBOARD_LAYOUT_KEY } },
      select: { value: true },
    });
    return {
      layout: normalizeDashboardLayout(row?.value as StoredLayout | null),
      widgets: DASHBOARD_WIDGETS.map((w) => ({ id: w.id, label: w.label })),
    };
  }

  /** 写当前用户自己的首页布局（按用户存，不影响同租户其他人） */
  async setLayout(userId: string, input: { order: string[]; hidden: string[] }): Promise<{ layout: DashboardLayout; widgets: { id: string; label: string }[] }> {
    const layout = normalizeDashboardLayout(input);
    await this.prisma.userPreference.upsert({
      where: { userId_key: { userId, key: DASHBOARD_LAYOUT_KEY } },
      create: { userId, key: DASHBOARD_LAYOUT_KEY, value: layout as unknown as object },
      update: { value: layout as unknown as object },
    });
    return { layout, widgets: DASHBOARD_WIDGETS.map((w) => ({ id: w.id, label: w.label })) };
  }

  async summary(user: AuthProfile): Promise<DashboardSummary> {
    const tenantId = user.activeTenantId as string;
    const perms = permissionsOf(user);
    const today = shanghaiDateOf();
    const dayStart = shanghaiDayStart(today) as Date;

    const canOrder = perms.has('order:read');
    const canContent = perms.has('content:read');
    const canQuote = perms.has('quote:read');
    // 审计接口本身就要求 platform:audit:view，首页用同一个 action，避免「首页能看、
    // 点进审计页 403」这种两套口径
    const canAudit = perms.has('platform:audit:view');

    const todayRange = { gte: dayStart };
    // fail-closed：只有 activeTenantId 对应的那一条成员关系能提供角色，不回退到别的租户
    const membership = user.memberships.find((m) => m.tenantId === tenantId);
    const [tenant, role] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      this.prisma.role.findUnique({ where: { key: membership?.roleKey ?? '' }, select: { name: true } }),
    ]);
    const [
      ordersToday, plansToday, quotesToday, tasksRunning, tasksDoneToday,
      pendingLeads, pendingQuotes, pendingTasks,
      recentPlans, recentQuotes, activities,
    ] = await Promise.all([
      canOrder ? this.prisma.orderRequest.count({ where: { tenantId, updatedAt: todayRange } }) : null,
      canContent ? this.prisma.planProject.count({ where: { tenantId, updatedAt: todayRange } }) : null,
      canQuote ? this.prisma.quote.count({ where: { tenantId, updatedAt: todayRange } }) : null,
      canContent ? this.prisma.generationJob.count({ where: { tenantId, status: 'running' } }) : null,
      canContent
        // 与任务中心的日期筛选同口径（createdAt）：首页数字点进 /tasks?status=done&from&to
        // 必须看到同样的条数。用 updatedAt 会让「昨天建、今天完成」的任务对不上。
        ? this.prisma.generationJob.count({ where: { tenantId, status: 'done', createdAt: todayRange } })
        : null,
      canOrder
        ? this.prisma.orderRequest.count({ where: { tenantId, status: { in: ['new', 'qualified'] } } })
        : null,
      canQuote ? this.prisma.quote.count({ where: { tenantId, status: 'issued' } }) : null,
      canContent
        ? this.prisma.generationJob.count({
          where: { tenantId, status: { in: ['failed', 'unknown', 'interrupted'] } },
        })
        : null,
      canContent ? this.recentPlans(tenantId) : null,
      canQuote ? this.recentQuotes(tenantId) : null,
      canAudit ? this.todayActivities(user, dayStart) : null,
    ]);

    return {
      generatedAt: new Date().toISOString(),
      today,
      tenant: {
        id: tenantId,
        name: tenant?.name ?? '',
        roleKey: membership?.roleKey ?? '',
        roleName: role?.name ?? membership?.roleKey ?? '',
      },
      metrics: { ordersToday, plansToday, quotesToday, tasksRunning, tasksDoneToday },
      recentPlans,
      recentQuotes,
      pending: { leads: pendingLeads, quotes: pendingQuotes, tasks: pendingTasks },
      activities,
    };
  }

  /**
   * 最近方案：只取列表要显示的几列。
   *
   * `status` 由 reviewedRevision 与 versionNo 推导，不新增数据库列 ——
   * 「这一版是否已逐页校对」在方案编辑页早已是这个判据（见 PlanStudio），
   * 首页抄一份同样的判断即可，多存一列反而会出现两处状态不一致。
   */
  private async recentPlans(tenantId: string): Promise<RecentPlanItem[]> {
    const rows = await this.prisma.planProject.findMany({
      where: { tenantId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: RECENT_LIMIT,
      select: {
        id: true, title: true, customer: true, pageCount: true,
        versionNo: true, reviewedRevision: true, updatedAt: true,
      },
    });
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      customer: r.customer,
      pageCount: r.pageCount,
      status: r.reviewedRevision === r.versionNo ? 'reviewed' : 'draft',
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  /** 最近报价：金额以分返回，展示时统一 prices 层做 ÷100，不在服务端拼字符串 */
  private async recentQuotes(tenantId: string): Promise<RecentQuoteItem[]> {
    const rows = await this.prisma.quote.findMany({
      where: { tenantId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: RECENT_LIMIT,
      select: {
        id: true, quoteNo: true, title: true, customerName: true,
        status: true, grandTotalCents: true, updatedAt: true,
      },
    });
    return rows.map((r) => ({
      id: r.id,
      quoteNo: r.quoteNo,
      title: r.title,
      customerName: r.customerName,
      status: r.status,
      grandTotalCents: r.grandTotalCents,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  /**
   * 今日动态：复用审计表，按时间倒序。
   *
   * 与 /api/agent/audit 的区别只在「今天 + 前 8 条 + 不带筛选」，查询口径完全一致：
   * 平台管理员额外带 tenantId=null 的部署级记录（登录 / 注册发生在租户上下文之前）。
   * 审计里只有 actorId，这里补 displayName —— 首页要显示「谁」，不是一串 uuid。
   */
  private async todayActivities(user: AuthProfile, dayStart: Date): Promise<DashboardActivityItem[]> {
    const tenantId = user.activeTenantId as string;
    const isPlatformAdmin = user.memberships.some((m) => m.roleKey === 'super_admin');
    const rows = await this.prisma.auditLog.findMany({
      where: {
        ...(isPlatformAdmin ? { OR: [{ tenantId }, { tenantId: null }] } : { tenantId }),
        createdAt: { gte: dayStart },
        // 登录 / 注册不是业务动态：它们发生在租户上下文之前（tenantId=null），
        // 平台管理员按上面的 OR 会把所有账号的登录流水都带出来，首页会变成一张登录表。
        // 要查登录记录请去「审计与快照」（那边有完整筛选）。
        NOT: { path: { startsWith: '/api/auth' } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: ACTIVITY_LIMIT,
      select: {
        id: true, action: true, method: true, path: true, ok: true,
        actorId: true, createdAt: true,
      },
    });
    const ids = [...new Set(rows.map((r) => r.actorId).filter((v): v is string => Boolean(v)))];
    const actors = ids.length > 0
      ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } })
      : [];
    const nameById = new Map(actors.map((a) => [a.id, a.displayName]));
    return rows.map((r) => ({
      id: r.id,
      action: r.action,
      method: r.method,
      path: r.path,
      ok: r.ok,
      actorName: r.actorId ? (nameById.get(r.actorId) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
    }));
  }
}
