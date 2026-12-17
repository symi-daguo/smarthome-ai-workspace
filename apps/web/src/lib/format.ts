/**
 * 展示层格式化工具（时间 / 金额）。
 *
 * 这些函数此前在多个页面各写一份，输出格式与取整口径容易长歪。
 * 统一放在这里：调用方只传样式，不再复制 `padStart` 与 `toLocaleString`。
 * 只做显示换算，不参与任何金额计算 —— 金额计算在服务端。
 */

/** 时间显示样式（与改造前各页面的输出逐字一致） */
export type TimeStyle =
  | 'md-hms' // MM-DD HH:mm:ss
  | 'md-hm' // M-DD HH:mm
  | 'ymd-hm' // YYYY-MM-DD HH:mm
  | 'slash-md-hm'; // MM/DD HH:mm

/**
 * 格式化时间。
 *
 * 非法值原样返回字符串输入（时间戳转出来的非法值返回空串），
 * 与各页面改造前的兜底行为一致：宁可显示原始值，也不要显示 Invalid Date。
 */
export function formatTime(value: number | string, style: TimeStyle = 'ymd-hm'): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return typeof value === 'string' ? value : '';
  const p = (n: number): string => String(n).padStart(2, '0');
  const month = p(d.getMonth() + 1);
  const date = p(d.getDate());
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  switch (style) {
    case 'md-hms':
      return `${month}-${date} ${hm}:${p(d.getSeconds())}`;
    case 'md-hm':
      return `${d.getMonth() + 1}-${date} ${hm}`;
    case 'slash-md-hm':
      return `${month}/${date} ${hm}`;
    default:
      return `${d.getFullYear()}-${month}-${date} ${hm}`;
  }
}

/**
 * 分 → 两位小数的元（不带货币符号）。
 *
 * 只用于显示：先截断取整到分，再除 100，不做四舍五入 —— 与改造前一致。
 */
export function formatYuan(cents: number): string {
  return (Math.trunc(Number(cents || 0)) / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
