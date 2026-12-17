import { AbilityBuilder, createMongoAbility, type MongoAbility } from '@casl/ability';
import { Injectable } from '@nestjs/common';
import type { AuthProfile } from '../auth/auth.service.js';
import { WRITE_IMPLIES_READ } from './permissions.js';

export type AppAbility = MongoAbility<[string, string]>;

@Injectable()
export class AbilityFactory {
  createForUser(user: AuthProfile): AppAbility {
    /**
     * 只认 activeTenantId 精确命中的那条成员关系（1.6.2，fail-closed）。
     *
     * 原来查不到会回退 memberships[0]：一个属于 A 租户、却把 activeTenantId 指向 B
     * （或成员关系已被移除）的账号，会拿到 A 的角色权限去操作 B 的数据。
     * 现在查不到就是「没有任何规则」，与 PermissionsGuard 一起把请求拒掉。
     */
    const membership = user.activeTenantId
      ? user.memberships.find((m) => m.tenantId === user.activeTenantId)
      : undefined;
    const { can, rules } = new AbilityBuilder<AppAbility>(createMongoAbility);
    for (const permission of membership?.permissions ?? []) {
      can(permission, 'all');
      // 写权限隐含读权限：没有这条，角色定义得为每个资源重复写两遍 read，
      // 而且会出现「能改却看不到」这种反直觉的权限组合。
      // 规则只有这一处定义（permissions.ts 的 WRITE_IMPLIES_READ），不要散落到别处。
      const implied = WRITE_IMPLIES_READ[permission];
      if (implied) can(implied, 'all');
    }
    return createMongoAbility(rules);
  }
}
