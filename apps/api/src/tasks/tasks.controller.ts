import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { taskListQuerySchema, type TaskListQueryDto } from './tasks.schemas.js';
import { TasksService } from './tasks.service.js';

/**
 * 生成任务中心（V1.4.5）。
 *
 * 只读接口：任务由画布/出图流程写入，任务中心负责「看得见、查得到」，
 * 不提供重试或取消 —— 那两条要处理额度归属（重试是否再扣一次、取消是否退款），
 * 混进一个列表接口里会让「看一眼」变成「不小心又花一笔」。
 *
 * 权限沿用 content:read：能看素材库的人就能看自己的任务；
 * 与素材不同，这里只返回**本租户**的行（`where.tenantId` 是查询条件本身）。
 */
@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  /**
   * 分页 + 状态/类型筛选，按创建时间倒序。
   *
   * 时间倒序而不是「进行中的排前面」：任务中心的第一诉求是「我刚才那条跑完没有」，
   * 最新创建的就是最相关的；状态筛选交给用户按需点。
   */
  @RequirePermissions('content:read')
  @Get()
  list(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Query(new ZodValidationPipe(taskListQuerySchema)) q: TaskListQueryDto,
  ) {
    return this.tasks.list(user.activeTenantId as string, q);
  }
}
