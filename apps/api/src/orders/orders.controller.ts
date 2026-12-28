import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { OrdersService } from './orders.service.js';
import {
  addNoteSchema,
  createOrderSchema,
  followupSchema,
  intakeSchema,
  journeySchema,
  orderListQuerySchema,
  orderStatusSchema,
  updateOrderSchema,
  type AddNoteDto,
  type CreateOrderDto,
  type FollowupDto,
  type IntakeDto,
  type JourneyDto,
  type OrderListQueryDto,
  type OrderStatusDto,
  type UpdateOrderDto,
} from './orders.schemas.js';

/**
 * 接单工作台：销售接待线索 CRUD + 状态机 + AI 协助（intake 解析 / 跟进建议）。
 *
 * 权限按读写二元切分：看用 order:read，改用 order:write，数据按租户隔离。
 * 「财务要能看报价金额但不能改价」这类诉求靠这个切分表达 ——
 * 所以**读接口绝不能挂 write**（挂了就把「能看不能改」破掉），
 * **写接口也绝不能只挂 read**（只挂 read 的话只读角色照样能改数据）。
 */
@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @RequirePermissions('order:read')
  @Get()
  list(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Query(new ZodValidationPipe(orderListQuerySchema)) q: OrderListQueryDto,
  ) {
    return this.orders.list(user.activeTenantId as string, q);
  }

  /**
   * AI 接待解析：客户原话 → 结构化需求（会真实调模型、扣额度）。
   *
   * 要 order:write 而不是 order:read：它不是「纯解析」——
   * 服务层会写幂等记录（IdempotencyRecord）、写额度流水（TokenLedger）
   * 并扣减租户额度余额，属于落库 + 扣费的写动作。
   */
  /**
   * 接单入站（1.7.24）：兼容采集端。
   *
   * - 机器 API Key 调本接口需要 `order:write`（服务账号角色需含该权限，如 tenant_admin / sales / operator / delivery / service；viewer 无）。
   * - 可选 `source=digital-human` + `sourceRef`：自动建档并返回 `orderId`；
   *   不带 source 保持原行为（只解析、不建档，解析完需再调 POST /api/orders）。
   * - 幂等键：请求体 `clientRequestId` 优先；没带时取请求头 `X-Idempotency-Key`。
   */
  @RequirePermissions('order:write')
  @Post('intake')
  intake(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Body(new ZodValidationPipe(intakeSchema)) dto: IntakeDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return this.orders.intake(user.activeTenantId as string, user.id, dto, idempotencyKey);
  }

  /**
   * 需求单 → 方案草稿（DRAFT，未发布未冻结）。可重复调用：已有 planId 直接返回、
   * 生成中返回 generating、失败可再调一次重试；不会生成重复方案。
   */
  @RequirePermissions('order:write')
  @Post(':id/draft-plan')
  draftPlan(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
  ) {
    return this.orders.draftPlan(user.activeTenantId as string, user.id, id);
  }

  @RequirePermissions('order:write')
  @Post()
  create(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Body(new ZodValidationPipe(createOrderSchema)) dto: CreateOrderDto) {
    return this.orders.create(user.activeTenantId as string, user.id, dto);
  }

  /** 订单详情：纯读。挂 order:write 会把「能看不能改」破掉（列表能看、详情 403） */
  @RequirePermissions('order:read')
  @Get(':id')
  detail(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.orders.detail(user.activeTenantId as string, id);
  }

  /** 改单（客户姓名/电话/预算/需求）：写操作，只挂 order:read 的话只读角色照样能改 */
  @RequirePermissions('order:write')
  @Patch(':id')
  update(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string, @Body(new ZodValidationPipe(updateOrderSchema)) dto: UpdateOrderDto) {
    return this.orders.update(user.activeTenantId as string, id, dto);
  }

  @RequirePermissions('order:write')
  @Patch(':id/status')
  changeStatus(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string, @Body(new ZodValidationPipe(orderStatusSchema)) dto: OrderStatusDto) {
    return this.orders.changeStatus(user.activeTenantId as string, id, dto.status, { lostReason: dto.lostReason, planId: dto.planId });
  }

  /** 八段交付旅程推进：写操作，order:write。销售漏斗 status 由 changeStatus 管，两者不混。 */
  @RequirePermissions('order:write')
  @Patch(':id/journey')
  advanceJourney(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(journeySchema)) dto: JourneyDto,
  ) {
    return this.orders.advanceJourney(user.activeTenantId as string, user.id, id, dto);
  }

  @RequirePermissions('order:write')
  @Post(':id/notes')
  addNote(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string, @Body(new ZodValidationPipe(addNoteSchema)) dto: AddNoteDto) {
    return this.orders.addNote(user.activeTenantId as string, user.id, id, dto.content);
  }

  @RequirePermissions('order:write')
  @Post(':id/followup')
  followup(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(followupSchema)) dto: FollowupDto,
  ) {
    return this.orders.followupAdvice(user.activeTenantId as string, user.id, id, dto.clientRequestId);
  }

  @RequirePermissions('order:delete')
  @Delete(':id')
  remove(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.orders.remove(user.activeTenantId as string, id);
  }
}
