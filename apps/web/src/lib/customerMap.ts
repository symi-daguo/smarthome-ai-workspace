import { api } from './api';
import { normalizeJourneyStage, type JourneyStageKey } from './journey';

/**
 * 客户地图数据（1.7.13 引入，1.7.16 扩展到项目级坐标）。
 *
 * 契约来自后端 `apps/api/src/map/map.service.ts#listCustomers`：
 *   GET /api/map/customers → { items, projectItems, located, unlocated, total,
 *                              projectsTotal, projectsLocated, projectsUnlocated }
 * - `items`：**房屋点**（`source=house`），只含有坐标的房屋；多房屋项目每套房屋各一个点，
 *   点里带 `houseName` 与该项目；同一个项目不会挂到多套房屋上。
 * - `projectItems`：**项目级点**（`source=project`），只含没有挂房屋、但项目自己写了坐标的项目。
 * - `stageCode` 取关联项目的 `OrderRequest.journeyStage`，没有项目/旅程时为 null
 *   （界面按「接单」归组，不显示假阶段名）。
 * - `located/unlocated/total` 是房屋口径；项目另有 `projects*` 三个计数。
 */
export interface MapCustomer {
  /** 稳定主键：`house:<id>` / `project:<id>`，前端选择、列表 key 与聚合都靠它 */
  pointId: string;
  source: 'house' | 'project';
  customerId: string;
  customerName: string;
  phone: string;
  /** 房屋点 = 房屋 id；项目级点 = null */
  houseId: string | null;
  /** 房屋别名（多房屋项目用来区分「自住 / 父母的房子」）；项目级点为空串 */
  houseName: string;
  community: string;
  address: string;
  longitude: number;
  latitude: number;
  projectId: string | null;
  projectName: string | null;
  stageCode: string | null;
  stageName: string | null;
  nextAction: string | null;
}

export interface MapCustomersResponse {
  /** 房屋点 */
  items: MapCustomer[];
  /** 无房屋项目的项目级点 */
  projectItems: MapCustomer[];
  located: number;
  unlocated: number;
  total: number;
  projectsTotal: number;
  projectsLocated: number;
  projectsUnlocated: number;
}

/**
 * 地图标记的阶段色（填充）：只用于地图圆点、pipeline 边框、进度方块等**图形**，
 * 不直接当文字色 —— 同一份色值当 12px 文字用时，明暗两套共 16 组里有 9 组低于 WCAG AA 4.5:1。
 */
export const STAGE_COLORS: Record<JourneyStageKey, string> = {
  intake: '#64748B',
  invite: '#8B5CF6',
  visit: '#0EA5E9',
  design: '#3F4AB5',
  deal: '#D97706',
  engineering: '#0D9488',
  acceptance: '#16A34A',
  aftercare: '#BE185D',
};

/**
 * 阶段文字色（1.7.20）：列表 Tag、pipeline 序号等小字专用，明暗各一套。
 *
 * 判据落在实测对比度上（对卡片底色 #FFFFFF / #141416，12px 正文阈值 4.5:1）：
 * 明色最低 5.02（deal / acceptance），暗色最低 9.34（design），16 组全部达标。
 * 与填充色分开的另一层原因：填充色要在地图底图上保持辨识度，文字色要在卡片上可读，
 * 两者取值本来就不该是同一个。
 */
export const STAGE_TEXT_COLORS: Record<'light' | 'dark', Record<JourneyStageKey, string>> = {
  light: {
    intake: '#475569',
    invite: '#6D28D9',
    visit: '#0369A1',
    design: '#3F4AB5',
    deal: '#B45309',
    engineering: '#0F766E',
    acceptance: '#15803D',
    aftercare: '#BE185D',
  },
  dark: {
    intake: '#CBD5E1',
    invite: '#C4B5FD',
    visit: '#7DD3FC',
    design: '#A9B4FF',
    deal: '#FCD34D',
    engineering: '#5EEAD4',
    acceptance: '#86EFAC',
    aftercare: '#F9A8D4',
  },
};

/** 按主题取阶段文字色：组件只需要传「是不是暗色」，不各自维护一份色表 */
export function stageTextColor(stage: JourneyStageKey, dark: boolean): string {
  return STAGE_TEXT_COLORS[dark ? 'dark' : 'light'][stage];
}

/** 数据里的阶段（null 按「接单」处理，与 journey 的默认口径一致） */
export function stageOf(item: MapCustomer): JourneyStageKey {
  return normalizeJourneyStage(item.stageCode);
}

/**
 * 读地图客户。
 *
 * 后端返回的字段在边界上做一次收敛：
 * - 坐标缺失/非有限值的行直接丢弃（地图上画不出点，留着只会让「已定位 N」与实际点数对不上）；
 * - `pointId` 缺失时按 `house:<id>` / `project:<id>` 补齐，前端选择与 key 不会重复。
 */
export async function fetchMapCustomers(): Promise<MapCustomersResponse> {
  const raw = await api<{
    items?: unknown[];
    projectItems?: unknown[];
    unlocated?: number;
    total?: number;
    projectsTotal?: number;
    projectsLocated?: number;
    projectsUnlocated?: number;
  }>('/api/map/customers');
  const items = normalizePoints(raw?.items, 'house');
  const projectItems = normalizePoints(raw?.projectItems, 'project');
  const unlocated = Number.isFinite(raw?.unlocated) ? Number(raw.unlocated) : 0;
  const total = Number.isFinite(raw?.total) ? Number(raw.total) : items.length + unlocated;
  const projectsTotal = Number.isFinite(raw?.projectsTotal) ? Number(raw.projectsTotal) : projectItems.length;
  const projectsLocated = Number.isFinite(raw?.projectsLocated) ? Number(raw.projectsLocated) : projectItems.length;
  return {
    items,
    projectItems,
    located: items.length,
    unlocated,
    total,
    projectsTotal,
    projectsLocated,
    projectsUnlocated: Number.isFinite(raw?.projectsUnlocated)
      ? Number(raw.projectsUnlocated)
      : Math.max(0, projectsTotal - projectsLocated),
  };
}

function normalizePoints(rows: unknown[] | undefined, source: 'house' | 'project'): MapCustomer[] {
  if (!Array.isArray(rows)) return [];
  const out: MapCustomer[] = [];
  for (const row of rows) {
    const item = row as Partial<MapCustomer> | null;
    if (!isMappable(item)) continue;
    out.push({
      pointId: typeof item.pointId === 'string' && item.pointId
        ? item.pointId
        : source === 'house' ? `house:${item.houseId}` : `project:${item.projectId}`,
      source,
      customerId: String(item.customerId),
      customerName: String(item.customerName ?? ''),
      phone: String(item.phone ?? ''),
      houseId: typeof item.houseId === 'string' ? item.houseId : null,
      houseName: typeof item.houseName === 'string' ? item.houseName : '',
      community: String(item.community ?? ''),
      address: String(item.address ?? ''),
      longitude: Number(item.longitude),
      latitude: Number(item.latitude),
      projectId: typeof item.projectId === 'string' ? item.projectId : null,
      projectName: typeof item.projectName === 'string' ? item.projectName : null,
      stageCode: typeof item.stageCode === 'string' ? item.stageCode : null,
      stageName: typeof item.stageName === 'string' ? item.stageName : null,
      nextAction: typeof item.nextAction === 'string' ? item.nextAction : null,
    });
  }
  return out;
}

function isMappable(item: Partial<MapCustomer> | null): item is Partial<MapCustomer> & { customerId: string; longitude: number; latitude: number } {
  return (
    !!item &&
    typeof item.customerId === 'string' &&
    Number.isFinite(item.longitude) &&
    Number.isFinite(item.latitude) &&
    Math.abs(Number(item.latitude)) <= 90 &&
    Math.abs(Number(item.longitude)) <= 180
  );
}

/** 搜索：客户名 / 小区 / 地址 / 项目名 / 房屋名 / 手机号，大小写不敏感 */
export function searchCustomers(items: MapCustomer[], keyword: string): MapCustomer[] {
  const q = keyword.trim().toLowerCase();
  if (!q) return items;
  return items.filter((it) =>
    [it.customerName, it.community, it.address, it.projectName ?? '', it.houseName, it.phone]
      .join(' ')
      .toLowerCase()
      .includes(q),
  );
}

/** 下一个待办：优先项目的下一步动作，没有就按阶段给一句可执行的下一步 */
export function nextStepOf(item: MapCustomer): string {
  if (item.nextAction?.trim()) return item.nextAction.trim();
  switch (stageOf(item)) {
    case 'intake':
      return '补齐需求并邀请到店';
    case 'invite':
      return '确认到店时间';
    case 'visit':
      return '出方案并做首次讲解';
    case 'design':
      return '校对方案、准备报价';
    case 'deal':
      return '跟进报价回执';
    case 'engineering':
      return '推进水电交底与安装';
    case 'acceptance':
      return '安排验收';
    case 'aftercare':
      return '回访并处理售后工单';
  }
}
