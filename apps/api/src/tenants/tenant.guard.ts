import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthProfile } from '../auth/auth.service.js';

/** 解析 X-Tenant-Id（缺省取 profile 里的默认租户），拦截跨租户访问 */
@Injectable()
export class TenantGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      user: AuthProfile;
      headers: Record<string, string | undefined>;
    }>();
    const user = request.user;
    if (!user) throw new ForbiddenException('UNAUTHENTICATED');

    // 机器凭证只能操作它自己那个租户：拿 A 的 Key 带 X-Tenant-Id 指向 B 必须被拒。
    // 这一层比「只看 memberships 是否匹配」更早、更明确 —— 后者要等到找不到成员才失败。
    if (user.apiKeyTenantId && request.headers['x-tenant-id'] && request.headers['x-tenant-id'] !== user.apiKeyTenantId) {
      throw new ForbiddenException('API_KEY_TENANT_MISMATCH');
    }

    /**
     * 生效租户 = 请求头指定，否则用 profile 里的默认租户（登录门店）。
     *
     * 1.6.2 起**只做精确查找**：指定了哪个租户就必须在 memberships 里命中，
     * 查不到直接 403。原来这里写的是「查不到就回退成员列表第一条」，
     * 等于把 A 租户的成员关系当成 B 租户的角色来授权（review B2）。
     * 默认值在 auth.service.profile() 里一次性给定，不再由守卫现场兜底。
     */
    const requestedTenantId = request.headers['x-tenant-id'] ?? user.activeTenantId;
    if (!requestedTenantId) throw new ForbiddenException('TENANT_ACCESS_DENIED');
    const membership = user.memberships.find((m) => m.tenantId === requestedTenantId);
    if (!membership) throw new ForbiddenException('TENANT_ACCESS_DENIED');

    request.user = { ...user, activeTenantId: membership.tenantId };
    return true;
  }
}
