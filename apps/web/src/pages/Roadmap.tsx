import { Card, Tag, Typography, theme as antdTheme } from 'antd';
import type { ReactNode } from 'react';
import { PageHeader } from '../components/PageHeader';
import { pageContainerStyle } from '../theme/tokens';
import {
  ROADMAP_BASELINE_VERSION,
  ROADMAP_DOMAINS,
  ROADMAP_MILESTONES,
  STATUS_COLORS,
  STATUS_LABELS,
} from '../data/roadmap';
import { CHINA_CITIES_AS_OF } from '../data/chinaCities';

const { Text, Paragraph } = Typography;

/**
 * 迭代路线图（1.8.1）。
 *
 * 为什么要有这一页：2026-11-30 对同行公开演示做的功能拆解立了 9 个能力域与四版计划，
 * 但那份文档只在本地材料里，产品里一行都看不到 —— 用户以为立项内容丢了。
 * 这页把「9 个域、现在做到哪、缺口是什么、排在哪一版」摊开，数据和
 * `apps/web/src/data/roadmap.ts` 单一来源，文档同步在 `docs/development/迭代路线图.md`。
 */
export function Roadmap(): ReactNode {
  const { token } = antdTheme.useToken();
  const counts = {
    done: ROADMAP_DOMAINS.filter((d) => d.status === 'done').length,
    partial: ROADMAP_DOMAINS.filter((d) => d.status === 'partial').length,
    planned: ROADMAP_DOMAINS.filter((d) => d.status === 'planned').length,
  };
  const border = `1px solid ${token.colorBorderSecondary}`;

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title="迭代路线图"
        description={`按 2026-11-30 的同行业务链拆解立项（9 个能力域 A–I），以 v${ROADMAP_BASELINE_VERSION} 为基线逐域对账：只写代码里真实存在的能力与缺口。`}
        extra={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Tag color="green">已实现 {counts.done}</Tag>
            <Tag color="orange">部分实现 {counts.partial}</Tag>
            <Tag>待开发 {counts.planned}</Tag>
          </div>
        )}
      />

      <Card size="small" style={{ marginBottom: 16, background: token.colorFillQuaternary, border }}>
        <Paragraph style={{ margin: 0, fontSize: 12 }}>
          地图与地理数据口径：城市清单、城市轮廓与小区边界数据截至 <Text strong>{CHINA_CITIES_AS_OF}</Text>。
          完整文档见仓库 <Text code>docs/development/迭代路线图.md</Text>；后续随版本迭代更新本页状态。
        </Paragraph>
      </Card>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 12 }}>
        {ROADMAP_DOMAINS.map((d) => (
          <Card
            key={d.code}
            size="small"
            style={{ border, background: token.colorBgContainer, minWidth: 0 }}
            title={(
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Text strong>{d.code} · {d.title}</Text>
                <Tag color={STATUS_COLORS[d.status]} style={{ marginInlineEnd: 0 }}>{STATUS_LABELS[d.status]}</Tag>
                {d.planVersion ? <Tag style={{ marginInlineEnd: 0 }}>计划 v{d.planVersion}</Tag> : <Tag style={{ marginInlineEnd: 0 }}>持续迭代</Tag>}
              </div>
            )}
          >
            <Paragraph style={{ margin: '0 0 8px', fontSize: 12 }}>{d.summary}</Paragraph>
            {d.shipped.length > 0 ? (
              <div style={{ marginBottom: 8 }}>
                <Text strong style={{ fontSize: 12 }}>已实现</Text>
                <ul style={{ margin: '4px 0 0', paddingInlineStart: 18, fontSize: 12, color: token.colorTextSecondary }}>
                  {d.shipped.map((s) => <li key={s} style={{ marginBottom: 2 }}>{s}</li>)}
                </ul>
              </div>
            ) : null}
            {d.gaps.length > 0 ? (
              <div style={{ marginBottom: 8 }}>
                <Text strong style={{ fontSize: 12 }}>缺口</Text>
                <ul style={{ margin: '4px 0 0', paddingInlineStart: 18, fontSize: 12, color: token.colorTextSecondary }}>
                  {d.gaps.map((s) => <li key={s} style={{ marginBottom: 2 }}>{s}</li>)}
                </ul>
              </div>
            ) : null}
            {d.planScope ? (
              <Text type="secondary" style={{ fontSize: 12 }}>
                {d.planVersion ? `v${d.planVersion}：` : ''}{d.planScope}
              </Text>
            ) : null}
          </Card>
        ))}
      </div>

      <Card size="small" title="版本排期" style={{ marginTop: 16, border }}>
        <div style={{ display: 'grid', gap: 10 }}>
          {ROADMAP_MILESTONES.map((m) => (
            <div key={m.version} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <Tag color="blue" style={{ marginInlineEnd: 0, minWidth: 52, textAlign: 'center' }}>v{m.version}</Tag>
              <div style={{ minWidth: 0, flex: 1 }}>
                <Text strong style={{ fontSize: 12 }}>{m.theme}</Text>
                <Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
                  能力域 {m.domains.join(' / ')} · {m.scope}
                </Text>
              </div>
            </div>
          ))}
          <Text type="secondary" style={{ fontSize: 12 }}>
            说明：立项时排的 1.3.0–1.6.0 已被 1.3.0–1.8.x 的实际迭代占用，这里以 v{ROADMAP_BASELINE_VERSION} 为基线顺延；
            每版按小版本迭代纪律单独过全量门禁与发版。
          </Text>
        </div>
      </Card>
    </div>
  );
}
