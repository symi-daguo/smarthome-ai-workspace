import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { brandName } from './branding/branding.module.js';
import { isFallbackAdminPassword } from './seed/admin-defaults.js';

const IS_PROD = process.env.NODE_ENV === 'production';

/**
 * 应用版本（Swagger 标题右侧显示的那一个）。
 *
 * 从 package.json 读，**不写死**：版本号只允许有一个事实源，
 * 写死的结果是发版时四处版本号里唯独 Swagger 停在旧号上（本版修的就是这个）。
 *
 * 路径按**运行时**布局算：跑的是编译产物 `dist/src/main.js`，
 * 到 `apps/api/package.json` 正好上两级。源码 `src/main.ts` 虽然只差一级，
 * 但它不会被执行，不必为它迁就。
 */
const APP_VERSION = (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
).version;

/**
 * 桌面单机模式（Electron 全内嵌版）。
 *
 * 桌面端跑在**用户自己的机器**上：数据只在本机 pgdata、只监听 127.0.0.1，
 * 不存在「公网暴露 + 默认密码」的风险，而且它的产品定义就是
 * 「装完即用、默认管理员账号直接能登录」，所以必须放行预置的默认密码。
 *
 * 这个开关只由桌面端主进程注入（apps/desktop/src/api.ts），
 * 云服务器部署路径永远不会设它 —— 默认密码红线依然生效。
 */
const IS_DESKTOP = process.env.DESKTOP_MODE === '1';

async function bootstrap(): Promise<void> {
  // 生产环境禁止使用默认密钥/默认管理员密码启动（云服务器部署红线）
  if (IS_PROD) {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'change-me-in-production') {
      throw new Error('生产环境必须设置 JWT_SECRET（随机长密钥），拒绝以默认密钥启动');
    }
    // 桌面单机模式例外：预置默认密码是它的既定行为（首启弹窗会告知用户改密）
    if (!IS_DESKTOP && (!process.env.SEED_ADMIN_PASSWORD || isFallbackAdminPassword(process.env.SEED_ADMIN_PASSWORD))) {
      throw new Error('生产环境必须设置 SEED_ADMIN_PASSWORD，拒绝以默认密码启动');
    }
  }

  /**
   * 日志级别按环境收敛。
   *
   * 生产只留 warn / error：`RoutesResolver` 会把 140+ 条路由映射逐条打进 `log` 级别，
   * 那是开发期排查路由冲突用的噪音 —— 容器里 `docker logs` 全被它刷满，
   * 真正要看的错误反而找不到。
   * 开发环境保留 log（要看「模块没被加载」这类问题），debug 留给追调用链。
   */
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: IS_PROD ? ['warn', 'error'] : ['log', 'warn', 'error', 'debug'],
  });
  // 把 RoutesResolver 那条启动横幅也压掉：它走 log 级别，
  // 上面已把生产 logger 收敛到 warn/error，这里再兜一次防止框架内部直接写 console
  if (IS_PROD) Logger.overrideLogger(['warn', 'error']);

  // nginx 反代后限流按真实客户端 IP 计数（否则所有请求同算代理 IP，限流失效/误伤）
  app.set('trust proxy', 1);

  /**
   * CORS（1.7.19 收紧）。
   *
   * 上一版放过「任意 IP 源 + credentials」：只要是 `http://<四段数字>` 就放行，
   * 于是**同一内网里的任何页面**（包括别人电脑上的 dev server、被钓鱼页打开的内网地址）
   * 都能带着用户 Cookie / 凭据跨源读接口。这条白名单太宽，等于没有白名单。
   *
   * 现在的口径：
   *   - 默认**同源**：不注册 CORS 中间件。容器部署由 nginx 把 /api 同源反代，
   *     本地开发由 vite 的 `server.proxy` 同源转发 —— 两条路径都不需要跨源。
   *   - 真要跨源（前后端分域名 / 给外部工具直连）就把**完整来源**写进 `CORS_ORIGIN`（逗号分隔），
   *     只认逐字匹配，不再按「像不像 IP」放行。
   *   - `*` 在生产环境直接拒绝启动：通配来源 + credentials 会被浏览器判为非法组合，
   *     等于「要么放行所有人，要么带上登录态的请求全失败」，两种都不是能上线的状态。
   */
  const corsOrigins = (process.env.CORS_ORIGIN ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const corsAllowAll = corsOrigins.includes('*');
  if (corsAllowAll && IS_PROD) {
    throw new Error('生产环境 CORS_ORIGIN 不允许 *：通配来源与 credentials 不能同时使用，请写明允许的来源');
  }
  if (corsAllowAll) {
    // 仅开发：反映任意来源，但此时不能带凭据（浏览器安全模型规定）
    app.enableCors({ origin: true, credentials: false });
  } else if (corsOrigins.length > 0) {
    app.enableCors({
      origin: (origin, cb) => {
        // 无 Origin（curl / 服务端调用 / 同源 GET）不受 CORS 约束
        if (!origin) return cb(null, true);
        /**
         * 不在白名单就**不回 CORS 头**，而不是抛错。
         *
         * 抛错会让 cors 中间件把它交给 Nest 的异常层 → 500：
         *   - 同源 POST 也会带 `Origin`（浏览器规范要求），一旦白名单里没写自己这个来源
         *     （例如页面在 127.0.0.1 而白名单写的是 localhost），同源登录直接 500 ——
         *     把一个「策略判定」变成了「服务器故障」，且现场几乎无法归因；
         *   - 跨源未授权本就不该有响应头，浏览器会拦下，服务端不需要再报一次错。
         */
        return cb(null, corsOrigins.includes(origin));
      },
      credentials: true,
    });
  }
  const corsMode = corsAllowAll ? 'any-dev' : corsOrigins.length > 0 ? `allowlist:${corsOrigins.length}` : 'same-origin';
  app.setGlobalPrefix('api');
  // 请求体校验统一走 ZodValidationPipe（src/common/zod.pipe.ts），不引入 class-validator

  // Swagger 仅非生产暴露，避免云服务器上泄露 API 面
  if (!IS_PROD) {
    const config = new DocumentBuilder()
      .setTitle(`${brandName()} API`)
      .setVersion(APP_VERSION)
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, config));
  }

  const port = Number(process.env.PORT ?? 3080);
  /**
   * 监听地址（`HOST`）。默认 **127.0.0.1**（只监听本机）。
   *
   * 为什么默认是回环而不是原来的 0.0.0.0：这套系统装完就有一个管理员账号与一套数据库，
   * 「默认对全网开口」不该是不配置时的后果。容器部署由 compose 显式传 `HOST=0.0.0.0`
   * （容器内不绑 0.0.0.0，宿主就转发不进来），桌面端显式传 `HOST=127.0.0.1`
   * （apps/desktop/src/api.ts），两条路径都不依赖这个默认值。
   */
  const host = (process.env.HOST ?? '').trim() || '127.0.0.1';
  await app.listen(port, host);
  /**
   * 启动自证（1.7.13）：生产只留 warn/error，这一行是**唯一**能证明
   * 「起的是哪个版本、连的哪个库、模型 Key 从哪来」的地方。
   * 一行说清排障要看的事实，不逐条打印路由（那才是刷屏）；
   * 只有「环境变量里没有 Key」这种需要处置的情况才补第二行。
   */
  const keyFromEnv = Boolean(process.env.LLM_API_KEY || process.env.MiniMax_API_KEY);
  console.log(
    `[startup] ${brandName()} ${APP_VERSION} env=${process.env.NODE_ENV ?? 'development'}`
    + ` node=${process.version} listen=${host}:${port} db=${dbTarget(process.env.DATABASE_URL)}`
    + ` llmKey=${keyFromEnv ? 'env' : 'db-or-missing'} desktop=${IS_DESKTOP ? '1' : '0'}`
    + ` cors=${corsMode}`
    + ` at=${new Date().toISOString()}`,
  );
  if (!keyFromEnv) {
    console.log('[startup] 环境变量未配置 LLM_API_KEY：对话/问诊/方案生成使用「模型配置」页保存的 Key；两者都没有时业务端点回 503（LLM_KEY_MISSING）');
  }
}

/** 只回显 host:port/库名，**不带账号密码**：启动日志会被收集进日志系统 */
function dbTarget(url?: string): string {
  if (!url) return 'unset';
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || '5432'}${u.pathname}`;
  } catch {
    return 'invalid';
  }
}

void bootstrap();
