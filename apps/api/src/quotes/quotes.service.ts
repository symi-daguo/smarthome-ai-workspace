import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { AuthProfile } from '../auth/auth.service.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { shanghaiDayEnd, shanghaiDayStart } from '../common/day-range.js';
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
  QUOTE_SHARE_DEFAULT_TTL_DAYS,
  QUOTE_STATUSES,
  type QuoteContentDto,
  type QuoteCreateDto,
  type QuoteFeeDto,
  type QuoteItemDto,
  type QuoteListQueryDto,
  type QuotePatchDto,
  type QuotePreviewDto,
  type QuoteShareDto,
} from './quotes.schemas.js';

/**
 * 列表的日期参数 → UTC 瞬时。
 *
 * 两种写法都收：
 * - `YYYY-MM-DD` 按 **Asia/Shanghai 整天闭区间**（from 取 00:00:00.000、to 取 23:59:59.999），
 *   与审计 / 任务中心口径一致 —— 同一个 RangePicker 在不同页面不该有两种解释；
 * - 完整时间串走 Date 解析（老调用方与 Agent 在用）。
 * 非法值一律 400，不静默当今天：静默兜底会让「筛了却没筛」看起来像没数据。
 */
function parseDayBound(value: string, which: 'from' | 'to'): Date {
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const d = which === 'from' ? shanghaiDayStart(v) : shanghaiDayEnd(v);
    if (!d) {
      throw new BadRequestException({ code: 'INVALID_DATE_RANGE', message: `${which} 不是合法日历日` });
    }
    return d;
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) {
    throw new BadRequestException({
      code: 'INVALID_DATE_RANGE',
      message: `${which} 必须是 YYYY-MM-DD 或可解析的时间`,
    });
  }
  return d;
}

/**
 * 幂等键统一带 kind 前缀（1.3.10）：同一张单的「建」与将来的「改/删」不共用一把键，
 * 也避免与 orders / media 等业务恰好同名的键互相顶掉。
 */
function quoteCreateKey(clientRequestId?: string): string | undefined {
  return clientRequestId ? `quote-create:${clientRequestId}` : undefined;
}

/**
 * 客户只读分享页路径（1.3.13 起前端已提供该路由）。
 *
 * 只给相对路径，不猜部署域名：同一个后端可能挂在局域网、公网、反代子路径下，
 * 由调用方（前端或 Agent）自己拼基地址才不会拼出一台客户打不开的域名。
 */
function sharePathOf(token: string): string {
  return `/share/quote/${token}`;
}

/**
 * 详情里是否下发分享凭证。
 *
 * `shareToken` 本身就是「拿到就能看这一版」的凭证，只读岗位（财务）不该拿到 ——
 * 否则只读账号可以把整单内容抄出去，等于绕过了「只能看自家单」之外的任何限制。
 * 依据是**当前租户的成员权限**（与 PermissionsGuard 同一份 memberships）。
 */
export function canWriteQuotes(user: AuthProfile & { activeTenantId?: string }): boolean {
  // 只认 activeTenantId 精确命中的成员关系（1.6.2，fail-closed）：
  // 查不到就没有写权限，不回退到成员列表第一条 —— 那会把别的租户的角色借过来。
  const membership = user.activeTenantId
    ? user.memberships.find((m) => m.tenantId === user.activeTenantId)
    : undefined;
  return (membership?.permissions ?? []).includes('quote:write');
}

/**
 * 分享链接是否已过期。
 *
 * NULL = 不自动过期。判定放在**读接口**（公开 GET 命中过期即 404），
 * 不起定时任务 —— 定时任务要管进程生命周期、多实例还要防重入，
 * 而读时比一次时间戳是零成本。
 */
function isShareExpired(at: Date | null): boolean {
  return !!at && at.getTime() <= Date.now();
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

/**
 * QuoteVersion.snapshot 的结构（读公开页时用）。
 *
 * 全部可选：快照是历史数据，可能由早期版本写入或被手工改过，
 * 读的时候一律按「缺字段给默认值」处理，绝不因为一条脏快照让公开页 500。
 */
interface QuoteSnapshot {
  title?: string;
  customerName?: string;
  priceMode?: string;
  currency?: string;
  revision?: number;
  items?: {
    name?: string; spec?: string; unit?: string; qty?: number;
    unitPriceCents?: number; subtotalCents?: number; room?: string;
  }[];
  fees?: {
    name?: string; mode?: string; rateBp?: number; fixedAmountCents?: number; amountCents?: number;
  }[];
  totals?: {
    deviceSubtotalCents?: number; feeTotalCents?: number; grandTotalCents?: number; deviceCount?: number;
  };
  planLabels?: unknown;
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
 * 报价单服务（阶段 1：建表 + 保存 + 按订单/客户查历史 + 导出；
 * 阶段 2：定稿冻结版本 / 撤回 / 作废 / 客户只读链接 / 删除）。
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

  /**
   * 按 id 取整单（行 + 费用 + 版本摘要）。
   *
   * `db` 允许传事务客户端：定稿必须在**事务内**重读一次，
   * 用抢占成功后的那一份数据冻结（见 issue）。
   */
  private async mustGet(tenantId: string, id: string, db: PrismaService | Prisma.TransactionClient = this.prisma) {
    const quote = await db.quote.findFirst({
      where: { id, tenantId },
      include: {
        items: { orderBy: { sortOrder: 'asc' } },
        fees: { orderBy: { sortOrder: 'asc' } },
        versions: {
          orderBy: { revision: 'desc' },
          select: {
            id: true,
            revision: true, grandTotalCents: true, createdAt: true,
            sharedAt: true, shareToken: true, shareExpiresAt: true,
            firstViewedAt: true, confirmationStatus: true, confirmedAt: true, customerNote: true,
          },
        },
      },
    });
    if (!quote) throw new NotFoundException('QUOTE_NOT_FOUND');
    return quote;
  }

  /**
   * 转成对外返回结构：金额全为 *Cents + 一份 display。
   *
   * `revealShare` 为 false 时不带 `shareToken` / `sharePath` / `shareExpiresAt`（1.3.12）：
   * 分享凭证只发给**能改这张单的人**，只读岗位拿到的详情里这三个字段一律 null。
   */
  private toDetail(quote: Awaited<ReturnType<QuotesService['mustGet']>>, revealShare: boolean) {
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
      // 项目归属（1.7.9）：接单带来的报价会挂到该单的项目上，前端据此跳项目工作区
      projectId: quote.projectId,
      planImageAssetId: quote.planImageAssetId,
      planLabels: jsonArray(quote.planLabels),
      roomOrder: jsonArray<string>(quote.roomOrder),
      createdAt: quote.createdAt,
      updatedAt: quote.updatedAt,
      issuedAt: quote.issuedAt,
      voidAt: quote.voidAt,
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
        // 分享 token 只在「有写权限」的鉴权接口返回；公开接口按白名单投影，见 publicView
        shareToken: revealShare ? v.shareToken : null,
        sharePath: revealShare && v.shareToken ? sharePathOf(v.shareToken) : null,
        shareExpiresAt: revealShare ? v.shareExpiresAt : null,
        // 客户回执（1.5.2）：门店一眼看到「客户看过没、确认没、说了什么」
        firstViewedAt: v.firstViewedAt,
        confirmationStatus: v.confirmationStatus,
        confirmedAt: v.confirmedAt,
        customerNote: v.customerNote,
      })),
    };
  }

  /**
   * 列表：按状态 / 订单 / 客户 / 关键字 / 创建人 / 时间过滤，游标分页（1.5.6 补 q 与 createdById）。
   *
   * 不单独开「按订单查」「按客户查」两条路由 —— 少一条路由就少一条要在清单、
   * 权限表与门禁里对账的条目。
   *
   * `total` 是**当前筛选条件下的总条数**（不含游标条件）：keyset 分页本来给不出总数，
   * 而筛选栏要显示「共 N 条」、用户要判断「是不是真没有」。一次 count 换这个信息值得。
   */
  async list(tenantId: string, q: QuoteListQueryDto) {
    const limit = q.limit ?? 20;
    const conditions: Prisma.QuoteWhereInput[] = [];
    // 状态：空串视为「不筛选」（1.6.3，与订单/任务同一口径）；非法值 400。
    // 同时支持逗号多选，和 /api/orders、/api/tasks 的写法保持一致。
    const statuses = (Array.isArray(q.status) ? q.status : (q.status ?? '').split(','))
      .map((s) => s.trim())
      .filter(Boolean);
    const badStatus = statuses.find((s) => !(QUOTE_STATUSES as readonly string[]).includes(s));
    if (badStatus) {
      throw new BadRequestException(`INVALID_STATUS: 未知报价状态「${badStatus}」，只允许 ${QUOTE_STATUSES.join('/')}`);
    }
    if (statuses.length > 0) conditions.push({ status: { in: statuses } });
    if (q.orderId) conditions.push({ orderId: q.orderId });
    if (q.customer) {
      conditions.push({
        OR: [
          { customerName: { contains: q.customer, mode: 'insensitive' } },
          { customerPhone: { contains: q.customer } },
        ],
      });
    }
    // 关键字搜单号、项目名与客户名：与筛选栏占位「搜索单号 / 项目 / 客户」一致（1.6.3）
    const keyword = (q.q ?? '').trim();
    if (keyword) {
      conditions.push({
        OR: [
          { quoteNo: { contains: keyword, mode: 'insensitive' } },
          { title: { contains: keyword, mode: 'insensitive' } },
          { customerName: { contains: keyword, mode: 'insensitive' } },
        ],
      });
    }
    // 创建人：传别家的 userId 只会得到 0 行（租户条件恒在，不需要额外判 403）
    const creatorIds = (Array.isArray(q.createdById) ? q.createdById : (q.createdById ?? '').split(','))
      .map((s) => s.trim())
      .filter(Boolean);
    if (creatorIds.length > 0) conditions.push({ createdById: { in: creatorIds } });

    // 日期：YYYY-MM-DD 按东八区整天闭区间；也兼容完整时间串（老调用方）
    if (q.from || q.to) {
      const from = q.from ? parseDayBound(q.from, 'from') : undefined;
      const to = q.to ? parseDayBound(q.to, 'to') : undefined;
      if (from && to && from.getTime() > to.getTime()) {
        throw new BadRequestException({ code: 'INVALID_DATE_RANGE', message: 'from 不能晚于 to' });
      }
      conditions.push({
        updatedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) },
      });
    }

    const where: Prisma.QuoteWhereInput = { tenantId, AND: conditions };

    // 游标用 updatedAt + id：offset 分页在深页会扫全表。
    // 游标只影响本页取哪些行，不影响 total（否则「共 500 条」会随翻页越来越小）。
    let rowWhere: Prisma.QuoteWhereInput = where;
    if (q.cursor) {
      const sep = q.cursor.lastIndexOf('|');
      const at = new Date(q.cursor.slice(0, sep));
      const id = q.cursor.slice(sep + 1);
      if (sep <= 0 || Number.isNaN(at.getTime()) || !id) {
        throw new BadRequestException({ code: 'INVALID_CURSOR', message: 'cursor 格式不正确，请使用上一页返回的 nextCursor' });
      }
      rowWhere = {
        tenantId,
        AND: [
          ...conditions,
          { OR: [{ updatedAt: { lt: at } }, { updatedAt: at, id: { lt: id } }] },
        ],
      };
    }

    const [total, rows] = await Promise.all([
      this.prisma.quote.count({ where }),
      this.prisma.quote.findMany({
        where: rowWhere,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          id: true, quoteNo: true, title: true, customerName: true, status: true, revision: true,
          priceMode: true, currency: true, grandTotalCents: true, deviceCount: true,
          orderId: true, updatedAt: true,
          // 1.5.6：历史弹窗要显示「谁建的」，按成员筛选也靠它
          createdById: true,
        },
      }),
    ]);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      count: page.length,
      total,
      rows: page,
      nextCursor: rows.length > limit && last ? `${last.updatedAt.toISOString()}|${last.id}` : null,
    };
  }

  /**
   * 只有草稿可以改内容 / 改抬头（1.3.11）。
   *
   * 定稿之后客户手里已经有一份按当时内容冻结的版本，再让行价悄悄变，
   * 就会出现「同一张单，客户看到 796.95、店员屏幕上是 700」——
   * 改已定稿的单必须先 reopen（旧版本快照保留），这是这套状态机存在的理由。
   */
  private assertDraft(status: string, action: string): void {
    if (status === 'draft') return;
    throw new ConflictException({
      code: 'QUOTE_NOT_EDITABLE',
      message: `报价单当前状态是 ${status}，不能${action}；${
        status === 'issued' ? '请先调用 POST /api/quotes/{id}/reopen 撤回为草稿' : '作废单不可再编辑'
      }`,
    });
  }

  /**
   * 详情。`revealShare` 由 controller 按**当前租户的写权限**传入（1.3.12）：
   * 只读岗位（财务）拿到的版本摘要里 shareToken 一律 null —— 不再凭空多一个可转发的客户链接。
   */
  detail(tenantId: string, id: string, revealShare = true) {
    return this.mustGet(tenantId, id).then((q) => this.toDetail(q, revealShare));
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
    // 项目归属（1.7.9）：显式给的 projectId 优先，其次由接单推导 ——
    // 「接单 → 项目 → 报价」要在同一条链上，否则项目工作区永远看不到这张单。
    let projectId: string | null = null;
    if (dto.projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: dto.projectId, tenantId },
        select: { id: true },
      });
      if (!project) throw new NotFoundException('PROJECT_NOT_FOUND');
      projectId = project.id;
    }
    if (dto.orderId) {
      const order = await this.prisma.orderRequest.findFirst({
        where: { id: dto.orderId, tenantId },
        select: { id: true, customer: true, phone: true },
      });
      // 不校验归属就能把别的租户的订单挂到自己的单上，之后按 orderId 反查会越权
      if (!order) throw new NotFoundException('ORDER_NOT_FOUND');
      if (!customerName) customerName = order.customer;
      if (!customerPhone) customerPhone = order.phone;
      if (!projectId) {
        const project = await this.prisma.project.findFirst({
          where: { tenantId, orderId: dto.orderId },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true },
        });
        projectId = project?.id ?? null;
      }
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
            projectId,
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
   * 只改抬头（项目名 / 客户 / 电话），不动行与费用。
   *
   * **抬头变更也 +1 revision**（1.3.12）：抬头是冻结版本的一部分，而版本按 revision 复用。
   * 不 +1 的话「定稿 → 分享 → 撤回 → 改标题 → 再定稿」会命中同一 revision 的旧版本行，
   * 客户链接里恒为旧标题（改动在库里、在客户眼里没发生）。
   *
   * **不接 priceMode**（1.3.10）：口径决定每一行的标准单价与合计，单改口径不重算
   * 就会写出「抬头写工程价、金额还是指导价」的自相矛盾单。换口径走 replaceContent，
   * 那边在同一事务里按新口径重算并 +1 revision。schema 已给出可读的 400。
   */
  async updateHeader(tenantId: string, userId: string, id: string, dto: QuotePatchDto) {
    const existing = await this.mustGet(tenantId, id);
    this.assertDraft(existing.status, '改抬头');
    const r = await this.prisma.quote.updateMany({
      where: { id, tenantId, status: 'draft' },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.customerName !== undefined ? { customerName: dto.customerName.trim() } : {}),
        ...(dto.customerPhone !== undefined ? { customerPhone: dto.customerPhone.trim() } : {}),
        revision: { increment: 1 },
        updatedById: userId,
      },
    });
    if (r.count === 0) {
      // 读到草稿之后被并发定稿：不能静默写进已定稿的单
      const now = await this.prisma.quote.findFirst({ where: { id, tenantId }, select: { status: true } });
      if (!now) throw new NotFoundException('QUOTE_NOT_FOUND');
      this.assertDraft(now.status, '改抬头');
      throw new ConflictException({ code: 'QUOTE_UPDATE_CONFLICT', message: '报价单刚被修改，请重新读取后再试' });
    }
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

  /** 设备小计（分）：行小计之和，百分比费用的计费基数 */
  private deviceSubtotalOf(items: ResolvedItem[]): number {
    return items.reduce((s, it) => s + it.subtotalCents, 0);
  }

  /**
   * 入参费用 → 落库结构：percent 的基数是设备小计，**逐项取整**后才是本项金额。
   *
   * 试算与整单替换共用这一份：两边各写一遍，界面预览与保存后的金额就会差一分钱。
   */
  private resolveFees(inputs: QuoteFeeDto[] | undefined, deviceSubtotalCents: number): ResolvedFee[] {
    return (inputs ?? []).map((f, index) => {
      const calc: CalcFee = {
        mode: f.mode as QuoteFeeMode,
        fixedAmountCents: Math.trunc(f.fixedAmountCents ?? 0),
        rateBp: Math.trunc(f.rateBp ?? 0),
      };
      return {
        ...calc,
        name: f.name.trim(),
        amountCents: feeAmountCents(calc, deviceSubtotalCents),
        sortOrder: index,
      };
    });
  }

  /**
   * 试算合计（不落库，1.3.13）。
   *
   * 前端编辑时每个改动都问它要数字，屏幕上的设备小计/费用/总计/成本/毛利/返利
   * 全部来自 quote-calc.ts 这一份实现 —— 页面不再自己写一遍金额规则。
   * 只读权限即可调用：它不改任何数据，也不返回本租户之外的东西（产品按 tenantId 现查）。
   */
  async preview(tenantId: string, dto: QuotePreviewDto) {
    const priceMode = (dto.priceMode ?? 'retail') as QuotePriceMode;
    const items = await this.resolveItems(tenantId, priceMode, dto.items);
    const fees = this.resolveFees(dto.fees, this.deviceSubtotalOf(items));
    const totals = computeTotals(items, fees);
    // 试算也判 int4：保存时才报错的话，用户已经照着这个数字跟客户谈完了
    this.assertAmountsFitInt4(items, fees, totals);
    return {
      priceMode,
      items: items.map((it) => ({
        productId: it.productId,
        name: it.name,
        unit: it.unit,
        pricingMode: it.pricingMode,
        qty: it.qty,
        listUnitPriceCents: it.listUnitPriceCents,
        unitPriceCents: it.unitPriceCents,
        priceOverridden: it.priceOverridden,
        subtotalCents: it.subtotalCents,
        costUnitPriceCents: it.costUnitPriceCents,
        costSubtotalCents: it.costSubtotalCents,
        room: it.room,
        note: it.note,
      })),
      fees,
      totals: totalsOf(totals),
    };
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
    this.assertDraft(existing.status, '改内容');
    const priceMode = (dto.priceMode ?? existing.priceMode) as QuotePriceMode;
    const items = await this.resolveItems(tenantId, priceMode, dto.items);

    // 费用金额先算设备小计，再逐项取整（与前端「逐项算完再累加」一致）
    const deviceSubtotal = this.deviceSubtotalOf(items);
    const fees: ResolvedFee[] = this.resolveFees(dto.fees, deviceSubtotal);
    const totals = computeTotals(items, fees);
    // 写库前判 int4：金额列是 INTEGER，越界时 Postgres 抛 22003，对外就是 500
    this.assertAmountsFitInt4(items, fees, totals);

    const planImageAssetId = dto.planImageAssetId === undefined
      ? undefined
      : await this.resolvePlanImage(tenantId, dto.planImageAssetId);

    await this.prisma.$transaction(async (tx) => {
      // 用 updateMany + revision 条件做原子抢占：
      // 先读后写之间若有人改过（或有人刚好定稿），这里 count=0，
      // 本次提交整单作废（不可能写出半新半旧的内容，也不会写进已定稿的单）
      const claimed = await tx.quote.updateMany({
        where: { id, tenantId, revision: dto.revision, status: 'draft' },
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
        const now = await tx.quote.findFirst({ where: { id, tenantId }, select: { revision: true, status: true } });
        if (!now) throw new NotFoundException('QUOTE_NOT_FOUND');
        // 状态变了优先报状态：此时提示「revision 冲突、请重试」会把调用方带进死循环
        this.assertDraft(now.status, '改内容');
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
      // 这里**不再**写版本快照（1.3.11 起）：版本只在定稿时冻结。
      // 1.3.10 曾在每次保存时追加一条，副作用是「最新版本」可能是草稿快照，
      // 「为最新定稿版本开通分享」就会把草稿发给客户。版本语义见 issue()。
    });

    return this.detail(tenantId, id);
  }

  /**
   * 冻结一份版本快照（定稿专用）。
   *
   * 存整份 JSON 而不是指向 QuoteItem 行：行是就地修改的，指向行等于没冻结。
   * 快照里保留成本/返利等内部字段（供将来内部版导出原样重放），
   * 但公开接口**按白名单投影**，不会把内部字段带出去（见 publicView）。
   */
  private freezeSnapshot(quote: Awaited<ReturnType<QuotesService['mustGet']>>): Prisma.InputJsonValue {
    return {
      title: quote.title,
      customerName: quote.customerName,
      customerPhone: quote.customerPhone,
      priceMode: quote.priceMode,
      currency: quote.currency,
      revision: quote.revision,
      items: quote.items.map((it) => ({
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
        name: f.name,
        mode: f.mode,
        fixedAmountCents: f.fixedAmountCents,
        rateBp: f.rateBp,
        amountCents: f.amountCents,
        sortOrder: f.sortOrder,
      })),
      totals: totalsOf(quote),
      planImageAssetId: quote.planImageAssetId,
      planLabels: jsonArray(quote.planLabels),
      roomOrder: jsonArray<string>(quote.roomOrder),
    } as unknown as Prisma.InputJsonValue;
  }

  /**
   * 定稿：草稿 → issued，并冻结一个不可变版本。
   *
   * 冻结放在**事务里**：状态与版本必须同时成立。只改状态不建版本，客户链接就没有可重放的内容；
   * 只建版本不改状态，草稿还能继续改，版本与当前内容立刻脱节。
   *
   * 抢占条件是 `status='draft' AND revision=<读到的那一份>`（1.3.12）：
   * 不带 revision 时，「读 → 抢占」之间插进来的整单替换会让 revision +1、内容已变，
   * 而冻结用的仍是前一次读到的旧数据 —— 已定稿单的内容与冻结版本永久错位，
   * 且此后任何改稿都要先 reopen，这条错位再也修不回来。冲突方一律 409 + 当前 revision。
   *
   * 冻结数据在**抢占成功之后**于同一事务内重读，保证「冻结的那一份」就是「抢占到的那一份」。
   *
   * 同一 revision 的版本只冻结一次：`reopen` 后没改内容又定稿时复用原版本行 ——
   * 那一行的 token 可能已经发给客户，重建会让旧链接失效。
   * 抬头变更也会 +1 revision（见 updateHeader），所以「改了标题再定稿」不会复用旧版本。
   */
  async issue(tenantId: string, userId: string, id: string) {
    const quote = await this.mustGet(tenantId, id);
    if (quote.status !== 'draft') {
      throw new ConflictException({
        code: 'QUOTE_NOT_DRAFT',
        message: `只有草稿可以定稿（当前 status=${quote.status}）`,
      });
    }
    const claimRevision = quote.revision;
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // 条件更新做原子抢占：status + revision 双条件，并发定稿只有一次生效，
      // 且「抢占前有人改过内容/抬头」时本次定稿直接落败（不会冻结一份已经过期的数据）
      const claimed = await tx.quote.updateMany({
        where: { id, tenantId, status: 'draft', revision: claimRevision },
        data: { status: 'issued', issuedAt: now, updatedById: userId },
      });
      if (claimed.count === 0) {
        const now2 = await tx.quote.findFirst({ where: { id, tenantId }, select: { revision: true, status: true } });
        if (!now2) throw new NotFoundException('QUOTE_NOT_FOUND');
        // 状态变了优先报状态：此时提示「revision 冲突、请重试」会把调用方带进死循环
        if (now2.status !== 'draft') {
          throw new ConflictException({ code: 'QUOTE_NOT_DRAFT', message: '报价单已被定稿或状态已变化，请重新读取' });
        }
        throw new ConflictException({
          code: 'QUOTE_REVISION_CONFLICT',
          message: `报价单在定稿前刚被修改（当前 revision=${now2.revision}），请重新读取后再定稿`,
          currentRevision: now2.revision,
        });
      }
      // 抢占成功后重读：快照、版本号、合计都取自「抢占到的那一份」
      const frozen = await this.mustGet(tenantId, id, tx);
      const exists = await tx.quoteVersion.findUnique({
        where: { quoteId_revision: { quoteId: id, revision: frozen.revision } },
        select: { id: true },
      });
      if (!exists) {
        await tx.quoteVersion.create({
          data: {
            tenantId,
            quoteId: id,
            revision: frozen.revision,
            priceMode: frozen.priceMode,
            currency: frozen.currency,
            grandTotalCents: frozen.grandTotalCents,
            createdById: userId,
            snapshot: this.freezeSnapshot(frozen),
          },
        });
      }
    });
    return this.detail(tenantId, id);
  }

  /** 撤回：issued → draft，可继续改；已冻结的版本保留（客户手里的链接仍然指向它） */
  async reopen(tenantId: string, userId: string, id: string) {
    const quote = await this.mustGet(tenantId, id);
    if (quote.status !== 'issued') {
      throw new ConflictException({
        code: 'QUOTE_NOT_ISSUED',
        message: `只有已定稿的报价单可以撤回为草稿（当前 status=${quote.status}）`,
      });
    }
    const r = await this.prisma.quote.updateMany({
      where: { id, tenantId, status: 'issued' },
      data: { status: 'draft', issuedAt: null, updatedById: userId },
    });
    if (r.count === 0) {
      throw new ConflictException({ code: 'QUOTE_STATUS_CHANGED', message: '报价单状态刚被改动，请重新读取后再试' });
    }
    return this.detail(tenantId, id);
  }

  /**
   * 作废：数据全留、状态置 void，并立即掐断全部分享链接。
   *
   * 「作废」与「删除」的分工：作废是业务上「这张单不生效了」，可查、可对账；
   * 删除是物理抹除，见 remove()。作废不可逆（void → draft 未开放）——
   * 报价单一旦对外作废，再「复活」会让客户手里那份已作废的单重新生效，口径更乱。
   */
  async voidQuote(tenantId: string, userId: string, id: string, reason: string) {
    const quote = await this.mustGet(tenantId, id);
    if (quote.status === 'void') {
      throw new ConflictException({ code: 'QUOTE_ALREADY_VOID', message: `报价单 ${quote.quoteNo} 已作废，无需重复操作` });
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.quote.updateMany({
        where: { id, tenantId, status: { not: 'void' } },
        data: { status: 'void', voidAt: now, voidReason: reason.trim(), updatedById: userId },
      });
      if (r.count === 0) {
        throw new ConflictException({ code: 'QUOTE_ALREADY_VOID', message: '报价单刚被作废，请重新读取' });
      }
      // 作废后客户手里的链接必须立刻失效：连 token 一起清掉，
      // 而不是只在读接口判状态 —— 少一条「状态忘了判」的路径。
      // 清掉之前把 token 记到 revokedShareToken（1.3.13）：客户页要能区分
      // 「这张单已作废」与「链接根本不存在」，否则作废单只能显示一句「链接无效」。
      const live = await tx.quoteVersion.findMany({
        where: { quoteId: id, tenantId, shareToken: { not: null } },
        select: { id: true, shareToken: true },
      });
      for (const v of live) {
        await tx.quoteVersion.update({
          where: { id: v.id },
          data: { revokedShareToken: v.shareToken },
        });
      }
      await tx.quoteVersion.updateMany({
        where: { quoteId: id, tenantId },
        data: { shareToken: null, sharedAt: null, shareExpiresAt: null },
      });
    });
    return this.detail(tenantId, id);
  }

  /**
   * 物理删除（require quote:delete）。
   *
   * 为什么是硬删而不是再造一套软删：仓库里方案/接单的既有语义就是硬删 + 删前自动快照
   * （AuditInterceptor 命中 destructive 会先打整租户快照），再发明一套 deletedAt
   * 等于让所有读路径都要记得多判一次。需要留档的场景一律走「作废」。
   *
   * 返回体明确写 irreversible，避免调用方把它当成可撤销操作。
   */
  async remove(tenantId: string, id: string, confirm: string) {
    const quote = await this.mustGet(tenantId, id);
    if (confirm !== quote.quoteNo) {
      throw new BadRequestException(
        `CONFIRM_MISMATCH：删除 ${quote.quoteNo} 需要 confirm="${quote.quoteNo}"（报价单号），收到的是 "${confirm}"`,
      );
    }
    const counts = { items: quote.items.length, fees: quote.fees.length, versions: quote.versions.length };
    // 子表由数据库外键 onDelete: Cascade 一并删除（迁移里已建约束）
    await this.prisma.quote.delete({ where: { id } });
    return {
      ok: true,
      id: quote.id,
      quoteNo: quote.quoteNo,
      deleted: counts,
      irreversible: true,
      message: '报价单已物理删除（行/费用/版本一并删除），不可恢复；需要留档请改用作废',
    };
  }

  /**
   * 为**最新定稿版本**开通客户只读链接。
   *
   * token 挂在版本上而不是报价单上：店员改稿后重新定稿会生成新版本、新 token，
   * 客户已经收到的那条链接继续指向他当时看到的那一版（内容不变）。
   *
   * 已存在且未过期时返回同一 token（幂等）：界面重复点「分享」不该让客户手里的链接失效。
   * 要作废旧链接请先 DELETE /share，再重新开通（轮换）。
   *
   * `sharePath` 只有 `GET /api/public/quotes/{token}` 是当下可用的形态；
   * `/share/quote/{token}` 是阶段 3 的客户页面路由，前端还没有（见 sharePathOf）。
   */
  async share(tenantId: string, userId: string, id: string, dto: QuoteShareDto) {
    const quote = await this.mustGet(tenantId, id);
    if (quote.status === 'void') {
      throw new ConflictException({ code: 'QUOTE_VOID', message: '已作废的报价单不能再开通分享链接' });
    }
    const latest = quote.versions[0]; // mustGet 已按 revision desc 排序
    if (!latest) {
      throw new ConflictException({
        code: 'QUOTE_NOT_ISSUED',
        message: '还没有定稿版本，分享链接只指向「已经发给客户的那一版」；请先定稿',
      });
    }
    if (latest.shareToken && !isShareExpired(latest.shareExpiresAt)) return this.detail(tenantId, id);

    const now = new Date();
    const ttlDays = dto.ttlDays ?? QUOTE_SHARE_DEFAULT_TTL_DAYS;
    await this.prisma.quoteVersion.updateMany({
      where: { id: latest.id, tenantId },
      data: {
        shareToken: randomUUID(),
        sharedAt: now,
        shareExpiresAt: new Date(now.getTime() + ttlDays * 86400_000),
      },
    });
    return this.detail(tenantId, id);
  }

  /**
   * 关闭该单全部分享链接：旧链接立即 404（token 置空，不复用）。
   *
   * `closed` 报的是**实际清空的链接数**（1.3.12）：只统计本来带 token 的版本行。
   * 直接回 updateMany 的 count 会把「本来就没有链接」的版本也数进去 ——
   * 一张从未分享过的单会回「关掉了 2 条链接」，调用方据此认为轮换成功。
   */
  async unshare(tenantId: string, id: string) {
    await this.mustGet(tenantId, id);
    const r = await this.prisma.quoteVersion.updateMany({
      where: { quoteId: id, tenantId, shareToken: { not: null } },
      data: { shareToken: null, sharedAt: null, shareExpiresAt: null },
    });
    return { ...(await this.detail(tenantId, id)), closed: r.count };
  }

  /**
   * 免鉴权只读：按分享 token 读**冻结版本**。
   *
   * 白名单投影（不是黑名单）：新增内部字段时不会自动泄漏到公开页。
   *
   * 三种打不开的情形都返回 **404**（不暴露「资源是否存在」这个更强的信号），
   * 但正文里的 `code` 不同（1.3.13）：客户页必须能说清是「过期」「已作废」还是「链接无效」——
   * 三种情况该联系门店的话术完全不一样，一律「链接无效」等于让客户自己猜。
   * 能拿到 token 的人本来就已经持有这条链接，区分原因不额外泄漏一张单的**内容**。
   */
  async publicView(token: string, ctx: PublicShareContext = {}) {
    const version = await this.mustPublicVersion(token);
    // 首次查看只记一次：updateMany 带 `firstViewedAt: null` 条件，
    // 并发/重复打开时只有一个请求能把这一行改掉，后面的 count=0 不会覆盖时间。
    let firstViewedAt = version.firstViewedAt;
    if (!firstViewedAt) {
      const now = new Date();
      const marked = await this.prisma.quoteVersion.updateMany({
        where: { id: version.id, firstViewedAt: null },
        data: { firstViewedAt: now },
      });
      if (marked.count) {
        firstViewedAt = now;
        await this.writeShareAudit('QUOTE_SHARE_FIRST_VIEW', version, ctx);
      } else {
        const again = await this.prisma.quoteVersion.findUnique({
          where: { id: version.id },
          select: { firstViewedAt: true },
        });
        firstViewedAt = again?.firstViewedAt ?? null;
      }
    }

    const snap = (version.snapshot ?? {}) as QuoteSnapshot;
    const items = Array.isArray(snap.items) ? snap.items : [];
    const fees = Array.isArray(snap.fees) ? snap.fees : [];
    const totals = snap.totals ?? {};
    return {
      revision: version.revision,
      title: snap.title ?? '',
      customerName: snap.customerName ?? '',
      priceMode: version.priceMode,
      currency: version.currency,
      items: items.map((it) => ({
        name: it.name ?? '',
        spec: it.spec ?? '',
        unit: it.unit ?? '',
        qty: it.qty ?? 0,
        unitPriceCents: it.unitPriceCents ?? 0,
        subtotalCents: it.subtotalCents ?? 0,
        room: it.room ?? '',
      })),
      fees: fees.map((f) => ({
        name: f.name ?? '',
        mode: f.mode ?? 'fixed',
        rateBp: f.rateBp ?? 0,
        fixedAmountCents: f.fixedAmountCents ?? 0,
        amountCents: f.amountCents ?? 0,
      })),
      totals: {
        deviceSubtotalCents: totals.deviceSubtotalCents ?? 0,
        feeTotalCents: totals.feeTotalCents ?? 0,
        grandTotalCents: totals.grandTotalCents ?? version.grandTotalCents,
        deviceCount: totals.deviceCount ?? 0,
      },
      planLabels: Array.isArray(snap.planLabels) ? snap.planLabels : [],
      issuedAt: version.createdAt,
      // 客户回执（1.5.2）：首次查看时间 + 确认状态/时间 + 客户备注
      receipt: {
        firstViewedAt,
        status: version.confirmationStatus,
        confirmedAt: version.confirmedAt,
        customerNote: version.customerNote,
      },
    };
  }

  /**
   * 客户在线确认 / 申请调整（1.5.2）。
   *
   * 幂等口径：**第一次提交落库，之后一律返回当前状态**（不重复写库、不覆盖时间）。
   * 客户回执是一份承诺，不能被刷新页面或连点两次改掉；要改结论请门店重新发一版。
   * 并发下 updateMany 的 `confirmationStatus: 'pending'` 条件保证只有一次能写成。
   */
  async publicConfirm(token: string, dto: { status: 'confirmed' | 'needs_adjustment'; note?: string }, ctx: PublicShareContext = {}) {
    const version = await this.mustPublicVersion(token);
    let receipt = {
      firstViewedAt: version.firstViewedAt,
      status: version.confirmationStatus,
      confirmedAt: version.confirmedAt,
      customerNote: version.customerNote,
    };
    let wrote = false;
    if (version.confirmationStatus === 'pending') {
      const now = new Date();
      const updated = await this.prisma.quoteVersion.updateMany({
        where: { id: version.id, shareToken: token, confirmationStatus: 'pending' },
        data: {
          confirmationStatus: dto.status,
          confirmedAt: now,
          customerNote: dto.note ?? '',
          // 未经 GET 直接 POST（例如客户从聊天记录里点了按钮）也要留下首次查看时间
          firstViewedAt: version.firstViewedAt ?? now,
        },
      });
      const fresh = await this.prisma.quoteVersion.findUnique({
        where: { id: version.id },
        select: { firstViewedAt: true, confirmationStatus: true, confirmedAt: true, customerNote: true },
      });
      receipt = {
        firstViewedAt: fresh?.firstViewedAt ?? version.firstViewedAt,
        status: fresh?.confirmationStatus ?? version.confirmationStatus,
        confirmedAt: fresh?.confirmedAt ?? version.confirmedAt,
        customerNote: fresh?.customerNote ?? version.customerNote,
      };
      wrote = updated.count > 0;
      if (wrote) await this.writeShareAudit('QUOTE_SHARE_CONFIRM', version, ctx);
    }
    return {
      revision: version.revision,
      receipt,
      /** true = 之前已经回复过（或并发里已被别人写掉），本次没有写库 */
      idempotent: !wrote,
    };
  }

  /**
   * 校验公开 token 并返回版本行：三种打不开的情形都 404，正文 code 区分原因。
   * 抽出来给「查看」与「确认」共用 —— 两条路径的失效语义必须完全一致，
   * 否则会出现「页面能看、点确认却报链接无效」。
   */
  private async mustPublicVersion(token: string) {
    const version = token
      ? await this.prisma.quoteVersion.findFirst({
          where: { OR: [{ shareToken: token }, { revokedShareToken: token }] },
          include: { quote: { select: { status: true } } },
        })
      : null;
    if (!version) {
      throw new NotFoundException({
        code: 'QUOTE_SHARE_NOT_FOUND',
        message: '报价链接无效：链接不完整、已被关闭，或从未开通',
      });
    }
    if (version.shareToken !== token) {
      // 命中 revokedShareToken：作废时被掐断的那条链接
      throw new NotFoundException({
        code: version.quote.status === 'void' ? 'QUOTE_SHARE_VOID' : 'QUOTE_SHARE_NOT_FOUND',
        message: version.quote.status === 'void'
          ? '该报价单已作废，链接不再提供内容；请联系门店获取最新报价'
          : '报价链接已失效；请联系门店获取新的报价链接',
      });
    }
    if (version.quote.status === 'void') {
      // 兜底：理论上作废一定会清 token，这层判断留给「历史数据/手工改库」
      throw new NotFoundException({
        code: 'QUOTE_SHARE_VOID',
        message: '该报价单已作废，链接不再提供内容；请联系门店获取最新报价',
      });
    }
    if (isShareExpired(version.shareExpiresAt)) {
      throw new NotFoundException({
        code: 'QUOTE_SHARE_EXPIRED',
        message: '报价链接已过期（有效期至分享时约定的天数）；请联系门店重新发送',
      });
    }
    return version;
  }

  /**
   * 客户动作写审计（USER 类）。
   *
   * 公开端点没有登录用户，但回执是**门店需要能复盘**的事：
   * 谁在什么时候打开/确认了哪一版。审计失败不阻断客户操作（客户看到页面比审计更重要），
   * 只吞掉异常 —— 与全局审计拦截器同一口径。
   */
  private async writeShareAudit(
    action: 'QUOTE_SHARE_FIRST_VIEW' | 'QUOTE_SHARE_CONFIRM',
    version: { id: string; tenantId: string; shareToken: string | null },
    ctx: PublicShareContext,
  ): Promise<void> {
    await this.prisma.auditLog
      .create({
        data: {
          tenantId: version.tenantId,
          actorId: null,
          actorKind: 'USER',
          action,
          target: version.id,
          ip: ctx.ip ?? null,
          // 公开端点没有网关注入的 x-request-id 时自己生成一个：
          // 审计行必须每条都能串联，缺 requestId 的半截记录会让「按一次请求归组」失效。
          requestId: ctx.requestId ?? randomUUID(),
          method: action === 'QUOTE_SHARE_FIRST_VIEW' ? 'GET' : 'POST',
          path: `/api/public/quotes/${version.shareToken ?? ''}`,
          statusCode: 200,
          ok: true,
          payloadDigest: null,
          durationMs: 0,
        },
      })
      .catch(() => undefined);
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
/** 公开分享端点可用的请求上下文（审计用；公开端点没有登录用户） */
export interface PublicShareContext {
  ip?: string | null;
  requestId?: string | null;
}
