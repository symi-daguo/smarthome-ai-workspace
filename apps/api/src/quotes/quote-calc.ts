import { quoteUnitPrice } from '../plans/plan-quote.js';

/**
 * 报价金额与比率的服务端实现。
 *
 * 为什么集中在文件里：前端 QuoteStudio 自己算一遍、后端再算一遍，两边口径一旦分叉，
 * 同一张单在屏幕上和在导出文件里就是两个数（plan-quote.ts 已经为这种事记过一次事故）。
 *
 * **仍未收口到一处（截至 1.3.11）**：前端 QuoteStudio 仍保留自己的 totals 与本地导出，
 * 后端这份是「写库与接口导出的唯一实现」。前端改为只渲染服务端 totals、
 * 删掉本地那份计算与导出，是**阶段 3** 的事 —— 在那之前不要对外宣称「唯一实现」。
 *
 * 单位规则（写死，不允许各处自行换算）：
 *   金额  整数分    落库时 元 × 100，这是**唯一换算点**
 *   比率  整数万分比 3.5% → 350；产品返点 0-100 百分比 → × 100
 *
 * 取整规则（与前端「逐项算完再累加」一致）：
 *   单价 × 数量：整数乘法，无取整
 *   百分比费用：round(设备小计 × rateBp / 10000)，**逐项取整后求和**
 *   返利：所有行成本×数量×基点整数累加，**最后一次性** round(sum / 10000)
 */

export type QuotePriceMode = 'retail' | 'project';
export type QuoteFeeMode = 'fixed' | 'percent' | 'none';

/** 参与合计计算的一行（其余字段都是快照，不参与金额） */
export interface CalcItem {
  /** per_order 的行数量恒为 1（由服务层强制） */
  qty: number;
  unitPriceCents: number;
  costUnitPriceCents: number;
  rebateL1Bp: number;
  rebateL2Bp: number;
  rebateDesignerBp: number;
}

export interface CalcFee {
  mode: QuoteFeeMode;
  fixedAmountCents: number;
  rateBp: number;
}

export interface QuoteTotals {
  deviceSubtotalCents: number;
  feeTotalCents: number;
  grandTotalCents: number;
  costTotalCents: number;
  profitCents: number;
  rebateL1Cents: number;
  rebateL2Cents: number;
  rebateDesignerCents: number;
  deviceCount: number;
}

/** 产品库里能参与报价的字段（元） */
export interface QuotePriceProduct {
  priceRetail?: number | null;
  priceMax?: number | null;
  priceProject?: number | null;
  priceMin?: number | null;
  priceDealer?: number | null;
}

/** 元 → 分。**唯一换算点**：产品库是整数元，报价单一律整数分 */
export function priceToCents(yuan: number): number {
  return Math.round(Number(yuan || 0) * 100);
}

/**
 * 本行标准单价（按计价口径取，再换算成分）。
 *
 * retail 口径复用 plan-quote.ts 的 quoteUnitPrice（priceRetail 优先，为 0 回退 priceMax）——
 * 那是三端口径的唯一真源，不在这里重写一遍 `||`。
 * project 口径与前端 sellPrice 完全一致：priceProject 优先，为 0 回退 priceMin。
 */
export function listUnitPriceCents(product: QuotePriceProduct, mode: QuotePriceMode): number {
  const yuan = mode === 'project'
    ? Number(product.priceProject || product.priceMin || 0)
    : quoteUnitPrice(product);
  return priceToCents(yuan);
}

/** 经销成本单价（分）：与前端 costPrice 一致（priceDealer 优先，回退 priceMin） */
export function costUnitPriceCents(product: QuotePriceProduct): number {
  return priceToCents(Number(product.priceDealer || product.priceMin || 0));
}

/** 单项费用金额（分）。percent 的基数是设备小计 */
export function feeAmountCents(fee: CalcFee, deviceSubtotalCents: number): number {
  if (fee.mode === 'none') return 0;
  if (fee.mode === 'percent') {
    const bp = Math.max(0, Math.min(10_000, Math.trunc(fee.rateBp)));
    return Math.round((deviceSubtotalCents * bp) / 10_000);
  }
  return Math.max(0, Math.trunc(fee.fixedAmountCents));
}

/** 整单合计。items 必须已按接口口径换算好分与基点 */
export function computeTotals(items: CalcItem[], fees: CalcFee[]): QuoteTotals {
  let deviceSubtotalCents = 0;
  let costTotalCents = 0;
  let deviceCount = 0;
  // 返利按「整数累加、末端一次性取整」，避免逐行取整造成的分位漂移
  let rebateL1Raw = 0;
  let rebateL2Raw = 0;
  let rebateDesignerRaw = 0;

  for (const it of items) {
    const qty = Math.max(0, Math.trunc(it.qty));
    deviceSubtotalCents += qty * Math.trunc(it.unitPriceCents);
    costTotalCents += qty * Math.trunc(it.costUnitPriceCents);
    deviceCount += qty;
    // 一/二级返点按进货额计提；设计师返点按对外成交额计提（与前端 totals 口径一致）
    rebateL1Raw += qty * Math.trunc(it.costUnitPriceCents) * Math.trunc(it.rebateL1Bp);
    rebateL2Raw += qty * Math.trunc(it.costUnitPriceCents) * Math.trunc(it.rebateL2Bp);
    rebateDesignerRaw += qty * Math.trunc(it.unitPriceCents) * Math.trunc(it.rebateDesignerBp);
  }

  // 百分比费用逐项取整后求和（与前端「逐项算完再累加」一致）
  const feeTotalCents = fees.reduce((sum, f) => sum + feeAmountCents(f, deviceSubtotalCents), 0);
  const grandTotalCents = deviceSubtotalCents + feeTotalCents;

  return {
    deviceSubtotalCents,
    feeTotalCents,
    grandTotalCents,
    costTotalCents,
    // 毛利含费用：上门安装费对门店同样是收入，不含进去会低估
    profitCents: grandTotalCents - costTotalCents,
    rebateL1Cents: Math.round(rebateL1Raw / 10_000),
    rebateL2Cents: Math.round(rebateL2Raw / 10_000),
    rebateDesignerCents: Math.round(rebateDesignerRaw / 10_000),
    deviceCount,
  };
}

/** 分 → 给人读的元（两位小数，不带货币符号与千分位） */
export function centsToYuan(cents: number): string {
  const n = Math.trunc(Number(cents || 0));
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * PostgreSQL `INTEGER`（int4）上限。
 *
 * 报价的金额列全是 int4。入参 schema 已经把单个金额收到业务上限，
 * 但「单价 × 数量 × 行数」仍然可能把行小计或整单合计顶出 int4 ——
 * JS 的 number 是双精度、不会报错，直接写库则是 Postgres `22003` 溢出，
 * 对外表现为 500。所以**写库前必须自己判一次**，越界返回 400。
 */
export const INT4_MAX = 2_147_483_647;

/**
 * 找出第一个超出 int4 的字段名；全部安全时返回 null。
 *
 * 返回字段名而不是 boolean：4xx 的正文要能指出是哪个金额顶了上限，
 * 否则调用方只能盲猜「是不是我数量给大了」。
 */
export function firstInt4Overflow(values: Record<string, number>): string | null {
  for (const [field, value] of Object.entries(values)) {
    if (!Number.isFinite(value) || Math.abs(Math.trunc(value)) > INT4_MAX) return field;
  }
  return null;
}

/** 金额的展示投影：Agent 与前端都不用自己除 100 */
export function displayTotals(t: QuoteTotals): Record<string, string> {
  return {
    deviceSubtotal: centsToYuan(t.deviceSubtotalCents),
    feeTotal: centsToYuan(t.feeTotalCents),
    grandTotal: centsToYuan(t.grandTotalCents),
  };
}