import { Typography } from 'antd';
import type { ReactNode } from 'react';
import { SPACE, TYPE } from '../theme/tokens';

const { Title, Paragraph } = Typography;

/**
 * 页面骨架的页头：标题 + 一句说明 + 主操作。
 *
 * 全站同类页面共用这一个组件，间距与字阶不再各页手写；
 * 标题必须是 h1（读屏器与「按标题跳转」的入口），视觉字号由 token 固定。
 */
export function PageHeader({ title, description, extra }: { title: string; description?: string; extra?: ReactNode }): ReactNode {
  return (
    <header
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: SPACE.lg,
        flexWrap: 'wrap',
        marginBottom: SPACE.xl,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <Title
          level={1}
          style={{
            margin: 0,
            fontSize: `clamp(${TYPE.pageTitle}px, 1.8vw, 26px)`,
            fontWeight: 600,
            lineHeight: 1.35,
            letterSpacing: '-0.01em',
          }}
        >
          {title}
        </Title>
        {description ? (
          <Paragraph type="secondary" style={{ margin: `${SPACE.xs}px 0 0`, maxWidth: 780, fontSize: TYPE.body }}>
            {description}
          </Paragraph>
        ) : null}
      </div>
      {extra ? (
        <div
          style={{
            flex: '1 1 auto',
            minWidth: 0,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: SPACE.sm,
          }}
        >
          {extra}
        </div>
      ) : null}
    </header>
  );
}
