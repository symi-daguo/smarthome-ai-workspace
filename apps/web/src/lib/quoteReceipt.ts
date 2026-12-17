/**
 * 报价客户回执的展示口径（1.5.2）。
 *
 * 门店侧与客户侧共用一份文案：两边说法不一致，客户说「我确认过了」、
 * 门店屏幕写着「未查看」，是最容易吵起来的那种不一致。
 */

export type QuoteConfirmationStatus = 'pending' | 'confirmed' | 'needs_adjustment';

export const QUOTE_RECEIPT_TEXT: Record<QuoteConfirmationStatus, string> = {
  pending: '客户未回复',
  confirmed: '客户已确认',
  needs_adjustment: '客户有疑问，申请调整',
};

export const QUOTE_RECEIPT_COLOR: Record<QuoteConfirmationStatus, string> = {
  pending: 'default',
  confirmed: 'default',
  needs_adjustment: 'orange',
};

/** 时间戳 → 「2026-12-15 14:03」；空值返回空串（调用方决定显示什么兜底文案） */
export function quoteTime(value: string | null | undefined): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
