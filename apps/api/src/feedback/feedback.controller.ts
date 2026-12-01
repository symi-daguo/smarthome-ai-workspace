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
 * 读（列表/详情）用 cs:read，提交与回复用 cs:write
 * （seed 里所有角色都有 cs:write：遇到问题的人恰恰可能是权限最低的人，
 *  反馈入口不能因为角色低而关闭）；删除用 cs:delete 且仅提交者本人。
 * 数据按租户隔离。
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
   * 看（列表/详情）要 cs:read，提交与删除要 cs:write。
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
   * 1.3.2 之前这里要 platform:billing:manage，而 DELETE 只要 cs:write ——
   * 客服（service）能删掉一条反馈，却回复不了它，正好反了：
   * 回复是客服的本职，删除才是更危险的动作。现在回复降到 cs:write（与提交同一档），
   * 删除单独收紧到 cs:delete。
   */
  @RequirePermissions('cs:write')
  @Patch(':id')
  update(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateFeedbackSchema)) dto: UpdateFeedbackDto,
  ) {
    return this.feedback.update(user.activeTenantId as string, id, user.id, dto);
  }
}