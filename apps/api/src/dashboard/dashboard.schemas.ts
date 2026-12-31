import { z } from 'zod';

/**
 * 首页看板布局入参（1.8.2）。
 *
 * 只校验形状（字符串数组、长度上限），合法卡片 id 的过滤放在服务层：
 * 未知 id 静默忽略而不是 400 —— 以后下掉某张卡片时，老布局仍能正常保存与读取。
 */
export const dashboardLayoutSchema = z.object({
  order: z.array(z.string().trim().max(40)).max(32),
  hidden: z.array(z.string().trim().max(40)).max(32),
});
export type DashboardLayoutDto = z.infer<typeof dashboardLayoutSchema>;
