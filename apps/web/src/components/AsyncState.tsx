import { Alert, Button, Skeleton } from 'antd';
import type { ReactNode } from 'react';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';

export interface AsyncStateProps {
  /** 首次加载 / 重新拉取中 */
  loading?: boolean;
  /** 最近一次请求的错误文案；有数据时降级成顶部提示，不打断阅读 */
  error?: string | null;
  /** 当前列表是否为空（由调用方按自己的数据源判断，组件不碰请求） */
  empty: boolean;
  /** 空态主文案 */
  emptyText: ReactNode;
  /** 空态补充说明（可选，例如「下一步该点哪里」） */
  emptyHint?: ReactNode;
  /** 错误态 / 降级提示里的「重试」回调；不传则只展示错误文案 */
  onRetry?: () => void;
  children: ReactNode;
}

/**
 * 列表页统一的加载 / 空 / 错误三态。
 *
 * 为什么要抽出来：产品中心、知识库、我的作品、任务中心、对标情报原先各写一份 ——
 * 有的只弹一条 toast 然后留一张空表（用户以为「我就是没有数据」），
 * 有的把错误铺满整页，有的连加载态都没有（白屏几百毫秒）。
 * 同一类状况在不同页面表现不同，用户就得重新学一遍「这次是坏了还是真没有」。
 *
 * 两条口径固定下来：
 * 1. **有数据时的失败不吞掉数据**：降级成一条顶部提示 + 重试，下面继续显示上次的结果；
 * 2. **空态必须说清「是真没有，还是没加载出来」**：错误优先于空态，加载优先于空态。
 *
 * 组件只负责呈现，数据怎么取、分页怎么翻仍由各页面自己决定（不改请求逻辑与分页语义）。
 */
export function AsyncState({
  loading = false,
  error = null,
  empty,
  emptyText,
  emptyHint,
  onRetry,
  children,
}: AsyncStateProps): ReactNode {
  const retryButton = onRetry ? (
    <Button size="small" onClick={onRetry}>
      重试
    </Button>
  ) : undefined;

  // 错误优先：拿不到数据时不能让「空态」替请求失败背锅
  if (error && empty) {
    return <ErrorState reason={error} onRetry={onRetry} />;
  }

  // 首次加载：用骨架占位，避免先闪一下「暂无数据」再出现列表
  if (loading && empty) {
    return <Skeleton active paragraph={{ rows: 5 }} />;
  }

  if (empty) {
    return <EmptyState title={emptyText} description={emptyHint} />;
  }

  return (
    <>
      {error ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          title="本次刷新失败，下面是上一次成功取到的数据"
          description={error}
          action={retryButton}
        />
      ) : null}
      {children}
    </>
  );
}
