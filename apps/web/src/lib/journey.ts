/**
 * 八段交付旅程（唯一来源）。
 *
 * 与后端 `apps/api/src/orders/orders.schemas.ts` 的 JOURNEY_STAGES **逐项对齐**：
 * 后端 zod 白名单会拒绝词表外的值。接单页的阶段条、项目工作区与跨页导航都读这一份，
 * 不再各自手写一遍数组。
 */
export const JOURNEY_STAGES = [
  'intake',
  'invite',
  'visit',
  'design',
  'deal',
  'engineering',
  'acceptance',
  'aftercare',
] as const;

export type JourneyStageKey = (typeof JOURNEY_STAGES)[number];

export const JOURNEY_LABELS: Record<JourneyStageKey, string> = {
  intake: '接单',
  invite: '邀约',
  visit: '到店',
  design: '方案',
  deal: '成交',
  engineering: '工程',
  acceptance: '验收',
  aftercare: '售后',
};

/** 脏值/空值一律按「接单」处理（与 OrderStudio 的默认一致） */
export function normalizeJourneyStage(raw: string | null | undefined): JourneyStageKey {
  return raw && (JOURNEY_STAGES as readonly string[]).includes(raw) ? (raw as JourneyStageKey) : 'intake';
}

export function journeyIndex(raw: string | null | undefined): number {
  return JOURNEY_STAGES.indexOf(normalizeJourneyStage(raw));
}

/** 某一段对应的主导航页；orderId / projectId 只用于让阶段条在目标页继续常驻 */
export function stageNavPath(
  stage: JourneyStageKey,
  ctx: { orderId?: string; projectId?: string } = {},
): string {
  const { orderId, projectId } = ctx;
  if (stage === 'design') {
    const q = new URLSearchParams();
    if (orderId) q.set('orderId', orderId);
    if (projectId) q.set('projectId', projectId);
    const s = q.toString();
    return s ? `/plan?${s}` : '/plan';
  }
  if (stage === 'deal' || stage === 'acceptance') {
    const q = new URLSearchParams();
    if (orderId) q.set('orderId', orderId);
    if (projectId) q.set('projectId', projectId);
    const s = q.toString();
    return s ? `/quote?${s}` : '/quote';
  }
  if (stage === 'engineering') {
    const q = new URLSearchParams();
    if (orderId) q.set('orderId', orderId);
    if (projectId) q.set('projectId', projectId);
    const s = q.toString();
    return s ? `/device-layout?${s}` : '/device-layout';
  }
  // 接单 / 邀约 / 到店 / 售后：回到接单工作区（售后工单尚未建模，先承接在接单记录里）
  const q = new URLSearchParams();
  if (orderId) q.set('id', orderId);
  if (projectId) q.set('projectId', projectId);
  const s = q.toString();
  return s ? `/order?${s}` : '/order';
}
