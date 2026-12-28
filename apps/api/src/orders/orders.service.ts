import { BadGatewayException, BadRequestException, HttpException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { IdempotencyService } from '../common/idempotency.service.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { CustomersService } from '../customers/customers.service.js';
import { PlansService, type PlanInput } from '../plans/plans.service.js';
import { LlmService } from '../llm/llm.service.js';
import { DEFAULT_CHAT_MODEL } from '../llm/llm.constants.js';
import { TokenService } from '../billing/token.service.js';
import { shanghaiDayEnd, shanghaiDayStart } from '../common/day-range.js';
import type { Prisma } from '@prisma/client';
import {
  RENO_STAGES, SCENE_KEYS, SYSTEM_KEYS, ORDER_STATUSES,
  JOURNEY_STAGES, JOURNEY_LABELS,
  type CreateOrderDto, type OrderListQueryDto, type UpdateOrderDto, type JourneyDto, type IntakeDto,
  type RenoStage, type SceneKey, type SystemKey, type SystemsMap, type JourneyStage,
} from './orders.schemas.js';

/**
 * 接单工作台服务：销售接待线索的状态机 + AI 协助（intake 结构化解析 / 跟进建议 / 产品匹配）。
 * 设计参考成熟开源 CRM 的 lead pipeline 模式，
 * 复用自有 NestJS+Prisma+LlmService 栈自建，不引入外部框架。
 */

/** 允许的状态流转（按常见销售管道：新建 -> 已确认 -> 已出方案 -> 已报价 -> 成单/失单） */
const TRANSITIONS: Record<string, string[]> = {
  new: ['qualified', 'lost'],
  qualified: ['proposed', 'lost'],
  proposed: ['quoted', 'qualified', 'lost'],
  quoted: ['won', 'proposed', 'lost'],
  won: [],
  lost: ['new'], // 失单可重新激活
};

export const STATUS_LABELS: Record<string, string> = {
  new: '了解客户',
  qualified: '需求确认',
  proposed: '方案匹配',
  quoted: '报价',
  won: '成单',
  lost: '失单',
};

// AI 协助扣费额度（intake 解析 / 跟进建议各一次极短对话）
const INTAKE_TOKENS = Number(process.env.BILLING_ORDER_INTAKE_TOKENS ?? 5);
const FOLLOWUP_TOKENS = Number(process.env.BILLING_ORDER_FOLLOWUP_TOKENS ?? 5);

/**
 * 把接单解析的上游失败翻译成**业务码**。
 *
 * **修的是「模型没按 JSON 回 → 前端看到 500」**：`chatObject` 抛的是普通 `Error`，
 * Nest 兜底成 500 Internal Server Error，销售只看到「服务器内部错误」，
 * 既不知道能不能重试，也不知道该改什么。
 *
 * 三种处置完全不同，所以三种码必须分开：
 * - `LLM_KEY_MISSING` 等**已经是 HttpException** 的（Key 没配 503、上游 503）原样透传 ——
 *   它们已经带了对客户可读的 message，包一层反而把根因盖掉；
 * - `LLM_JSON_TRUNCATED` → 502：输出被长度限制截断（描述太长或模型输出上限太低），
 *   能重试但更该做的是缩短描述/换模型；
 * - `LLM_JSON_PARSE_FAILED` → 502：模型压根没回 JSON，重试一次或换模型。
 *
 * 502 而不是 500：这是**上游返回不可用**，与「我们自己的代码崩了」不是一类问题。
 * 导出供 smoke 直接断言，不需要真调模型。
 */
export function mapIntakeError(err: unknown): Error {
  if (err instanceof HttpException) return err;
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes('LLM_JSON_TRUNCATED')) {
    return new BadGatewayException({
      code: 'LLM_JSON_TRUNCATED',
      message: '模型输出被长度限制截断了：描述太长或当前模型输出上限偏低。请精简描述后重试，或在「系统管理 → 模型配置」里换一个输出上限更高的模型。',
    });
  }
  if (message.includes('LLM_JSON_PARSE_FAILED')) {
    return new BadGatewayException({
      code: 'LLM_JSON_PARSE_FAILED',
      message: '模型没有按 JSON 格式返回内容，本次没有解析出任何字段。请重试；连续失败请在「系统管理 → 模型配置」里换一个对话模型。',
    });
  }
  return new ServiceUnavailableException({ code: 'LLM_INTAKE_FAILED', message: `接单解析失败：${message}` });
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
    private readonly tokens: TokenService,
    private readonly idem: IdempotencyService,
    private readonly customers: CustomersService,
    private readonly plans: PlansService,
  ) {}

  private async mustGet(tenantId: string, id: string) {
    const order = await this.prisma.orderRequest.findFirst({ where: { id, tenantId }, include: { notes: { orderBy: { createdAt: 'asc' } } } });
    if (!order) throw new NotFoundException('ORDER_NOT_FOUND');
    return order;
  }

  /**
   * 接单列表（1.5.7 起支持筛选与分页）。
   *
   * **两种返回形状**：不带 `page` / `pageSize` 时仍是旧数组（其他客户端与 Agent 不受影响），
   * 带了才返回 `{ items, total, page, pageSize }`，接单页据此做服务端分页。
   *
   * 日期按 `updatedAt`（上海整天闭区间）：列表显示的就是「最近跟进时间」，
   * 按自己看到的那一列筛才符合直觉，与报价列表同口径。
   * 「本月新进客资」这类经营口径改用 `createdFrom` / `createdTo`（按 `createdAt`）：
   * 老客户改一次单不该被算成新客资。
   */
  async list(tenantId: string, q: OrderListQueryDto = {}) {
    const paged = q.page !== undefined || q.pageSize !== undefined;
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;

    const from = q.from ? shanghaiDayStart(q.from) : null;
    const to = q.to ? shanghaiDayEnd(q.to) : null;
    if ((q.from && !from) || (q.to && !to)) throw new BadRequestException('INVALID_DATE: from / to 必须是 YYYY-MM-DD');
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('INVALID_DATE_RANGE: from 不能晚于 to');
    }
    // 创建时间口径（1.7.13）：「本月新进客资」按 createdAt 算，与列表的「最近跟进」分开
    const createdFrom = q.createdFrom ? shanghaiDayStart(q.createdFrom) : null;
    const createdTo = q.createdTo ? shanghaiDayEnd(q.createdTo) : null;
    if ((q.createdFrom && !createdFrom) || (q.createdTo && !createdTo)) {
      throw new BadRequestException('INVALID_DATE: createdFrom / createdTo 必须是 YYYY-MM-DD');
    }
    if (createdFrom && createdTo && createdFrom.getTime() > createdTo.getTime()) {
      throw new BadRequestException('INVALID_DATE_RANGE: createdFrom 不能晚于 createdTo');
    }

    const userIds = (Array.isArray(q.userId) ? q.userId : (q.userId ?? '').split(','))
      .map((s) => s.trim())
      .filter(Boolean);
    // 状态多选（1.6.1）：待跟进 = new,qualified 这类组合要能一条请求筛出来，
    // 否则首页「待跟进 3」点进去只能看到其中一半。单值走同一条路径（in 一个元素）。
    const statuses = (Array.isArray(q.status) ? q.status : (q.status ?? '').split(','))
      .map((s) => s.trim())
      .filter(Boolean);
    const badStatus = statuses.find((s) => !(ORDER_STATUSES as readonly string[]).includes(s));
    if (badStatus) {
      throw new BadRequestException(`INVALID_STATUS: 未知状态「${badStatus}」，只允许 ${ORDER_STATUSES.join('/')}`);
    }
    const keyword = (q.q ?? '').trim();

    const where: Prisma.OrderRequestWhereInput = {
      // 租户隔离恒在 where：传别家成员 id 只得到 0 行，不返回 403
      tenantId,
      ...(statuses.length > 0 ? { status: { in: statuses } } : {}),
      ...(userIds.length > 0 ? { userId: { in: userIds } } : {}),
      ...(from || to
        ? { updatedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
        : {}),
      ...(createdFrom || createdTo
        ? { createdAt: { ...(createdFrom ? { gte: createdFrom } : {}), ...(createdTo ? { lte: createdTo } : {}) } }
        : {}),
      ...(keyword
        ? {
          OR: [
            { customer: { contains: keyword, mode: 'insensitive' as const } },
            { phone: { contains: keyword } },
            { community: { contains: keyword, mode: 'insensitive' as const } },
            { address: { contains: keyword, mode: 'insensitive' as const } },
            { needs: { contains: keyword, mode: 'insensitive' as const } },
          ],
        }
        : {}),
    };

    const include = { _count: { select: { notes: true } } };
    if (!paged) {
      return this.prisma.orderRequest.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        include,
      });
    }

    const [total, items] = await Promise.all([
      this.prisma.orderRequest.count({ where }),
      this.prisma.orderRequest.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include,
      }),
    ]);
    return { items, total, page, pageSize };
  }

  detail(tenantId: string, id: string) {
    return this.mustGet(tenantId, id);
  }

  /**
   * 新建接单（1.7.9 起带自动建档）。
   *
   * 带手机号时按 `tenantId + phone` 找客户：没有就建，有就复用（**不改已有档案**），
   * 再复用/新建房屋与项目，把 `customerId` / `projectId` 写回这张单并一并返回。
   * 没带手机号就只落单 —— 没有手机号就没有「同一位客户」的判据，猜一个等于建错人。
   *
   * 客户建档刻意在订单事务**之外**：手机号唯一索引一旦冲突，整条 Postgres 事务会进入
   * aborted 状态，在事务里再查一次只会继续报错。客户建档本身幂等，先做不影响一致性。
   */
  async create(tenantId: string, userId: string, dto: CreateOrderDto) {
    const snapshot = {
      customer: dto.customer.trim(),
      phone: (dto.phone ?? '').trim(),
      community: (dto.community ?? '').trim(),
      address: (dto.address ?? '').trim(),
      area: (dto.area ?? '').trim(),
      layout: (dto.layout ?? '').trim(),
      city: (dto.city ?? '').trim(),
    };
    const customer = snapshot.phone
      ? await this.customers.ensureCustomerByPhone(tenantId, userId, snapshot)
      : null;

    const { order, projectId } = await this.prisma.$transaction(async (tx) => {
      const created = await tx.orderRequest.create({
        data: {
          ...this.toRow(dto),
          tenantId,
          userId,
          customer: snapshot.customer,
          customerId: customer?.id ?? null,
          ...(dto.source ? { source: dto.source } : {}),
          ...(dto.sourceRef ? { sourceRef: dto.sourceRef } : {}),
        },
      });
      if (!customer) return { order: created, projectId: null as string | null };
      const link = await this.customers.ensureProjectForOrder(tx, tenantId, userId, created, customer.id);
      return { order: created, projectId: link.projectId };
    });

    // projectId 是新增字段（只加不改）：前端建完单可以直接跳到项目工作区
    return { ...order, projectId };
  }

  /**
   * DTO -> Prisma 行数据：字符串统一 trim、缺省给空串/0。
   * scenes / systems 是 Json 列，Prisma 接受已解析的对象/数组，无需再序列化。
   */
  private toRow(dto: Partial<CreateOrderDto>): Record<string, unknown> {
    const str = (v: string | undefined): string => v?.trim() ?? '';
    return {
      phone: str(dto.phone),
      community: str(dto.community),
      area: str(dto.area),
      layout: str(dto.layout),
      needs: str(dto.needs),
      rawInput: dto.rawInput ?? '',
      budget: str(dto.budget),
      ecosystem: str(dto.ecosystem),
      renoStage: dto.renoStage ?? 'undecided',
      moveInDate: str(dto.moveInDate),
      city: str(dto.city),
      district: str(dto.district),
      address: str(dto.address),
      store: str(dto.store),
      residents: str(dto.residents),
      priority1: str(dto.priority1),
      priority2: str(dto.priority2),
      priority3: str(dto.priority3),
      exclusions: str(dto.exclusions),
      habits: str(dto.habits),
      nightHabits: str(dto.nightHabits),
      devicePrefs: str(dto.devicePrefs),
      scenes: dto.scenes ?? [],
      systems: dto.systems ?? {},
      budgetMin: dto.budgetMin ?? 0,
      budgetMax: dto.budgetMax ?? 0,
      budgetScope: str(dto.budgetScope),
    };
  }

  async update(tenantId: string, id: string, dto: UpdateOrderDto) {
    const owned = await this.assertOwned(tenantId, id);
    // customer 是必填主字段，partial 更新时不能被 toRow 覆盖成空串
    const { customer, ...rest } = dto;
    return this.prisma.orderRequest.update({
      where: { id: owned.id },
      data: {
        ...this.toRow(rest),
        ...(customer !== undefined ? { customer: customer.trim() } : {}),
      },
    });
  }

  /** 独立断言归属（update 不能复用 mustGet 的 include 结果做 where） */
  private async assertOwned(tenantId: string, id: string) {
    const order = await this.prisma.orderRequest.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!order) throw new NotFoundException('ORDER_NOT_FOUND');
    return order;
  }

  async changeStatus(tenantId: string, id: string, status: string, opts: { lostReason?: string; planId?: string }) {
    const order = await this.mustGet(tenantId, id);
    const allowed = TRANSITIONS[order.status] ?? [];
    if (!allowed.includes(status)) {
      throw new BadRequestException({ code: 'ILLEGAL_TRANSITION', message: `不允许从「${STATUS_LABELS[order.status]}」直接到「${STATUS_LABELS[status] ?? status}」` });
    }
    // planId 是客户端直接传的：不校验归属就能把**别的租户**的方案挂到自己的单子上，
    // 之后方案详情/交付包按 planId 读取，要么拿到越权数据，要么直接空指针。
    if (status === 'proposed' && opts.planId) {
      const plan = await this.prisma.planProject.findFirst({
        where: { id: opts.planId, tenantId },
        select: { id: true },
      });
      if (!plan) throw new NotFoundException('PLAN_NOT_FOUND');
      // 1.7.9：方案同时挂到这单对应的项目上（项目详情据此列出「这个项目出过哪些方案」）。
      // 只在方案还没有项目时补挂：已经属于某个项目的方案不因换一次接单而被搬走。
      const project = await this.prisma.project.findFirst({
        where: { tenantId, orderId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });
      if (project) {
        await this.prisma.planProject.updateMany({
          where: { id: opts.planId, tenantId, projectId: null },
          data: { projectId: project.id },
        });
      }
    }
    return this.prisma.orderRequest.update({
      where: { id },
      data: {
        status,
        ...(status === 'lost' ? { lostReason: opts.lostReason?.trim() ?? '' } : {}),
        ...(status === 'proposed' && opts.planId ? { planId: opts.planId } : {}),
      },
    });
  }

  /**
   * 八段交付旅程：接单 → 邀约 → 到店 → 方案 → 成交 → 工程 → 验收 → 售后。
   *
   * 与销售漏斗 status 的关系：
   * - 推进到「成交」段时，若销售漏斗还停在 quoted，顺带置为 won —— 避免同一单
   *   出现「交付已在工程段、销售还显示报价中」这种自相矛盾的看板。
   * - 后退只改旅程段，不回退销售漏斗：合同签了就是签了，退回方案段不代表解约。
   * - 失单（lost）不允许推进旅程，失单客户留在接单段继续跟进即可。
   *
   * 只允许相邻推进或回退一段，跨段跳会导致「没量房就直接验收」。
   * 留痕写在订单自身的 JSON 列里，不新建表（备份清单 36 张表保持不变）。
   */
  async advanceJourney(tenantId: string, userId: string, id: string, dto: JourneyDto) {
    const owned = await this.assertOwned(tenantId, id);
    // 单独再查一次拿旅程字段：assertOwned 只 select id，避免为了写一次多拉整行
    const order = await this.prisma.orderRequest.findFirst({
      where: { id: owned.id, tenantId },
      select: { journeyStage: true, journeyHistory: true, status: true },
    });
    if (!order) throw new NotFoundException('ORDER_NOT_FOUND');

    const from = (JOURNEY_STAGES as readonly string[]).includes(order.journeyStage)
      ? order.journeyStage as JourneyStage
      : 'intake';
    const fromIndex = JOURNEY_STAGES.indexOf(from);
    const toIndex = JOURNEY_STAGES.indexOf(dto.stage);
    if (Math.abs(toIndex - fromIndex) !== 1) {
      throw new BadRequestException({
        code: 'ILLEGAL_JOURNEY_STEP',
        message: `交付旅程只能前进或回退一段，不能从「${JOURNEY_LABELS[from]}」直接到「${JOURNEY_LABELS[dto.stage]}」`,
      });
    }
    if (order.status === 'lost') {
      throw new BadRequestException({ code: 'ORDER_LOST', message: '失单不能推进交付旅程' });
    }

    // 历史是 JSONB，读出来是 Prisma 的 JsonValue；只认数组、且只认对象元素，
    // 其余（脏数据 / 人为改库）按空数组处理，绝不把不可信结构回写。
    // 只追加服务端自己生成的一条，不接收前端传来的整段历史。
    const raw: unknown = order.journeyHistory;
    const history: Record<string, unknown>[] = Array.isArray(raw)
      ? raw.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x))
      : [];
    history.push({
      from,
      to: dto.stage,
      at: new Date().toISOString(),
      userId,
      ...(dto.note?.trim() ? { note: dto.note.trim() } : {}),
    });

    return this.prisma.orderRequest.update({
      where: { id: owned.id },
      data: {
        journeyStage: dto.stage,
        // 上面已逐项校验为普通对象/字符串，Prisma 的 InputJsonValue 比 JsonValue 窄，
        // 这里显式断言（而不是 any）：数据来源与形状都在上面几行固定住了。
        journeyHistory: history as Parameters<typeof this.prisma.orderRequest.update>[0]['data']['journeyHistory'],
        ...(dto.stage === 'deal' && order.status === 'quoted' ? { status: 'won' } : {}),
      },
      select: {
        id: true,
        status: true,
        journeyStage: true,
        journeyHistory: true,
      },
    });
  }

  async addNote(tenantId: string, userId: string, id: string, content: string) {
    await this.assertOwned(tenantId, id);
    return this.prisma.orderNote.create({ data: { orderId: id, userId, content: content.trim() } });
  }

  async remove(tenantId: string, id: string) {
    const owned = await this.assertOwned(tenantId, id);
    return this.prisma.orderRequest.delete({ where: { id: owned.id } });
  }

  /**
   * AI 接待解析：把销售口述/微信粘贴的客户原始描述，
   * 用 LLM 抽取为结构化字段 + 需求要点 + 推荐生态与产品品类（对接产品库）。
   *
   * 2026-10-13 扩展：除原有 9 个自由文本字段外，一并抽取表单里的结构化部分
   * （装修阶段 / 体验场景 / 系统范围三态 / 预算上下限），
   * 否则销售仍然只能靠 needs 一段自由文本兜底，下游方案与报价拿不到结构化输入。
   * 场景与系统 key 必须落在 SCENE_KEYS / SYSTEM_KEYS 白名单内，未提及就不填——
   * 猜出来的「系统需要」比没有更危险。
   */
  async intake(tenantId: string, userId: string, dto: IntakeDto, headerKey?: string) {
    // 幂等：接单接待要调 LLM 并扣额度，重试不该重复付费。
    // clientRequestId 优先（保持旧口径）；没有时取 X-Idempotency-Key 头，加前缀避免与其它业务键冲突。
    const clientRequestId = dto.clientRequestId?.trim() || undefined;
    const claimKey = clientRequestId ?? (headerKey?.trim() ? `order-intake:${headerKey.trim()}` : undefined);
    const claim = await this.idem.claim(tenantId, claimKey, 'order-intake');
    if (!claim.fresh) {
      return { ...((claim.previous as Record<string, unknown> | null) ?? {}), deduped: true };
    }
    try {
      return await this.doIntake(tenantId, userId, dto, claimKey);
    } catch (e) {
      await this.idem.release(tenantId, claimKey);
      throw e;
    }
  }

  /** 接单 AI 接待的实际执行体（幂等抢占在 intake 里） */
  private async doIntake(tenantId: string, userId: string, dto: IntakeDto, clientRequestId?: string) {
    const rawInput = dto.rawInput;
    const parsed = await this.llm.chatObject<Record<string, unknown>>({
      systemPrompt: `你是智能家居门店的销售接待助手。从客户咨询原始描述中抽取字段，只返回 JSON 对象。

基础字段：
"customer"客户称呼、"phone"电话、没有则空、"community"小区名、"area"面积㎡、"layout"户型、
"budget"预算档位描述、"ecosystem"生态偏好（主流生态/不限）、
"needs"需求要点（中文顿号分隔）、"categories"建议关注的产品品类
（从 gateway/switch/sensor/light/curtain/security/appliance/audio/hvac 中选，逗号分隔）。

房屋与阶段（未提及填空串）：
"renoStage"取 ${RENO_STAGES.join('/')} 之一、"moveInDate"预计入住时间、
"city"城市、"district"区县、"address"项目地址、"store"门店或服务商名称。

生活需求（未提及填空串）：
"residents"谁会经常住在这里、"priority1"/"priority2"/"priority3"优先需求、
"exclusions"明确不做的内容、"habits"控制习惯、"nightHabits"睡前与夜间习惯、
"devicePrefs"已有设备或品牌偏好。

结构化数组（未提及就给空数组）：
"scenes"客户想体验的场景，取 ${SCENE_KEYS.join('/')} 中的 key，仅在客户明确表达时才列。

结构化对象（未提及就给空对象）：
"systems"每项形如 {"lighting":{"need":"yes|no|maybe","area":"应用区域","detail":"具体配置"}}，
need 取 yes/no/maybe，只列客户明确提到的系统 key（${SYSTEM_KEYS.join('/')}）。

预算（数字，未提及给 0）：
"budgetMin"理想预算起点（元）、"budgetMax"客户预算上限（元）、"budgetScope"预算包含范围。

只输出客户真实说过的内容，绝不推测未提及的系统需求或场景。`,
      prompt: rawInput,
      rag: { tenantId, userId, scene: 'order-intake' },
    }).catch((e: unknown) => {
      // 上游没按 JSON 回时原先直接冒泡成 500，客户只看到「服务器内部错误」；
      // 这里翻译成能指动作的业务码（见 mapIntakeError）。
      this.logger.warn(`接单解析失败：${e instanceof Error ? e.message : String(e)}`);
      throw mapIntakeError(e);
    });

    // 白名单过滤：模型偶尔会吐字典外的 key / 数组 / 值，直接当枚举写库会 500
    const scenes = (Array.isArray(parsed.scenes) ? parsed.scenes : [])
      .filter((s): s is SceneKey => (SCENE_KEYS as readonly string[]).includes(String(s)));
    const systems: Partial<SystemsMap> = {};
    if (parsed.systems && typeof parsed.systems === 'object' && !Array.isArray(parsed.systems)) {
      for (const [key, val] of Object.entries(parsed.systems as Record<string, unknown>)) {
        if (!(SYSTEM_KEYS as readonly string[]).includes(key) || !val || typeof val !== 'object') continue;
        const e = val as Record<string, unknown>;
        const need = e.need;
        if (need !== 'yes' && need !== 'no' && need !== 'maybe') continue;
        systems[key as SystemKey] = { need, area: String(e.area ?? '').slice(0, 120), detail: String(e.detail ?? '').slice(0, 240) };
      }
    }
    const renoStage = (RENO_STAGES as readonly string[]).includes(String(parsed.renoStage))
      ? (parsed.renoStage as RenoStage)
      : 'undecided';
    const num = (v: unknown): number => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
    };
    const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

    // 产品匹配：按建议品类从产品库取候选（真实数据，非 LLM 幻觉）
    // 租户隔离：只取公共库（tenantId=null）+ 本租户的产品 ——
    // 不带这个条件会把**别的租户**的产品库也拉进来（客户能看见别家的产品与价格）
    const cats = text(parsed.categories, 300).split(',').map((c) => c.trim()).filter(Boolean);
    const products = cats.length
      ? await this.prisma.product.findMany({
          where: { category: { in: cats }, active: true, OR: [{ tenantId: null }, { tenantId }] },
          orderBy: { sortOrder: 'asc' },
          take: 12,
        })
      : [];

    // 与方案生成一致：解析成功才扣额（LLM 失败异常上抛，不白扣）
    await this.tokens.consume(tenantId, INTAKE_TOKENS, 'CONSUME', { kind: 'order-intake' }, userId);

    const result = {
      customer: text(parsed.customer, 64),
      phone: text(parsed.phone, 32),
      community: text(parsed.community, 64),
      area: text(parsed.area, 32),
      layout: text(parsed.layout, 32),
      budget: text(parsed.budget, 64),
      ecosystem: text(parsed.ecosystem, 64),
      needs: text(parsed.needs, 2000),
      renoStage,
      moveInDate: text(parsed.moveInDate, 64),
      city: text(parsed.city, 64),
      district: text(parsed.district, 64),
      address: text(parsed.address, 240),
      store: text(parsed.store, 120),
      residents: text(parsed.residents, 240),
      priority1: text(parsed.priority1, 120),
      priority2: text(parsed.priority2, 120),
      priority3: text(parsed.priority3, 120),
      exclusions: text(parsed.exclusions, 500),
      habits: text(parsed.habits, 500),
      nightHabits: text(parsed.nightHabits, 500),
      devicePrefs: text(parsed.devicePrefs, 500),
      scenes,
      systems,
      budgetMin: num(parsed.budgetMin),
      budgetMax: num(parsed.budgetMax),
      budgetScope: text(parsed.budgetScope, 240),
      categories: cats,
      products: products.map((p) => ({ id: p.id, name: p.name, category: p.category, priceMin: p.priceMin, priceMax: p.priceMax, perRoom: p.perRoom })),
    };
    // —— 采集端入站（1.7.24）：带 source 时自动建档并返回 orderId ——
    // 不带 source 保持原行为（只解析、不建档；前端拿到结果后再点「保存线索」调 POST /api/orders）。
    const source = dto.source?.trim() ?? '';
    const sourceRef = dto.sourceRef?.trim() ?? '';
    let orderId: string | undefined;
    let draftPlanAuto = false;
    if (source) {
      const created = await this.create(tenantId, userId, {
        customer: result.customer || '未命名客户',
        phone: result.phone,
        community: result.community,
        area: result.area,
        layout: result.layout,
        budget: result.budget,
        ecosystem: result.ecosystem,
        needs: result.needs,
        rawInput,
        renoStage: result.renoStage,
        moveInDate: result.moveInDate,
        city: result.city,
        district: result.district,
        address: result.address,
        store: result.store,
        residents: result.residents,
        priority1: result.priority1,
        priority2: result.priority2,
        priority3: result.priority3,
        exclusions: result.exclusions,
        habits: result.habits,
        nightHabits: result.nightHabits,
        devicePrefs: result.devicePrefs,
        scenes: result.scenes,
        systems: result.systems,
        budgetMin: result.budgetMin,
        budgetMax: result.budgetMax,
        budgetScope: result.budgetScope,
        source,
        sourceRef,
      } as CreateOrderDto);
      orderId = created.id;
      // 采集端订单 + AUTO_DRAFT_PLAN=1（默认关闭）：异步生成方案草稿；失败只记状态不阻塞建单
      if (source === 'digital-human' && process.env.AUTO_DRAFT_PLAN === '1') {
        draftPlanAuto = true;
        void this.draftPlan(tenantId, userId, created.id).catch((e: unknown) => {
          this.logger.warn(`自动生成方案草稿失败 order=${created.id}: ${e instanceof Error ? e.message : String(e)}`);
        });
      }
    }
    const out = {
      ...result,
      ...(orderId ? { orderId, draftPlanAuto, draftPlanStatus: draftPlanAuto ? 'generating' : 'none' } : {}),
    };
    // 幂等结果必须存**解析出来的那一份**。
    // 原来这里存的是 {}：弱网重试命中重复时，intake 返回的是空对象 + deduped，
    // 客户姓名、需求、场景全丢，销售只能重填一遍（而且那次重试已经扣过额度）。
    await this.idem.complete(tenantId, clientRequestId, 'order-intake', out);
    return out;
  }

  /**
   * 需求单 → 方案草稿（1.7.24）。
   *
   * 复用既有方案生成/报价汇总/产品库能力（PlansService.create）创建 `draft=true` 的方案：
   * 预填客户、需求要点、预算、房间/系统关注点等可确定信息；**不**创建报价单（未冻结）、
   * **不**发客户（草稿的分享链接一律 404），由人工在工作台打开完善后调用
   * POST /api/plans/:id/publish 手动发布。
   *
   * 幂等与并发：已挂 planId → 直接返回既有方案；生成中 → 返回 generating；
   * 失败状态下再次调用 = 人工重试。`draftPlanStatus` 的原子抢占保证并发请求不会各建一份。
   */
  async draftPlan(tenantId: string, userId: string, id: string) {
    const order = await this.mustGet(tenantId, id);
    if (order.planId) {
      const existing = await this.prisma.planProject.findFirst({
        where: { id: order.planId, tenantId },
        select: { id: true },
      });
      if (existing) {
        if (order.draftPlanStatus !== 'ready') {
          await this.prisma.orderRequest.update({
            where: { id },
            data: { draftPlanStatus: 'ready', draftPlanError: '' },
          });
        }
        return { orderId: id, planId: existing.id, status: 'ready', deduped: true };
      }
    }
    const claim = await this.prisma.orderRequest.updateMany({
      where: { id, tenantId, planId: null, draftPlanStatus: { in: ['none', 'failed'] } },
      data: { draftPlanStatus: 'generating', draftPlanError: '' },
    });
    if (claim.count === 0) {
      const cur = await this.prisma.orderRequest.findUnique({
        where: { id },
        select: { planId: true, draftPlanStatus: true, draftPlanError: true },
      });
      if (cur?.planId) return { orderId: id, planId: cur.planId, status: 'ready', deduped: true };
      return {
        orderId: id,
        status: cur?.draftPlanStatus ?? 'unknown',
        deduped: true,
        ...(cur?.draftPlanError ? { draftPlanError: cur.draftPlanError } : {}),
      };
    }
    try {
      const project = await this.prisma.project.findFirst({
        where: { tenantId, orderId: id },
        select: { id: true },
      });
      const input: PlanInput = {
        tenantId,
        userId,
        title: `${order.customer || '未命名客户'}的全屋智能方案`,
        customer: order.customer ?? '',
        area: order.area ?? '',
        budget: this.draftBudgetText(order),
        ecosystem: order.ecosystem ?? '',
        store: order.store ?? '',
        highlights: '',
        keySpaces: this.draftKeySpaces(order.systems),
        needs: (order.needs || order.rawInput || '').slice(0, 2000),
        priorityNeeds: [order.priority1, order.priority2, order.priority3].filter(Boolean).join('、'),
        excludedItems: order.exclusions ?? '',
        renovationStage: order.renoStage && order.renoStage !== 'undecided' ? order.renoStage : '',
        existingDevices: order.devicePrefs ?? '',
        serviceEvidence: '',
        serviceScope: '',
        serviceContact: order.phone ?? '',
        budgetItems: '',
        budgetSource: order.budgetScope ?? '',
        budgetSplit: {},
        style: 'A',
        edition: 'standard',
        floorplanTemplate: 'annotated',
        markerTemplate: 'numbered',
        pageCount: 9,
        extraFloorplanAssetIds: [],
        floorplanFloors: [],
        renderAssetIds: [],
        renderAssetMeta: [],
        layoutPoints: null,
        // 每个订单一个固定幂等键：并发/重试都只会有一份草稿
        clientRequestId: `order-draft-plan:${order.id}`,
        projectId: project?.id,
        draft: true,
      };
      const plan = await this.plans.create(input);
      await this.prisma.orderRequest.update({
        where: { id },
        data: { planId: plan.id, draftPlanStatus: 'ready', draftPlanError: '' },
      });
      return { orderId: id, planId: plan.id, status: 'ready', deduped: (plan as { deduped?: boolean }).deduped === true };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await this.prisma.orderRequest.update({
        where: { id },
        data: { draftPlanStatus: 'failed', draftPlanError: message.slice(0, 500) },
      });
      throw e;
    }
  }

  /** 草稿预填：预算文案（budget 为空时用上下限拼） */
  private draftBudgetText(order: { budget: string; budgetMin: number; budgetMax: number }): string {
    if (order.budget?.trim()) return order.budget.trim();
    if (order.budgetMin > 0 && order.budgetMax > 0) return `${order.budgetMin}-${order.budgetMax}元`;
    if (order.budgetMax > 0) return `${order.budgetMax}元以内`;
    if (order.budgetMin > 0) return `${order.budgetMin}元起`;
    return '';
  }

  /** 草稿预填：重点空间（从系统范围矩阵提取：有述求的系统取区域，没有区域取系统名） */
  private draftKeySpaces(systems: unknown): string {
    const labels: Record<string, string> = {
      lighting: '智能灯光', switch: '智能开关', curtain: '电动窗帘', wifi: '全屋 WiFi',
      automation: '感应自动化', security: '家庭安防', hvac: '空调与环境', voice: '语音控制', media: '影音娱乐',
    };
    if (!systems || typeof systems !== 'object' || Array.isArray(systems)) return '';
    const out: string[] = [];
    for (const [key, raw] of Object.entries(systems as Record<string, unknown>)) {
      const entry = raw && typeof raw === 'object' ? (raw as { need?: string; area?: string }) : null;
      if (!entry || (entry.need !== 'yes' && entry.need !== 'maybe')) continue;
      const area = typeof entry.area === 'string' ? entry.area.trim() : '';
      out.push(area || labels[key] || key);
    }
    return [...new Set(out)].slice(0, 8).join('、');
  }

  /** AI 跟进建议：基于当前状态 + 需求 + 最近跟进，给出下一步动作与话术要点 */
  async followupAdvice(tenantId: string, userId: string, id: string, clientRequestId?: string) {
    const claim = await this.idem.claim(tenantId, clientRequestId, 'order-followup');
    if (!claim.fresh) {
      return { advice: (claim.previous as { advice?: string } | null)?.advice ?? '这次跟进建议已在生成中，请稍候再试', deduped: true };
    }
    try {
      const out = await this.doFollowupAdvice(tenantId, userId, id, clientRequestId);
      return out;
    } catch (e) {
      await this.idem.release(tenantId, clientRequestId);
      throw e;
    }
  }

  private async doFollowupAdvice(tenantId: string, userId: string, id: string, clientRequestId?: string) {
    const order = await this.mustGet(tenantId, id);
    const recentNotes = order.notes.slice(-5).map((n) => n.content).join('；') || '（暂无跟进记录）';
    const { reply } = await this.llm.chat({
      model: DEFAULT_CHAT_MODEL,
      maxTokens: 400,
      systemPrompt: '你是智能家居门店的销售教练。根据线索状态与需求，给出下一步跟进建议：1 句核心动作 + 3 条要点（含话术方向）。控制在 120 字内，中文，不要 markdown。',
      prompt: `客户：${order.customer}（${order.community || '小区未知'} ${order.area || '面积未知'} ${order.layout || ''}）\n预算：${order.budget || '未知'}\n生态：${order.ecosystem || '未知'}\n需求：${order.needs || order.rawInput.slice(0, 200)}\n当前阶段：${STATUS_LABELS[order.status]}\n最近跟进：${recentNotes}`,
    });
    await this.tokens.consume(tenantId, FOLLOWUP_TOKENS, 'CONSUME', { kind: 'order-followup', orderId: id }, userId);
    // 建议落库：销售关掉页面再打开仍看得到，不必为了「记住一句话」再调一次模型、再扣一次额度。
    // 归属用 where id+tenantId 双条件，避免跨租户写入。
    const now = new Date();
    await this.prisma.orderRequest.updateMany({
      where: { id, tenantId },
      data: { coachAdvice: reply, coachAdviceAt: now },
    });
    const out = { advice: reply, adviceAt: now.toISOString() };
    await this.idem.complete(tenantId, clientRequestId, 'order-followup', out);
    return out;
  }
}
