import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { ProjectsService } from './projects.service.js';
import {
  acceptanceListQuerySchema,
  aftersaleTicketListQuerySchema,
  coordinationPointListQuerySchema,
  createAcceptanceSchema,
  createAftersaleTicketSchema,
  createCoordinationPointSchema,
  createExecutionTaskSchema,
  createPurchaseLineSchema,
  createProjectSchema,
  customerListQuerySchema,
  executionTaskListQuerySchema,
  purchaseLineListQuerySchema,
  updateAcceptanceSchema,
  updateAftersaleTicketSchema,
  updateCoordinationPointSchema,
  updateExecutionTaskSchema,
  updatePurchaseLineSchema,
  type AcceptanceListQueryDto,
  type AftersaleTicketListQueryDto,
  type CoordinationPointListQueryDto,
  type CreateAcceptanceDto,
  type CreateAftersaleTicketDto,
  type CreateCoordinationPointDto,
  type CreateExecutionTaskDto,
  type CreatePurchaseLineDto,
  type CreateProjectDto,
  type CustomerListQueryDto,
  type ExecutionTaskListQueryDto,
  type PurchaseLineListQueryDto,
  type UpdateAcceptanceDto,
  type UpdateAftersaleTicketDto,
  type UpdateCoordinationPointDto,
  type UpdateExecutionTaskDto,
  type UpdatePurchaseLineDto,
} from './projects.schemas.js';

/**
 * 客户目录、项目阶段准入与交付链记录（1.7.4 / 1.7.7）。
 *
 * 权限只映射到**现有** action，不新增权限点：
 *   客户 / 项目 / 阶段准入 / 交付链记录 → `order:read` 读、`order:write` 写
 *   项目报价聚合                        → `quote:read`（财务能看金额但不能改价，这正是读写的分界）
 *
 * 交付链五组接口（水电点位 / 采购行 / 执行任务 / 验收记录 / 售后工单）都挂在项目下：
 * 列表 + 创建 + 更新，**没有删除** —— 状态关闭即可，交付记录不该被物理删掉。
 * 跨租户一律 404：拿别人的项目 id 与拿一个不存在的 id 得到同样的结果。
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
   * 新建项目（1.7.9）：给客户（可选再指定一套房屋）建一个交付项目。
   *
   * 写操作挂 `order:write`：项目属于接单主数据，viewer 能看不能建。
   * 同一客户 + 同一房屋下重名返回 409 PROJECT_NAME_EXISTS（不静默建重复）。
   */
  @RequirePermissions('order:write')
  @Post('projects')
  createProject(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Body(new ZodValidationPipe(createProjectSchema)) dto: CreateProjectDto,
  ) {
    return this.projects.createProject(user.activeTenantId as string, user.id, dto);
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

  // ---------- 水电点位（1.7.7） ----------

  @RequirePermissions('order:read')
  @Get('projects/:id/coordination-points')
  listCoordinationPoints(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Query(new ZodValidationPipe(coordinationPointListQuerySchema)) q: CoordinationPointListQueryDto,
  ) {
    return this.projects.listCoordinationPoints(user.activeTenantId as string, id, q);
  }

  @RequirePermissions('order:write')
  @Post('projects/:id/coordination-points')
  createCoordinationPoint(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createCoordinationPointSchema)) dto: CreateCoordinationPointDto,
  ) {
    return this.projects.createCoordinationPoint(user.activeTenantId as string, id, dto);
  }

  @RequirePermissions('order:write')
  @Patch('projects/:id/coordination-points/:pointId')
  updateCoordinationPoint(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Param('pointId') pointId: string,
    @Body(new ZodValidationPipe(updateCoordinationPointSchema)) dto: UpdateCoordinationPointDto,
  ) {
    return this.projects.updateCoordinationPoint(user.activeTenantId as string, id, pointId, dto);
  }

  // ---------- 采购行（1.7.7） ----------

  @RequirePermissions('order:read')
  @Get('projects/:id/purchase-lines')
  listPurchaseLines(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Query(new ZodValidationPipe(purchaseLineListQuerySchema)) q: PurchaseLineListQueryDto,
  ) {
    return this.projects.listPurchaseLines(user.activeTenantId as string, id, q);
  }

  @RequirePermissions('order:write')
  @Post('projects/:id/purchase-lines')
  createPurchaseLine(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createPurchaseLineSchema)) dto: CreatePurchaseLineDto,
  ) {
    return this.projects.createPurchaseLine(user.activeTenantId as string, id, dto);
  }

  @RequirePermissions('order:write')
  @Patch('projects/:id/purchase-lines/:lineId')
  updatePurchaseLine(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body(new ZodValidationPipe(updatePurchaseLineSchema)) dto: UpdatePurchaseLineDto,
  ) {
    return this.projects.updatePurchaseLine(user.activeTenantId as string, id, lineId, dto);
  }

  // ---------- 执行任务（安装 / 调试，1.7.7） ----------

  @RequirePermissions('order:read')
  @Get('projects/:id/execution-tasks')
  listExecutionTasks(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Query(new ZodValidationPipe(executionTaskListQuerySchema)) q: ExecutionTaskListQueryDto,
  ) {
    return this.projects.listExecutionTasks(user.activeTenantId as string, id, q);
  }

  @RequirePermissions('order:write')
  @Post('projects/:id/execution-tasks')
  createExecutionTask(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createExecutionTaskSchema)) dto: CreateExecutionTaskDto,
  ) {
    return this.projects.createExecutionTask(user.activeTenantId as string, id, dto);
  }

  @RequirePermissions('order:write')
  @Patch('projects/:id/execution-tasks/:taskId')
  updateExecutionTask(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Param('taskId') taskId: string,
    @Body(new ZodValidationPipe(updateExecutionTaskSchema)) dto: UpdateExecutionTaskDto,
  ) {
    return this.projects.updateExecutionTask(user.activeTenantId as string, id, taskId, dto);
  }

  // ---------- 验收记录（1.7.7） ----------

  @RequirePermissions('order:read')
  @Get('projects/:id/acceptances')
  listAcceptances(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Query(new ZodValidationPipe(acceptanceListQuerySchema)) q: AcceptanceListQueryDto,
  ) {
    return this.projects.listAcceptances(user.activeTenantId as string, id, q);
  }

  @RequirePermissions('order:write')
  @Post('projects/:id/acceptances')
  createAcceptance(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createAcceptanceSchema)) dto: CreateAcceptanceDto,
  ) {
    return this.projects.createAcceptance(user.activeTenantId as string, id, dto);
  }

  @RequirePermissions('order:write')
  @Patch('projects/:id/acceptances/:acceptanceId')
  updateAcceptance(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Param('acceptanceId') acceptanceId: string,
    @Body(new ZodValidationPipe(updateAcceptanceSchema)) dto: UpdateAcceptanceDto,
  ) {
    return this.projects.updateAcceptance(user.activeTenantId as string, id, acceptanceId, dto);
  }

  // ---------- 售后工单（1.7.7） ----------

  @RequirePermissions('order:read')
  @Get('projects/:id/aftersale-tickets')
  listAftersaleTickets(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Query(new ZodValidationPipe(aftersaleTicketListQuerySchema)) q: AftersaleTicketListQueryDto,
  ) {
    return this.projects.listAftersaleTickets(user.activeTenantId as string, id, q);
  }

  @RequirePermissions('order:write')
  @Post('projects/:id/aftersale-tickets')
  createAftersaleTicket(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createAftersaleTicketSchema)) dto: CreateAftersaleTicketDto,
  ) {
    return this.projects.createAftersaleTicket(user.activeTenantId as string, id, dto);
  }

  @RequirePermissions('order:write')
  @Patch('projects/:id/aftersale-tickets/:ticketId')
  updateAftersaleTicket(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Param('ticketId') ticketId: string,
    @Body(new ZodValidationPipe(updateAftersaleTicketSchema)) dto: UpdateAftersaleTicketDto,
  ) {
    return this.projects.updateAftersaleTicket(user.activeTenantId as string, id, ticketId, dto);
  }
}
