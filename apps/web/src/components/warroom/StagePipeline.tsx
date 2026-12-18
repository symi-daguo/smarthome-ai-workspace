import { Typography, theme as antdTheme } from 'antd';
import type { ReactNode } from 'react';
import { JOURNEY_LABELS, JOURNEY_STAGES, type JourneyStageKey } from '../../lib/journey';
import { STAGE_COLORS } from '../../lib/customerMap';

const { Text } = Typography;
const { useToken } = antdTheme;

interface StagePipelineProps {
  counts: Record<JourneyStageKey, number>;
  active: JourneyStageKey | null;
  onSelect: (stage: JourneyStageKey | null) => void;
  /** 地图数据里还没定位的房屋数：pipeline 只统计已定位的，必须说明口径 */
  unlocated: number;
}

/**
 * 8 段交付 pipeline。
 *
 * 段序与文案直接读 `lib/journey.ts`（唯一来源），不复制一份数组；
 * 数量是「当前已定位客户」按阶段归组的结果，点一段就筛选地图与列表，
 * 再点同一段取消筛选。未定位的房屋不进分布，卡片右下写明，避免数字对不上。
 */
export function StagePipeline({ counts, active, onSelect, unlocated }: StagePipelineProps): ReactNode {
  const { token } = useToken();
  return (
    <section
      style={{
        background: token.colorBgContainer,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: 12,
        padding: '14px 16px',
        minWidth: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <Text strong style={{ fontSize: 14 }}>交付 pipeline</Text>
        <Text type="secondary" style={{ fontSize: 12 }}>
          按阶段看客户分布 · 点一段筛选地图{unlocated > 0 ? `（另有 ${unlocated} 套未定位，未计入）` : ''}
          {active ? ' · 顶部 KPI 仍是全店口径，不随阶段筛选变化' : ''}
        </Text>
      </div>
      <div className="warroom-pipeline" role="list">
        {JOURNEY_STAGES.map((stage, index) => {
          const isActive = active === stage;
          return (
            <button
              key={stage}
              type="button"
              role="listitem"
              className="warroom-pipeline-step"
              aria-pressed={isActive}
              onClick={() => onSelect(isActive ? null : stage)}
              style={{
                ['--stage-color' as string]: STAGE_COLORS[stage],
                borderColor: isActive ? STAGE_COLORS[stage] : token.colorBorderSecondary,
                background: isActive ? `${STAGE_COLORS[stage]}14` : token.colorBgContainer,
              }}
            >
              <span className="warroom-pipeline-index" style={{ color: STAGE_COLORS[stage] }}>{index + 1}</span>
              <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <Text strong style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{JOURNEY_LABELS[stage]}</Text>
                <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                  {counts[stage]} 位
                </Text>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
