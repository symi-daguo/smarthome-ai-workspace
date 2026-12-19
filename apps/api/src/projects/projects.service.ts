import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module.js';
import {
  evaluateProjectGates,
  projectNextNodeOf,
  projectStageOf,
  type ProjectGateInput,
  type ProjectGateResult,
} from './project-gates.js';
import type {
  AcceptanceListQueryDto,
  AftersaleTicketListQueryDto,
  CoordinationPointListQueryDto,
  CreateAcceptanceDto,
  CreateAftersaleTicketDto,
  CreateCoordinationPointDto,
  CreateExecutionTaskDto,
  CreatePurchaseLineDto,
  CreateProjectDto,
  CustomerListQueryDto,
  ExecutionTaskListQueryDto,
  PurchaseLineListQueryDto,
  UpdateAcceptanceDto,
  UpdateAftersaleTicketDto,
  UpdateCoordinationPointDto,
  UpdateExecutionTaskDto,
  UpdatePurchaseLineDto,
} from './projects.schemas.js';

/** 客户列表里每个客户最多带几个项目摘要（多了列表就变成项目清单） */
const PROJECT_SUMMARY_LIMIT = 5;

/** JSONB 列按数组读：脏数据一律当空数组，不让一份坏数据把整个接口打成 500 */
function jsonArray<T>(raw: unknown): T[] {
  return Array.isArray(raw) ? (raw as T[]) : [];
}

/** 列表分页参数：与客户目录同口径，默认一页 20 条 */
function pageOf(q: { limit?: number; offset?: number }): { limit: number; offset: number } {
  return { limit: q.limit ?? 20, offset: q.offset ?? 0 };
}

/**
 * 报价聚合的一致性状态。
 *
 * 与报价单自身的 status 正交：status 说「这张单走到哪一步」，
 * consistency 说「项目上看到的数字和客户手里的那一版是不是同一份」。
 */
export type QuoteConsistency = 'empty' | 'void' | 'no_version' | 'draft_ahead' | 'synced';

const CONSISTENCY_REASON: Record<QuoteConsistency, string> = {
  empty: '项目下还没有报价单',
  void: '所有报价单都已作废，需要重新建单',
  no_version: '当前报价尚未定稿，没有可发给客户的冻结版本',
  draft_ahead: '当前报价有未定稿的改动（草稿比最近冻结版本新）',
  synced: '当前报价与其最近冻结版本一致',
};

/**
 * 客户 / 项目读模型（1.7.4 P0）与交付链记录（1.7.7）。
 *
 * 三条口径与仓库其他模块保持一致：
 * - **租户隔离**：所有查询都带 `tenantId`；跨租户拿 id 一律 404（不返回 403，不泄漏资源是否存在）；
 * - **权限**：客户、项目与交付链记录读 `order:read`、写 `order:write`（守卫在 controller 上）；
 *   报价聚合仍读 `quote:read`；
 * - **阶段不落库**：由 `project-gates.ts` 按当下数据算（详见该文件顶部说明）。
 */
@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  /** 客户目录：分页 + 关键字（姓名 / 手机 / 小区），带房屋与项目摘要 */
  async listCustomers(tenantId: string, q: CustomerListQueryDto) {
    const limit = q.limit ?? 20;
    const offset = q.offset ?? 0;
    const keyword = (q.q ?? '').trim();
    const where: Prisma.CustomerWhereInput = {
      tenantId,
      ...(keyword
        ? {
            OR: [
              { name: { contains: keyword, mode: 'insensitive' as const } },
              { phone: { contains: keyword } },
              { community: { contains: keyword, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
        include: {
          houses: {
            select: { id: true, name: true, community: true, area: true, houseType: true },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          },
          projects: {
            select: { id: true, name: true, customerHouseId: true, nextAction: true, nextDate: true, updatedAt: true },
            orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
            take: PROJECT_SUMMARY_LIMIT,
          },
          _count: { select: { houses: true, projects: true } },
        },
      }),
    ]);

    return {
      items: rows.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        wechat: c.wechat,
        city: c.city,
        community: c.community,
        area: c.area,
        houseType: c.houseType,
        intentLevel: c.intentLevel,
        source: c.source,
        houseCount: c._count.houses,
        projectCount: c._count.projects,
        // 房屋全量带出（一位客户通常 1–3 套）；项目只带最近 5 个 + 总数
        houses: c.houses,
        projects: c.projects,
        updatedAt: c.updatedAt,
      })),
      total,
      limit,
      offset,
      hasMore: offset + rows.length < total,
    };
  }

  /** 客户详情：档案 + 房屋 + 项目（含各自报价/方案数量） */
  async customerDetail(tenantId: string, id: string) {
    const c = await this.prisma.customer.findFirst({
      where: { id, tenantId },
      include: {
        houses: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            name: true,
            community: true,
            address: true,
            area: true,
            houseType: true,
            layout: true,
            floorplanAssetId: true,
            remark: true,
            revision: true,
            updatedAt: true,
          },
        },
        projects: {
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            name: true,
            customerHouseId: true,
            nextAction: true,
            nextDate: true,
            deliveryOwner: true,
            updatedAt: true,
            _count: { select: { quotes: true, plans: true } },
          },
        },
      },
    });
    if (!c) throw new NotFoundException('CUSTOMER_NOT_FOUND');

    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      wechat: c.wechat,
      city: c.city,
      community: c.community,
      address: c.address,
      area: c.area,
      houseType: c.houseType,
      source: c.source,
      sourceNote: c.sourceNote,
      intentLevel: c.intentLevel,
      renovationStage: c.renovationStage,
      needs: c.needs,
      remark: c.remark,
      // 三组结构化档案按 JSON 原样返回；空值是 {}（不是 null），调用方无需判空
      profileDetails: c.profileDetails ?? {},
      systemRequirements: c.systemRequirements ?? {},
      customerBudget: c.customerBudget ?? {},
      revision: c.revision,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      houses: c.houses,
      projects: c.projects.map((p) => ({
        id: p.id,
        name: p.name,
        customerHouseId: p.customerHouseId,
        nextAction: p.nextAction,
        nextDate: p.nextDate,
        deliveryOwner: p.deliveryOwner,
        quoteCount: p._count.quotes,
        planCount: p._count.plans,
        updatedAt: p.updatedAt,
      })),
    };
  }

  /**
   * 新建项目（1.7.9）：客户必填，房屋可选；同一客户 + 同一房屋下项目名重复返回 409。
   *
   * 重名判据用「客户 + 房屋 + 名称」而不是全局唯一：不同客户家同名项目很常见
   * （每家都叫「全屋智能」），跨客户不许重名等于把正常业务堵死。
   * 房屋为空时按 `customerHouseId IS NULL` 比较 —— 这一档靠应用层判重，
   * 数据库唯一约束对 NULL 不生效（Postgres 认为两个 NULL 互不相等），
   * 所以并发下仍可能各建一条；它们内容完全相同，重跑一次即可发现（见 CHANGELOG 1.7.9）。
   */
  async createProject(tenantId: string, userId: string, dto: CreateProjectDto) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: dto.customerId, tenantId },
      select: { id: true },
    });
    if (!customer) throw new NotFoundException('CUSTOMER_NOT_FOUND');
    if (dto.customerHouseId) {
      const house = await this.prisma.customerHouse.findFirst({
        where: { id: dto.customerHouseId, tenantId, customerId: dto.customerId },
        select: { id: true },
      });
      // 房屋不属于这位客户（或不属于本租户）与不存在给同一个 404
      if (!house) throw new NotFoundException('CUSTOMER_HOUSE_NOT_FOUND');
    }
    const duplicated = await this.prisma.project.findFirst({
      where: {
        tenantId,
        customerId: dto.customerId,
        customerHouseId: dto.customerHouseId ?? null,
        name: dto.name,
      },
      select: { id: true },
    });
    if (duplicated) throw new ConflictException('PROJECT_NAME_EXISTS');

    return this.prisma.project.create({
      data: {
        tenantId,
        customerId: dto.customerId,
        customerHouseId: dto.customerHouseId ?? null,
        name: dto.name,
        type: dto.type ?? '',
        remark: dto.remark ?? '',
        createdById: userId,
      },
    });
  }

  /**
   * 项目详情：客户 / 房屋 / 阶段 / 下一步。
   *
   * 阶段与「下一步」不是库里存的标记，而是把同一批数据交给 gate 纯函数算出来的 ——
   * 详情页与 completion-status 因此永远不会给出两套说法。
   */
  async projectDetail(tenantId: string, id: string) {
    const p = await this.mustGetProject(tenantId, id);
    const gates = await this.gatesOf(tenantId, p);
    const next = projectNextNodeOf(gates);

    return {
      id: p.id,
      name: p.name,
      // 项目类型（1.7.9，自由文本：住宅 / 别墅 / 商业…）
      type: p.type,
      stage: projectStageOf(gates),
      stageLabel: next ? next.label : '已完成全部节点',
      nextStep: next ? { key: next.key, label: next.label, reason: next.reason } : null,
      nextAction: p.nextAction,
      nextDate: p.nextDate,
      deliveryOwner: p.deliveryOwner,
      remark: p.remark,
      revision: p.revision,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      /**
       * 项目位置（1.7.16）：挂了房屋时就是那套房屋的坐标，否则是项目级坐标。
       * 只回一处真值，不把「房屋有坐标、项目也有坐标」的冲突暴露给界面。
       */
      location: projectLocationOf(p),
      customer: p.customer,
      house: p.customerHouse,
      // 接单只是来源之一：null 表示这个项目不是从接单转来的
      order: p.order,
      counts: {
        plans: p.plans.length,
        quotes: p.quotes.length,
        layouts: p.layouts.length,
      },
      plans: p.plans.map((pl) => ({
        id: pl.id,
        title: pl.title,
        versionNo: pl.versionNo,
        pageCount: jsonArray(pl.pages).length,
        pointCount: jsonArray(pl.layoutPoints).length,
        updatedAt: pl.updatedAt,
      })),
      quotes: p.quotes.map((q) => ({
        id: q.id,
        quoteNo: q.quoteNo,
        status: q.status,
        revision: q.revision,
        grandTotalCents: q.grandTotalCents,
        updatedAt: q.updatedAt,
      })),
      layouts: p.layouts.map((l) => ({
        id: l.id,
        title: l.title,
        pointCount: jsonArray(l.points).length,
        updatedAt: l.updatedAt,
      })),
    };
  }

  /**
   * 11 个节点的准入结果（含 valid / reason）。
   *
   * `stage` 取「第一个不通过的节点下标」，`completed` 是通过数 —— 两者都可能小于 11：
   * 交付链后半段本版本没有数据源，如实返回 false（详见 project-gates.ts）。
   */
  async completionStatus(tenantId: string, id: string) {
    const p = await this.mustGetProject(tenantId, id);
    const gates = await this.gatesOf(tenantId, p);
    const next = projectNextNodeOf(gates);
    return {
      projectId: p.id,
      stage: projectStageOf(gates),
      completed: gates.filter((g) => g.valid).length,
      total: gates.length,
      next: next ? { key: next.key, label: next.label, reason: next.reason } : null,
      nodes: gates,
    };
  }

  /**
   * 项目级报价聚合读模型：`current / latest / consistency`。
   *
   * - `current`  = 最近更新的未作废报价单（项目「现在在谈的那一份」）
   * - `latest`   = 项目下最新冻结的版本（客户手里能打开的那一份）
   * - `consistency` 用来说明两者是否同一份内容：报价单有未定稿改动就是 draft_ahead
   *
   * 不复用 `GET /quotes?...` 的列表结构：那边是「按单查」，这边要回答的是
   * 「这个项目的报价是否一致、能不能发给客户」，判断需要跨单聚合。
   */
  async projectQuotes(tenantId: string, id: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, tenantId },
      select: { id: true, name: true },
    });
    if (!project) throw new NotFoundException('PROJECT_NOT_FOUND');

    const quotes = await this.prisma.quote.findMany({
      where: { tenantId, projectId: id },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        quoteNo: true,
        title: true,
        status: true,
        revision: true,
        priceMode: true,
        currency: true,
        grandTotalCents: true,
        deviceCount: true,
        createdAt: true,
        updatedAt: true,
        issuedAt: true,
        acceptedAt: true,
        voidAt: true,
        versions: {
          orderBy: { revision: 'desc' },
          select: {
            id: true,
            revision: true,
            grandTotalCents: true,
            createdAt: true,
            firstViewedAt: true,
            confirmationStatus: true,
            confirmedAt: true,
          },
        },
      },
    });

    const current = quotes.find((q) => q.status !== 'void') ?? null;
    const currentFrozen = current?.versions[0] ?? null;

    // 项目级最新冻结版本：跨单按 createdAt 取最新（不是 revision —— 版本号只在单内可比）
    let latest: (typeof quotes)[number]['versions'][number] & { quoteId: string; quoteNo: string } | null = null;
    let versionCount = 0;
    for (const q of quotes) {
      versionCount += q.versions.length;
      for (const v of q.versions) {
        if (!latest || v.createdAt.getTime() > latest.createdAt.getTime()) {
          latest = { ...v, quoteId: q.id, quoteNo: q.quoteNo };
        }
      }
    }

    let consistency: QuoteConsistency;
    if (quotes.length === 0) consistency = 'empty';
    else if (!current) consistency = 'void';
    else if (!currentFrozen) consistency = 'no_version';
    else if (currentFrozen.revision < current.revision) consistency = 'draft_ahead';
    else consistency = 'synced';

    const sumOf = (status: string): number =>
      quotes.filter((q) => q.status === status).reduce((a, q) => a + q.grandTotalCents, 0);

    return {
      projectId: project.id,
      projectName: project.name,
      current: current
        ? {
            quoteId: current.id,
            quoteNo: current.quoteNo,
            title: current.title,
            status: current.status,
            revision: current.revision,
            priceMode: current.priceMode,
            currency: current.currency,
            grandTotalCents: current.grandTotalCents,
            deviceCount: current.deviceCount,
            updatedAt: current.updatedAt,
            frozenRevision: currentFrozen ? currentFrozen.revision : null,
            frozenGrandTotalCents: currentFrozen ? currentFrozen.grandTotalCents : null,
          }
        : null,
      latest,
      consistency,
      consistencyReason: CONSISTENCY_REASON[consistency],
      totals: {
        quoteCount: quotes.length,
        versionCount,
        issuedCents: sumOf('issued'),
        acceptedCents: sumOf('accepted'),
        voidCount: quotes.filter((q) => q.status === 'void').length,
      },
      quotes: quotes.map((q) => ({
        id: q.id,
        quoteNo: q.quoteNo,
        title: q.title,
        status: q.status,
        revision: q.revision,
        priceMode: q.priceMode,
        grandTotalCents: q.grandTotalCents,
        deviceCount: q.deviceCount,
        createdAt: q.createdAt,
        updatedAt: q.updatedAt,
        issuedAt: q.issuedAt,
        acceptedAt: q.acceptedAt,
        voidAt: q.voidAt,
        // 版本只给摘要：聚合读模型不承担「重放某一版内容」的职责（那是 /quotes/:id）
        versions: q.versions.map((v) => ({
          id: v.id,
          revision: v.revision,
          grandTotalCents: v.grandTotalCents,
          createdAt: v.createdAt,
          firstViewedAt: v.firstViewedAt,
          confirmationStatus: v.confirmationStatus,
          confirmedAt: v.confirmedAt,
        })),
      })),
    };
  }

  // ---------- 交付链（1.7.7）：水电点位 / 采购行 / 执行任务 / 验收记录 / 售后工单 ----------
  //
  // 五组接口的共同口径：
  //   * 先按 (tenantId, projectId) 确认项目存在 —— 跨租户与不存在都返回 404，不泄漏资源是否存在；
  //   * 列表分页用 limit + offset，返回 { items, total, limit, offset, hasMore }，与客户目录一致；
  //   * 只提供创建与更新，不提供删除：状态关闭即可，避免误删不可逆的交付记录。

  /** 水电点位列表（可按状态筛选） */
  async listCoordinationPoints(tenantId: string, projectId: string, q: CoordinationPointListQueryDto) {
    await this.mustGetProjectRef(tenantId, projectId);
    const { limit, offset } = pageOf(q);
    const where: Prisma.ProjectCoordinationPointWhereInput = {
      tenantId,
      projectId,
      ...(q.status ? { status: q.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.projectCoordinationPoint.count({ where }),
      this.prisma.projectCoordinationPoint.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: offset,
        take: limit,
      }),
    ]);
    return { items: rows, total, limit, offset, hasMore: offset + rows.length < total };
  }

  /** 新建水电点位；照片只存 MediaAsset.id 引用 */
  async createCoordinationPoint(tenantId: string, projectId: string, dto: CreateCoordinationPointDto) {
    await this.mustGetProjectRef(tenantId, projectId);
    return this.prisma.projectCoordinationPoint.create({
      data: {
        tenantId,
        projectId,
        name: dto.name,
        area: dto.area ?? '',
        status: dto.status ?? 'pending',
        photoAssetId: dto.photoAssetId ? dto.photoAssetId : null,
        note: dto.note ?? '',
      },
    });
  }

  /** 更新水电点位（状态从待确认改为已确认也走这里） */
  async updateCoordinationPoint(
    tenantId: string,
    projectId: string,
    pointId: string,
    dto: UpdateCoordinationPointDto,
  ) {
    await this.mustGetProjectRef(tenantId, projectId);
    const existing = await this.prisma.projectCoordinationPoint.findFirst({
      where: { id: pointId, tenantId, projectId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('COORDINATION_POINT_NOT_FOUND');
    return this.prisma.projectCoordinationPoint.update({
      where: { id: pointId },
      data: {
        name: dto.name,
        area: dto.area,
        status: dto.status,
        photoAssetId: dto.photoAssetId === undefined ? undefined : dto.photoAssetId || null,
        note: dto.note,
      },
    });
  }

  /** 采购行列表（可按状态筛选） */
  async listPurchaseLines(tenantId: string, projectId: string, q: PurchaseLineListQueryDto) {
    await this.mustGetProjectRef(tenantId, projectId);
    const { limit, offset } = pageOf(q);
    const where: Prisma.ProjectPurchaseLineWhereInput = {
      tenantId,
      projectId,
      ...(q.status ? { status: q.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.projectPurchaseLine.count({ where }),
      this.prisma.projectPurchaseLine.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: offset,
        take: limit,
      }),
    ]);
    return { items: rows, total, limit, offset, hasMore: offset + rows.length < total };
  }

  /** 新建采购行；金额一律整数分 */
  async createPurchaseLine(tenantId: string, projectId: string, dto: CreatePurchaseLineDto) {
    await this.mustGetProjectRef(tenantId, projectId);
    return this.prisma.projectPurchaseLine.create({
      data: {
        tenantId,
        projectId,
        name: dto.name,
        quantity: dto.quantity ?? 1,
        unitPriceCents: dto.unitPriceCents ?? 0,
        supplier: dto.supplier ?? '',
        status: dto.status ?? 'pending',
      },
    });
  }

  /** 更新采购行（下单 / 到货 / 取消都走这里） */
  async updatePurchaseLine(
    tenantId: string,
    projectId: string,
    lineId: string,
    dto: UpdatePurchaseLineDto,
  ) {
    await this.mustGetProjectRef(tenantId, projectId);
    const existing = await this.prisma.projectPurchaseLine.findFirst({
      where: { id: lineId, tenantId, projectId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('PURCHASE_LINE_NOT_FOUND');
    return this.prisma.projectPurchaseLine.update({
      where: { id: lineId },
      data: {
        name: dto.name,
        quantity: dto.quantity,
        unitPriceCents: dto.unitPriceCents,
        supplier: dto.supplier,
        status: dto.status,
      },
    });
  }

  /** 执行任务列表（可按类型 / 状态筛选） */
  async listExecutionTasks(tenantId: string, projectId: string, q: ExecutionTaskListQueryDto) {
    await this.mustGetProjectRef(tenantId, projectId);
    const { limit, offset } = pageOf(q);
    const where: Prisma.ProjectExecutionTaskWhereInput = {
      tenantId,
      projectId,
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.projectExecutionTask.count({ where }),
      this.prisma.projectExecutionTask.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: offset,
        take: limit,
      }),
    ]);
    return { items: rows, total, limit, offset, hasMore: offset + rows.length < total };
  }

  /** 新建安装 / 调试任务；状态直接置完成且没给完成时间时，自动记当下为完成时间 */
  async createExecutionTask(tenantId: string, projectId: string, dto: CreateExecutionTaskDto) {
    await this.mustGetProjectRef(tenantId, projectId);
    const status = dto.status ?? 'pending';
    return this.prisma.projectExecutionTask.create({
      data: {
        tenantId,
        projectId,
        title: dto.title,
        kind: dto.kind,
        owner: dto.owner ?? '',
        plannedAt: dto.plannedAt ?? null,
        completedAt: dto.completedAt ?? (status === 'done' ? new Date() : null),
        status,
      },
    });
  }

  /** 更新执行任务；标记完成时补完成时间，回退到其它状态时保留原完成时间 */
  async updateExecutionTask(
    tenantId: string,
    projectId: string,
    taskId: string,
    dto: UpdateExecutionTaskDto,
  ) {
    await this.mustGetProjectRef(tenantId, projectId);
    const existing = await this.prisma.projectExecutionTask.findFirst({
      where: { id: taskId, tenantId, projectId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('EXECUTION_TASK_NOT_FOUND');
    return this.prisma.projectExecutionTask.update({
      where: { id: taskId },
      data: {
        title: dto.title,
        kind: dto.kind,
        owner: dto.owner,
        plannedAt: dto.plannedAt,
        completedAt: dto.completedAt ?? (dto.status === 'done' ? new Date() : undefined),
        status: dto.status,
      },
    });
  }

  /** 验收记录列表（可按结论筛选） */
  async listAcceptances(tenantId: string, projectId: string, q: AcceptanceListQueryDto) {
    await this.mustGetProjectRef(tenantId, projectId);
    const { limit, offset } = pageOf(q);
    const where: Prisma.ProjectAcceptanceWhereInput = {
      tenantId,
      projectId,
      ...(q.result ? { result: q.result } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.projectAcceptance.count({ where }),
      this.prisma.projectAcceptance.findMany({
        where,
        orderBy: [{ acceptedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
      }),
    ]);
    return { items: rows, total, limit, offset, hasMore: offset + rows.length < total };
  }

  /** 新建验收记录；验收时间缺省为当下 */
  async createAcceptance(tenantId: string, projectId: string, dto: CreateAcceptanceDto) {
    await this.mustGetProjectRef(tenantId, projectId);
    return this.prisma.projectAcceptance.create({
      data: {
        tenantId,
        projectId,
        inspector: dto.inspector,
        acceptedAt: dto.acceptedAt ?? new Date(),
        result: dto.result,
        issues: dto.issues ?? '',
        basisHash: dto.basisHash ?? '',
      },
    });
  }

  /** 更新验收记录（补问题项 / 改结论都走这里，历史记录不删除） */
  async updateAcceptance(
    tenantId: string,
    projectId: string,
    acceptanceId: string,
    dto: UpdateAcceptanceDto,
  ) {
    await this.mustGetProjectRef(tenantId, projectId);
    const existing = await this.prisma.projectAcceptance.findFirst({
      where: { id: acceptanceId, tenantId, projectId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('ACCEPTANCE_NOT_FOUND');
    return this.prisma.projectAcceptance.update({
      where: { id: acceptanceId },
      data: {
        inspector: dto.inspector,
        acceptedAt: dto.acceptedAt,
        result: dto.result,
        issues: dto.issues,
        basisHash: dto.basisHash,
      },
    });
  }

  /** 售后工单列表（可按状态筛选） */
  async listAftersaleTickets(tenantId: string, projectId: string, q: AftersaleTicketListQueryDto) {
    await this.mustGetProjectRef(tenantId, projectId);
    const { limit, offset } = pageOf(q);
    const where: Prisma.ProjectAftersaleTicketWhereInput = {
      tenantId,
      projectId,
      ...(q.status ? { status: q.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.projectAftersaleTicket.count({ where }),
      this.prisma.projectAftersaleTicket.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
      }),
    ]);
    return { items: rows, total, limit, offset, hasMore: offset + rows.length < total };
  }

  /** 新建售后工单；处理记录是可追加的 JSON 数组 */
  async createAftersaleTicket(tenantId: string, projectId: string, dto: CreateAftersaleTicketDto) {
    await this.mustGetProjectRef(tenantId, projectId);
    return this.prisma.projectAftersaleTicket.create({
      data: {
        tenantId,
        projectId,
        type: dto.type,
        priority: dto.priority ?? 'normal',
        status: dto.status ?? 'open',
        records: (dto.records ?? []) as Prisma.InputJsonValue,
      },
    });
  }

  /** 更新售后工单：状态关闭与追加处理记录都走这里（不做物理删除） */
  async updateAftersaleTicket(
    tenantId: string,
    projectId: string,
    ticketId: string,
    dto: UpdateAftersaleTicketDto,
  ) {
    await this.mustGetProjectRef(tenantId, projectId);
    const existing = await this.prisma.projectAftersaleTicket.findFirst({
      where: { id: ticketId, tenantId, projectId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('AFTERSALE_TICKET_NOT_FOUND');
    return this.prisma.projectAftersaleTicket.update({
      where: { id: ticketId },
      data: {
        type: dto.type,
        priority: dto.priority,
        status: dto.status,
        records: dto.records === undefined ? undefined : (dto.records as Prisma.InputJsonValue),
      },
    });
  }

  /** 只确认项目归属（列表/写接口不需要把整棵关联树读出来），跨租户/不存在一律 404 */
  private async mustGetProjectRef(tenantId: string, id: string): Promise<{ id: string }> {
    const p = await this.prisma.project.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!p) throw new NotFoundException('PROJECT_NOT_FOUND');
    return p;
  }

  /** 取项目（含 gate 需要的全部关联），跨租户/不存在一律 404 */
  private async mustGetProject(tenantId: string, id: string) {

    const p = await this.prisma.project.findFirst({
      where: { id, tenantId },
      include: {
        customer: {
          select: { id: true, name: true, phone: true, wechat: true, city: true, community: true, intentLevel: true, needs: true },
        },
        customerHouse: {
          select: {
            id: true, name: true, community: true, address: true, area: true, houseType: true, layout: true,
            longitude: true, latitude: true, locationSource: true, locationUpdatedAt: true,
          },
        },
        order: { select: { id: true, customer: true, status: true, journeyStage: true } },
        plans: {
          select: { id: true, title: true, versionNo: true, pages: true, layoutPoints: true, updatedAt: true },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        },
        quotes: {
          select: { id: true, quoteNo: true, status: true, revision: true, grandTotalCents: true, updatedAt: true },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        },
        layouts: {
          select: { id: true, title: true, points: true, updatedAt: true },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        },
      },
    });
    if (!p) throw new NotFoundException('PROJECT_NOT_FOUND');
    return p;
  }

  /** 把项目关联数据整理成 gate 入参，并按租户单独查交付链记录（1.7.7） */
  private async gatesOf(
    tenantId: string,
    p: Awaited<ReturnType<ProjectsService['mustGetProject']>>,
  ): Promise<ProjectGateResult[]> {
    const [houseCount, pointTotal, pointConfirmed, purchaseTotal, purchaseClosed, tasks, acceptanceTotal, latestAcceptance, openTickets] =
      await Promise.all([
        this.prisma.customerHouse.count({ where: { tenantId, customerId: p.customerId } }),
        this.prisma.projectCoordinationPoint.count({ where: { tenantId, projectId: p.id } }),
        this.prisma.projectCoordinationPoint.count({
          where: { tenantId, projectId: p.id, status: 'confirmed' },
        }),
        this.prisma.projectPurchaseLine.count({ where: { tenantId, projectId: p.id } }),
        this.prisma.projectPurchaseLine.count({
          where: { tenantId, projectId: p.id, status: { in: ['received', 'canceled'] } },
        }),
        this.prisma.projectExecutionTask.findMany({
          where: { tenantId, projectId: p.id },
          select: { kind: true, status: true },
        }),
        this.prisma.projectAcceptance.count({ where: { tenantId, projectId: p.id } }),
        this.prisma.projectAcceptance.findFirst({
          where: { tenantId, projectId: p.id },
          orderBy: [{ acceptedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          select: { result: true },
        }),
        this.prisma.projectAftersaleTicket.count({
          where: { tenantId, projectId: p.id, status: { in: ['open', 'processing'] } },
        }),
      ]);

    const taskStat = (kind: 'install' | 'commission'): { total: number; done: number } => {
      const ofKind = tasks.filter((t) => t.kind === kind);
      return { total: ofKind.length, done: ofKind.filter((t) => t.status === 'done').length };
    };

    const input: ProjectGateInput = {
      customer: p.customer
        ? { name: p.customer.name, phone: p.customer.phone, wechat: p.customer.wechat, needs: p.customer.needs }
        : null,
      houseCount,
      planPageCounts: p.plans.map((pl) => jsonArray(pl.pages).length),
      planPointCount: p.plans.reduce((a, pl) => a + jsonArray(pl.layoutPoints).length, 0),
      layoutPointCount: p.layouts.reduce((a, l) => a + jsonArray(l.points).length, 0),
      quoteStatuses: p.quotes.map((q) => q.status),
      journeyStage: p.order?.journeyStage ?? null,
      coordination: { total: pointTotal, confirmed: pointConfirmed },
      purchase: { total: purchaseTotal, closed: purchaseClosed },
      install: taskStat('install'),
      commission: taskStat('commission'),
      acceptance: { total: acceptanceTotal, latestResult: latestAcceptance?.result ?? null },
      aftersale: { open: openTickets },
    };
    return evaluateProjectGates(input);
  }
}

/**
 * 项目位置（1.7.16）：一份真值。
 *
 * 挂了房屋的项目以房屋坐标为准（点位按房屋落），只有没有房屋的项目才看项目级坐标。
 * 两处都写过的历史数据也不做「二选一猜测」——优先房屋，因为房屋是交付点位，
 * 项目级坐标只服务无房屋项目。
 */
function projectLocationOf(p: {
  longitude: number | null;
  latitude: number | null;
  locationSource: string | null;
  locationUpdatedAt: Date | null;
  customerHouse: {
    longitude: number | null;
    latitude: number | null;
    locationSource: string | null;
    locationUpdatedAt: Date | null;
  } | null;
}): { longitude: number; latitude: number; source: string; updatedAt: Date | null } | null {
  const source = p.customerHouse
    ? {
        longitude: p.customerHouse.longitude,
        latitude: p.customerHouse.latitude,
        locationSource: p.customerHouse.locationSource,
        locationUpdatedAt: p.customerHouse.locationUpdatedAt,
      }
    : p;
  if (source.longitude === null || source.latitude === null) return null;
  return {
    longitude: source.longitude,
    latitude: source.latitude,
    source: source.locationSource ?? 'unknown',
    updatedAt: source.locationUpdatedAt,
  };
}
