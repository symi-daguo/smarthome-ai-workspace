import { Typography, theme } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { ActivityAndPending, useDashboardSummary, WelcomeHeader } from '../components/DashboardOverview';
import { AssistantPanel } from '../components/warroom/AssistantPanel';
import { KpiStrip } from '../components/warroom/KpiStrip';
import { MapCard } from '../components/warroom/MapCard';
import { StagePipeline } from '../components/warroom/StagePipeline';
import { stageOf } from '../lib/customerMap';
import { resolveMapProvider } from '../lib/mapProviders';
import { effectivePermissions } from '../lib/permissions';
import { countsByStage, customersInCity, useCustomerMap, useStoreCity, useWarRoomKpis } from '../lib/useWarRoom';
import type { JourneyStageKey } from '../lib/journey';
import { PAGE_GUTTER } from '../theme/tokens';
import { useAuth } from '../store/AuthContext';

const { Text } = Typography;
const { useToken } = theme;

/**
 * 门店作战台（1.7.13）。
 *
 * 1.7.12 及以前，首页是一个「AI 对话工作台」：欢迎语、指标、大输入卡、最近方案/报价。
 * 对话很好用，但门店每天的真实问题是「今天先跟谁、货在哪、到哪一步了」——
 * 这些信息在一屏里看不到。本版把首页重排成作战台：
 *
 *   顶部 5 个 KPI（今日待办 / 在跟客户 / 待报价 / 本月签约 / 交付中）
 *   主视觉 3D 客户地图（阶段着色、聚合、搜索 flyTo、点标记出客户卡片）
 *   右侧 AI 助手（原有对话与快捷指令整体搬过来，能力不减）
 *   下方 8 段交付 pipeline（点一段筛选地图）+ 今日动态 / 待处理事项
 *
 * 对话状态仍然由 ChatStore 持有，切到别的页面再回来不会丢。
 */
export function Dashboard(): ReactNode {
  const { token } = useToken();
  const { user } = useAuth();
  const granted = useMemo<Set<string>>(() => effectivePermissions(user), [user]);
  const { summary, loading: summaryLoading, error: summaryError, reload: reloadSummary } = useDashboardSummary();
  const mapState = useCustomerMap();
  const [stageFilter, setStageFilter] = useState<JourneyStageKey | null>(null);

  const allItems = useMemo(() => mapState.data?.items ?? [], [mapState.data]);
  const { city, setCity, savedKey, saveCity, suggested } = useStoreCity(summary?.tenant.id, allItems);
  const provider = useMemo(() => resolveMapProvider(), []);

  const inCity = useMemo(() => customersInCity(allItems, city), [allItems, city]);
  const items = useMemo(
    () => (stageFilter ? inCity.filter((it) => stageOf(it) === stageFilter) : inCity),
    [inCity, stageFilter],
  );
  const counts = useMemo(() => countsByStage(inCity), [inCity]);
  const delivering = useMemo(() => {
    let engineering = 0;
    let acceptance = 0;
    for (const it of allItems) {
      const stage = stageOf(it);
      if (stage === 'engineering') engineering += 1;
      else if (stage === 'acceptance') acceptance += 1;
    }
    return { engineering, acceptance };
  }, [allItems]);

  const { kpis, loading: kpiLoading } = useWarRoomKpis(summary, mapState.data, granted);
  const monthStart = summary?.today ? `${summary.today.slice(0, 8)}01` : null;

  return (
    <div style={{ background: token.colorBgLayout, minHeight: 'calc(100dvh - var(--app-header-height))' }}>
      <div style={{ width: '100%', margin: '0 auto', padding: `${PAGE_GUTTER} ${PAGE_GUTTER} 32px` }}>
        <WelcomeHeader summary={summary} loading={summaryLoading} onRefresh={() => { reloadSummary(); mapState.reload(); }} />

        {summaryError ? (
          <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: -8, marginBottom: 12 }}>
            概览数据本次没取到：{summaryError}
          </Text>
        ) : null}

        <KpiStrip
          kpis={kpis}
          loading={kpiLoading || (summaryLoading && !summary)}
          monthStart={monthStart}
          today={summary?.today ?? null}
          delivering={delivering}
          onStageFilter={setStageFilter}
        />

        <div className="warroom-main">
          <div className="warroom-main-left" id="warroom-map">
            <MapCard
              items={items}
              located={mapState.data?.located ?? 0}
              unlocated={mapState.data?.unlocated ?? 0}
              total={mapState.data?.total ?? 0}
              loading={mapState.loading}
              error={mapState.error}
              demo={mapState.demo}
              onRetry={mapState.reload}
              onLoadDemo={mapState.loadDemo}
              city={city}
              onCityChange={setCity}
              savedCityKey={savedKey}
              suggestedCity={suggested}
              onSaveStoreCity={saveCity}
              stageFilter={stageFilter}
              onStageFilter={setStageFilter}
              provider={provider.active}
              providerFallback={provider.fallbackReason}
            />
            <StagePipeline counts={counts} active={stageFilter} onSelect={setStageFilter} unlocated={mapState.data?.unlocated ?? 0} />
          </div>
          <AssistantPanel />
        </div>

        <ActivityAndPending summary={summary} loading={summaryLoading} />
      </div>
    </div>
  );
}
