import { z } from 'zod';
import { optionalDay } from '../common/zod-day.js';

export const docTypeSchema = z.enum(['product', 'meeting', 'generic']);

/**
 * 已入库文档列表查询（1.5.9）：q 匹配标题 / 来源标识（文件名、链接、纪要标题）；
 * 日期按 `updatedAt`（列表显示的就是更新时间）。不带分页参数时仍返回旧数组。
 */
export const documentsListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  from: optionalDay,
  to: optionalDay,
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});
export type DocumentsListQueryDto = z.infer<typeof documentsListQuerySchema>;

export const urlExtractSchema = z.object({
  docType: docTypeSchema.default('product'),
  url: z.string().url('请输入合法的 URL').max(2000),
});
export type UrlExtractDto = z.infer<typeof urlExtractSchema>;

export const transcriptExtractSchema = z.object({
  docType: z.enum(['product', 'meeting', 'generic']).default('meeting'),
  title: z.string().max(100).optional(),
  text: z.string().min(20, '纪要内容至少 20 个字符').max(200_000),
});
export type TranscriptExtractDto = z.infer<typeof transcriptExtractSchema>;

export const confirmExtractionSchema = z.object({
  fields: z.record(z.string(), z.string().max(2000)),
  action: z.enum(['confirm', 'reject']).default('confirm'),
});
export type ConfirmExtractionDto = z.infer<typeof confirmExtractionSchema>;
