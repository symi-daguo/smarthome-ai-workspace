import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { MapService } from './map.service.js';
import {
  mapCustomersQuerySchema,
  mapImportSchema,
  setLocationSchema,
  type MapCustomersQueryDto,
  type MapImportDto,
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
  constructor(private readonly map: MapService) {}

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
}
