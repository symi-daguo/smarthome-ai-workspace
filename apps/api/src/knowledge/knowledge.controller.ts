import { Body, Controller, Delete, Get, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { z } from 'zod';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { KnowledgeService } from './knowledge.service.js';

const knowledgeConfigSchema = z.object({
  provider: z.enum(['none', 'weknora', 'obsidian']).optional(),
  baseUrl: z.string().trim().max(200).optional(),
  apiKey: z.string().trim().max(200).optional(),
  kbIds: z.string().trim().max(500).optional(),
  enabled: z.enum(['true', 'false']).optional(),
});
const searchSchema = z.object({ query: z.string().min(1).max(500) });

/** 外部知识库（WeKnora / Obsidian）配置与检索（租户内：读用 knowledge:read，改配置/连通性测试用 knowledge:manage，断开外部源另需 knowledge:delete） */
@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@Controller('knowledge/external')
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  // 读接口用读权限：以前这里要 knowledge:manage，
  // 于是「只能查资料库、不能改」的角色（finance）根本打不开资料库列表。
  @RequirePermissions('knowledge:read')
  @Get()
  status() {
    return this.knowledge.status();
  }

  @RequirePermissions('knowledge:manage')
  @Put()
  async save(@CurrentUser() user: AuthProfile, @Body(new ZodValidationPipe(knowledgeConfigSchema)) dto: z.infer<typeof knowledgeConfigSchema>): Promise<{ ok: true }> {
    await this.knowledge.save(dto, user.id);
    return { ok: true };
  }

  /** 断开外部源：配置写在部署级，删除档与「能改配置」分开 */
  @RequirePermissions('knowledge:manage', 'knowledge:delete')
  @Delete()
  async reset(): Promise<{ ok: true }> {
    await this.knowledge.reset();
    return { ok: true };
  }

  @RequirePermissions('knowledge:manage')
  @Post('test')
  test() {
    return this.knowledge.test();
  }

  /**
   * 检索统一用 knowledge:read。
   *
   * 1.3.2 之前这里是 knowledge:manage，而本地资料检索（POST /knowledge/docs/search）
   * 只要 knowledge:read —— 同样是「查一下」，一个能查一个不能，
   * 于是只有读权限的角色（财务、只读成员）用不了外部源。
   * 选 read 的理由：检索不改变任何配置与数据（配置改走 PUT，连通性测试走 test，两者仍要 manage），
   * 口径应当与本地检索一致 —— 「能看资料库」就应该「能查资料库」。
   */
  @RequirePermissions('knowledge:read')
  @Post('search')
  async search(
    @Body(new ZodValidationPipe(searchSchema)) dto: { query: string },
  ): Promise<{ chunks: unknown[] }> {
    const chunks = await this.knowledge.search(dto.query);
    return { chunks };
  }


}
