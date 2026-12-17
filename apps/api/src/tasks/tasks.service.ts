import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module.js';
import { shanghaiDayEnd, shanghaiDayStart } from '../common/day-range.js';
import { TASK_STATUSES, type TaskListQueryDto } from './tasks.schemas.js';

/**
 * 生成任务中心的服务端实现。
 *
 * 与 `GET /api/canvas/tasks` 的分工（刻意保留两条不同口径，不是重复实现）：
 *   - `/api/canvas/tasks`：任务球用。**不分页、不筛选**，只要最近 50 条扁平数据，
 *     轮询频率高（有进行中任务时 5 秒一次），响应必须尽可能小。
 *   - `/api/tasks`（本服务）：任务中心页面用。分页 + 状态/类型筛选 + 总数，
 *     用户按页翻、按状态查历史；单次请求体更大但频率低。
 * 把两者合成一条接口，要么让任务球每 5 秒拉一次分页结构（浪费），
 * 要么让任务中心只能看到 50 条（没有历史）。所以这里按用途分成两条，
 * 并把「任务行 → 对外结构」的映射只写在本文件一处，避免两处字段漂移。
 */

/** 单条任务的对外结构（前端任务中心直接渲染，不需要再拼轮次上下文） */
export interface TaskItem {
  id: string;
  kind: string;
  status: string;
  /** 标题：优先 params.title，其次提示词首段，最后兜底 */
  title: string;
  /** 用户原样提示词（截断，避免超长提示词把响应体撑大） */
  prompt: string;
  /** 产物地址（图片/视频）；失败或未完成时为 null */
  resultUrl: string | null;
  /** 失败原因（后端已压成单行文本） */
  error: string | null;
  /** 关联的画布对话线（非画布任务为 null）—— 任务中心据此「回到现场」 */
  conversationId: string | null;
  /** 尺寸等生成参数摘要，供列表展示，不含遮罩等大字段 */
  size: string | null;
  /** 发起人 id（1.5.5：按成员筛选要能对回下拉里的选项） */
  userId: string;
  /** 发起人展示名；账号已删时为 null —— 任务行不跟着人一起消失 */
  userName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskListResult {
  items: TaskItem[];
  /** 当前筛选条件下的总条数（不是本页条数） */
  total: number;
  page: number;
  pageSize: number;
}

/** GenerationJob.params 里会被列表读取的字段（其余不取：遮罩 dataURL 可能有几百 KB） */
interface TaskParams {
  title?: string;
  prompt?: string;
  size?: string;
  conversationId?: string;
}

function toItem(job: {
  id: string;
  kind: string;
  status: string;
  userId: string;
  resultUrl: string | null;
  error: string | null;
  params: unknown;
  createdAt: Date;
  updatedAt: Date;
}, userName: string | null): TaskItem {
  const params = (job.params ?? {}) as TaskParams;
  const prompt = (params.prompt ?? '').trim();
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    title: (params.title || prompt || '生成任务').slice(0, 40),
    prompt: prompt.slice(0, 200),
    resultUrl: job.resultUrl,
    error: job.error,
    conversationId: params.conversationId ?? null,
    size: params.size ?? null,
    userId: job.userId,
    userName,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 列出本租户的任务。
   *
   * 租户隔离是**查询条件本身**（`where.tenantId` 恒为当前生效租户），不是取回后再过滤：
   * 后者一旦漏掉某个分支，就会把别家的任务带出来。这也是 smoke 里
   * 「跨租户不可见」那条断言的落点。
   *
   * 排序用 `createdAt desc, id desc`：同一毫秒创建的两条任务若只按时间排，
   * 分页边界上会重复或漏行（MySQL/PG 对相等键的相对顺序不做保证）。
   */
  async list(tenantId: string, q: TaskListQueryDto): Promise<TaskListResult> {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;

    // 日期按 Asia/Shanghai 整天闭区间：23:59:59.999 含，次日 00:00:00.000 不含。
    // 非法日期由 schema 拦（400），这里拿到的 already 是合法日历日。
    const from = q.from ? shanghaiDayStart(q.from) : null;
    const to = q.to ? shanghaiDayEnd(q.to) : null;
    if (q.from && !from) throw new BadRequestException('INVALID_FROM_DATE: from 必须是 YYYY-MM-DD');
    if (q.to && !to) throw new BadRequestException('INVALID_TO_DATE: to 必须是 YYYY-MM-DD');
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('INVALID_DATE_RANGE: from 不能晚于 to');
    }

    const userIds = (Array.isArray(q.userId) ? q.userId : (q.userId ?? '').split(','))
      .map((s) => s.trim())
      .filter(Boolean);
    // 状态多选（1.6.1）：首页「失败 / 中断」= failed,unknown,interrupted，
    // 点进去要能看到同一批行；单值走同一条路径（in 一个元素）。
    const statuses = (Array.isArray(q.status) ? q.status : (q.status ?? '').split(','))
      .map((s) => s.trim())
      .filter(Boolean);
    const badStatus = statuses.find((s) => !(TASK_STATUSES as readonly string[]).includes(s));
    if (badStatus) {
      throw new BadRequestException(`INVALID_STATUS: 未知任务状态「${badStatus}」，只允许 ${TASK_STATUSES.join('/')}`);
    }
    const keyword = (q.q ?? '').trim();

    const where: Prisma.GenerationJobWhereInput = {
      tenantId,
      ...(statuses.length > 0 ? { status: { in: statuses } } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      // 传别家的 userId 只会得到 0 行：租户条件恒在，不需要额外判 403
      ...(userIds.length > 0 ? { userId: { in: userIds } } : {}),
      ...(from || to
        ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
        : {}),
      // 关键字只匹配 params 里的 title / prompt（用户视角的「任务名」与「原话」）。
      // 不搜整份 params：size / conversationId 这些机器字段命中会让结果看起来毫无规律。
      ...(keyword
        ? {
          OR: [
            { params: { path: ['title'], string_contains: keyword, mode: 'insensitive' } },
            { params: { path: ['prompt'], string_contains: keyword, mode: 'insensitive' } },
          ],
        }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.generationJob.count({ where }),
      this.prisma.generationJob.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    // 姓名补全：只查本页出现的 userId，且只取 displayName（不把手机号带进任务列表）
    const ids = [...new Set(rows.map((r) => r.userId))];
    const users = ids.length > 0
      ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } })
      : [];
    const nameById = new Map(users.map((u) => [u.id, u.displayName]));

    return {
      items: rows.map((r) => toItem(r, nameById.get(r.userId) ?? null)),
      total,
      page,
      pageSize,
    };
  }
}
