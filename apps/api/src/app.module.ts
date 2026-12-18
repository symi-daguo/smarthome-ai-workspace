import { Module, RequestMethod, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.module.js';
import { AdminModule } from './admin/admin.module.js';
import { HealthModule } from './health/health.module.js';
import { BrandingModule } from './branding/branding.module.js';
import { AuthModule } from './auth/auth.module.js';
import { RbacModule } from './rbac/rbac.module.js';
import { BillingModule } from './billing/billing.module.js';
import { TenantsModule } from './tenants/tenants.module.js';
import { ContentModule } from './content/content.module.js';
import { LlmModule } from './llm/llm.module.js';
import { MediaModule } from './media/media.module.js';
import { PlansModule } from './plans/plans.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { QuotesModule } from './quotes/quotes.module.js';
import { KnowledgeModule } from './knowledge/knowledge.module.js';
import { LayoutModule } from './layout/layout.module.js';
import { AgentsModule } from './agents/agents.module.js';
import { FeedbackModule } from './feedback/feedback.module.js';
import { LightingModule } from './lighting/lighting.module.js';
import { CanvasModule } from './canvas/canvas.module.js';
// 1.4.5：生成任务中心（租户级任务列表）
import { TasksModule } from './tasks/tasks.module.js';
import { AgentModule } from './agent/agent.module.js';
import { TeamModule } from './team/team.module.js';
import { BenchmarkModule } from './benchmark/benchmark.module.js';
import { DesktopModule } from './desktop/desktop.module.js';
// 1.6.0：工作台首页概览（按权限裁剪的聚合接口）
import { DashboardModule } from './dashboard/dashboard.module.js';
// 1.7.4：客户 / 房屋 / 项目主数据 + 阶段准入；1.7.7 起含交付链记录（水电 / 采购 / 安装调试 / 验收 / 售后）
import { ProjectsModule } from './projects/projects.module.js';
// 1.7.9：客户 / 房屋写入口（接单自动建档与手工建档共用同一份逻辑）
import { CustomersModule } from './customers/customers.module.js';
// 1.7.13：客户 / 房屋 WGS84 坐标与首页地图接口
import { MapModule } from './map/map.module.js';
import { AuditInterceptor } from './agent/audit.interceptor.js';
import { securityHeaders } from './common/security-headers.js';
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    // 限流 env 可配（自部署单机默认放宽；云服务器按需收紧）
    ThrottlerModule.forRoot([
      {
        limit: Number(process.env.RATE_LIMIT_GLOBAL ?? 300),
        ttl: 60_000,
      },
    ]),
    PrismaModule,
    AdminModule,
    HealthModule,
    BrandingModule,
    AuthModule,
    RbacModule,
    BillingModule,
    TenantsModule,
    ContentModule,
    LlmModule,
    MediaModule,
    PlansModule,
    OrdersModule,
    // 1.3.9：门店报价单后端化（阶段 1：保存 + 历史 + 导出）
    QuotesModule,
    KnowledgeModule,
    LayoutModule,
    AgentsModule,
    FeedbackModule,
    LightingModule,
    CanvasModule,
    TasksModule,
    // 0.1.53：机器接入（API Key / 能力清单 / 快照还原）+ 全量审计
    AgentModule,
    // 0.1.54：团队成员与角色模板
    TeamModule,
    // 对标账号情报：配置对标账号 → 采集热门内容元数据 → AI 映射学习比对
    BenchmarkModule,
    // 桌面端设置：仅桌面单机版可用（非桌面端部署端点直接 404）
    DesktopModule,
    // 1.6.0：工作台首页概览（今日指标 / 最近方案报价 / 今日动态 / 待处理）
    DashboardModule,
    // 1.7.4：客户目录 / 项目详情 / 阶段准入 / 项目报价聚合（全部只读）
    ProjectsModule,
    // 1.7.9：客户 / 房屋写入口（POST/PATCH），接单自动建档复用同一份服务
    CustomersModule,
    // 1.7.13：客户地图（坐标写入 / 清空 / 列表 / 批量导入）
    MapModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // 全量审计：靠它兜住「以后新增的 service 又忘了写审计」这件事，逐个 service 手写是补不齐的
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule implements NestModule {
  /**
   * 安全响应头挂在这里（而不是 main.ts 的 app.use）：
   * smoke 门禁是直接 `NestFactory.create(AppModule)` 起服务的，不经过 main.ts，
   * 挂在模块里才能让门禁真的断言到这些头。
   */
  /**
   * 全局中间件挂到所有路由。
   *
   * 写法必须是 path-to-regexp v8 的**命名通配**：`'*'` 这种无名通配会被 Nest 的
   * LegacyRouteConverter 自动转成 `/api/{*path}` 并在启动日志里打一条 WARN
   * （Nest 12 + path-to-regexp 8）。`{*path}` 的括号表示「零段也匹配」，
   * 与原来的 `*` 覆盖范围一致（/api 本身与 /api/xxx 都能命中）。
   */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(securityHeaders).forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }
}
