import { existsSync } from 'node:fs';
import { mkdir, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  LEGACY_UPLOAD_PREFIX,
  isLegacyStoredPath,
  toCanonicalStoredPath,
  uploadRoot,
} from './upload-paths.js';

/**
 * 一次性数据迁移（1.3.8）：把存量 `uploads/...` 前缀去掉，并把物理文件挪到规范位置。
 *
 * 旧代码既把前缀写进 `filePath`，也把文件落到了 `<根>/uploads/...` 下，
 * 所以只改库不改盘等于把可用的行改成 404 —— 两步必须一起做，且顺序是**先挪文件、后改库**：
 * 中途失败时，库里还是旧值、文件已经在规范位置，读取侧裁前缀后仍读得到。
 *
 * 边界：
 *   - 只处理确实以 `uploads/` 开头的行；
 *   - 目标文件已在规范位置（重复执行/上次已挪过）→ 只改库，不重复挪；
 *   - 源与目标都不存在（上一轮清理已物理回收的软删行）→ 整行跳过，`deletedAt` 一律不动。
 */

export type UploadPrefixMigrationResult = {
  /** 命中的旧值行数 */
  scanned: number;
  /** 真正改写了 filePath 的行数 */
  rewritten: number;
  /** 额外挪动了物理文件的行数 */
  moved: number;
  /** 文件不存在而跳过的行数 */
  skippedMissing: number;
};

type MediaAssetRow = { id: string; filePath: string };

type MediaAssetDb = {
  mediaAsset: {
    findMany: (args: unknown) => Promise<MediaAssetRow[]>;
    update: (args: unknown) => Promise<unknown>;
  };
};

export async function migrateUploadPrefix(
  db: MediaAssetDb,
  opts: { root?: string; dryRun?: boolean } = {},
): Promise<UploadPrefixMigrationResult> {
  const root = opts.root ?? uploadRoot(process.env.UPLOAD_DIR);
  const rows = await db.mediaAsset.findMany({
    where: { filePath: { startsWith: LEGACY_UPLOAD_PREFIX } },
    select: { id: true, filePath: true },
  });

  const result: UploadPrefixMigrationResult = { scanned: rows.length, rewritten: 0, moved: 0, skippedMissing: 0 };
  for (const row of rows) {
    if (!isLegacyStoredPath(row.filePath)) continue;
    const canonical = toCanonicalStoredPath(row.filePath);
    const from = join(root, row.filePath);
    const to = join(root, canonical);
    if (!existsSync(to)) {
      if (!existsSync(from)) {
        // 文件早就没了（上一轮软删 + 物理回收）：跳过，不碰 deletedAt
        result.skippedMissing += 1;
        continue;
      }
      await mkdir(dirname(to), { recursive: true });
      await rename(from, to);
      result.moved += 1;
    }
    if (!opts.dryRun) {
      await db.mediaAsset.update({ where: { id: row.id }, data: { filePath: canonical } });
    }
    result.rewritten += 1;
  }
  return result;
}