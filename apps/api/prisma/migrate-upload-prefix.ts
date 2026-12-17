import { PrismaClient } from '@prisma/client';
import { createPgAdapter } from '../src/prisma/prisma-adapter.js';
import { migrateUploadPrefix } from '../src/media/migrate-upload-prefix.js';

/**
 * 1.3.8 数据迁移入口：把 `MediaAsset.filePath` 里的 `uploads/` 前缀去掉，并挪动物理文件。
 *
 * 容器启动链里紧跟在 `prisma migrate deploy` 之后执行（见 apps/api/Dockerfile），
 * 幂等：重复跑只会命中「还有旧值」的行，`deletedAt` 不动。
 */
// tsx 直接运行不经过 Nest ConfigModule，显式加载 monorepo 根目录 .env
if (!process.env.DATABASE_URL) {
  try {
    process.loadEnvFile('../../.env');
  } catch {
    // 根目录无 .env 时使用外部注入的环境变量（Docker / CI）
  }
}

const prisma = new PrismaClient({ adapter: createPgAdapter() });
try {
  const res = await migrateUploadPrefix(prisma as unknown as Parameters<typeof migrateUploadPrefix>[0]);
  console.log(
    `[upload-prefix] 命中 ${res.scanned} 行：改写路径 ${res.rewritten}、挪动文件 ${res.moved}、`
    + `文件缺失跳过 ${res.skippedMissing}`,
  );
} finally {
  await prisma.$disconnect();
}