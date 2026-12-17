import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { FeedbackService } from './feedback.service.js';
import {
  createFeedbackSchema,
  updateFeedbackSchema,
  type CreateFeedbackDto,
  type UpdateFeedbackDto,
} from './feedback.schemas.js';

/**
 * 问题反馈：租户内的问题/需求工单。
 * 读（列表/详情）用 cs:read；提交用 cs:write（seed 里所有角色都有 cs:write：
 * 遇到问题的人恰恰可能是权限最低的人，反馈入口不能因为角色低而关闭）；
 * 回复/推进状态：本人用 cs:write，改他人需 cs:delete（回复权限 ≠ 改任意工单）；
 * 删除用 cs:delete 且仅提交者本人。数据按租户隔离。
 */
@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @RequirePermissions('cs:read')
  @Get()
  list(@CurrentUser() user: AuthProfile & { activeTenantId?: string }) {
    return this.feedback.list(user.activeTenantId as string);
  }

  /**
   * 提交反馈是**写**动作，要 cs:write。
   *
   * 以前这里挂的是 cs:read —— 写动作挂在读权限上，等于「能看就能写」，
   * cs:write 那个 action 全程没人校验，成了纯装饰。现在读写分开：
   * 看（列表/详情）要 cs:read，提交要 cs:write；删除要 cs:delete 且仅提交者本人。
   */
  @RequirePermissions('cs:write')
  @Post()
  create(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Body(new ZodValidationPipe(createFeedbackSchema)) dto: CreateFeedbackDto,
  ) {
    // userId 只取当前登录用户，不接受请求体传入
    return this.feedback.create(user.activeTenantId as string, user.id, dto);
  }

  @RequirePermissions('cs:read')
  @Get(':id')
  detail(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.feedback.detail(user.activeTenantId as string, id);
  }

  /**
   * 「提交到作者仓库」的 issue 预填链接。
   *
   * 单独一个端点而不是在详情里多带一个字段：链接是**一次性拼装**的
   * （含时间戳与截断后的摘要），放详情里会每次都白算一遍。
   */
  @RequirePermissions('cs:read')
  @Get(':id/issue-link')
  issueLink(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.feedback.issueLink(user.activeTenantId as string, id);
  }

  /** 删反馈：删除档（且只允许提交者本人删） */
  @RequirePermissions('cs:delete')
  @Delete(':id')
  remove(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
  ) {
    return this.feedback.remove(user.activeTenantId as string, id, user.id);
  }

  /**
   * 回复 / 推进反馈状态。
   *
   * 授权口径（1.3.3 修正）：
   *   - `cs:write` 只够改**本人提交**的工单（作者补充信息、追一句进展）；
   *   - 改他人的工单（客服回复、管理员推进状态）需要 `cs:delete`。
   * 为什么不是「cs:write 就能改所有」：seed 里 viewer / 只读成员也带 cs:write，
   * 那样等于任何只读成员都能改别人的工单 —— 回复权限放开不等于修改权放开。
   * 删除仍单独要求 `cs:delete` 且仅作者本人（见 remove）。
   */
  @RequirePermissions('cs:write')
  @Patch(':id')
  update(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateFeedbackSchema)) dto: UpdateFeedbackDto,
  ) {
    // 精确命中 activeTenantId（1.6.2，fail-closed）：查不到就不给 cs:delete，不回退第一条
    const membership = user.activeTenantId
      ? user.memberships.find((m) => m.tenantId === user.activeTenantId)
      : undefined;
    return this.feedback.update(
      user.activeTenantId as string,
      id,
      user.id,
      dto,
      membership?.permissions.includes('cs:delete') ?? false,
    );
  }
}