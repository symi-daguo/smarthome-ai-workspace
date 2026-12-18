import { ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Segmented, Skeleton, Tooltip, Typography, theme as antdTheme } from 'antd';
import { useMemo, type ReactNode } from 'react';
import type { TrendState } from '../../lib/warRoomTrend';

const { Text } = Typography;
const { useToken } = antdTheme;

const SERIES = [
  { key: 'leads' as const, label: '客资（接单）', color: '#3F4AB5' },
  { key: 'quotes' as const, label: '报价', color: '#D97706' },
  { key: 'deals' as const, label: '签约', color: '#16A34A' },
];

interface TrendPanelProps {
  state: TrendState;
  days: 7 | 30;
  onDaysChange: (days: 7 | 30) => void;
  onReload: () => void;
}

function shortDay(date: string): string {
  const [, m, d] = date.split('-');
  return `${Number(m)}/${Number(d)}`;
}

/**
 * 近 7 / 30 天趋势。
 *
 * 没有引入图表库：这里只需要三条折线 + 面积 + 网格，SVG 三十行就够。
 * 引入 ECharts（Apache-2.0）会多 300KB+ 的包（gzip 约 100KB），
 * 而首页的主视觉是地图，趋势图是辅助 —— 用 SVG 更划算，也不增加许可审查面。
 */
export function TrendPanel({ state, days, onDaysChange, onReload }: TrendPanelProps): ReactNode {
  const { token } = useToken();
  const points = state.points;
  const totals = useMemo(
    () => SERIES.map((s) => ({ ...s, total: points.reduce((sum, p) => sum + p[s.key], 0) })),
    [points],
  );
  const max = useMemo(() => Math.max(1, ...points.flatMap((p) => SERIES.map((s) => p[s.key]))), [points]);

  // 折线坐标：留出左侧刻度与底部日期的空间
  const W = 720;
  const H = 180;
  const padL = 30;
  const padR = 8;
  const padT = 10;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const x = (i: number): number => padL + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number): number => padT + innerH - (v / max) * innerH;

  const linePath = (key: 'leads' | 'quotes' | 'deals'): string =>
    points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');

  const areaPath = points.length
    ? `${linePath('leads')} L${x(points.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`
    : '';

  const labelEvery = days === 7 ? 1 : 5;
  const hasAny = points.some((p) => p.leads || p.quotes || p.deals);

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
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <Text strong style={{ fontSize: 14 }}>经营趋势</Text>
        <Text type="secondary" style={{ fontSize: 12 }}>按更新日统计</Text>
        <span style={{ flex: 1 }} />
        <Segmented
          size="small"
          value={days}
          onChange={(v) => onDaysChange(v as 7 | 30)}
          options={[{ value: 7, label: '近 7 天' }, { value: 30, label: '近 30 天' }]}
        />
        <Tooltip title="重新拉取">
          <Button size="small" type="text" icon={<ReloadOutlined />} onClick={onReload} aria-label="刷新趋势" />
        </Tooltip>
      </div>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 6 }}>
        {totals.map((s) => (
          <span key={s.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: token.colorTextSecondary }}>
            <span style={{ width: 8, height: 8, borderRadius: 999, background: s.color }} />
            {s.label}
            <Text strong style={{ fontSize: 13 }}>{s.total}</Text>
          </span>
        ))}
      </div>

      {state.loading ? (
        <Skeleton active title={false} paragraph={{ rows: 4 }} />
      ) : state.error ? (
        <Alert
          type="warning"
          showIcon
          title="趋势数据没取到"
          description={state.error}
          action={<Button size="small" onClick={onReload}>重试</Button>}
        />
      ) : (
        <>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            width="100%"
            role="img"
            aria-label={`近 ${days} 天客资、报价、签约趋势`}
            style={{ display: 'block', overflow: 'visible' }}
          >
            {[0, 0.5, 1].map((r) => {
              const gy = padT + innerH * r;
              return (
                <g key={r}>
                  <line x1={padL} x2={W - padR} y1={gy} y2={gy} stroke={token.colorBorderSecondary} strokeWidth={1} />
                  <text x={4} y={gy + 3} fontSize={10} fill={token.colorTextTertiary}>
                    {Math.round(max * (1 - r))}
                  </text>
                </g>
              );
            })}

            {areaPath ? <path d={areaPath} fill="#3F4AB5" opacity={0.08} /> : null}
            {SERIES.map((s) => (
              <path
                key={s.key}
                d={linePath(s.key)}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                opacity={s.key === 'deals' ? 0.95 : 1}
              />
            ))}

            {points.map((p, i) =>
              (days === 7 || i % labelEvery === 0) ? (
                <g key={p.date}>
                  {SERIES.map((s) => (
                    <circle key={s.key} cx={x(i)} cy={y(p[s.key])} r={2.4} fill={s.color}>
                      <title>{`${shortDay(p.date)} ${s.label}：${p[s.key]}`}</title>
                    </circle>
                  ))}
                  <text x={x(i)} y={H - 8} fontSize={10} textAnchor="middle" fill={token.colorTextTertiary}>
                    {shortDay(p.date)}
                  </text>
                </g>
              ) : null,
            )}
          </svg>
          {!hasAny ? (
            <Text type="secondary" style={{ fontSize: 12 }}>这段时间没有新客资 / 报价记录，折线为 0 不代表数据没加载。</Text>
          ) : null}
          {state.truncated ? (
            <Text type="secondary" style={{ fontSize: 12 }}>数据量超过单次取数上限，趋势按最近 300 条明细统计。</Text>
          ) : null}
        </>
      )}
    </section>
  );
}
