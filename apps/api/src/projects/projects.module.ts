import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { ProjectsController } from './projects.controller.js';
import { ProjectsService } from './projects.service.js';

/**
 * 客户 / 房屋 / 项目只读读模型（1.7.4 P0）。
 *
 * 只有 controller + service：没有写接口、没有幂等键、没有额度消耗，
 * 所以不引入 BillingModule / LlmModule（与 orders 模块不同）。
 */
@Module({
  imports: [AuthModule, RbacModule],
  controllers: [ProjectsController],
  providers: [ProjectsService],
})
export class ProjectsModule {}
