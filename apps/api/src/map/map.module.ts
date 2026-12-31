import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { GeoService } from './geo.service.js';
import { MapController } from './map.controller.js';
import { MapService } from './map.service.js';

/**
 * 客户地图（1.7.13）。
 *
 * 只有 controller + service：坐标换算与落库都不调模型、不扣额度，
 * 所以不引入 BillingModule / LlmModule。
 */
@Module({
  imports: [AuthModule, RbacModule],
  controllers: [MapController],
  providers: [MapService, GeoService],
})
export class MapModule {}
