import { Module } from '@nestjs/common';
import { IdempotencyService } from '../common/idempotency.service.js';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { QuotesController, PublicQuotesController } from './quotes.controller.js';
import { QuotesService } from './quotes.service.js';

@Module({
  imports: [AuthModule, RbacModule],
  controllers: [QuotesController, PublicQuotesController],
  providers: [QuotesService, IdempotencyService],
})
export class QuotesModule {}