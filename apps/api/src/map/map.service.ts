import { Injectable, NotFoundException } from '@nestjs/common';
import { JOURNEY_LABELS, type JourneyStage } from '../orders/orders.schemas.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { toWgs84 } from './coordinates.js';
import {
  mapImportRowSchema,
  type MapCustomersQueryDto,
  type SetLocationDto,
} from './map.schemas.js';

/** 地图列表里一行（对外字段与需求逐项对齐） */
interface MapCustomerRow {
  customerId: string;
  customerName: string;
  phone: string;
  houseId: string;
  community: string;
  address: string;
  longitude: number | null;
  latitude: number | null;
  projectId: string | null;
  projectName: string | null;
  stageCode: string | null;
  stageName: string | null;
  nextAction: string | null;
  /** 仅用于 ownerId 筛选，不对外返回 */
  deliveryOwner: string;
}

/**
 * 客户地图（1.7.13）。
 *
 * 三条口径：
 * - **只存 WGS84**：入口按 `coordinateSystem` 换算，库里只有一套坐标；
 *   读接口不再做任何坐标系转换，调用方拿到什么就画什么。
 * - **租户隔离**：所有写与读都带 `tenantId`；跨租户拿 id 与不存在同结果（404）。
 * - **权限复用**：客户域现有 action 是 `order:read` / `order:write`（见 projects.controller.ts
 *   与 customers.controller.ts 的说明），本批不新增权限点。
 *
 * 阶段字段用**交付旅程**（`OrderRequest.journeyStage`）而不是逐项目跑 11 节点准入：
 * 地图要的是一眼能筛的粗粒度阶段，而 gate 计算每个项目要 9 条聚合查询，
 * 把它放进地图列表等于把「看坐标」变成 N×9 次查询。11 节点准入仍走
 * `GET /api/projects/{id}/completion-status`，两者口径各自独立、互不替代。
 */
@Injectable()
export class MapService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 写入一套房屋的坐标。
   *
   * 房屋必须同时属于该客户与当前租户；跨租户与不存在都返回 404，
   * 不泄漏「别家有没有这套房」。
   */
  async setLocation(tenantId: string, customerId: string, houseId: string, dto: SetLocationDto) {
    await this.mustOwnHouse(tenantId, customerId, houseId);
    const point = toWgs84(dto.longitude, dto.latitude, dto.coordinateSystem);
    const locationUpdatedAt = new Date();
    const saved = await this.prisma.customerHouse.update({
      where: { id: houseId },
      data: {
        longitude: point.longitude,
        latitude: point.latitude,
        locationSource: 'manual',
        locationUpdatedAt,
      },
      select: {
        id: true,
        customerId: true,
        longitude: true,
        latitude: true,
        locationSource: true,
        locationUpdatedAt: true,
      },
    });
    return {
      customerId: saved.customerId,
      houseId: saved.id,
      longitude: saved.longitude,
      latitude: saved.latitude,
      locationSource: saved.locationSource,
      locationUpdatedAt: saved.locationUpdatedAt,
    };
  }

  /** 清空坐标：四个位置字段一起置空，不留「有来源没坐标」这种半截状态 */
  async clearLocation(tenantId: string, customerId: string, houseId: string) {
    await this.mustOwnHouse(tenantId, customerId, houseId);
    await this.prisma.customerHouse.update({
      where: { id: houseId },
      data: {
        longitude: null,
        latitude: null,
        locationSource: null,
        locationUpdatedAt: null,
      },
    });
    return { customerId, houseId, cleared: true };
  }

  /**
   * 地图列表：只返回有坐标的房屋，同时给出 unlocated 计数。
   *
   * `unlocated` 与 `items` 用同一批筛选条件计算（ownerId / stage 都生效），
   * 否则会出现「筛了某个负责人，未标注数却是全店」的对不上。
   */
  async listCustomers(tenantId: string, q: MapCustomersQueryDto) {
    const houses = await this.prisma.customerHouse.findMany({
      where: { tenantId },
      select: {
        id: true,
        customerId: true,
        community: true,
        address: true,
        longitude: true,
        latitude: true,
        customer: { select: { id: true, name: true, phone: true } },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });

    // 一次取回这些客户的全部项目，再在内存里挑「房屋专属的最新项目」，
    // 避免每套房屋单独查一次（地图页最常见的规模是几十到几百套）。
    const customerIds = [...new Set(houses.map((h) => h.customerId))];
    const projects = customerIds.length
      ? await this.prisma.project.findMany({
          where: { tenantId, customerId: { in: customerIds } },
          select: {
            id: true,
            name: true,
            customerId: true,
            customerHouseId: true,
            nextAction: true,
            deliveryOwner: true,
            updatedAt: true,
            order: { select: { journeyStage: true } },
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        })
      : [];

    const byHouse = new Map<string, (typeof projects)[number]>();
    const byCustomer = new Map<string, (typeof projects)[number]>();
    for (const p of projects) {
      if (!byCustomer.has(p.customerId)) byCustomer.set(p.customerId, p);
      if (p.customerHouseId && !byHouse.has(p.customerHouseId)) byHouse.set(p.customerHouseId, p);
    }

    const rows: MapCustomerRow[] = houses.map((h) => {
      const project = byHouse.get(h.id) ?? byCustomer.get(h.customerId) ?? null;
      const stage = project?.order?.journeyStage ?? '';
      return {
        customerId: h.customerId,
        customerName: h.customer.name,
        phone: h.customer.phone,
        houseId: h.id,
        community: h.community,
        address: h.address,
        longitude: h.longitude,
        latitude: h.latitude,
        projectId: project?.id ?? null,
        projectName: project?.name ?? null,
        stageCode: stage || null,
        stageName: stage ? (JOURNEY_LABELS[stage as JourneyStage] ?? stage) : null,
        nextAction: project?.nextAction || null,
        deliveryOwner: project?.deliveryOwner ?? '',
      };
    });

    const filtered = rows.filter(
      (r) =>
        (!q.ownerId || r.deliveryOwner === q.ownerId) &&
        (!q.stage || r.stageCode === q.stage),
    );
    const located = filtered.filter((r) => r.longitude !== null && r.latitude !== null);

    return {
      items: located.map((r) => ({
        customerId: r.customerId,
        customerName: r.customerName,
        phone: r.phone,
        houseId: r.houseId,
        community: r.community,
        address: r.address,
        longitude: r.longitude,
        latitude: r.latitude,
        projectId: r.projectId,
        projectName: r.projectName,
        stageCode: r.stageCode,
        stageName: r.stageName,
        nextAction: r.nextAction,
      })),
      located: located.length,
      unlocated: filtered.length - located.length,
      total: filtered.length,
    };
  }

  /**
   * 批量导入坐标。
   *
   * 逐行校验、逐行落库：某一行 houseId 写错或经纬度越界只记进 failed，
   * 不影响其余行。整批事务回滚反而会让「499 行对、1 行错」全部白做。
   */
  async importLocations(tenantId: string, rows: unknown[]) {
    const success: { houseId: string; longitude: number; latitude: number; locationUpdatedAt: Date }[] = [];
    const failed: { houseId: string | null; message: string }[] = [];

    for (const raw of rows) {
      const parsed = mapImportRowSchema.safeParse(raw);
      if (!parsed.success) {
        const rawId =
          raw && typeof raw === 'object' && 'houseId' in raw && typeof (raw as { houseId?: unknown }).houseId === 'string'
            ? (raw as { houseId: string }).houseId
            : null;
        failed.push({
          houseId: rawId,
          message: parsed.error.issues
            .map((i) => `${i.path.join('.') || 'row'}: ${i.message}`)
            .join('；'),
        });
        continue;
      }
      const row = parsed.data;
      const house = await this.prisma.customerHouse.findFirst({
        where: { id: row.houseId, tenantId },
        select: { id: true },
      });
      if (!house) {
        failed.push({ houseId: row.houseId, message: 'CUSTOMER_HOUSE_NOT_FOUND' });
        continue;
      }
      const point = toWgs84(row.longitude, row.latitude, row.coordinateSystem);
      const locationUpdatedAt = new Date();
      await this.prisma.customerHouse.update({
        where: { id: row.houseId },
        data: {
          longitude: point.longitude,
          latitude: point.latitude,
          locationSource: 'import',
          locationUpdatedAt,
        },
      });
      success.push({
        houseId: row.houseId,
        longitude: point.longitude,
        latitude: point.latitude,
        locationUpdatedAt,
      });
    }

    return {
      total: rows.length,
      successCount: success.length,
      failedCount: failed.length,
      success,
      failed,
    };
  }

  /** 断言房屋属于该客户 + 当前租户（跨租户与不存在同结果：404） */
  private async mustOwnHouse(tenantId: string, customerId: string, houseId: string): Promise<void> {
    const house = await this.prisma.customerHouse.findFirst({
      where: { id: houseId, tenantId, customerId },
      select: { id: true },
    });
    if (!house) throw new NotFoundException('CUSTOMER_HOUSE_NOT_FOUND');
  }
}
