import { z } from 'zod';

/**
 * 客户目录入参。
 *
 * 分页用 `limit + offset` 而不是游标：客户目录要显示「共 N 位客户」并支持跳到第几页，
 * 而 keyset 分页给不出总数（报价单列表用游标是因为它只往下翻）。
 * `q` 同时搜姓名、手机号、小区 —— 门店找客户就是这三种问法。
 */
export const customerListQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
});

export type CustomerListQueryDto = z.infer<typeof customerListQuerySchema>;
