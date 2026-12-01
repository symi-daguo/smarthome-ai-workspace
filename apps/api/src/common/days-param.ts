import { BadRequestException } from '@nestjs/common';

/**
 * 解析 `?beforeDays=` / `?days=` 一类的天数参数。
 *
 * - 缺省、空串、纯空白：都当作「没传」，返回 undefined，由调用方用自己的默认值。
 *   空串曾经被 `Number('')` 转成 0，把「没传」变成「立即全部回收」。
 * - 负数、非数字：直接 400。钳成 0 会把「传错了」静默变成「全删了」。
 */
export function parseDaysQuery(raw: string | undefined, code: string): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new BadRequestException(code);
  return n;
}