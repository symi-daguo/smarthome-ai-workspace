import { z } from 'zod';

/**
 * 报价单接口入参。
 *
 * 金额字段一律 *Cents（整数分），比率一律 *Bp（万分比）——
 * 命名本身就在提示单位，避免「传 129.9 到底算 129 元还是 129 分」这类 100 倍错误。
 */

export const QUOTE_STATUSES = ['draft', 'issued', 'accepted', 'rejected', 'void'] as const;
export const QUOTE_PRICE_MODES = ['retail', 'project'] as const;
export const QUOTE_FEE_MODES = ['fixed', 'percent', 'none'] as const;

/** 单张单的行数上限：工程上限，不是业务统计 */
export const QUOTE_MAX_ITEMS = 200;
export const QUOTE_MAX_FEES = 50;

/**
 * 单个金额入参上限（分）：100 万元。
 *
 * 不取 int4 上限（2_147_483_647 分 ≈ 2147 万元）而取业务上限，是因为
 * 「一个单价 2000 万元」只可能是调用方单位搞错（把元当分传了 100 倍），
 * 让它当场 400 比落库后再解释便宜。**行小计与整单合计**仍可能因为「单价 × 数量 × 行数」
 * 超过 int4 —— 那部分由 computeTotals 之后的溢出判定兜住（见 quotes.service 的 assertInt4）。
 */
export const QUOTE_MAX_CENTS = 100_000_000;

const cents = z.number().int().min(0).max(QUOTE_MAX_CENTS);
const basisPoints = z.number().int().min(0).max(10_000);

export const quoteCreateSchema = z.object({
  /** 选填：关联接单。只带它时从订单带出客户名与电话，并自动挂到该单对应的项目上 */
  orderId: z.string().uuid().optional(),
  /**
   * 选填：直接指定项目（1.7.9）。从项目工作区发起报价时用它；
   * 与 `orderId` 同时给时以这里为准（显式指定优先于推导）。
   */
  projectId: z.string().uuid().optional(),
  title: z.string().max(120).optional(),
  customerName: z.string().max(64).optional(),
  customerPhone: z.string().max(32).optional(),
  priceMode: z.enum(QUOTE_PRICE_MODES).optional(),
  /** 幂等键：Agent 超时重试不该建出两张一模一样的报价单 */
  clientRequestId: z.string().max(80).optional(),
});

/**
 * 只改抬头：项目名 / 客户 / 电话。
 *
 * **刻意不提供改 priceMode（1.3.10）**：计价口径决定每一行的标准单价与合计，
 * 只改口径不重算就会写出「抬头写工程价、金额还是指导价」的自相矛盾单。
 * 换口径必须走 `PUT /{id}/content`，在同一事务里按新口径重算行价与合计并 +1 revision。
 * 这里把 priceMode 显式声明出来只为给出可读的 400，而不是静默忽略。
 */
export const quotePatchSchema = z
  .strictObject({
    title: z.string().max(120).optional(),
    customerName: z.string().max(64).optional(),
    customerPhone: z.string().max(32).optional(),
    priceMode: z.enum(QUOTE_PRICE_MODES).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.priceMode !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['priceMode'],
        message: '计价口径不能单独改：行单价与合计需要按新口径重算，请改用 PUT /api/quotes/{id}/content 整单替换',
      });
      return;
    }
    if (v.title === undefined && v.customerName === undefined && v.customerPhone === undefined) {
      ctx.addIssue({ code: 'custom', message: '没有要修改的字段' });
    }
  });

/**
 * 报价行。
 *
 * 带 productId 的行由服务端读产品库做快照（名称/规格/价格/返点），客户端只需给 id、数量与谈定价；
 * 不带 productId 的行是临时项（客户自带设备、一次性服务），名称必填、价格由调用方给分。
 */
export const quoteItemSchema = z.object({
  productId: z.string().uuid().optional(),
  name: z.string().max(120).optional(),
  sku: z.string().max(64).optional(),
  barcode: z.string().max(64).optional(),
  snRule: z.string().max(64).optional(),
  spec: z.string().max(240).optional(),
  category: z.string().max(64).optional(),
  unit: z.string().max(16).optional(),
  warranty: z.number().int().min(0).max(1200).optional(),
  pricingMode: z.enum(['per_unit', 'per_order']).optional(),
  qty: z.number().int().min(1).max(9999),
  /** 本行实际成交单价（分）。不传 = 按口径取标准价 */
  unitPriceCents: cents.optional(),
  /** 非产品行的标准单价快照（分）；产品行由服务端从产品库取，忽略此值 */
  listUnitPriceCents: cents.optional(),
  /** 非产品行的成本单价与返点（分 / 基点）；产品行同样由服务端取 */
  costUnitPriceCents: cents.optional(),
  rebateL1Bp: basisPoints.optional(),
  rebateL2Bp: basisPoints.optional(),
  rebateDesignerBp: basisPoints.optional(),
  room: z.string().max(32).optional(),
  note: z.string().max(500).optional(),
});

export const quoteFeeSchema = z.object({
  name: z.string().min(1).max(64),
  mode: z.enum(QUOTE_FEE_MODES),
  fixedAmountCents: cents.optional(),
  rateBp: basisPoints.optional(),
});

export const quoteLabelSchema = z.object({
  room: z.string().min(1).max(32),
  /** 归一化坐标（0~1，左上角为原点） */
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});

/**
 * 整单替换内容。
 *
 * 为什么不是行级 CRUD：行级改法要求 Agent「先读、逐行改、再核对」，多轮调用且中间态会被并发覆盖。
 * 整单替换一次写对、天然幂等，配 revision 乐观锁即可。
 */
export const quoteContentSchema = z.object({
  /** 必传，取自详情；不匹配说明有人改过，返回 409 让调用方重读 */
  revision: z.number().int().min(0),
  /**
   * 计价口径。整单替换是**唯一**能改口径的入口（1.3.10）：
   * 行价与合计会在同一事务里按新口径重算，不会出现「口径与金额两条腿走路」。
   */
  priceMode: z.enum(QUOTE_PRICE_MODES).optional(),
  items: z.array(quoteItemSchema).max(QUOTE_MAX_ITEMS),
  fees: z.array(quoteFeeSchema).max(QUOTE_MAX_FEES).optional(),
  roomOrder: z.array(z.string().max(32)).max(100).optional(),
  planLabels: z.array(quoteLabelSchema).max(100).optional(),
  /** 户型底图：必须存在、未删除且属于本租户（公共库概念不适用于用户上传的图） */
  planImageAssetId: z.string().uuid().nullable().optional(),
});

/**
 * 试算入参：与整单替换共用同一份行/费用 schema，但不带 revision、不落库。
 *
 * 前端编辑过程中用它在**服务端**算合计与费用金额，
 * 这样屏幕上的每个数字都来自 quote-calc.ts 这一份实现，而不是页面再算一遍。
 */
export const quotePreviewSchema = z.object({
  priceMode: z.enum(QUOTE_PRICE_MODES).optional(),
  items: z.array(quoteItemSchema).max(QUOTE_MAX_ITEMS),
  fees: z.array(quoteFeeSchema).max(QUOTE_MAX_FEES).optional(),
});

export const quoteListQuerySchema = z.object({
  /**
   * 状态筛选（1.6.3）：空串等价于不筛选（与订单/任务同一口径，兼容旧调用方），
   * 非法值仍在 service 里逐项 400。
   */
  status: z.union([z.string(), z.array(z.string())]).optional(),
  orderId: z.string().uuid().optional(),
  customer: z.string().max(64).optional(),
  /**
   * 关键字（1.5.6）：单号 / 项目名，大小写不敏感；空串等于不筛。
   *
   * 与 `customer` 分开而不是合成一个「什么都搜」：客户字段还要匹配手机号，
   * 与单号/项目名混在一起会让「搜 138」同时命中单号与电话，结果难以解释。
   */
  q: z.string().trim().max(100).optional(),
  /** 创建人（1.5.6）：可重复传 createdById=a&createdById=b，也可逗号分隔 */
  createdById: z.union([z.string(), z.array(z.string())]).optional(),
  /**
   * 日期：既接受 YYYY-MM-DD（按 Asia/Shanghai 整天闭区间，与审计/任务口径一致），
   * 也接受完整时间串（老调用方在用），两种都只筛 `updatedAt`。
   */
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().max(120).optional(),
});
export type QuoteListQueryDto = z.infer<typeof quoteListQuerySchema>;

export const quoteExportQuerySchema = z.object({
  format: z.enum(['csv', 'xls']).optional(),
});

/**
 * 作废：必须写清原因。
 *
 * 作废与删除的语义分工就在这里体现 —— 作废保留全部数据（只是不再生效），
 * 所以「为什么作废」是唯一需要人补的信息；删除是物理删除，见 quoteDeleteSchema。
 */
export const quoteVoidSchema = z.object({
  reason: z.string().trim().min(1).max(200),
});

/**
 * 删除：确认串必须是该单的 quoteNo（不是 id 前 8 位）。
 *
 * 单号是人可读、界面上直接看得到的值，店员与 Agent 都能复述；
 * 用可读值做确认串比用随机 id 片段更能防「手滑删错单」。
 */
export const quoteDeleteSchema = z.object({
  confirm: z.string().trim().min(1).max(40),
});

/** 分享链接有效期（天）：默认 30 天，上限 1 年 */
export const QUOTE_SHARE_DEFAULT_TTL_DAYS = 30;
export const QUOTE_SHARE_MAX_TTL_DAYS = 365;

/**
 * 开通分享链接。不传 ttlDays 用默认 30 天。
 *
 * 为什么要有有效期：链接一旦发给客户就可以被转发，收不回来；
 * 只能靠自然过期兜住「半年前那条链接还在被人打开」这种情形。
 */
export const quoteShareSchema = z
  .object({
    ttlDays: z.number().int().min(1).max(QUOTE_SHARE_MAX_TTL_DAYS).optional(),
  })
  // 不带请求体也允许（等价于全部取默认）：分享是幂等动作，重复点不该报错
  .default({});

/**
 * 客户在线确认/申请调整（1.5.2）。
 *
 * 只有两种客户视角的状态：确认，或「有疑问/申请调整」。
 * 备注选填、限 500 字：客户在手机上写一段话说明哪里要调整就够，
 * 更长的不如直接打电话，限制长度也避免把公开端点当免费存储。
 */
export const quoteConfirmSchema = z.object({
  status: z.enum(['confirmed', 'needs_adjustment']),
  note: z.string().trim().max(500, '备注最多 500 字').optional().default(''),
});

export type QuoteCreateDto = z.infer<typeof quoteCreateSchema>;
export type QuoteConfirmDto = z.infer<typeof quoteConfirmSchema>;
export type QuotePatchDto = z.infer<typeof quotePatchSchema>;
export type QuoteItemDto = z.infer<typeof quoteItemSchema>;
export type QuoteFeeDto = z.infer<typeof quoteFeeSchema>;
export type QuoteContentDto = z.infer<typeof quoteContentSchema>;
export type QuotePreviewDto = z.infer<typeof quotePreviewSchema>;
export type QuoteExportQueryDto = z.infer<typeof quoteExportQuerySchema>;
export type QuoteVoidDto = z.infer<typeof quoteVoidSchema>;
export type QuoteDeleteDto = z.infer<typeof quoteDeleteSchema>;
export type QuoteShareDto = z.infer<typeof quoteShareSchema>;