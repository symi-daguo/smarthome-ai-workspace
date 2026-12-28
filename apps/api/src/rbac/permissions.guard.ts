import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthProfile } from '../auth/auth.service.js';
import { AbilityFactory } from './ability.factory.js';
import { REQUIRED_PERMISSIONS_KEY } from './require-permissions.decorator.js';
import { REQUIRED_ANY_PERMISSIONS_KEY } from './require-any-permissions.decorator.js';
import type { PermissionAction } from './permissions.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly abilityFactory: AbilityFactory,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    // 两组语义不同、同时成立才算通过：
    //   required  —— 全都要（@RequirePermissions，方法级优先于类级）
    //   anyOf     —— 满足任一项（@RequireAnyPermissions）
    // 分开读的好处是「全都要 + 任选其一」这种组合能自然表达，而不是靠覆盖关系互相打架。
    const required = this.reflector.getAllAndOverride<PermissionAction[]>(REQUIRED_PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const anyOf = this.reflector.getAllAndOverride<PermissionAction[]>(REQUIRED_ANY_PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const allOk = !required || required.length === 0;
    const anyOk = !anyOf || anyOf.length === 0;
    if (allOk && anyOk) return true;

    const request = context.switchToHttp().getRequest<{ user: AuthProfile }>();
    const ability = this.abilityFactory.createForUser(request.user);
    const allowedAll = allOk || required.every((action) => ability.can(action, 'all'));
    const allowedAny = anyOk || anyOf.some((action) => ability.can(action, 'all'));
    if (!allowedAll || !allowedAny) {
      // 403 要说清缺哪个权限：机器 API Key 只报「PERMISSION_DENIED」时，调用方
      // 不知道该给服务账号配哪个角色 / 权限（尤其采集端入站失败时无人会读源码）。
      const missing = [
        ...(allowedAll ? [] : (required ?? [])),
        ...(allowedAny ? [] : [`以下任一：${(anyOf ?? []).join(' / ')}`]),
      ];
      throw new ForbiddenException({
        statusCode: 403,
        code: 'PERMISSION_DENIED',
        message: `PERMISSION_DENIED: 缺少所需权限（${missing.join('；')}）`,
        required: required ?? [],
      });
    }
    return true;
  }
}
