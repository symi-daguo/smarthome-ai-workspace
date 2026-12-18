import { Body, Controller, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { CustomersService } from './customers.service.js';
import {
  createCustomerSchema,
  createHouseSchema,
  updateCustomerSchema,
  updateHouseSchema,
  type CreateCustomerDto,
  type CreateHouseDto,
  type UpdateCustomerDto,
  type UpdateHouseDto,
} from './customers.schemas.js';

/**
 * 客户 / 房屋写入口（1.7.9）。
 *
 * 读接口（`GET /customers`、`GET /customers/{id}`）仍在 ProjectsController 里，
 * 这里只补「客户页只能看不能建」缺的那四个写动作。
 *
 * 权限沿用现有 action，不新增权限点：写 `order:write`（客户属于接单主数据）。
 * 只读成员（viewer）读得到、写 403；跨租户拿 id 一律 404。
 * 审计不在这里手写：AuditInterceptor 对所有 POST/PATCH 统一记录。
 */
@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@Controller()
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  /** 新建客户；带 `house` 时同一事务里建一套房屋。手机号重复 409 CUSTOMER_PHONE_EXISTS */
  @RequirePermissions('order:write')
  @Post('customers')
  create(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Body(new ZodValidationPipe(createCustomerSchema)) dto: CreateCustomerDto,
  ) {
    return this.customers.create(user.activeTenantId as string, user.id, dto);
  }

  /** 改客户档案（姓名 / 手机 / 小区 / 地址 / 城市 / 备注）；改成已有号码 409 */
  @RequirePermissions('order:write')
  @Patch('customers/:id')
  update(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCustomerSchema)) dto: UpdateCustomerDto,
  ) {
    return this.customers.update(user.activeTenantId as string, id, dto);
  }

  /** 给客户加一套房屋（小区 / 楼栋房号 / 面积 / 户型） */
  @RequirePermissions('order:write')
  @Post('customers/:id/houses')
  addHouse(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createHouseSchema)) dto: CreateHouseDto,
  ) {
    return this.customers.addHouse(user.activeTenantId as string, id, dto);
  }

  /** 改房屋；房屋必须属于该客户，否则 404 CUSTOMER_HOUSE_NOT_FOUND */
  @RequirePermissions('order:write')
  @Patch('customers/:id/houses/:houseId')
  updateHouse(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Param('houseId') houseId: string,
    @Body(new ZodValidationPipe(updateHouseSchema)) dto: UpdateHouseDto,
  ) {
    return this.customers.updateHouse(user.activeTenantId as string, id, houseId, dto);
  }
}
