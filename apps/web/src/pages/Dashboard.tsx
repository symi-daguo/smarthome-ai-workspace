import { Typography, theme } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { ActivityPanel, PendingPanel, useDashboardSummary, WelcomeHeader } from '../components/DashboardOverview';
import { AssistantDock } from '../components/warroom/AssistantDock';
import { KpiStrip } from '../components/warroom/KpiStrip';
import { MapCard } from '../components/warroom/MapCard';
import { StagePipeline } from '../components/warroom/StagePipeline';
import { TrendPanel } from '../components/warroom/TrendPanel';
import { stageOf } from '../lib/customerMap';
import { resolveMapProvider } from '../lib/mapProviders';
import { effectivePermissions } from '../lib/permissions';
import { countsByStage, customersInCity, useCustomerMap, useStoreCity, useWarRoomKpis } from '../lib/useWarRoom';
import { useWarRoomTrend } from '../lib/warRoomTrend';
import type { JourneyStageKey } from '../lib/journey';
import { PAGE_GUTTER } from '../theme/tokens';
import { useAuth } from '../store/AuthContext';

const { Text } = Typography;
const { useToken } = theme;

/**
 * 门店经营看板（1.7.13）。
 *
 * 首页是**经营概况**，不是内容创作台：
 *   顶部 6 个 KPI（今日待办 / 在跟客户 / 待报价 / 本月签约 / 交付中 / 本月客资与转化）
 *   主视觉 3D 客户地图（门店城市、国家视图含台湾、客户列表）
 *   8 段交付 pipeline + 近 7/30 天趋势 + 待办 + 最近动态
 * AI 助手收成右下角浮动入口，不再占主画面。
 *
 * 每一块都对应真实接口；没权限/没数据的区块显示「—」或整块隐藏，不编数字。
 */
export function Dashboard(): ReactNode {
  const { token } = useToken();
  const { user } = useAuth();
  const granted = useMemo<Set<string>>(() => effectivePermissions(user), [user]);
  const { summary, loading: summaryLoading, error: summaryError, reload: reloadSummary } = useDashboardSummary();
  const mapState = useCustomerMap();
  const [stageFilter, setStageFilter] = useState<JourneyStageKey | null>(null);
  const [trendDays, setTrendDays] = useState<7 | 30>(7);
  /** 点 KPI「在跟客户」：清筛选并把当前视图的全部点框进地图 */
  const [focusAllNonce, setFocusAllNonce] = useState(0);

  const allItems = useMemo(
    () => [...(mapState.data?.items ?? []), ...(mapState.data?.projectItems ?? [])],
    [mapState.data],
  );
  const { city, setCity, savedKey, saveCity, suggested, saving: citySaving, error: cityError } = useStoreCity(summary?.tenant.id, allItems);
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
    for (const it of inCity) {
      const stage = stageOf(it);
      if (stage === 'engineering') engineering += 1;
      else if (stage === 'acceptance') acceptance += 1;
    }
    return { engineering, acceptance };
  }, [inCity]);

  const { kpis, loading: kpiLoading } = useWarRoomKpis(summary, mapState.data, granted, inCity);
  const monthStart = summary?.today ? `${summary.today.slice(0, 8)}01` : null;
  const trend = useWarRoomTrend(trendDays, summary?.today ?? null, granted.has('order:read') || granted.has('quote:read'));

  return (
    <div style={{ background: token.colorBgLayout, minHeight: 'calc(100dvh - var(--app-header-height))' }}>
      <div className="warroom-page" style={{ padding: `${PAGE_GUTTER} ${PAGE_GUTTER} 40px` }}>
        <WelcomeHeader summary={summary} loading={summaryLoading} onRefresh={() => { reloadSummary(); mapState.reload(); trend.reload(); }} />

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
          cityName={city?.name ?? null}
          onStageFilter={setStageFilter}
          onShowCustomers={() => {
            setStageFilter(null);
            setFocusAllNonce((n) => n + 1);
            document.getElementById('warroom-map')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />

        <div id="warroom-map" style={{ marginBottom: 14 }}>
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
            citySaving={citySaving}
            cityError={cityError}
            stageFilter={stageFilter}
            onStageFilter={setStageFilter}
            stageCounts={counts}
            provider={provider.active}
            providerFallback={provider.fallbackReason}
            projectsUnlocated={mapState.data?.projectsUnlocated ?? 0}
            focusAllNonce={focusAllNonce}
            allItems={allItems}
            onLocationsChanged={mapState.reload}
          />
        </div>

        <div style={{ marginBottom: 14 }}>
          <StagePipeline
            counts={counts}
            active={stageFilter}
            onSelect={setStageFilter}
            unlocated={mapState.data?.unlocated ?? 0}
            cityName={city?.name ?? null}
            loading={mapState.loading}
          />
        </div>

        <div className="warroom-secondary">
          <TrendPanel state={trend} days={trendDays} onDaysChange={setTrendDays} onReload={trend.reload} />
          <PendingPanel summary={summary} loading={summaryLoading} />
        </div>

        <ActivityPanel summary={summary} loading={summaryLoading} />
      </div>
      <AssistantDock />
    </div>
  );
}
