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
  firstInt4Overflow,
  listUnitPriceCents,
  priceToCents,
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

/**
 * 幂等键统一带 kind 前缀（1.3.10）：同一张单的「建」与将来的「改/删」不共用一把键，
 * 也避免与 orders / media 等业务恰好同名的键互相顶掉。
 */
function quoteCreateKey(clientRequestId?: string): string | undefined {
  return clientRequestId ? `quote-create:${clientRequestId}` : undefined;
}

/**
 * 幂等键在途：同一个 clientRequestId 的**第一次请求还在写**。
 *
 * 1.3.9 这里返回 201 + 空壳 `{deduped:true}`：调用方拿到一个没有 id 的「创建成功」，
 * 既没法继续操作，也看不出该不该重试。改为 409 + Retry-After，与 media 的
 * GENERATION_IN_PROGRESS 同状态 —— 语义是「稍后按**同一个键**重试」，不是换个键重提。
 */
export class QuoteCreateInFlightException extends ConflictException {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds = 2) {
    super({
      code: 'QUOTE_CREATE_IN_PROGRESS',
      message: '同一 clientRequestId 正在处理中，请稍后按同一个键重试（不要换键，否则会建出第二张单）',
      retryAfterSeconds,
    });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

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
    const legacy = await this.legacyReplay(tenantId, dto.clientRequestId);
    if (legacy) return legacy;
    const claim = await this.idem.claim(tenantId, quoteCreateKey(dto.clientRequestId), 'quote-create');
    if (!claim.fresh) return this.replay(claim.previous);
    try {
      const out = await this.doCreate(tenantId, userId, dto);
      await this.idem.complete(tenantId, quoteCreateKey(dto.clientRequestId), 'quote-create', out);
      return out;
    } catch (e) {
      await this.idem.release(tenantId, quoteCreateKey(dto.clientRequestId));
      throw e;
    }
  }

  /** 重复提交：有结果就原样回放；还没有结果（第一次仍在写）则 409 + Retry-After */
  private replay(previous: unknown): Record<string, unknown> {
    const body = (previous as Record<string, unknown> | null) ?? null;
    if (!body) throw new QuoteCreateInFlightException();
    return { ...body, deduped: true };
  }

  /**
   * 兼容 1.3.9 写下的**无前缀旧键**。
   *
   * 升级前同一个 clientRequestId 记在裸键上；升级后新键（`quote-create:` 前缀）
   * 不会与它相撞 —— 不补这一步，弱网重试就会为同一个请求再建一张单。
   * 只读查询：不抢占、不写入，旧记录过了保留期（7 天）自然失效。
   */
  private async legacyReplay(tenantId: string, clientRequestId?: string) {
    if (!clientRequestId) return null;
    const legacy = await this.idem.lookup(tenantId, clientRequestId);
    if (!legacy) return null;
    return this.replay(legacy.result);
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

  /**
   * 只改抬头（项目名 / 客户），不动行与费用。
   *
   * **不接 priceMode**（1.3.10）：口径决定每一行的标准单价与合计，单改口径不重算
   * 就会写出「抬头写工程价、金额还是指导价」的自相矛盾单。换口径走 replaceContent，
   * 那边在同一事务里按新口径重算并 +1 revision。schema 已给出可读的 400。
   */
  async updateHeader(tenantId: string, userId: string, id: string, dto: QuotePatchDto) {
    const r = await this.prisma.quote.updateMany({
      where: { id, tenantId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.customerName !== undefined ? { customerName: dto.customerName.trim() } : {}),
        ...(dto.customerPhone !== undefined ? { customerPhone: dto.customerPhone.trim() } : {}),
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
      // 谈定价标记看「有没有显式给」而不是「给的值是否不同」（1.3.10）：
      // 页面导出的 * 就是这么判的（unitPrice != null），
      // 业务上「按标准价谈定」同样是一次逐项谈定，标记不能因为金额碰巧相等就消失。
      const overridden = input.unitPriceCents !== undefined;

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
   *
   * 也是**唯一能改计价口径**的入口（1.3.10）：口径、行价、合计在同一事务里一起换，
   * 不会出现「抬头写工程价、金额是指导价」这种两条腿走路的单。
   */
  async replaceContent(tenantId: string, userId: string, id: string, dto: QuoteContentDto) {
    const existing = await this.mustGet(tenantId, id);
    const priceMode = (dto.priceMode ?? existing.priceMode) as QuotePriceMode;
    const items = await this.resolveItems(tenantId, priceMode, dto.items);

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
    // 写库前判 int4：金额列是 INTEGER，越界时 Postgres 抛 22003，对外就是 500
    this.assertAmountsFitInt4(items, fees, totals);

    const planImageAssetId = dto.planImageAssetId === undefined
      ? undefined
      : await this.resolvePlanImage(tenantId, dto.planImageAssetId);
    const roomOrder = dto.roomOrder ?? jsonArray<string>(existing.roomOrder);
    const planLabels = dto.planLabels ?? jsonArray<{ room: string; x: number; y: number }>(existing.planLabels);

    await this.prisma.$transaction(async (tx) => {
      // 用 updateMany + revision 条件做原子抢占：
      // 先读后写之间若有人改过，这里 count=0，本次提交整单作废（不可能写出半新半旧的内容）
      const claimed = await tx.quote.updateMany({
        where: { id, tenantId, revision: dto.revision },
        data: {
          revision: { increment: 1 },
          priceMode,
          ...totals,
          ...(dto.roomOrder !== undefined ? { roomOrder: dto.roomOrder as unknown as Prisma.InputJsonValue } : {}),
          ...(dto.planLabels !== undefined ? { planLabels: dto.planLabels as unknown as Prisma.InputJsonValue } : {}),
          ...(planImageAssetId !== undefined ? { planImageAssetId } : {}),
          updatedById: userId,
        },
      });
      if (claimed.count === 0) {
        // 冲突时**重读**当前 revision 再回报（1.3.10）。
        // 回开事务前读到的旧值，会让调用方照着提示重提、又撞一次 409（1.3.9 的 bug）。
        const now = await tx.quote.findFirst({ where: { id, tenantId }, select: { revision: true } });
        if (!now) throw new NotFoundException('QUOTE_NOT_FOUND');
        throw new ConflictException({
          code: 'QUOTE_REVISION_CONFLICT',
          message: `报价单已被修改（当前 revision=${now.revision}），请重新读取后再提交`,
          currentRevision: now.revision,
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
      // 版本快照：整单替换成功即追加一条（1.3.10）。
      // 1.3.9 建了 QuoteVersion 表却没有任何写入路径，详情里的「版本摘要」永远是空的。
      // 本版只补「内容快照 / revision / 操作人 / 时间」；阶段 2 的定稿与分享链接不做。
      await tx.quoteVersion.create({
        data: {
          tenantId,
          quoteId: id,
          revision: dto.revision + 1,
          priceMode,
          currency: existing.currency,
          grandTotalCents: totals.grandTotalCents,
          createdById: userId,
          snapshot: {
            title: existing.title,
            customerName: existing.customerName,
            customerPhone: existing.customerPhone,
            priceMode,
            currency: existing.currency,
            revision: dto.revision + 1,
            items,
            fees,
            totals,
            planImageAssetId: planImageAssetId !== undefined ? planImageAssetId : existing.planImageAssetId,
            roomOrder,
            planLabels,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    });

    return this.detail(tenantId, id);
  }

  /**
   * 金额与件数写库前的 int4 判定。
   *
   * 入参 schema 只把**单个金额**收到业务上限；「单价 × 数量 × 行数」仍可能把行小计、
   * 合计或返利顶出 int4。JS 的双精度不会报错，Postgres 会抛 `22003` → 对外 500。
   * 这里提前取各列的最大值与合计值判一次，越界返回 400 并指出是哪个字段。
   */
  private assertAmountsFitInt4(items: ResolvedItem[], fees: ResolvedFee[], totals: QuoteTotals): void {
    const maxOf = (values: number[]): number => values.reduce((a, b) => Math.max(a, b), 0);
    const bad = firstInt4Overflow({
      listUnitPriceCents: maxOf(items.map((i) => i.listUnitPriceCents)),
      unitPriceCents: maxOf(items.map((i) => i.unitPriceCents)),
      costUnitPriceCents: maxOf(items.map((i) => i.costUnitPriceCents)),
      subtotalCents: maxOf(items.map((i) => i.subtotalCents)),
      costSubtotalCents: maxOf(items.map((i) => i.costSubtotalCents)),
      fixedAmountCents: maxOf(fees.map((f) => f.fixedAmountCents)),
      amountCents: maxOf(fees.map((f) => f.amountCents)),
      deviceSubtotalCents: totals.deviceSubtotalCents,
      feeTotalCents: totals.feeTotalCents,
      grandTotalCents: totals.grandTotalCents,
      costTotalCents: totals.costTotalCents,
      profitCents: totals.profitCents,
      rebateL1Cents: totals.rebateL1Cents,
      rebateL2Cents: totals.rebateL2Cents,
      rebateDesignerCents: totals.rebateDesignerCents,
      deviceCount: totals.deviceCount,
    });
    if (!bad) return;
    throw new BadRequestException({
      code: 'QUOTE_AMOUNT_OVERFLOW',
      message: `报价金额或数量超出可存储范围（${bad}），请降低单价或数量后重试`,
    });
  }

  /**
   * 户型底图校验：必须存在、未被软删、且属于本租户。
   * 不校验就能把别的租户的图挂到自己单上，导出时等于越权读取他人的图。
   * 传 null 表示清空底图。跨租户与不存在都返回同一个 400，不泄漏资源是否存在。
   */
  private async resolvePlanImage(tenantId: string, assetId: string | null): Promise<string | null> {
    if (!assetId) return null;
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: assetId, tenantId, deletedAt: null },
      select: { id: true },
    });
    if (!asset) {
      throw new BadRequestException({
        code: 'PLAN_IMAGE_NOT_FOUND',
        message: 'planImageAssetId 不存在、已删除或不属于当前租户',
      });
    }
    return asset.id;
  }

  /**
   * 导出报价单文件（CSV / HTML 表格 .xls）。
   * 格式按页面导出逐列对齐（1.3.10），未对齐的只剩「页面开分组视图」这一种情形，
   * 见 quote-export.service.ts 的头注释。
   */
  async export(tenantId: string, id: string, format: 'csv' | 'xls') {
    const quote = await this.mustGet(tenantId, id);
    const items: ExportItem[] = quote.items.map((it) => ({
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

    // 三级价格：CSV 每行第二格要按「指导/工程/经销」三档写（与页面导出同列同序）。
    // 页面拿的是内存里的产品对象；接口只能按 productId 现查（公共库 + 本租户，与 resolveItems 同口径）。
    const productIds = [...new Set(items.map((i) => i.productId).filter((v): v is string => Boolean(v)))];
    const products = productIds.length
      ? await this.prisma.product.findMany({
          where: { id: { in: productIds }, OR: [{ tenantId: null }, { tenantId }] },
          select: { id: true, priceRetail: true, priceProject: true, priceDealer: true },
        })
      : [];
    const productPrices = Object.fromEntries(products.map((p) => [p.id, {
      retailCents: priceToCents(p.priceRetail),
      projectCents: priceToCents(p.priceProject),
      dealerCents: priceToCents(p.priceDealer),
    }]));

    const input: QuoteExportInput = {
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
      productPrices,
    };

    return {
      fileName: exportFileName(input, format),
      contentType: format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.ms-excel',
      body: format === 'csv' ? buildCsv(input) : buildXls(input),
    };
  }
}