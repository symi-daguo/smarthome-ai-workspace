import { Alert, Button, Space } from 'antd';
import type { ReactNode } from 'react';

export interface ErrorStateProps {
  /** 一句话说清失败原因（已经过 humanizeError 转成中文，不出现英文错误码） */
  reason: ReactNode;
  /** 标题，默认「加载失败」 */
  title?: ReactNode;
  /** 重试回调；不传则不显示重试按钮 */
  onRetry?: () => void;
  /** 返回回调；不传则不显示返回按钮 */
  onBack?: () => void;
  /** 返回按钮文案 */
  backText?: string;
  /** 额外动作 */
  extra?: ReactNode;
}

/**
 * 统一错误态（1.7.4）：原因 + 重试 + 返回。
 *
 * 只展示「用户能做什么」，不把 `PROJECT_NOT_FOUND` 这类英文 code 直接铺在界面上；
 * 后端 code 仍保留在控制台与反馈记录里，排查时看得到。
 */
export function ErrorState({
  reason,
  title = '加载失败',
  onRetry,
  onBack,
  backText = '返回',
  extra,
}: ErrorStateProps): ReactNode {
  const actions = [
    onRetry ? <Button key="retry" size="small" type="primary" onClick={onRetry}>重试</Button> : null,
    onBack ? <Button key="back" size="small" onClick={onBack}>{backText}</Button> : null,
    extra ? <span key="extra">{extra}</span> : null,
  ].filter(Boolean);

  return (
    <Alert
      type="error"
      showIcon
      title={title}
      description={reason}
      action={actions.length ? <Space wrap size={8}>{actions}</Space> : undefined}
    />
  );
}
