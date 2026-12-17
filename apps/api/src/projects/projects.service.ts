import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module.js';
import {
  evaluateProjectGates,
  projectNextNodeOf,
  projectStageOf,
  type ProjectGateInput,
  type ProjectGateResult,
} from './project-gates.js';
import type { CustomerListQueryDto } from './projects.schemas.js';

/** 客户列表里每个客户最多带几个项目摘要（多了列表就变成项目清单） */
const PROJECT_SUMMARY_LIMIT = 5;

/** JSONB 列按数组读：脏数据一律当空数组，不让一份坏数据把整个接口打成 500 */
function jsonArray<T>(raw: unknown): T[] {
  return Array.isArray(raw) ? (raw as T[]) : [];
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
 * 客户 / 项目只读读模型（1.7.4 P0）。
 *
 * 三条口径与仓库其他模块保持一致：
 * - **租户隔离**：所有查询都带 `tenantId`；跨租户拿 id 一律 404（不返回 403，不泄漏资源是否存在）；
 * - **权限**：客户与项目读 `order:read`，报价聚合读 `quote:read`（守卫在 controller 上）；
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
            select: { id: true, name: true, nextAction: true, nextDate: true, updatedAt: true },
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

  /** 取项目（含 gate 需要的全部关联），跨租户/不存在一律 404 */
  private async mustGetProject(tenantId: string, id: string) {
    const p = await this.prisma.project.findFirst({
      where: { id, tenantId },
      include: {
        customer: {
          select: { id: true, name: true, phone: true, wechat: true, city: true, community: true, intentLevel: true, needs: true },
        },
        customerHouse: {
          select: { id: true, name: true, community: true, address: true, area: true, houseType: true, layout: true },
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

  /** 把项目关联数据整理成 gate 入参，并按租户单独查一次「是否已有客户确认的回执」 */
  private async gatesOf(
    tenantId: string,
    p: Awaited<ReturnType<ProjectsService['mustGetProject']>>,
  ): Promise<ProjectGateResult[]> {
    const confirmed = await this.prisma.quoteVersion.count({
      where: {
        tenantId,
        confirmationStatus: 'confirmed',
        quote: { projectId: p.id, tenantId },
      },
    });
    const input: ProjectGateInput = {
      customer: p.customer
        ? { name: p.customer.name, phone: p.customer.phone, wechat: p.customer.wechat, needs: p.customer.needs }
        : null,
      houseCount: (await this.prisma.customerHouse.count({ where: { tenantId, customerId: p.customerId } })),
      planPageCounts: p.plans.map((pl) => jsonArray(pl.pages).length),
      planPointCount: p.plans.reduce((a, pl) => a + jsonArray(pl.layoutPoints).length, 0),
      layoutPointCount: p.layouts.reduce((a, l) => a + jsonArray(l.points).length, 0),
      quoteStatuses: p.quotes.map((q) => q.status),
      quoteConfirmed: confirmed > 0,
      journeyStage: p.order?.journeyStage ?? null,
    };
    return evaluateProjectGates(input);
  }
}
