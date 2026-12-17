import { Empty, Space, Typography } from 'antd';
import type { ReactNode } from 'react';
import { SPACE } from '../theme/tokens';

const { Text } = Typography;

export interface EmptyStateProps {
  /** 一句话说明「这里本来会有什么」 */
  title: ReactNode;
  /** 补充说明：为什么是空的、下一步该做什么 */
  description?: ReactNode;
  /** 主操作（如「去接单建档」） */
  primaryAction?: ReactNode;
  /** 次操作（如「清除筛选」） */
  secondaryAction?: ReactNode;
  /** 卡片内嵌时用 compact，整页空态用默认 */
  compact?: boolean;
}

/**
 * 统一空态（1.7.6 黑白体系）。
 *
 * 空态固定三段结构 —— 说明 + 下一步动作 + 可选次操作；
 * 只写「暂无数据」会让用户分不清是真没有、还是筛掉了、还是没加载出来。
 */
export function EmptyState({
  title,
  description,
  primaryAction,
  secondaryAction,
  compact = false,
}: EmptyStateProps): ReactNode {
  return (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      style={{ margin: compact ? `${SPACE.lg}px 0` : `${SPACE.xxl + SPACE.sm}px 0` }}
      description={
        <div style={{ maxWidth: 520, margin: '0 auto' }}>
          <Text style={{ fontSize: 14 }}>{title}</Text>
          {description ? (
            <Text type="secondary" style={{ fontSize: 12.5, display: 'block', marginTop: 6, lineHeight: 1.7 }}>
              {description}
            </Text>
          ) : null}
        </div>
      }
    >
      {primaryAction || secondaryAction ? (
        <Space wrap size={8} style={{ marginTop: 4 }}>
          {primaryAction}
          {secondaryAction}
        </Space>
      ) : null}
    </Empty>
  );
}
