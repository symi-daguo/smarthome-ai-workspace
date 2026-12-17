import { SetMetadata } from '@nestjs/common';
import type { PermissionAction } from './permissions.js';

/**
 * 「满足任一项即可」的权限装饰器。
 *
 * 为什么需要它：`@RequirePermissions` 是**全都要**（PermissionsGuard 用 every 判定），
 * 适合「改成员角色」这类既要有成员管理权、又要有角色分配权的组合动作。
 * 但有些**只读辅助接口**的诉求恰好相反：能看内容的人、或能看接单的人，
 * 都可能需要「按人筛选」的成员简表 —— 这时硬套两项就是「全都要」，等于把其中一半人挡在门外。
 *
 * 语义与 `@RequirePermissions` 并存：同时挂两个装饰器时**两个条件都要满足**
 * （一组全都要 + 一组任选其一），而不是互相覆盖。
 */
export const REQUIRED_ANY_PERMISSIONS_KEY = 'required-any-permissions';

export const RequireAnyPermissions = (...actions: PermissionAction[]) =>
  SetMetadata(REQUIRED_ANY_PERMISSIONS_KEY, actions);
