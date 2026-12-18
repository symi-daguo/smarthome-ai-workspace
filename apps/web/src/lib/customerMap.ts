import { api } from './api';
import { normalizeJourneyStage, type JourneyStageKey } from './journey';

/**
 * 客户地图数据（1.7.13）。
 *
 * 契约来自后端 `apps/api/src/map/map.service.ts#listCustomers`：
 *   GET /api/map/customers → { items, located, unlocated, total }
 * items 只含有坐标的房屋；`stageCode` 取关联项目的 OrderRequest.journeyStage，
 * 没有项目/旅程时是 null（界面按「接单」归组，不显示假阶段名）。
 */
export interface MapCustomer {
  customerId: string;
  customerName: string;
  phone: string;
  houseId: string;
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
  items: MapCustomer[];
  located: number;
  unlocated: number;
  total: number;
}

/** 地图标记的阶段色：只用于地图与 pipeline 的数据可视化，不参与界面装饰 */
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

/** 数据里的阶段（null 按「接单」处理，与 journey 的默认口径一致） */
export function stageOf(item: MapCustomer): JourneyStageKey {
  return normalizeJourneyStage(item.stageCode);
}

/**
 * 读地图客户。
 *
 * 后端返回的字段在边界上做一次收敛：坐标缺失/非有限值的行直接丢弃
 * （地图上画不出点，留着只会让「已定位 N」与实际点数对不上）。
 */
export async function fetchMapCustomers(): Promise<MapCustomersResponse> {
  const raw = await api<MapCustomersResponse>('/api/map/customers');
  const items = Array.isArray(raw?.items) ? raw.items.filter(isMappable) : [];
  return {
    items,
    located: items.length,
    unlocated: Number.isFinite(raw?.unlocated) ? raw.unlocated : 0,
    total: Number.isFinite(raw?.total) ? raw.total : items.length,
  };
}

function isMappable(item: MapCustomer): boolean {
  return (
    !!item &&
    typeof item.houseId === 'string' &&
    Number.isFinite(item.longitude) &&
    Number.isFinite(item.latitude) &&
    Math.abs(item.latitude) <= 90 &&
    Math.abs(item.longitude) <= 180
  );
}

/** 搜索：客户名 / 小区 / 地址 / 项目名 / 手机号，大小写不敏感 */
export function searchCustomers(items: MapCustomer[], keyword: string): MapCustomer[] {
  const q = keyword.trim().toLowerCase();
  if (!q) return items;
  return items.filter((it) =>
    [it.customerName, it.community, it.address, it.projectName ?? '', it.phone]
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
