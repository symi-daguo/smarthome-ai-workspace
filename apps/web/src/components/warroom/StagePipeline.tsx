import { Typography, theme as antdTheme } from 'antd';
import type { ReactNode } from 'react';
import { JOURNEY_LABELS, JOURNEY_STAGES, type JourneyStageKey } from '../../lib/journey';
import { STAGE_COLORS, stageTextColor } from '../../lib/customerMap';
import { useTheme } from '../../theme/ThemeProvider';

const { Text } = Typography;
const { useToken } = antdTheme;

interface StagePipelineProps {
  counts: Record<JourneyStageKey, number>;
  active: JourneyStageKey | null;
  onSelect: (stage: JourneyStageKey | null) => void;
  /** 地图数据里还没定位的房屋数：pipeline 只统计已定位的，必须说明口径 */
  unlocated: number;
  /** 当前地图范围（城市名；null = 全国视图）：KPI 与 pipeline 同口径要写明 */
  cityName: string | null;
  /** 数据加载中：段数与高度先占位，避免数字先显示 0 再跳成真实值 */
  loading?: boolean;
}

/**
 * 8 段交付 pipeline。
 *
 * 段序与文案直接读 `lib/journey.ts`（唯一来源），不复制一份数组；
 * 数量是「当前已定位客户」按阶段归组的结果，点一段就筛选地图与列表，
 * 再点同一段取消筛选。未定位的房屋不进分布，卡片右下写明，避免数字对不上。
 *
 * 1.7.20：序号文字改用 `stageTextColor`（明暗两套，实测 16 组全部 ≥4.5:1）；
 * 每段在桌面等分、手机横滑时固定 104px —— 390 上 8 段挤成 34px 读不出来的问题由
 * `styles.css` 的断点顺序修复（基础规则的 min-width 曾写在移动断点之后，把它覆盖了）。
 */
export function StagePipeline({ counts, active, onSelect, unlocated, cityName, loading = false }: StagePipelineProps): ReactNode {
  const { token } = useToken();
  const { resolved } = useTheme();
  const isDark = resolved === 'dark';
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
          按阶段看{cityName ? ` ${cityName} ` : '全国'}的点位分布 · 点一段筛选地图并飞到匹配范围
          {unlocated > 0 ? `（另有 ${unlocated} 套未定位，未计入）` : ''}
          {/* 这句以前只在选中某段时追加（1.7.19 修 5px 抖动）：文字一长就会换行，
              整块 pipeline 跟着上下跳 5px。口径说明常驻即可，选中态由边框与底色表达。 */}
          {' · 顶部 KPI 的「交付中」与这里同口径'}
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
              <span className="warroom-pipeline-index" style={{ color: stageTextColor(stage, isDark) }}>{index + 1}</span>
              <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <Text strong style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{JOURNEY_LABELS[stage]}</Text>
                {loading ? (
                  <span className="warroom-pipeline-skeleton" aria-hidden />
                ) : (
                  <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                    {counts[stage]} 个
                  </Text>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
