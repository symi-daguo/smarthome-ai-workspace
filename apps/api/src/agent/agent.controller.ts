import { BadRequestException, Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Prisma } from '@prisma/client';
import { AgentService, auditRetentionCutoff } from './agent.service.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import {
  apiKeySchema, auditQuerySchema, restoreSchema, serviceAccountSchema, snapshotSchema,
  type ApiKeyDto, type AuditQueryDto, type RestoreDto, type ServiceAccountDto, type SnapshotDto,
} from './agent.schemas.js';
import { shanghaiDayEnd, shanghaiDayStart } from '../common/day-range.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthProfile } from '../auth/auth.service.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { COMMON_NOTES, MANIFEST, OP_PERMISSIONS, OP_ANY_PERMISSIONS, destructiveOps } from './manifest.js';

/**
 * Agent 机器接入端点（0.1.53）
 *
 * 权限口径：签发 Key / 建机器账号 / 打快照与还原都用 `tenant:member:manage`（租户管理员自带）。
 * 曾用 platform:tenant:manage，那是平台级权限、开源自部署的租户管理员根本没有，
 * 结果是「谁也发不出 Key」——权限定得太高，功能等于不存在。
 * Agent 日常操作走原有 RBAC，不受这里限制。
 */
@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@Controller('agent')
export class AgentController {
  constructor(
    private readonly agent: AgentService,
    private readonly prisma: PrismaService,
  ) {}

  private tenantOf(user: AuthProfile): string {
    if (!user.activeTenantId) throw new Error('TENANT_GUARD_MISSING');
    return user.activeTenantId;
  }

  /**
   * 能力清单。
   *   （默认）      → 索引：分组 + 危险操作清单，约 300 token，够 Agent 决定「我要进哪一组」
   *   ?group=quote  → 该组详细操作
   *   ?full=1       → 全量（114 条，约 3.4k token），只在通盘了解时用
   */
  @Get('manifest')
  manifest(
    @CurrentUser() user: AuthProfile,
    @Query('group') group?: string,
    @Query('full') full?: string,
    @Query('risk') risk?: string,
    @Query('effective') effective?: string,
  ): unknown {
    const own = user.memberships.find((m) => m.tenantId === user.activeTenantId)?.permissions ?? [];
    /** 只列出该调用者真正调得动的操作 —— 清单不能对只读 Key 谎称它能删产品 */
    const allowed = (m: string, p: string): boolean => {
      const key = `${m} ${p}`;
      // 任一项即可的端点（目前只有成员简表）：持其中任一权限就能调，
      // 用 every 判会把「只有 order:read 的跟单人」误判成调不动
      const anyOf = OP_ANY_PERMISSIONS[key];
      if (anyOf) return anyOf.some((r) => own.includes(r));
      const req = OP_PERMISSIONS[key];
      return !req || req.every((r) => own.includes(r));
    };

    if (effective === '1') {
      return {
        version: 1,
        notes: COMMON_NOTES,
        roleKey: user.memberships.find((m) => m.tenantId === user.activeTenantId)?.roleKey ?? 'unknown',
        yourPermissions: own,
        hint: '这是**以你的权限过滤后**的清单：不在其中的操作你调用会得到 403。',
        groups: MANIFEST.map((g) => ({ ...g, ops: g.ops.filter((o) => allowed(o.m, o.p)) })).filter((g) => g.ops.length > 0),
      };
    }

    if (full === '1') {
      return {
        version: 1, notes: COMMON_NOTES,
        groups: MANIFEST.map((g) => ({ ...g, ops: g.ops.map((o) => ({ ...o, required: OP_PERMISSIONS[`${o.m} ${o.p}`] ?? [] })) })),
      };
    }
    if (group) {
      const g = MANIFEST.find((x) => x.id === group);
      if (!g) {
        return { error: 'GROUP_NOT_FOUND', available: MANIFEST.map((x) => ({ id: x.id, name: x.name, ops: x.ops.length })) };
      }
      return { notes: COMMON_NOTES, group: g, destructive: destructiveOps().filter((d) => d.group === g.id) };
    }
    if (risk === '1') return { destructive: destructiveOps() };
    // 索引刻意做到极小：破坏性操作全表（30+ 条，每条带说明）比索引本身还大，
    // 混进来会让「每次取清单」都多付这笔 token。加了 team 组后实测 1229 → 约 250。
    return {
      version: 1,
      notes: COMMON_NOTES,
      hint: '加 ?group=<id> 取单组详情（含该组风险等级）；加 ?risk=1 取破坏性操作全表；加 ?full=1 取全量。',
      groups: MANIFEST.map((g) => ({ id: g.id, name: g.name, ops: g.ops.length })),
      destructiveCount: destructiveOps().length,
    };
  }

  // ---------- 机器账号与 Key ----------

  @RequirePermissions('tenant:member:manage')
  @Post('service-accounts')
  createServiceAccount(
    @CurrentUser() user: AuthProfile,
    @Body(new ZodValidationPipe(serviceAccountSchema)) dto: ServiceAccountDto,
  ): Promise<unknown> {
    return this.agent.createServiceAccount(this.tenantOf(user), dto.name, dto.roleKey, user.id);
  }

  @RequirePermissions('tenant:member:manage')
  @Get('service-accounts')
  listServiceAccounts(@CurrentUser() user: AuthProfile): Promise<unknown> {
    return this.agent.listServiceAccounts(this.tenantOf(user));
  }

  @RequirePermissions('tenant:member:manage')
  @Post('keys')
  createKey(@CurrentUser() user: AuthProfile, @Body(new ZodValidationPipe(apiKeySchema)) dto: ApiKeyDto): Promise<unknown> {
    const userId = dto.serviceAccountId ?? user.id;
    return this.agent.createApiKey(this.tenantOf(user), userId, dto.name, dto.ttlDays);
  }

  @RequirePermissions('tenant:member:manage')
  @Get('keys')
  listKeys(@CurrentUser() user: AuthProfile): Promise<unknown> {
    return this.agent.listApiKeys(this.tenantOf(user));
  }

  @RequirePermissions('tenant:member:manage')
  @Post('keys/:id/revoke')
  revokeKey(@CurrentUser() user: AuthProfile, @Param('id') id: string): Promise<unknown> {
    return this.agent.revokeApiKey(this.tenantOf(user), id);
  }

  // ---------- 快照与还原 ----------
  //
  // 门槛与「成员管理」同级（tenant:member:manage），不给普通成员开：
  // 快照打的是**整租户**的相关表，还原是一次整租户级回滚 ——
  // 权限低于成员管理的话，一个只读成员就能把整个租户拖回旧状态。
  // 不新增权限 action：权限清单是公开契约，多一个要同步 seed、前端名表与数据库。

  /** 打快照：整租户相关表存 JSON */
  @RequirePermissions('tenant:member:manage')
  @Post('snapshots')
  createSnapshot(@CurrentUser() user: AuthProfile, @Body(new ZodValidationPipe(snapshotSchema)) dto: SnapshotDto): Promise<unknown> {
    return this.agent.createSnapshot(this.tenantOf(user), user.id, dto.label, dto.trigger === 'auto' ? 'AUTO' : 'MANUAL');
  }

  /** 快照列表（不拉数据体） */
  @RequirePermissions('tenant:member:manage')
  @Get('snapshots')
  listSnapshots(@CurrentUser() user: AuthProfile, @Query('limit') limit?: string): Promise<unknown> {
    const n = Number(limit ?? 20);
    return this.agent.listSnapshots(this.tenantOf(user), Number.isFinite(n) && n > 0 ? Math.min(n, 100) : 20);
  }

  /** 还原到指定快照：整租户级回滚，同样要成员管理权 */
  @RequirePermissions('tenant:member:manage')
  @Post('snapshots/:id/restore')
  restore(
    @CurrentUser() user: AuthProfile,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(restoreSchema)) dto: RestoreDto,
  ): Promise<unknown> {
    return this.agent.restoreSnapshot(this.tenantOf(user), id, dto.confirm, dto.dropNewer);
  }

  // ---------- 审计查询 ----------

  /**
   * 审计列表（1.5.5 起支持「成员 × 时间 × 关键字」筛选）。
   *
   * 参数口径：
   *   q        模糊匹配 action / path / requestId（大小写不敏感）；空串等于不筛
   *   actorId  成员多选（重复传或逗号分隔）；传别家的 id 只会得到 0 行，不报 403 ——
   *            报 403 等于告诉调用方「这个 id 存在，只是不归你」，属于跨租户信息泄露
   *   from/to  YYYY-MM-DD，按 Asia/Shanghai 整天闭区间（23:59:59.999 含、次日 00:00 不含）
   *   page/pageSize 分页，pageSize 上限 100；`limit` 是老参数，继续兼容
   *
   * 性能口径：审计只保留 90 天，所以 `from` 一律被裁到保留期起点 ——
   * 不需要「查全表再过滤」，count 与分页都落在 `[tenantId, createdAt]` 与
   * 新增的 `[tenantId, actorId, createdAt]` 索引上。裁剪发生时 `rangeClamped=true`，
   * 让前端能说明「更早的记录已过期清理」，而不是假装查过。
   */
  @RequirePermissions('platform:audit:view')
  @Get('audit')
  async audit(
    @CurrentUser() user: AuthProfile,
    @Query(new ZodValidationPipe(auditQuerySchema)) q: AuditQueryDto,
  ): Promise<unknown> {
    const tenantId = this.tenantOf(user);
    const now = Date.now();
    const retentionStart = auditRetentionCutoff(now);

    const fromDate = q.from ? shanghaiDayStart(q.from) : null;
    if (q.from && !fromDate) throw new BadRequestException('INVALID_FROM_DATE: from 必须是 YYYY-MM-DD');
    const toDate = q.to ? shanghaiDayEnd(q.to) : null;
    if (q.to && !toDate) throw new BadRequestException('INVALID_TO_DATE: to 必须是 YYYY-MM-DD');
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException('INVALID_DATE_RANGE: from 不能晚于 to');
    }
    // 保留期之外没有数据（已被清理），把下界抬到保留期起点即等价于「查全表」但不会扫空
    const effectiveFrom = fromDate && fromDate.getTime() > retentionStart.getTime() ? fromDate : retentionStart;
    const rangeClamped = Boolean(fromDate && fromDate.getTime() < retentionStart.getTime());

    const actorIds = (Array.isArray(q.actorId) ? q.actorId : (q.actorId ?? '').split(','))
      .map((s) => s.trim())
      .filter(Boolean);

    /**
     * 登录 / 注册接口执行时还没有租户上下文，拦截器只能把 tenantId 记成 null。
     * 只按 tenantId 过滤会让这批记录永久不可见（连平台管理员也查不到）。
     *
     * 平台管理员（super_admin）额外带上 tenantId=null 的部署级记录；
     * 普通租户管理员仍然只看自己租户 —— 登录记录里有 actorId / IP，
     * 不能让任意租户管理员看到别的租户的登录流水。
     */
    const isPlatformAdmin = user.memberships.some((m) => m.roleKey === 'super_admin');
    const keyword = (q.q ?? '').trim();
    const where: Prisma.AuditLogWhereInput = {
      AND: [
        isPlatformAdmin ? { OR: [{ tenantId }, { tenantId: null }] } : { tenantId },
        { createdAt: { gte: effectiveFrom, lte: toDate ?? new Date(now) } },
        ...(keyword
          ? [{
            OR: [
              { action: { contains: keyword, mode: 'insensitive' as const } },
              { path: { contains: keyword, mode: 'insensitive' as const } },
              { requestId: { contains: keyword, mode: 'insensitive' as const } },
            ],
          }]
          : []),
        ...(actorIds.length > 0 ? [{ actorId: { in: actorIds } }] : []),
        ...(q.requestId ? [{ requestId: q.requestId }] : []),
        ...(q.actorKind ? [{ actorKind: q.actorKind }] : []),
      ],
    };

    const page = q.page ?? 1;
    // 兼容老调用方：只传 limit=200 时仍按 200 条返回（上限 500），不因为新增分页而少给
    const take = q.pageSize ?? Math.min(q.limit ?? 100, 500);
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        select: {
          id: true, createdAt: true, tenantId: true, actorId: true, actorKind: true, action: true, method: true,
          path: true, statusCode: true, ok: true, requestId: true, payloadDigest: true, durationMs: true, snapshotId: true,
        },
        // 同一毫秒的两条若只按时间排，翻页边界上会重复或漏行
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * take,
        take,
      }),
    ]);

    // 姓名补全：审计只存 actorId，页面要显示「张三」而不是一串 uuid。
    // 只查本页出现的 id，且只取 displayName —— 手机号这类个人信息不进审计响应。
    const actorIdsInPage = [...new Set(rows.map((r) => r.actorId).filter((v): v is string => Boolean(v)))];
    const actors = actorIdsInPage.length > 0
      ? await this.prisma.user.findMany({
        where: { id: { in: actorIdsInPage } },
        select: { id: true, displayName: true },
      })
      : [];
    const nameById = new Map(actors.map((a) => [a.id, a.displayName]));

    return {
      // count 是**本页条数**（老字段，别改语义）；总数看 total
      count: rows.length,
      total,
      page,
      pageSize: take,
      rangeClamped,
      rows: rows.map((r) => ({ ...r, actorName: r.actorId ? (nameById.get(r.actorId) ?? null) : null })),
    };
  }
}