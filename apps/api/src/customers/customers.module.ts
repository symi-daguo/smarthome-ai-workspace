import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { CustomersController } from './customers.controller.js';
import { CustomersService } from './customers.service.js';

/**
 * 客户 / 房屋写入口（1.7.9）。
 *
 * 与 ProjectsModule 分开：读模型（客户目录 / 项目详情 / 阶段准入 / 交付链）在那边，
 * 这里只管「建档」这一组写动作。`CustomersService` 同时被 OrdersModule 注入 ——
 * 接单自动建档与手工建档必须走同一份手机号唯一与复用逻辑，抄两份必然长歪。
 *
 * 不引 BillingModule / LlmModule：建档不调模型、不扣额度。
 */
@Module({
  imports: [AuthModule, RbacModule],
  controllers: [CustomersController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
