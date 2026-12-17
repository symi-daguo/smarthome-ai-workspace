import { JOURNEY_LABELS, JOURNEY_STAGES, type JourneyStage } from '../orders/orders.schemas.js';

/**
 * 项目阶段准入（11 个节点）的纯函数实现。
 *
 * 为什么是纯函数而不是一张 gate 表：
 * 节点是否「可进」完全由现有数据决定（档案 / 方案页数 / 点位 / 报价状态 / 旅程 / 客户回执）。
 * 再存一张 `ProjectGate(valid, reason)` 表，就等于把同一件事记两遍 —— 一处变、一处没变时
 * 就会出现「界面说可进、接口算出来不可进」。本仓库对「标记与数据不一致」踩过坑
 * （AGENTS 第 20 条），这里坚持**只算不存**：任何时候读到的都是当下数据算出的结果。
 *
 * 节点清单沿用「档案 → 方案 → 邀约 → 成交 → 交付准备 → 水电交底 → 采购 → 安装 →
 * 调试 → 验收 → 售后」这条交付顺序；节点序号即推进顺序，不能跳。
 */
export const PROJECT_GATE_NODES = [
  'profile',
  'proposal',
  'invite',
  'deal',
  'delivery',
  'coordination',
  'purchase',
  'install',
  'commission',
  'acceptance',
  'aftersale',
] as const;

export type ProjectGateNode = (typeof PROJECT_GATE_NODES)[number];

export const PROJECT_GATE_LABELS: Record<ProjectGateNode, string> = {
  profile: '客户档案',
  proposal: '方案',
  invite: '邀约',
  deal: '成交',
  delivery: '交付准备',
  coordination: '水电交底',
  purchase: '采购',
  install: '安装',
  commission: '调试',
  acceptance: '验收',
  aftersale: '售后',
};

/** 计算节点所需的全部事实（都由调用方一次查询带出来，纯函数不碰数据库） */
export interface ProjectGateInput {
  /** 客户档案；null = 项目指向的客户已不存在（正常不该发生，按缺档案处理） */
  customer: { name: string; phone: string; wechat: string; needs: string } | null;
  /** 房屋数量（0 = 还没登记房屋） */
  houseCount: number;
  /** 各方案的页面数（只有 >0 才算「有方案内容」） */
  planPageCounts: number[];
  /** 方案上的点位总数（方案 layoutPoints 之和） */
  planPointCount: number;
  /** 关联图纸上的点位总数 */
  layoutPointCount: number;
  /** 该项目关联报价单的状态 */
  quoteStatuses: string[];
  /** 接单的交付旅程（null = 项目未关联接单记录） */
  journeyStage: string | null;
  /** 水电点位：总数与已确认数（1.7.7） */
  coordination: { total: number; confirmed: number };
  /** 采购行：总数与已到货/取消数（1.7.7） */
  purchase: { total: number; closed: number };
  /** 安装任务：总数与完成数（1.7.7） */
  install: { total: number; done: number };
  /** 调试任务：总数与完成数（1.7.7） */
  commission: { total: number; done: number };
  /** 验收记录：总数与最新一条的结论（1.7.7） */
  acceptance: { total: number; latestResult: string | null };
  /** 未关闭的售后工单数（open / processing，1.7.7） */
  aftersale: { open: number };
}


export interface ProjectGateResult {
  key: ProjectGateNode;
  label: string;
  valid: boolean;
  /** 人话原因：不通过时说明缺什么，通过时说明依据是什么 */
  reason: string;
}

/** 交付旅程下标；不在词表里的值按「还没开始」处理（脏数据不让整份结果崩掉） */
function journeyIndex(stage: string | null): number {
  if (!stage) return -1;
  return JOURNEY_STAGES.indexOf(stage as JourneyStage);
}

/** 旅程阶段的中文名（脏值原样回显，不吞掉） */
function journeyLabel(stage: string | null): string {
  if (!stage) return '未记录';
  return JOURNEY_LABELS[stage as JourneyStage] ?? stage;
}

/**
 * 算 11 个节点的 valid / reason。
 *
 * 判据只认**已落库的记录**，不看人工标记、也不默认放行：
 * 没有记录时必须返回 false 并说清缺什么 —— 「什么都没做」不能看起来像「可以进下一段」。
 * 每条判据都写在这里的注释与《架构与实现说明》里，两处口径必须一致。
 */
export function evaluateProjectGates(input: ProjectGateInput): ProjectGateResult[] {
  const nodes: ProjectGateResult[] = [];
  const push = (key: ProjectGateNode, valid: boolean, reason: string): void => {
    nodes.push({ key, label: PROJECT_GATE_LABELS[key], valid, reason });
  };

  // ① 客户档案
  const c = input.customer;
  if (!c) {
    push('profile', false, '项目未关联客户档案');
  } else if (!c.name.trim()) {
    push('profile', false, '客户档案缺少姓名');
  } else if (!c.phone.trim() && !c.wechat.trim()) {
    push('profile', false, '客户档案缺少联系方式（手机或微信至少一项）');
  } else if (!c.needs.trim()) {
    push('profile', false, '尚未记录客户需求');
  } else if (input.houseCount === 0) {
    push('profile', false, '客户名下还没有房屋');
  } else {
    push('profile', true, `客户档案完整（${input.houseCount} 套房屋，需求已记录）`);
  }

  // ② 方案
  const planPages = input.planPageCounts.reduce((a, b) => a + b, 0);
  if (input.planPageCounts.length === 0) {
    push('proposal', false, '项目下还没有方案');
  } else if (planPages === 0) {
    push('proposal', false, '方案还没有页面内容');
  } else {
    push('proposal', true, `已有 ${input.planPageCounts.length} 份方案、共 ${planPages} 页`);
  }

  // ③ 邀约：复用接单的交付旅程词表，不另建一套阶段枚举
  const idx = journeyIndex(input.journeyStage);
  const inviteIdx = JOURNEY_STAGES.indexOf('invite');
  if (idx < 0) {
    push('invite', false, '项目未关联接单记录，无法判断邀约进度');
  } else if (idx < inviteIdx) {
    push('invite', false, `交付旅程尚未进入邀约（当前「${journeyLabel(input.journeyStage)}」）`);
  } else {
    push('invite', true, `交付旅程已到「${journeyLabel(input.journeyStage)}」`);
  }

  // ④ 成交：以「客户已接受的报价单」为据，而不是靠人工标记
  if (input.quoteStatuses.includes('accepted')) {
    push('deal', true, '已有客户接受的报价单');
  } else if (input.quoteStatuses.length === 0) {
    push('deal', false, '项目下还没有报价单');
  } else {
    const states = [...new Set(input.quoteStatuses)].join(' / ');
    push('deal', false, `没有客户接受的报价单（当前：${states}）`);
  }

  // ⑤ 交付准备：点位是「可以进场」的最小依据（方案点位 + 关联图纸点位）
  const pointCount = input.planPointCount + input.layoutPointCount;
  if (pointCount > 0) {
    push('delivery', true, `已标注 ${pointCount} 个点位`);
  } else {
    push('delivery', false, '方案与图纸都还没有标注点位');
  }

  // ⑥ 水电交底：至少 1 个已确认点位（照片与备注是补充信息，不作为准入条件）
  if (input.coordination.total === 0) {
    push('coordination', false, '还没有水电点位记录');
  } else if (input.coordination.confirmed === 0) {
    push('coordination', false, `已记录 ${input.coordination.total} 个点位，但没有一个标记为已确认`);
  } else {
    push(
      'coordination',
      true,
      `已确认 ${input.coordination.confirmed} 个水电点位（共 ${input.coordination.total} 个）`,
    );
  }

  // ⑦ 采购：至少 1 条采购行，且全部到货或取消（一条没建时不算「全都到货」）
  if (input.purchase.total === 0) {
    push('purchase', false, '还没有采购行');
  } else if (input.purchase.closed < input.purchase.total) {
    const pending = input.purchase.total - input.purchase.closed;
    push('purchase', false, `还有 ${pending} 条采购行未到货或未取消（共 ${input.purchase.total} 条）`);
  } else {
    push('purchase', true, `采购行全部到货或取消（共 ${input.purchase.total} 条）`);
  }

  // ⑧ 安装 / ⑨ 调试：各自至少 1 条任务，且同类任务全部完成
  const taskNode = (
    key: 'install' | 'commission',
    label: string,
    stat: { total: number; done: number },
  ): void => {
    if (stat.total === 0) {
      push(key, false, `还没有${label}任务`);
    } else if (stat.done < stat.total) {
      push(key, false, `还有 ${stat.total - stat.done} 条${label}任务未完成（共 ${stat.total} 条）`);
    } else {
      push(key, true, `${label}任务全部完成（共 ${stat.total} 条）`);
    }
  };
  taskNode('install', '安装', input.install);
  taskNode('commission', '调试', input.commission);

  // ⑩ 验收：以验收记录的结论为准（最新一条通过才算通过）
  if (input.acceptance.total === 0) {
    push('acceptance', false, '还没有验收记录');
  } else if (input.acceptance.latestResult === 'passed') {
    push('acceptance', true, '最新一条验收记录结论为通过');
  } else {
    push(
      'acceptance',
      false,
      `最新一条验收记录结论为${input.acceptance.latestResult === 'failed' ? '不通过' : '未知'}`,
    );
  }

  // ⑪ 售后：没有未关闭工单（open / processing）。没有工单本身就是「干净」状态。
  if (input.aftersale.open > 0) {
    push('aftersale', false, `还有 ${input.aftersale.open} 个未关闭的售后工单`);
  } else {
    push('aftersale', true, '没有未关闭的售后工单');
  }

  return nodes;
}

/**
 * 由节点结果推「当前阶段」：**从第一个不通过的节点起就停**。
 *
 * 不做 `valid` 计数：节点是有顺序的，第 2 个没过而第 3 个过了（比如先有报价后有方案）
 * 时，「已通过 3 个」会把阶段报得比实际靠后。阶段只认前缀。
 */
export function projectStageOf(nodes: ProjectGateResult[]): number {
  const firstInvalid = nodes.findIndex((n) => !n.valid);
  return firstInvalid < 0 ? nodes.length : firstInvalid;
}

/** 下一步 = 第一个不通过的节点；全通过则为 null */
export function projectNextNodeOf(nodes: ProjectGateResult[]): ProjectGateResult | null {
  return nodes.find((n) => !n.valid) ?? null;
}
