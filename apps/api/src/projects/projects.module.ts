import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { ProjectsController } from './projects.controller.js';
import { ProjectsService } from './projects.service.js';

/**
 * 客户 / 房屋 / 项目读模型（1.7.4 P0）与交付链记录（1.7.7）。
 *
 * 只有 controller + service：交付链写接口只落库、不扣额度，也不走幂等键，
 * 所以不引入 BillingModule / LlmModule（与 orders 模块不同）。
 */
@Module({
  imports: [AuthModule, RbacModule],
  controllers: [ProjectsController],
  providers: [ProjectsService],
})
export class ProjectsModule {}
