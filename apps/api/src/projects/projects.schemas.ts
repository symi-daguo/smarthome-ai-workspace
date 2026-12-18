import { z } from 'zod';

/**
 * 客户目录入参。
 *
 * 分页用 `limit + offset` 而不是游标：客户目录要显示「共 N 位客户」并支持跳到第几页，
 * 而 keyset 分页给不出总数（报价单列表用游标是因为它只往下翻）。
 * `q` 同时搜姓名、手机号、小区 —— 门店找客户就是这三种问法。
 */
export const customerListQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
});

export type CustomerListQueryDto = z.infer<typeof customerListQuerySchema>;

/**
 * 新建项目（1.7.9）：给某位客户（可选再指定一套房屋）建一个交付项目。
 *
 * `type` 是自由文本（住宅 / 别墅 / 商业…），后端不枚举 —— 门店的说法各地不一样，
 * 硬编码一份枚举等于让「联排」「大平层」这类正常叫法被拒。
 */
export const createProjectSchema = z.object({
  customerId: z.string().uuid('客户 id 不合法'),
  customerHouseId: z.string().uuid('房屋 id 不合法').optional(),
  name: z.string().trim().min(1, '项目名称不能为空').max(80, '项目名称最多 80 字'),
  type: z.string().trim().max(40, '项目类型最多 40 字').optional(),
  remark: z.string().trim().max(500, '备注最多 500 字').optional(),
});
export type CreateProjectDto = z.infer<typeof createProjectSchema>;

// ---------- 交付链（1.7.7） ----------

/**
 * 五类交付记录的状态词表。
 *
 * 存库是字符串（与 Quote.status / OrderRequest.status 同口径），
 * 白名单只在这里声明一次：zod 用它校验入参，门禁与文档用它写判据。
 */
export const COORDINATION_STATUSES = ['pending', 'confirmed'] as const;
export const PURCHASE_STATUSES = ['pending', 'ordered', 'received', 'canceled'] as const;
export const EXECUTION_TASK_KINDS = ['install', 'commission'] as const;
export const EXECUTION_TASK_STATUSES = ['pending', 'in_progress', 'done', 'blocked'] as const;
export const ACCEPTANCE_RESULTS = ['passed', 'failed'] as const;
export const AFTERSALE_STATUSES = ['open', 'processing', 'closed'] as const;
export const AFTERSALE_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;

/** 交付链列表的公共分页参数：一页最多 100 条，与客户目录同口径 */
const pageFields = {
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
};

/**
 * 状态筛选允许空串。
 *
 * 仓库里各列表统一「`status=` 空串等价于不筛选」（前端清空筛选时就会这么传），
 * 但脏值必须 400 —— 用 union 收空串，而不是把整个 status 放宽成任意字符串。
 */
const optionalStatus = <T extends readonly [string, ...string[]]>(values: T) =>
  z.union([z.enum(values), z.literal('')]).optional();

export const coordinationPointListQuerySchema = z.object({
  status: optionalStatus(COORDINATION_STATUSES),
  ...pageFields,
});
export type CoordinationPointListQueryDto = z.infer<typeof coordinationPointListQuerySchema>;

export const purchaseLineListQuerySchema = z.object({
  status: optionalStatus(PURCHASE_STATUSES),
  ...pageFields,
});
export type PurchaseLineListQueryDto = z.infer<typeof purchaseLineListQuerySchema>;

export const executionTaskListQuerySchema = z.object({
  kind: z.union([z.enum(EXECUTION_TASK_KINDS), z.literal('')]).optional(),
  status: optionalStatus(EXECUTION_TASK_STATUSES),
  ...pageFields,
});
export type ExecutionTaskListQueryDto = z.infer<typeof executionTaskListQuerySchema>;

export const acceptanceListQuerySchema = z.object({
  result: z.union([z.enum(ACCEPTANCE_RESULTS), z.literal('')]).optional(),
  ...pageFields,
});
export type AcceptanceListQueryDto = z.infer<typeof acceptanceListQuerySchema>;

export const aftersaleTicketListQuerySchema = z.object({
  status: optionalStatus(AFTERSALE_STATUSES),
  ...pageFields,
});
export type AftersaleTicketListQueryDto = z.infer<typeof aftersaleTicketListQuerySchema>;

/** 水电点位：至少要有名称，其余是现场补充信息 */
export const createCoordinationPointSchema = z.object({
  name: z.string().trim().min(1, '点位名称不能为空').max(80, '点位名称最多 80 字'),
  area: z.string().trim().max(80, '区域最多 80 字').optional(),
  status: z.enum(COORDINATION_STATUSES).optional(),
  photoAssetId: z.string().trim().max(64, '照片引用不合法').optional(),
  note: z.string().trim().max(500, '备注最多 500 字').optional(),
});
export const updateCoordinationPointSchema = createCoordinationPointSchema.partial();
export type CreateCoordinationPointDto = z.infer<typeof createCoordinationPointSchema>;
export type UpdateCoordinationPointDto = z.infer<typeof updateCoordinationPointSchema>;

/** 采购行：单价用整数分，避免浮点误差 */
export const createPurchaseLineSchema = z.object({
  name: z.string().trim().min(1, '采购名称不能为空').max(120, '采购名称最多 120 字'),
  quantity: z.coerce.number().int('数量必须是整数').min(1, '数量至少为 1').max(100_000, '数量过大').optional(),
  unitPriceCents: z.coerce.number().int('单价必须是整数分').min(0, '单价不能为负').max(1_000_000_000_000, '单价过大').optional(),
  supplier: z.string().trim().max(120, '供应商最多 120 字').optional(),
  status: z.enum(PURCHASE_STATUSES).optional(),
});
export const updatePurchaseLineSchema = createPurchaseLineSchema.partial();
export type CreatePurchaseLineDto = z.infer<typeof createPurchaseLineSchema>;
export type UpdatePurchaseLineDto = z.infer<typeof updatePurchaseLineSchema>;

/** 执行任务：安装 / 调试两类，计划与完成时间都可空 */
export const createExecutionTaskSchema = z.object({
  title: z.string().trim().min(1, '任务名称不能为空').max(120, '任务名称最多 120 字'),
  kind: z.enum(EXECUTION_TASK_KINDS, '任务类型只能是安装或调试'),
  owner: z.string().trim().max(64, '负责人最多 64 字').optional(),
  plannedAt: z.coerce.date({ message: '计划时间格式不正确' }).optional(),
  completedAt: z.coerce.date({ message: '完成时间格式不正确' }).optional(),
  status: z.enum(EXECUTION_TASK_STATUSES).optional(),
});
export const updateExecutionTaskSchema = createExecutionTaskSchema.partial();
export type CreateExecutionTaskDto = z.infer<typeof createExecutionTaskSchema>;
export type UpdateExecutionTaskDto = z.infer<typeof updateExecutionTaskSchema>;

/** 验收记录：结论只有通过 / 不通过；依据 hash 记录验收时冻结的内容 */
export const createAcceptanceSchema = z.object({
  inspector: z.string().trim().min(1, '验收人不能为空').max(64, '验收人最多 64 字'),
  acceptedAt: z.coerce.date({ message: '验收时间格式不正确' }).optional(),
  result: z.enum(ACCEPTANCE_RESULTS, '验收结论只能是通过或不通过'),
  issues: z.string().trim().max(2000, '问题项最多 2000 字').optional(),
  basisHash: z
    .union([z.literal(''), z.string().trim().regex(/^[a-f0-9]{64}$/i, '依据 hash 必须是 64 位十六进制')])
    .optional(),
});
export const updateAcceptanceSchema = createAcceptanceSchema.partial();
export type CreateAcceptanceDto = z.infer<typeof createAcceptanceSchema>;
export type UpdateAcceptanceDto = z.infer<typeof updateAcceptanceSchema>;

/** 一条售后处理记录 */
export const aftersaleRecordSchema = z.object({
  at: z.string().trim().max(40, '处理时间最多 40 字').optional(),
  by: z.string().trim().max(64, '处理人最多 64 字').optional(),
  note: z.string().trim().min(1, '处理内容不能为空').max(500, '处理内容最多 500 字'),
});

/** 售后工单：类型自由填写（维修 / 更换 / 咨询…），优先级与状态走白名单 */
export const createAftersaleTicketSchema = z.object({
  type: z.string().trim().min(1, '工单类型不能为空').max(32, '工单类型最多 32 字'),
  priority: z.enum(AFTERSALE_PRIORITIES).optional(),
  status: z.enum(AFTERSALE_STATUSES).optional(),
  records: z.array(aftersaleRecordSchema).max(100, '处理记录最多 100 条').optional(),
});
export const updateAftersaleTicketSchema = createAftersaleTicketSchema.partial();
export type CreateAftersaleTicketDto = z.infer<typeof createAftersaleTicketSchema>;
export type UpdateAftersaleTicketDto = z.infer<typeof updateAftersaleTicketSchema>;
