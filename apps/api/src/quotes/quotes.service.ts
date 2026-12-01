import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IdempotencyService } from '../common/idempotency.service.js';
import { isUniqueViolation } from '../common/prisma-error.js';
import { PrismaService } from '../prisma/prisma.module.js';
import {
  computeTotals,
  costUnitPriceCents,
  displayTotals,
  feeAmountCents,
  listUnitPriceCents,
  type CalcFee,
  type CalcItem,
  type QuoteFeeMode,
  type QuotePriceMode,
  type QuoteTotals,
} from './quote-calc.js';
import { buildCsv, buildXls, exportFileName, type ExportFee, type ExportItem, type QuoteExportInput } from './quote-export.service.js';
import {
  QUOTE_MAX_ITEMS,
  type QuoteContentDto,
  type QuoteCreateDto,
  type QuoteItemDto,
  type QuoteListQueryDto,
  type QuotePatchDto,
} from './quotes.schemas.js';

/** 写库时已换算好的行（分 / 基点），与 CalcItem 合并成同一份结构 */
interface ResolvedItem extends CalcItem {
  productId: string | null;
  name: string;
  sku: string;
  barcode: string;
  snRule: string;
  spec: string;
  category: string;
  unit: string;
  warranty: number;
  pricingMode: string;
  listUnitPriceCents: number;
  unitPriceCents: number;
  priceOverridden: boolean;
  subtotalCents: number;
  costSubtotalCents: number;
  room: string;
  note: string;
  sortOrder: number;
}

interface ResolvedFee extends CalcFee {
  name: string;
  amountCents: number;
  sortOrder: number;
}

/** 详情里返回的聚合（含给人读的 display，Agent 不必自己除 100） */
function totalsOf(quote: {
  deviceSubtotalCents: number; feeTotalCents: number; grandTotalCents: number;
  costTotalCents: number; profitCents: number; deviceCount: number;
  rebateL1Cents: number; rebateL2Cents: number; rebateDesignerCents: number;
}): QuoteTotals & { display: Record<string, string> } {
  const totals: QuoteTotals = {
    deviceSubtotalCents: quote.deviceSubtotalCents,
    feeTotalCents: quote.feeTotalCents,
    grandTotalCents: quote.grandTotalCents,
    costTotalCents: quote.costTotalCents,
    profitCents: quote.profitCents,
    rebateL1Cents: quote.rebateL1Cents,
    rebateL2Cents: quote.rebateL2Cents,
    rebateDesignerCents: quote.rebateDesignerCents,
    deviceCount: quote.deviceCount,
  };
  return { ...totals, display: displayTotals(totals) };
}

/** JSONB 列归一化为数组：脏数据 / 手工改库一律按空数组处理，绝不把不可信结构回写 */
function jsonArray<T>(raw: unknown): T[] {
  return Array.isArray(raw) ? (raw as T[]) : [];
}

/**
 * 报价单服务（阶段 1：建表 + 保存 + 按订单/客户查历史 + 导出）。
 *
 * 权限与租户隔离沿用 orders.service 的口径：跨租户一律 404（不返回 403，不泄漏资源是否存在）。
 * 金额一律由 quote-calc.ts 算，本文件不出现任何自己的金额公式。
 */
@Injectable()
export class QuotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly idem: IdempotencyService,
  ) {}

  private async mustGet(tenantId: string, id: string) {
    const quote = await this.prisma.quote.findFirst({
      where: { id, tenantId },
      include: {
        items: { orderBy: { sortOrder: 'asc' } },
        fees: { orderBy: { sortOrder: 'asc' } },
        versions: {
          orderBy: { revision: 'desc' },
          select: { revision: true, grandTotalCents: true, createdAt: true, sharedAt: true },
        },
      },
    });
    if (!quote) throw new NotFoundException('QUOTE_NOT_FOUND');
    return quote;
  }

  /** 转成对外返回结构：金额全为 *Cents + 一份 display */
  private toDetail(quote: Awaited<ReturnType<QuotesService['mustGet']>>) {
    return {
      id: quote.id,
      quoteNo: quote.quoteNo,
      title: quote.title,
      customerName: quote.customerName,
      customerPhone: quote.customerPhone,
      status: quote.status,
      revision: quote.revision,
      priceMode: quote.priceMode,
      currency: quote.currency,
      orderId: quote.orderId,
      planImageAssetId: quote.planImageAssetId,
      planLabels: jsonArray(quote.planLabels),
      roomOrder: jsonArray<string>(quote.roomOrder),
      createdAt: quote.createdAt,
      updatedAt: quote.updatedAt,
      issuedAt: quote.issuedAt,
      voidReason: quote.voidReason,
      items: quote.items.map((it) => ({
        id: it.id,
        productId: it.productId,
        name: it.name,
        sku: it.sku,
        barcode: it.barcode,
        snRule: it.snRule,
        spec: it.spec,
        category: it.category,
        unit: it.unit,
        warranty: it.warranty,
        pricingMode: it.pricingMode,
        qty: it.qty,
        listUnitPriceCents: it.listUnitPriceCents,
        unitPriceCents: it.unitPriceCents,
        priceOverridden: it.priceOverridden,
        costUnitPriceCents: it.costUnitPriceCents,
        rebateL1Bp: it.rebateL1Bp,
        rebateL2Bp: it.rebateL2Bp,
        rebateDesignerBp: it.rebateDesignerBp,
        subtotalCents: it.subtotalCents,
        costSubtotalCents: it.costSubtotalCents,
        room: it.room,
        note: it.note,
        sortOrder: it.sortOrder,
      })),
      fees: quote.fees.map((f) => ({
        id: f.id,
        name: f.name,
        mode: f.mode,
        fixedAmountCents: f.fixedAmountCents,
        rateBp: f.rateBp,
        amountCents: f.amountCents,
        sortOrder: f.sortOrder,
      })),
      totals: totalsOf(quote),
      versions: quote.versions.map((v) => ({
        revision: v.revision,
        grandTotalCents: v.grandTotalCents,
        createdAt: v.createdAt,
        sharedAt: v.sharedAt,
      })),
    };
  }

  /**
   * 列表：按状态 / 订单 / 客户 / 时间过滤，游标分页。
   *
   * 不单独开「按订单查」「按客户查」两条路由 —— 少一条路由就少一条要在清单、
   * 权限表与门禁里对账的条目。
   */
  async list(tenantId: string, q: QuoteListQueryDto) {
    const limit = q.limit ?? 20;
    const where: Prisma.QuoteWhereInput = { tenantId };
    if (q.status) where.status = q.status;
    if (q.orderId) where.orderId = q.orderId;
    if (q.customer) {
      where.OR = [
        { customerName: { contains: q.customer, mode: 'insensitive' } },
        { customerPhone: { contains: q.customer } },
      ];
    }
    if (q.from || q.to) {
      const from = q.from ? new Date(q.from) : undefined;
      const to = q.to ? new Date(q.to) : undefined;
      if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
        throw new BadRequestException({ code: 'INVALID_DATE_RANGE', message: 'from / to 必须是可解析的日期时间' });
      }
      where.updatedAt = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    }
    // 游标用 updatedAt + id：offset 分页在深页会扫全表
    if (q.cursor) {
      const sep = q.cursor.lastIndexOf('|');
      const at = new Date(q.cursor.slice(0, sep));
      const id = q.cursor.slice(sep + 1);
      if (sep <= 0 || Number.isNaN(at.getTime()) || !id) {
        throw new BadRequestException({ code: 'INVALID_CURSOR', message: 'cursor 格式不正确，请使用上一页返回的 nextCursor' });
      }
      where.AND = [
        { OR: [{ updatedAt: { lt: at } }, { updatedAt: at, id: { lt: id } }] },
      ];
    }

    const rows = await this.prisma.quote.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true, quoteNo: true, title: true, customerName: true, status: true, revision: true,
        priceMode: true, currency: true, grandTotalCents: true, deviceCount: true,
        orderId: true, updatedAt: true,
      },
    });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      count: page.length,
      rows: page,
      nextCursor: rows.length > limit && last ? `${last.updatedAt.toISOString()}|${last.id}` : null,
    };
  }

  detail(tenantId: string, id: string) {
    return this.mustGet(tenantId, id).then((q) => this.toDetail(q));
  }

  /** 人可读单号：Q + yyyyMMdd + 4 位租户内当日序号 */
  private async nextQuoteNo(tenantId: string): Promise<string> {
    const now = new Date();
    const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const prefix = `Q${ymd}`;
    const last = await this.prisma.quote.findFirst({
      where: { tenantId, quoteNo: { startsWith: prefix } },
      orderBy: { quoteNo: 'desc' },
      select: { quoteNo: true },
    });
    const seq = last ? Number(last.quoteNo.slice(prefix.length)) + 1 : 1;
    return `${prefix}${String(Number.isFinite(seq) ? seq : 1).padStart(4, '0')}`;
  }

  /**
   * 新建。带 clientRequestId 时走幂等：
   * Agent 超时重试不该建出两张一模一样的报价单（客户会收到两份不同单号的报价）。
   */
  async create(tenantId: string, userId: string, dto: QuoteCreateDto) {
    const claim = await this.idem.claim(tenantId, dto.clientRequestId, 'quote-create');
    if (!claim.fresh) return { ...((claim.previous as Record<string, unknown> | null) ?? {}), deduped: true };
    try {
      const out = await this.doCreate(tenantId, userId, dto);
      await this.idem.complete(tenantId, dto.clientRequestId, 'quote-create', out);
      return out;
    } catch (e) {
      await this.idem.release(tenantId, dto.clientRequestId);
      throw e;
    }
  }

  private async doCreate(tenantId: string, userId: string, dto: QuoteCreateDto) {
    let customerName = dto.customerName?.trim() ?? '';
    let customerPhone = dto.customerPhone?.trim() ?? '';
    if (dto.orderId) {
      const order = await this.prisma.orderRequest.findFirst({
        where: { id: dto.orderId, tenantId },
        select: { id: true, customer: true, phone: true },
      });
      // 不校验归属就能把别的租户的订单挂到自己的单上，之后按 orderId 反查会越权
      if (!order) throw new NotFoundException('ORDER_NOT_FOUND');
      if (!customerName) customerName = order.customer;
      if (!customerPhone) customerPhone = order.phone;
    }

    // 单号并发靠唯一约束兜底 + 失败重试，不做「先查后插」（并发下会双双查空）
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const quoteNo = await this.nextQuoteNo(tenantId);
      try {
        const created = await this.prisma.quote.create({
          data: {
            tenantId,
            quoteNo,
            orderId: dto.orderId ?? null,
            title: dto.title?.trim() ?? '',
            customerName,
            customerPhone,
            priceMode: dto.priceMode ?? 'retail',
            createdById: userId,
            updatedById: userId,
          },
        });
        return this.detail(tenantId, created.id);
      } catch (e) {
        lastError = e;
        if (!isUniqueViolation(e)) throw e;
      }
    }
    throw lastError;
  }

  /** 只改抬头（项目名 / 客户 / 计价口径），不动行与费用 */
  async updateHeader(tenantId: string, userId: string, id: string, dto: QuotePatchDto) {
    const r = await this.prisma.quote.updateMany({
      where: { id, tenantId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.customerName !== undefined ? { customerName: dto.customerName.trim() } : {}),
        ...(dto.customerPhone !== undefined ? { customerPhone: dto.customerPhone.trim() } : {}),
        ...(dto.priceMode !== undefined ? { priceMode: dto.priceMode } : {}),
        updatedById: userId,
      },
    });
    if (r.count === 0) throw new NotFoundException('QUOTE_NOT_FOUND');
    return this.detail(tenantId, id);
  }

  /**
   * 把入参行解析成可落库的行：带 productId 的从产品库取快照，
   * 不带的是临时项（客户自带设备 / 一次性服务），价格由调用方直接给分。
   *
   * 产品查询带租户条件（公共库 + 本租户）：不带的话能把**别的租户**的产品与成本价
   * 抄进自己的报价单，等于越权读取他人产品库。
   */
  private async resolveItems(tenantId: string, priceMode: string, inputs: QuoteItemDto[]): Promise<ResolvedItem[]> {
    if (inputs.length > QUOTE_MAX_ITEMS) {
      throw new BadRequestException({ code: 'QUOTE_TOO_MANY_ITEMS', message: `单张报价单最多 ${QUOTE_MAX_ITEMS} 行` });
    }
    const ids = [...new Set(inputs.map((i) => i.productId).filter((v): v is string => Boolean(v)))];
    const products = ids.length
      ? await this.prisma.product.findMany({ where: { id: { in: ids }, OR: [{ tenantId: null }, { tenantId }] } })
      : [];
    const byId = new Map(products.map((p) => [p.id, p]));

    return inputs.map((input, index) => {
      const product = input.productId ? byId.get(input.productId) : undefined;
      if (input.productId && !product) throw new NotFoundException('PRODUCT_NOT_FOUND');

      const name = (product?.name ?? input.name ?? '').trim();
      if (!name) throw new BadRequestException({ code: 'QUOTE_ITEM_NAME_REQUIRED', message: `第 ${index + 1} 行缺少产品名称` });

      const pricingMode = product?.pricingMode ?? input.pricingMode ?? 'per_unit';
      // 按本单总价的行数量恒为 1：不拆成单价×数量，避免同一笔钱既按设备计一遍又按服务费计一遍
      const qty = pricingMode === 'per_order' ? 1 : Math.max(1, Math.trunc(input.qty));

      const listCents = product
        ? listUnitPriceCents(product, priceMode as QuotePriceMode)
        : Math.trunc(input.listUnitPriceCents ?? input.unitPriceCents ?? 0);
      const unitPrice = Math.trunc(input.unitPriceCents ?? listCents);
      const overridden = input.unitPriceCents !== undefined && unitPrice !== listCents;

      const costCents = product
        ? costUnitPriceCents(product)
        : Math.trunc(input.costUnitPriceCents ?? 0);
      const bp = (v: number | undefined, fromProduct: number): number => {
        const raw = product ? fromProduct * 100 : (v ?? 0);
        return Math.max(0, Math.min(10_000, Math.trunc(raw)));
      };

      return {
        productId: product?.id ?? null,
        name,
        sku: (product?.sku ?? input.sku ?? '').trim(),
        barcode: (product?.barcode ?? input.barcode ?? '').trim(),
        snRule: (product?.snRule ?? input.snRule ?? '').trim(),
        spec: (product?.spec ?? input.spec ?? '').trim(),
        category: (product?.category ?? input.category ?? '').trim(),
        unit: (product?.unit ?? input.unit ?? '台').trim() || '台',
        warranty: Math.max(0, Math.trunc(product?.warranty ?? input.warranty ?? 12)),
        pricingMode,
        qty,
        listUnitPriceCents: listCents,
        unitPriceCents: unitPrice,
        priceOverridden: overridden,
        costUnitPriceCents: costCents,
        rebateL1Bp: bp(input.rebateL1Bp, product?.rebateL1 ?? 0),
        rebateL2Bp: bp(input.rebateL2Bp, product?.rebateL2 ?? 0),
        rebateDesignerBp: bp(input.rebateDesignerBp, product?.rebateDesigner ?? 0),
        subtotalCents: qty * unitPrice,
        costSubtotalCents: qty * costCents,
        room: (input.room ?? '').trim(),
        note: (input.note ?? '').trim(),
        sortOrder: index,
      };
    });
  }

  /**
   * 整单替换内容（items + fees + 房间顺序 + 标注），revision 乐观锁。
   *
   * 为什么整单替换而不是行级 CRUD：行级改法要求调用方「先读、逐行改、再核对」，
   * 多轮调用且中间态会被并发覆盖。整单替换一次写对、天然幂等。
   */
  async replaceContent(tenantId: string, userId: string, id: string, dto: QuoteContentDto) {
    const existing = await this.mustGet(tenantId, id);
    const items = await this.resolveItems(tenantId, existing.priceMode, dto.items);

    // 费用金额先算设备小计，再逐项取整（与前端「逐项算完再累加」一致）
    const deviceSubtotal = items.reduce((s, it) => s + it.subtotalCents, 0);
    const fees: ResolvedFee[] = (dto.fees ?? []).map((f, index) => {
      const calc: CalcFee = {
        mode: f.mode as QuoteFeeMode,
        fixedAmountCents: Math.trunc(f.fixedAmountCents ?? 0),
        rateBp: Math.trunc(f.rateBp ?? 0),
      };
      return {
        ...calc,
        name: f.name.trim(),
        amountCents: feeAmountCents(calc, deviceSubtotal),
        sortOrder: index,
      };
    });
    const totals = computeTotals(items, fees);

    await this.prisma.$transaction(async (tx) => {
      // 用 updateMany + revision 条件做原子抢占：
      // 先读后写之间若有人改过，这里 count=0，本次提交整单作废（不可能写出半新半旧的内容）
      const claimed = await tx.quote.updateMany({
        where: { id, tenantId, revision: dto.revision },
        data: {
          revision: { increment: 1 },
          ...totals,
          ...(dto.roomOrder !== undefined ? { roomOrder: dto.roomOrder as unknown as Prisma.InputJsonValue } : {}),
          ...(dto.planLabels !== undefined ? { planLabels: dto.planLabels as unknown as Prisma.InputJsonValue } : {}),
          ...(dto.planImageAssetId !== undefined ? { planImageAssetId: dto.planImageAssetId } : {}),
          updatedById: userId,
        },
      });
      if (claimed.count === 0) {
        throw new ConflictException({
          code: 'QUOTE_REVISION_CONFLICT',
          message: `报价单已被修改（当前 revision=${existing.revision}），请重新读取后再提交`,
          currentRevision: existing.revision,
        });
      }
      await tx.quoteItem.deleteMany({ where: { quoteId: id } });
      await tx.quoteFee.deleteMany({ where: { quoteId: id } });
      if (items.length) {
        await tx.quoteItem.createMany({
          data: items.map((it) => ({ ...it, tenantId, quoteId: id })),
        });
      }
      if (fees.length) {
        await tx.quoteFee.createMany({
          data: fees.map((f) => ({
            tenantId,
            quoteId: id,
            name: f.name,
            mode: f.mode,
            fixedAmountCents: f.fixedAmountCents,
            rateBp: f.rateBp,
            amountCents: f.amountCents,
            sortOrder: f.sortOrder,
          })),
        });
      }
    });

    return this.detail(tenantId, id);
  }

  /** 导出报价单文件（CSV / HTML 表格 .xls），口径与前端本地导出一致 */
  async export(tenantId: string, id: string, format: 'csv' | 'xls') {
    const quote = await this.mustGet(tenantId, id);
    const items: ExportItem[] = quote.items.map((it) => ({
      name: it.name,
      sku: it.sku,
      barcode: it.barcode,
      snRule: it.snRule,
      spec: it.spec,
      category: it.category,
      unit: it.unit,
      warranty: it.warranty,
      pricingMode: it.pricingMode,
      qty: it.qty,
      listUnitPriceCents: it.listUnitPriceCents,
      unitPriceCents: it.unitPriceCents,
      priceOverridden: it.priceOverridden,
      costUnitPriceCents: it.costUnitPriceCents,
      rebateL1Bp: it.rebateL1Bp,
      rebateL2Bp: it.rebateL2Bp,
      rebateDesignerBp: it.rebateDesignerBp,
      subtotalCents: it.subtotalCents,
      room: it.room,
      note: it.note,
      sortOrder: it.sortOrder,
    }));
    const fees: ExportFee[] = quote.fees.map((f) => ({
      name: f.name,
      mode: f.mode,
      fixedAmountCents: f.fixedAmountCents,
      rateBp: f.rateBp,
      amountCents: f.amountCents,
      sortOrder: f.sortOrder,
    }));
    // 导出用行与费用重算合计：行是事实来源，缓存列即使被手工改过也不会带偏文件
    const totals = computeTotals(items, fees.map((f) => ({
      mode: f.mode as QuoteFeeMode,
      fixedAmountCents: f.fixedAmountCents,
      rateBp: f.rateBp,
    })));

    const categoryKeys = [...new Set(items.map((i) => i.category).filter(Boolean))];
    const defs = categoryKeys.length
      ? await this.prisma.categoryDef.findMany({
          where: { key: { in: categoryKeys }, OR: [{ tenantId: null }, { tenantId }] },
          select: { key: true, label: true },
        })
      : [];
    const categoryLabels = Object.fromEntries(defs.map((d) => [d.key, d.label]));

    const input: QuoteExportInput = {
      quoteNo: quote.quoteNo,
      title: quote.title,
      customerName: quote.customerName,
      priceMode: quote.priceMode,
      currency: quote.currency,
      totals,
      items,
      fees,
      roomOrder: jsonArray<string>(quote.roomOrder),
      planLabels: jsonArray<{ room: string; x: number; y: number }>(quote.planLabels),
      categoryLabels,
    };

    return {
      fileName: exportFileName(input, format),
      contentType: format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.ms-excel',
      body: format === 'csv' ? buildCsv(input) : buildXls(input),
    };
  }
}