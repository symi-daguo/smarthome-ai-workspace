import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { GeoService } from './geo.service.js';
import { MapService } from './map.service.js';
import {
  cityBoundaryQuerySchema,
  mapCustomersQuerySchema,
  mapImportSchema,
  residentialQuerySchema,
  setCitySchema,
  setLocationSchema,
  type CityBoundaryQueryDto,
  type MapCustomersQueryDto,
  type MapImportDto,
  type ResidentialQueryDto,
  type SetCityDto,
  type SetLocationDto,
} from './map.schemas.js';

/**
 * 客户地图接口（1.7.13）。
 *
 * 权限复用客户域的现有 action（`order:read` / `order:write`），不新增权限点：
 * 客户域一直用 `order:*`（见 projects.controller.ts 与 customers.controller.ts 的说明），
 * 这里再开一对 `customers:*` 只会让同一个资源有两套权限名，角色配置时必然漏配一处。
 *
 * 跨租户拿 id 一律 404（与不存在同结果）；审计不在这里手写 ——
 * AuditInterceptor 对所有 POST/PUT/DELETE 统一记录。
 */
@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@Controller()
export class MapController {
  constructor(
    private readonly map: MapService,
    private readonly geo: GeoService,
  ) {}

  /** 写入 / 覆盖一套房屋的坐标：任意受支持坐标系进来，统一换算成 WGS84 落库 */
  @RequirePermissions('order:write')
  @Put('customers/:customerId/houses/:houseId/location')
  setLocation(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('customerId') customerId: string,
    @Param('houseId') houseId: string,
    @Body(new ZodValidationPipe(setLocationSchema)) dto: SetLocationDto,
  ) {
    return this.map.setLocation(user.activeTenantId as string, customerId, houseId, dto);
  }

  /** 清空坐标（房屋与客户归属校验同写入） */
  @RequirePermissions('order:write')
  @Delete('customers/:customerId/houses/:houseId/location')
  clearLocation(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('customerId') customerId: string,
    @Param('houseId') houseId: string,
  ) {
    return this.map.clearLocation(user.activeTenantId as string, customerId, houseId);
  }

  /** 地图列表：有坐标的房屋 + located/unlocated 计数；可按负责人与阶段筛选 */
  @RequirePermissions('order:read')
  @Get('map/customers')
  listCustomers(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Query(new ZodValidationPipe(mapCustomersQuerySchema)) q: MapCustomersQueryDto,
  ) {
    return this.map.listCustomers(user.activeTenantId as string, q);
  }

  /** 批量导入坐标：逐行校验，单行失败不影响其他行 */
  @RequirePermissions('order:write')
  @Post('map/customers/import')
  importLocations(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Body(new ZodValidationPipe(mapImportSchema)) dto: MapImportDto,
  ) {
    return this.map.importLocations(user.activeTenantId as string, dto.rows);
  }

  /**
   * 门店城市（1.7.16）：租户档案上的地图默认视口。
   *
   * 与房屋/项目坐标同一个权限口径（读 order:read、写 order:write），
   * 不再只是一个浏览器本地设置 —— 换设备、重新登录、重启 API 后都还在。
   */
  @RequirePermissions('order:read')
  @Get('map/city')
  getCity(@CurrentUser() user: AuthProfile & { activeTenantId?: string }) {
    return this.map.getCity(user.activeTenantId as string);
  }

  @RequirePermissions('order:write')
  @Put('map/city')
  setCity(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Body(new ZodValidationPipe(setCitySchema)) dto: SetCityDto,
  ) {
    return this.map.setCity(user.activeTenantId as string, dto);
  }

  /** 清空门店城市：地图回到全国视图，不是把视口留在上一座城市 */
  @RequirePermissions('order:write')
  @Delete('map/city')
  clearCity(@CurrentUser() user: AuthProfile & { activeTenantId?: string }) {
    return this.map.clearCity(user.activeTenantId as string);
  }

  /**
   * 城市轮廓（1.8.1）：按 adcode 取该地级行政区的边界多边形（GeoJSON）。
   *
   * 数据日期 2026-12-31；上游不可达时返回 boundary=null + reason（HTTP 200），
   * 前端拿到后只跳过轮廓绘制，不影响客户标记与筛选。
   */
  @RequirePermissions('order:read')
  @Get('map/city-boundary')
  cityBoundary(@Query(new ZodValidationPipe(cityBoundaryQuerySchema)) q: CityBoundaryQueryDto) {
    return this.geo.cityBoundary(q.adcode);
  }

  /**
   * 小区按名检索（1.8.1）：城市范围内匹配 `landuse=residential` 且有名称的居住区，
   * 返回真实坐标的多边形。只接受城市量级 bbox（面积上限在 GeoService 校验）。
   */
  @RequirePermissions('order:read')
  @Get('map/residential')
  residential(@Query(new ZodValidationPipe(residentialQuerySchema)) q: ResidentialQueryDto) {
    const bbox = q.bbox.split(',').map(Number) as [number, number, number, number];
    return this.geo.searchResidential({ adcode: q.adcode, bbox, q: q.q });
  }

  /**
   * 无房屋项目的项目级坐标（1.7.16）。
   *
   * 挂了房屋的项目走上面的房屋坐标接口；这里写挂了房屋的项目返回 400 PROJECT_HAS_HOUSE。
   */
  @RequirePermissions('order:write')
  @Put('projects/:projectId/location')
  setProjectLocation(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('projectId') projectId: string,
    @Body(new ZodValidationPipe(setLocationSchema)) dto: SetLocationDto,
  ) {
    return this.map.setProjectLocation(user.activeTenantId as string, projectId, dto);
  }

  @RequirePermissions('order:write')
  @Delete('projects/:projectId/location')
  clearProjectLocation(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('projectId') projectId: string,
  ) {
    return this.map.clearProjectLocation(user.activeTenantId as string, projectId);
  }
}
