import { ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Segmented, Skeleton, Tooltip, Typography, theme as antdTheme } from 'antd';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TrendState } from '../../lib/warRoomTrend';
import { useTheme } from '../../theme/ThemeProvider';

const { Text } = Typography;
const { useToken } = antdTheme;

type SeriesKey = 'leads' | 'quotes' | 'deals';

/**
 * 三条线的颜色分主题取（1.7.20）：
 * 明色沿用品牌色与语义色；暗色改用提亮值，与「暗色下品牌色提亮到 #A9B4FF」的既有口径一致。
 * 对比度（对卡片底色 #FFFFFF / #141416）：明色最低 5.02，暗色最低 9.34，均高于 4.5:1。
 */
const SERIES_COLORS: Record<'light' | 'dark', Record<SeriesKey, string>> = {
  light: { leads: '#3F4AB5', quotes: '#B45309', deals: '#15803D' },
  dark: { leads: '#A9B4FF', quotes: '#FCD34D', deals: '#86EFAC' },
};

const SERIES_LABELS: Record<SeriesKey, string> = {
  leads: '客资（接单）',
  quotes: '报价',
  deals: '签约',
};

const SERIES_ORDER: SeriesKey[] = ['leads', 'quotes', 'deals'];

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
 *
 * 1.7.20：不再用 viewBox 等比缩放。390 上原来 720×180 被压到 324×81，
 * 10px 的坐标轴字实际只有 4.5px。现在实测容器宽高、按 1:1 像素坐标画，
 * SVG 里的 11px 就是屏幕上的 11px；容器高度由 CSS 给（桌面 160 / 手机 140）。
 */
export function TrendPanel({ state, days, onDaysChange, onReload }: TrendPanelProps): ReactNode {
  const { token } = useToken();
  const { resolved } = useTheme();
  const colors = SERIES_COLORS[resolved === 'dark' ? 'dark' : 'light'];
  const points = state.points;
  const totals = useMemo(
    () => SERIES_ORDER.map((key) => ({ key, total: points.reduce((sum, p) => sum + p[key], 0) })),
    [points],
  );
  const max = useMemo(() => Math.max(1, ...points.flatMap((p) => SERIES_ORDER.map((key) => p[key]))), [points]);

  /** 图表按容器实际像素画：宽度变了重算坐标，字号不再跟着缩放 */
  const chartRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 720, h: 160 });
  useEffect(() => {
    const el = chartRef.current;
    if (!el) return undefined;
    const measure = (): void => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w <= 0 || h <= 0) return;
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const W = size.w;
  const H = size.h;
  const padL = 38;
  const padR = 10;
  const padT = 12;
  const padB = 24;
  const innerW = Math.max(40, W - padL - padR);
  const innerH = Math.max(40, H - padT - padB);
  const x = (i: number): number => padL + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number): number => padT + innerH - (v / max) * innerH;

  const linePath = (key: SeriesKey): string =>
    points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');

  const areaPath = points.length
    ? `${linePath('leads')} L${x(points.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`
    : '';

  const labelEvery = days === 7 ? 1 : 5;
  const hasAny = points.some((p) => p.leads || p.quotes || p.deals);
  const showDate = (i: number): boolean => days === 7 || i % labelEvery === 0 || i === points.length - 1;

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
            <span style={{ width: 8, height: 8, borderRadius: 999, background: colors[s.key] }} />
            {SERIES_LABELS[s.key]}
            <Text strong style={{ fontSize: 13 }}>{s.total}</Text>
          </span>
        ))}
      </div>

      {state.loading ? (
        <div className="warroom-trend-chart">
          <Skeleton active title={false} paragraph={{ rows: 4 }} />
        </div>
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
          <div className="warroom-trend-chart" ref={chartRef}>
            <svg
              viewBox={`0 0 ${W} ${H}`}
              width="100%"
              height="100%"
              role="img"
              aria-label={`近 ${days} 天客资、报价、签约趋势`}
              style={{ display: 'block' }}
            >
              {[0, 0.5, 1].map((r) => {
                const gy = padT + innerH * r;
                return (
                  <g key={r}>
                    <line x1={padL} x2={W - padR} y1={gy} y2={gy} stroke={token.colorBorderSecondary} strokeWidth={1} />
                    <text x={2} y={gy + 4} fontSize={11} fill={token.colorTextTertiary}>
                      {Math.round(max * (1 - r))}
                    </text>
                  </g>
                );
              })}

              {areaPath ? <path d={areaPath} fill={colors.leads} opacity={0.08} /> : null}
              {SERIES_ORDER.map((key) => (
                <path
                  key={key}
                  d={linePath(key)}
                  fill="none"
                  stroke={colors[key]}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  opacity={key === 'deals' ? 0.95 : 1}
                />
              ))}

              {points.map((p, i) =>
                showDate(i) ? (
                  <g key={p.date}>
                    {SERIES_ORDER.map((key) => (
                      <circle key={key} cx={x(i)} cy={y(p[key])} r={2.4} fill={colors[key]}>
                        <title>{`${shortDay(p.date)} ${SERIES_LABELS[key]}：${p[key]}`}</title>
                      </circle>
                    ))}
                    <text
                      x={x(i)}
                      y={H - 7}
                      fontSize={11}
                      textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}
                      fill={token.colorTextTertiary}
                    >
                      {shortDay(p.date)}
                    </text>
                  </g>
                ) : null,
              )}
            </svg>
          </div>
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
