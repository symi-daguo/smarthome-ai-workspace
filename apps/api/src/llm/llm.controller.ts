import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TokenService } from '../billing/token.service.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { llmTestSchema, type LlmTestDto } from './llm.schemas.js';
import { LlmService } from './llm.service.js';

/** 工作台通用对话：租户成员按 content:generate 调用，扣费额度 env 可配（演示默认 3 token/次） */
const CHAT_TOKENS = Number(process.env.BILLING_CHAT_TOKENS ?? 3);

@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@Controller('llm')
export class ChatController {
  constructor(
    private readonly llm: LlmService,
    private readonly tokens: TokenService,
  ) {}

  /**
   * 可选对话模型（1.7.0）。
   *
   * 与 `/api/admin/model-config` 分开的原因：那个接口是管理员配置面，
   * 普通成员（销售/设计师）既没有权限、也不该看到配置细节。
   * 这里只回「选哪个」需要的字段：id / 名称 / 厂商 / 模型名 / 本地还是云端 / 主机名。
   * 权限仍按 content:generate —— 没有生成权限的人不需要这份列表。
   */
  @RequirePermissions('content:generate')
  @Get('chat/options')
  async chatOptions(@CurrentUser() user: AuthProfile & { activeTenantId?: string }) {
    return this.llm.chatOptions(user.activeTenantId as string);
  }

  @RequirePermissions('content:generate')
  @Post('chat')
  async chat(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Body(new ZodValidationPipe(llmTestSchema)) dto: LlmTestDto,
  ) {
    const tenantId = user.activeTenantId as string;
    /**
     * 顺序很讲究：先解析方案（404/400 不该扣额度），再扣额度，最后调上游。
     * 反过来「扣了钱才发现方案不存在/没有对话配置」= 白扣一次。
     */
    const runtime = await this.llm.resolveChatRuntime(tenantId, dto.profileId);
    await this.tokens.consume(
      tenantId,
      CHAT_TOKENS,
      'CONSUME',
      {
        kind: 'chat',
        prompt: dto.prompt.slice(0, 80),
        // 审计只记「用了哪条方案」，**不记 Key、不记 baseUrl**：审计日志面向店主可查，
        // 凭据不该出现在任何可读日志里。
        ...(runtime ? { profileId: runtime.profileId, profileName: runtime.profileName } : {}),
      },
      user.id,
    );
    return this.llm.chat({
      model: dto.model,
      prompt: dto.prompt,
      attachments: dto.attachments,
      systemPrompt: dto.systemPrompt,
      runtime,
      rag: { tenantId, userId: user.id, scene: 'chat' },
    });
  }
}
