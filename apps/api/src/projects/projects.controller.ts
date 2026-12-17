import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { ProjectsService } from './projects.service.js';
import { customerListQuerySchema, type CustomerListQueryDto } from './projects.schemas.js';

/**
 * 客户目录与项目只读接口（1.7.4 P0）。
 *
 * 权限只映射到**现有** action，不新增权限点：
 *   客户 / 项目 / 阶段准入 → `order:read`（它们属于接单与交付域，销售与设计师本来就该看）
 *   项目报价聚合           → `quote:read`（财务能看金额但不能改价，这正是读写的分界）
 *
 * 全部只读：GET 没有任何副作用，也不下发凭证（分享 token 只在 /quotes/:id 按写权限投影）。
 * 跨租户一律 404 —— 拿别人的 id 与拿一个不存在的 id 得到同样的结果。
 */
@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@Controller()
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  /** 客户目录：分页 + 关键字（姓名 / 手机 / 小区），含房屋与项目摘要 */
  @RequirePermissions('order:read')
  @Get('customers')
  listCustomers(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Query(new ZodValidationPipe(customerListQuerySchema)) q: CustomerListQueryDto,
  ) {
    return this.projects.listCustomers(user.activeTenantId as string, q);
  }

  /** 客户详情：档案 + 房屋 + 项目摘要 */
  @RequirePermissions('order:read')
  @Get('customers/:id')
  customerDetail(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.projects.customerDetail(user.activeTenantId as string, id);
  }

  /** 项目详情：客户 / 房屋 / 阶段 / 下一步 */
  @RequirePermissions('order:read')
  @Get('projects/:id')
  projectDetail(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.projects.projectDetail(user.activeTenantId as string, id);
  }

  /**
   * 11 个节点的准入结果（valid / reason）。
   *
   * 只读、无副作用：算的是当下数据，不写任何 gate 表。
   * 路径比 `/projects/:id` 更具体，但与它不冲突（Nest 按声明顺序匹配，子路径优先不会误吞）。
   */
  @RequirePermissions('order:read')
  @Get('projects/:id/completion-status')
  completionStatus(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.projects.completionStatus(user.activeTenantId as string, id);
  }

  /** 项目级报价聚合：current / latest / consistency（复用 QuoteVersion，不新建版本表） */
  @RequirePermissions('quote:read')
  @Get('projects/:id/quotes')
  projectQuotes(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.projects.projectQuotes(user.activeTenantId as string, id);
  }
}
