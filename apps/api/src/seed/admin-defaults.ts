/**
 * 初始管理员账号的**唯一默认值来源**。
 *
 * 为什么收在一处：这两个值本来散在四个地方 ——
 * 容器端种子（`apps/api/prisma/seed.ts`）、桌面端种子 CLI（`apps/api/src/seed/cli.ts`）、
 * 桌面端主进程（`apps/desktop/src/main.ts`，首启要按手机号查管理员、试登、弹窗告知）、
 * 运行时自证（`apps/desktop/scripts/verify-runtime.mjs`，要用它登录）。
 * 四处各写一份字面量，改一处忘一处就会出现「种进去的账号登不进去」
 * 这种只在首次启动才暴露的问题。
 *
 * 现在的口径：
 * - 本文件是唯一的字面量所在地，且**必须保持这两个示例值**（写在公开文档里）；
 * - 环境变量 `SEED_ADMIN_PHONE` / `SEED_ADMIN_PASSWORD` 优先，容器端与 CI 都用它覆盖；
 * - 桌面端与自证脚本不复制字面量，直接加载运行时里的编译产物
 *   `dist/src/seed/admin-defaults.js`（seed CLI 同目录，一定存在）。
 *
 * 生产环境不许用默认密码启动的红线在 `apps/api/src/main.ts`，
 * 判据也用这里的 `isFallbackAdminPassword()`，避免再抄一份字面量。
 *
 * 为什么是**函数**而不是常量：`apps/api/prisma/seed.ts` 里 `process.loadEnvFile()`
 * 写在 import 之后（ESM 的 import 会被提升），常量会在读 .env 之前就定格成预置值。
 * 取值推迟到调用时，才与「环境变量优先」的口径一致。
 */

/** 预置手机号：公开文档里的示例值（不是任何真实号码） */
const FALLBACK_PHONE = '13800000000';
/** 预置密码：公开文档里的示例值；生产环境未改会被启动守卫拒绝 */
const FALLBACK_PASSWORD = 'Admin@123456';

export interface AdminDefaults {
  phone: string;
  password: string;
}

/** 解析初始管理员凭据（环境变量优先，其次预置示例值） */
export function resolveAdminDefaults(): AdminDefaults {
  return {
    phone: process.env.SEED_ADMIN_PHONE?.trim() || FALLBACK_PHONE,
    password: process.env.SEED_ADMIN_PASSWORD || FALLBACK_PASSWORD,
  };
}

/** 是否仍是预置密码（生产启动守卫用） */
export function isFallbackAdminPassword(password: string): boolean {
  return password === FALLBACK_PASSWORD;
}
