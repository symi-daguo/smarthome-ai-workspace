/**
 * 报价附加费用的**表单模型**（纯类型 + 常用模板，无金额计算）。
 *
 * 1.3.13 起费用的计算与取整只在服务端 `quote-calc.ts`：页面把这里的 amount 换算成
 * 分/基点提交，金额用服务端试算结果回填。所以这个文件里**不再有** feeAmount/feesTotal ——
 * 前端再算一遍，就可能出现「屏幕 79695、导出 79694」这种对着客户说不清的事。
 */

export type FeeMode = 'fixed' | 'percent' | 'none';

export interface FeeItem {
  name: string;
  mode: FeeMode;
  /** fixed 时为金额（元）；percent 时为百分比数值（如 3 表示 3%） */
  amount: number;
}

/** 常用费用模板：门店实际高频项 */
export const FEE_TEMPLATES: { name: string; amount: number | null }[] = [
  { name: '系统对接服务费用', amount: null },
  { name: '运输费', amount: null },
  { name: '上门安装费', amount: 200 },
  { name: '综合布线费', amount: 500 },
  { name: '系统调试费', amount: 300 },
];
