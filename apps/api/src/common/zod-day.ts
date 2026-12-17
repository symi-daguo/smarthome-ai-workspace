import { z } from 'zod';

/**
 * 日历日参数（YYYY-MM-DD）的共享 schema。
 *
 * 为什么抽出来：审计、任务中心、方案列表、报价列表四处都要「按店里的那一天」筛，
 * 每处各写一份正则的话，早晚会出现「一处允许 2026-2-3、另一处要求 2026-02-03」，
 * 前端同一个 RangePicker 交上来的值在不同页面表现不一致。
 *
 * 口径（与 common/day-range.ts 一致）：
 * - 只收 `YYYY-MM-DD`；真正解析成东八区整天闭区间由 day-range.ts 负责，
 *   因为 zod 只该管形状，不该管时区换算。
 * - 空串/null 当作「没传」：用户清空日期后地址栏留下的 `from=` 应当等于不筛，
 *   而不是 400 —— 地址栏是用户可编辑的，清空是常见动作。
 */
const daySchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'DAY_FORMAT');

export const optionalDay = z.preprocess((v) => (v === '' || v === null ? undefined : v), daySchema.optional());
