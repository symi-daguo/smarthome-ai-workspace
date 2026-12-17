import { BadRequestException } from '@nestjs/common';
import { join, resolve, sep } from 'node:path';

/**
 * 产物路径规范（1.3.8）。
 *
 * 库里 `MediaAsset.filePath` 一律存**相对 UPLOAD_DIR 根目录**的路径：正斜杠、不带 `uploads/` 前缀，
 * 例如 `2026-12-01/3f2a.png`。物理位置 = `join(绝对根, filePath)`。
 * 根目录只在 `uploadRoot()` 里解析一次，别在各处自己拼 `config.get('UPLOAD_DIR')`。
 *
 * 为什么要有这条规范：1.3.7 及以前，上传接口把 `uploads/` 拼进了 filePath
 * （`uploads/2026-12-01/x.png`），于是**只有**「CWD=apps/api 且 UPLOAD_DIR=./uploads」时，
 * `join('uploads', 'uploads/2026-.../x.png')` 这条相对路径才恰好指到物理文件
 * （文件实际落在 `<根>/uploads/` 下面）。换启动目录或换挂载点就整片 404。
 */
export const LEGACY_UPLOAD_PREFIX = 'uploads/';

/** UPLOAD_DIR 配置值 → 绝对根。全系统唯一的解析点；相对值按进程 CWD 解析。 */
export function uploadRoot(uploadDir?: string | null): string {
  const raw = uploadDir?.trim();
  return resolve(raw ? raw : 'uploads');
}

/** 存储规范：统一正斜杠、去掉开头的 `./` */
export function normalizeStoredPath(filePath: string): string {
  return filePath.split('\\').join('/').replace(/^\.\//, '');
}

/**
 * 旧值判定：显式以 `uploads/` 开头即旧值。
 *
 * 刻意不看「哪个路径碰巧存在」——那种猜法在两条路径都存在时会静默读错文件，
 * 而前缀是旧代码唯一会写出的形态，判定足够明确。
 */
export function isLegacyStoredPath(filePath: string): boolean {
  return normalizeStoredPath(filePath).startsWith(LEGACY_UPLOAD_PREFIX);
}

/** 旧值 → 规范值：只裁一次前缀，其余原样保留 */
export function toCanonicalStoredPath(filePath: string): string {
  const p = normalizeStoredPath(filePath);
  return p.startsWith(LEGACY_UPLOAD_PREFIX) ? p.slice(LEGACY_UPLOAD_PREFIX.length) : p;
}

/**
 * 读写共用入口：存储值 → 绝对路径。旧值自动按兼容规则归一，并拦住路径穿越。
 *
 * 兼容规则是「显式裁前缀」，不是「先试新路径、失败再试旧路径」：
 * 迁移漏改的行照样读得到（文件已经被迁移挪到规范位置），但读哪个文件是可预期的。
 */
export function resolveStoredPath(root: string, filePath: string): string {
  const abs = join(root, toCanonicalStoredPath(filePath));
  // 必须带目录分隔符再比前缀：只比 `join(root)` 时，root=/data/uploads 与 /data/uploads-backup/x
  // 前缀确实匹配 —— `../uploads-backup/x` 经 join 归一化后正是这个形态。
  if (!abs.startsWith(root.endsWith(sep) ? root : root + sep)) {
    throw new BadRequestException('BAD_PATH');
  }
  return abs;
}