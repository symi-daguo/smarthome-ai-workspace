import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { JOURNEY_LABELS, type JourneyStage } from '../orders/orders.schemas.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { toWgs84 } from './coordinates.js';
import {
  mapImportRowSchema,
  type MapCustomersQueryDto,
  type SetCityDto,
  type SetLocationDto,
} from './map.schemas.js';

/** 地图列表里一行（对外字段与需求逐项对齐） */
interface MapPointRow {
  /** 稳定主键：房屋点 house:<id>，项目级点 project:<id>；前端选择/聚合都靠它 */
  pointId: string;
  /** house = 房屋坐标；project = 无房屋项目的项目级坐标 */
  source: 'house' | 'project';
  customerId: string;
  customerName: string;
  phone: string;
  houseId: string | null;
  houseName: string;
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
   * 读门店城市（1.7.16）。
   *
   * 四项任一为空都按「未设置」返回 null —— 不让「有名字没坐标」这类半截配置
   * 把地图视口带到一个没有中心点的地方。
   */
  async getCity(tenantId: string) {
    const t = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        cityAdcode: true,
        cityName: true,
        cityLongitude: true,
        cityLatitude: true,
        cityUpdatedAt: true,
      },
    });
    if (!t) throw new NotFoundException('TENANT_NOT_FOUND');
    return { city: tenantCityOf(t) };
  }

  /** 写门店城市：一个租户只保留一座，重复写即覆盖（与「门店档案」同一语义） */
  async setCity(tenantId: string, dto: SetCityDto) {
    const point = toWgs84(dto.longitude, dto.latitude, dto.coordinateSystem);
    const saved = await this.prisma.tenant.update({
      where: { id: tenantId },
      data: {
        cityAdcode: dto.adcode,
        cityName: dto.name,
        cityLongitude: point.longitude,
        cityLatitude: point.latitude,
        cityUpdatedAt: new Date(),
      },
      select: {
        cityAdcode: true,
        cityName: true,
        cityLongitude: true,
        cityLatitude: true,
        cityUpdatedAt: true,
      },
    });
    return { city: tenantCityOf(saved) };
  }

  /** 清空门店城市：地图回到全国视图（含台湾省），而不是沿用上一位使用者的城市 */
  async clearCity(tenantId: string) {
    await this.prisma.tenant.update({
      where: { id: tenantId },
      data: {
        cityAdcode: null,
        cityName: null,
        cityLongitude: null,
        cityLatitude: null,
        cityUpdatedAt: null,
      },
    });
    return { city: null };
  }

  /**
   * 项目级坐标（1.7.16）：只允许**没有挂房屋**的项目。
   *
   * 挂了房屋的项目位置落在房屋上（`PUT /customers/:customerId/houses/:houseId/location`）：
   * 两处都存会让「地图上这个项目到底在哪」出现两个答案。直接调本接口写挂了房屋的项目
   * 返回 400 PROJECT_HAS_HOUSE，并在消息里指路，而不是静默写到项目列上。
   */
  async setProjectLocation(tenantId: string, projectId: string, dto: SetLocationDto) {
    await this.mustOwnProjectWithoutHouse(tenantId, projectId);
    const point = toWgs84(dto.longitude, dto.latitude, dto.coordinateSystem);
    const locationUpdatedAt = new Date();
    const saved = await this.prisma.project.update({
      where: { id: projectId },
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
      projectId: saved.id,
      customerId: saved.customerId,
      longitude: saved.longitude,
      latitude: saved.latitude,
      locationSource: saved.locationSource,
      locationUpdatedAt: saved.locationUpdatedAt,
    };
  }

  /** 清空项目级坐标：四个字段一起置空，不留半截状态 */
  async clearProjectLocation(tenantId: string, projectId: string) {
    await this.mustOwnProjectWithoutHouse(tenantId, projectId);
    await this.prisma.project.update({
      where: { id: projectId },
      data: { longitude: null, latitude: null, locationSource: null, locationUpdatedAt: null },
    });
    return { projectId, cleared: true };
  }

  /**
   * 地图列表：房屋点 + 无房屋项目的项目级点。
   *
   * 口径（1.7.16）：
   * - **点位按房屋落**：多房屋项目每套房屋各一个点，点里带房屋名与该房屋关联的项目；
   * - **同一个项目不重复挂**：项目只在它 `customerHouseId` 指向的那套房屋上出现，
   *   不再像 1.7.13 那样「项目没指定房屋就挂到该客户所有房屋」；
   * - **无房屋项目**允许项目级坐标（`Project.longitude/latitude`），单独进 `projectItems`，
   *   与房屋点在同一响应里返回，前端合成一份标记；
   * - `located` / `unlocated` / `total` 始终是**房屋**口径（与卡片「已定位 N 套」一致），
   *   项目另有 `projectsTotal` / `projectsLocated` / `projectsUnlocated`；
   * - ownerId / stage 筛选对房屋点、项目点与未定位计数同时生效，避免「筛了某负责人，
   *   未定位数却是全店」。
   */
  async listCustomers(tenantId: string, q: MapCustomersQueryDto) {
    const [houses, projects] = await Promise.all([
      this.prisma.customerHouse.findMany({
        where: { tenantId },
        select: {
          id: true,
          customerId: true,
          name: true,
          community: true,
          address: true,
          longitude: true,
          latitude: true,
          customer: { select: { id: true, name: true, phone: true, community: true } },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.project.findMany({
        where: { tenantId },
        select: {
          id: true,
          name: true,
          customerId: true,
          customerHouseId: true,
          nextAction: true,
          deliveryOwner: true,
          longitude: true,
          latitude: true,
          updatedAt: true,
          customer: { select: { id: true, name: true, phone: true, community: true } },
          customerHouse: { select: { id: true, name: true, community: true, address: true, longitude: true, latitude: true } },
          order: { select: { journeyStage: true } },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      }),
    ]);

    const houseById = new Map(houses.map((h) => [h.id, h]));
    /** 一套房屋只挂最近更新的一个项目：同一房屋下的历史项目位置相同，不重复出点 */
    const projectByHouse = new Map<string, (typeof projects)[number]>();
    for (const p of projects) {
      if (p.customerHouseId && !projectByHouse.has(p.customerHouseId)) projectByHouse.set(p.customerHouseId, p);
    }
    const stageOfProject = (p: (typeof projects)[number]): string => p.order?.journeyStage ?? '';

    const houseRows: MapPointRow[] = houses.map((h) => {
      const project = projectByHouse.get(h.id) ?? null;
      const stage = project ? stageOfProject(project) : '';
      return {
        pointId: `house:${h.id}`,
        source: 'house',
        customerId: h.customerId,
        customerName: h.customer.name,
        phone: h.customer.phone,
        houseId: h.id,
        houseName: h.name,
        community: h.community || h.customer.community,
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

    // 项目级点：没有挂房屋、且项目自己写了坐标。挂了房屋的项目位置落在房屋上，不在这里重复出点。
    const projectRows: MapPointRow[] = projects
      .filter((p) => !p.customerHouseId && p.longitude !== null && p.latitude !== null)
      .map((p) => {
        const stage = stageOfProject(p);
        return {
          pointId: `project:${p.id}`,
          source: 'project',
          customerId: p.customerId,
          customerName: p.customer?.name ?? '',
          phone: p.customer?.phone ?? '',
          houseId: null,
          houseName: '',
          community: p.customerHouse?.community || p.customer?.community || '',
          address: p.customerHouse?.address ?? '',
          longitude: p.longitude,
          latitude: p.latitude,
          projectId: p.id,
          projectName: p.name,
          stageCode: stage || null,
          stageName: stage ? (JOURNEY_LABELS[stage as JourneyStage] ?? stage) : null,
          nextAction: p.nextAction || null,
          deliveryOwner: p.deliveryOwner,
        };
      });

    const matches = (r: MapPointRow): boolean =>
      (!q.ownerId || r.deliveryOwner === q.ownerId) && (!q.stage || r.stageCode === q.stage);
    const toPublic = (r: MapPointRow) => ({
      pointId: r.pointId,
      source: r.source,
      customerId: r.customerId,
      customerName: r.customerName,
      phone: r.phone,
      houseId: r.houseId,
      houseName: r.houseName,
      community: r.community,
      address: r.address,
      longitude: r.longitude,
      latitude: r.latitude,
      projectId: r.projectId,
      projectName: r.projectName,
      stageCode: r.stageCode,
      stageName: r.stageName,
      nextAction: r.nextAction,
    });

    const filteredHouses = houseRows.filter(matches);
    const located = filteredHouses.filter((r) => r.longitude !== null && r.latitude !== null);

    // 项目定位计数：挂房屋的项目看那套房屋有没有坐标；无房屋项目看自己的坐标。
    const matchedProjects = projects.filter(
      (p) =>
        (!q.ownerId || p.deliveryOwner === q.ownerId) && (!q.stage || stageOfProject(p) === q.stage),
    );
    const hasCoords = (lng: number | null, lat: number | null): boolean => lng !== null && lat !== null;
    const projectsLocated = matchedProjects.filter((p) => {
      if (p.customerHouseId) {
        const house = houseById.get(p.customerHouseId);
        return hasCoords(house?.longitude ?? null, house?.latitude ?? null);
      }
      return hasCoords(p.longitude, p.latitude);
    }).length;

    return {
      items: located.map(toPublic),
      projectItems: projectRows.filter(matches).map(toPublic),
      located: located.length,
      unlocated: filteredHouses.length - located.length,
      total: filteredHouses.length,
      projectsTotal: matchedProjects.length,
      projectsLocated,
      projectsUnlocated: matchedProjects.length - projectsLocated,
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

  /**
   * 项目级坐标的前置校验：项目属于当前租户，且**没有挂房屋**。
   *
   * 挂了房屋的项目必须先走房屋坐标接口；这里返回 400 并给出明确原因，
   * 否则同一项目会在项目列与房屋列各存一份坐标，地图上到底信哪一个没有答案。
   */
  private async mustOwnProjectWithoutHouse(tenantId: string, projectId: string): Promise<void> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, tenantId },
      select: { id: true, customerHouseId: true },
    });
    if (!project) throw new NotFoundException('PROJECT_NOT_FOUND');
    if (project.customerHouseId) throw new BadRequestException('PROJECT_HAS_HOUSE');
  }
}

/** Tenant 上的城市四列 → 对外结构；任一为空视为未设置（不让半截配置带偏视口） */
function tenantCityOf(t: {
  cityAdcode: string | null;
  cityName: string | null;
  cityLongitude: number | null;
  cityLatitude: number | null;
  cityUpdatedAt: Date | null;
}): { adcode: string; name: string; longitude: number; latitude: number; updatedAt: Date | null } | null {
  if (!t.cityAdcode || t.cityLongitude === null || t.cityLatitude === null) return null;
  return {
    adcode: t.cityAdcode,
    name: t.cityName ?? '',
    longitude: t.cityLongitude,
    latitude: t.cityLatitude,
    updatedAt: t.cityUpdatedAt,
  };
}
