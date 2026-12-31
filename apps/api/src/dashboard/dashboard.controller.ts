import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { DashboardService } from './dashboard.service.js';
import { dashboardLayoutSchema, type DashboardLayoutDto } from './dashboard.schemas.js';

/**
 * 工作台首页概览（1.6.0）。
 *
 * **不挂 @RequirePermissions**：首页是每个登录成员都能进的第一屏（路由权限表里 `/` 为空）。
 * 各区块的可见性由服务按调用者的有效权限裁剪（没权限的区块返回 null），
 * 用 PermissionsGuard 一刀切会把「只读成员」直接挡在首页外面 —— 那等于系统打不开。
 *
 * 租户隔离：TenantGuard 写入 activeTenantId，服务里所有查询都以它为 where；
 * 带别家的 X-Tenant-Id 会先被 TenantGuard 拒（TENANT_ACCESS_DENIED），不会串租户。
 */
@UseGuards(AuthGuard('jwt'), TenantGuard)
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('summary')
  summary(@CurrentUser() user: AuthProfile) {
    return this.dashboard.summary(user);
  }

  /**
   * 首页看板布局（1.8.2）：读当前登录用户自己的卡片顺序与隐藏项。
   * 与概览同口径：所有登录成员可用，按 userId 隔离，不挂额外权限。
   */
  @Get('layout')
  getLayout(@CurrentUser() user: AuthProfile) {
    return this.dashboard.layout(user.id);
  }

  /** 保存首页看板布局（当前用户自己的偏好）；order 为卡片 id 顺序，hidden 为隐藏的卡片 id */
  @Put('layout')
  setLayout(
    @CurrentUser() user: AuthProfile,
    @Body(new ZodValidationPipe(dashboardLayoutSchema)) dto: DashboardLayoutDto,
  ) {
    return this.dashboard.setLayout(user.id, dto);
  }
}
