import { z } from 'zod';
import { optionalDay } from '../common/zod-day.js';

/**
 * 接单「边聊边记」结构化采集（2026-10-13 补齐）
 *
 * 背景：接待表单是逐项手工采集的大表单，其中「客户想体验哪些场景」10 个开关、
 * 「系统范围」9 类系统 × (是否需要 / 应用区域 / 具体配置) 三态、预算上下限与包含范围
 * 是下游「智能方案」与「智能报价」能拿到结构化输入的前提。此前只做了 8 个自由文本字段，
 * 这部分全部缺失，导致方案页与报价页只能靠一段 needs 自由文本兜底。
 */

/** 装修阶段：6 项下拉 */
export const RENO_STAGES = ['undecided', 'designing', 'waterBefore', 'waterDuring', 'roughDone', 'living'] as const;
export type RenoStage = (typeof RENO_STAGES)[number];

/** 客户想体验的场景：10 个 */
export const SCENE_KEYS = [
  'party', 'movie', 'home', 'away', 'sleep',
  'nightUp', 'dinner', 'read', 'work', 'morning',
] as const;
export type SceneKey = (typeof SCENE_KEYS)[number];

/** 系统范围：9 类系统 */
export const SYSTEM_KEYS = [
  'lighting', 'switch', 'curtain', 'wifi', 'automation',
  'security', 'hvac', 'voice', 'media',
] as const;
export type SystemKey = (typeof SYSTEM_KEYS)[number];

/** 单个系统的三态：是否需要 / 应用区域 / 具体配置 */
export const systemEntrySchema = z.object({
  need: z.enum(['yes', 'no', 'maybe']),
  area: z.string().max(120).default(''),
  detail: z.string().max(240).default(''),
});

export const scenesSchema = z.array(z.enum(SCENE_KEYS)).max(SCENE_KEYS.length);

/**
 * 系统范围矩阵。
 *
 * 不能直接写 `z.record(z.enum(SYSTEM_KEYS), entry)`：zod4 会把 enum key 当成
 * **必填全集**校验，于是「只填了灯光和窗帘」这种正常提交会被判成缺 7 个系统（实测踩到）。
 * 正确做法是 string key 收全部，再 refine 一次白名单——这样既能只传部分系统，
 * 又能让字典外的 key 被拒而不是被静默剥掉。
 */
export const systemsSchema = z
  .record(z.string(), systemEntrySchema)
  .refine((v) => Object.keys(v).every((k) => (SYSTEM_KEYS as readonly string[]).includes(k)), {
    message: `未知系统，只允许：${SYSTEM_KEYS.join('/')}`,
  });

export const renoStageSchema = z.enum(RENO_STAGES);

const intakeFields = {
  customer: z.string().min(1).max(64),
  phone: z.string().max(32).optional(),
  community: z.string().max(64).optional(),
  area: z.string().max(32).optional(),
  layout: z.string().max(32).optional(),
  needs: z.string().max(2000).optional(),
  rawInput: z.string().max(4000).optional(),
  budget: z.string().max(64).optional(),
  ecosystem: z.string().max(64).optional(),
  // —— 结构化采集 ——
  renoStage: renoStageSchema.optional(),
  moveInDate: z.string().max(64).optional(),
  city: z.string().max(64).optional(),
  district: z.string().max(64).optional(),
  address: z.string().max(240).optional(),
  store: z.string().max(120).optional(),
  residents: z.string().max(240).optional(),
  priority1: z.string().max(120).optional(),
  priority2: z.string().max(120).optional(),
  priority3: z.string().max(120).optional(),
  exclusions: z.string().max(500).optional(),
  habits: z.string().max(500).optional(),
  nightHabits: z.string().max(500).optional(),
  devicePrefs: z.string().max(500).optional(),
  scenes: scenesSchema.optional(),
  systems: systemsSchema.optional(),
  budgetMin: z.number().int().min(0).max(100_000_000).optional(),
  budgetMax: z.number().int().min(0).max(100_000_000).optional(),
  budgetScope: z.string().max(240).optional(),
  // 采集端入站（1.7.24）：source=digital-human 时自动建档并返回 orderId；sourceRef 便于回溯
  source: z.string().trim().max(40).optional(),
  sourceRef: z.string().trim().max(200).optional(),
};

/**
 * 预算上下限自洽：两个都填时上限不能小于理想起点；只填其一允许
 * （销售常只知道上限，或只有理想值）。
 *
 * 注意 zod4 不允许对含 refinement 的 schema 调 `.partial()`，
 * 所以 refine 挂在派生结果上，base 保持纯净才能派生出 update。
 */
const budgetCoherent = (v: { budgetMin?: number; budgetMax?: number }): boolean =>
  !v.budgetMin || !v.budgetMax || v.budgetMax >= v.budgetMin;

const baseOrderSchema = z.object(intakeFields);

export const createOrderSchema = baseOrderSchema.refine(budgetCoherent, {
  message: '客户预算上限不能小于理想预算起点',
  path: ['budgetMax'],
});

export const updateOrderSchema = baseOrderSchema.partial().refine(budgetCoherent, {
  message: '客户预算上限不能小于理想预算起点',
  path: ['budgetMax'],
});

export const orderStatusSchema = z.object({
  status: z.enum(['new', 'qualified', 'proposed', 'quoted', 'won', 'lost']),
  lostReason: z.string().max(200).optional(),
  planId: z.string().uuid().optional(),
});

/** 销售漏斗状态（与 orderStatusSchema 的枚举同源，供列表筛选复用） */
export const ORDER_STATUSES = ['new', 'qualified', 'proposed', 'quoted', 'won', 'lost'] as const;

/**
 * 接单列表查询（1.5.7）。
 *
 * 与方案/报价/作品同一套口径：不带 `page` / `pageSize` 时仍返回旧数组
 * （其他调用方与 Agent 不受影响），带分页参数才返回 `{ items, total, page, pageSize }`。
 */
export const orderListQuerySchema = z.object({
  /** 关键字：客户 / 电话 / 小区 / 地址 / 需求，大小写不敏感；空串等于不筛 */
  q: z.string().trim().max(100).optional(),
  /**
   * 状态筛选（1.6.1 起支持多选）：`status=new,qualified` 或重复传 `status=new&status=qualified`。
   * 单值写法完全不变；取值合法性与错误码在 service 里逐项校验（逗号串没法交给 z.enum）。
   */
  status: z.union([z.string(), z.array(z.string())]).optional(),
  /** 接待人：可重复传 userId=a&userId=b，也可逗号分隔 */
  userId: z.union([z.string(), z.array(z.string())]).optional(),
  from: optionalDay,
  to: optionalDay,
  /**
   * 按**创建时间**筛选（1.7.13）。
   *
   * `from` / `to` 筛的是「最近跟进时间」（列表显示的就是那一列），
   * 而「本月新进客资」是经营口径，必须按创建时间算 —— 老客户改一次单
   * 不该被算成新客资。两个口径分开传参，避免在同一组参数上互相覆盖。
   */
  createdFrom: optionalDay,
  createdTo: optionalDay,
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});
export type OrderListQueryDto = z.infer<typeof orderListQuerySchema>;

export const addNoteSchema = z.object({
  content: z.string().min(1).max(2000),
});

export const intakeSchema = z.object({
  rawInput: z.string().min(10).max(4000),
  /** 幂等键：弱网重试不该重复扣额度（可选，不传则保持原行为） */
  clientRequestId: z.string().max(80).optional(),
  /** 采集端来源（1.7.24）：source=digital-human 时自动建档并返回 orderId */
  source: z.string().trim().max(40).optional(),
  /** 采集端引用（可选，便于回溯）：原样保存在订单上 */
  sourceRef: z.string().trim().max(200).optional(),
});

/** 跟进建议入参：只带幂等键，无其他字段 */
export const followupSchema = z.object({
  clientRequestId: z.string().max(80).optional(),
});
export type FollowupDto = z.infer<typeof followupSchema>;

/**
 * 八段交付旅程（2026-11-30，小版本 1.2.2）。
 *
 * 与上面的销售漏斗 status 是两条独立的线：
 * - status 管成交前（new→...→won/lost），会失单重开；
 * - journeyStage 管成交后的交付（接单→售后），只前进或回退一段。
 *
 * 不合并的原因：失单客户仍要留在「接单」段做跟进，销售漏斗却已经 lost；
 * 两者语义不同，强行合一会让「失单」把交付记录一起抹掉。
 */
export const JOURNEY_STAGES = [
  'intake', 'invite', 'visit', 'design',
  'deal', 'engineering', 'acceptance', 'aftercare',
] as const;
export type JourneyStage = (typeof JOURNEY_STAGES)[number];

export const JOURNEY_LABELS: Record<JourneyStage, string> = {
  intake: '接单',
  invite: '邀约',
  visit: '到店',
  design: '方案',
  deal: '成交',
  engineering: '工程',
  acceptance: '验收',
  aftercare: '售后',
};

export const journeySchema = z.object({
  stage: z.enum(JOURNEY_STAGES),
  /** 推进备注（选填），会连同操作人与时间写入 journeyHistory */
  note: z.string().max(240).optional(),
});
export type JourneyDto = z.infer<typeof journeySchema>;

export type CreateOrderDto = z.infer<typeof createOrderSchema>;
export type UpdateOrderDto = z.infer<typeof updateOrderSchema>;
export type OrderStatusDto = z.infer<typeof orderStatusSchema>;
export type AddNoteDto = z.infer<typeof addNoteSchema>;
export type IntakeDto = z.infer<typeof intakeSchema>;
export type SystemsMap = z.infer<typeof systemsSchema>;
