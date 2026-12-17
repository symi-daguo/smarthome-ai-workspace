import { z } from 'zod';
import { optionalDay } from '../common/zod-day.js';

/**
 * 任务状态枚举：与 `GenerationJob.status` 的取值对齐。
 *
 * 为什么不只留 pending/running/done/failed：
 * 后端在「扣了额度但没拿到结果」时会写 `unknown`（结果待核对），
 * 服务重启会留下 `interrupted`，用户可取消的记为 `canceled`。
 * 这几种状态对用户的含义完全不同（能不能再点一次），列表如果一律显示「失败」，
 * 用户会以为没扣钱就重试，反而多扣一次。
 */
export const TASK_STATUSES = ['pending', 'running', 'done', 'failed', 'unknown', 'interrupted', 'canceled'] as const;

/** 任务类型：与 `GenerationJob.kind` 对齐（画布目前只产出 image，video 为预留位） */
export const TASK_KINDS = ['image', 'video'] as const;

/** 分页上限：一页最多 100 条，够表格渲染，也不会让单次响应体失控 */
const MAX_PAGE_SIZE = 100;

export const taskListQuerySchema = z.object({
  /**
   * 状态筛选（1.6.1 起支持多选）：`status=failed,unknown,interrupted` 或重复传。
   * 单值写法不变；取值合法性与错误码在 service 里逐项校验（逗号串没法交给 z.enum）。
   */
  status: z.union([z.string(), z.array(z.string())]).optional(),
  kind: z.enum(TASK_KINDS).optional(),
  /** 关键字：在 params 的 title / prompt 里模糊匹配（大小写不敏感）；空串等于不筛 */
  q: z.string().trim().max(200).optional(),
  /** 按发起人筛选：可重复传 userId=a&userId=b，也可逗号分隔 */
  userId: z.union([z.string(), z.array(z.string())]).optional(),
  /** 创建日期闭区间（Asia/Shanghai 整天） */
  from: optionalDay,
  to: optionalDay,
  // 查询串里都是字符串，必须 coerce 成数字；非数字会在这里直接 400，不往下传 NaN
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional(),
});

export type TaskListQueryDto = z.infer<typeof taskListQuerySchema>;
