import { ArrowDownOutlined, ArrowUpOutlined, EyeInvisibleOutlined, EyeOutlined, SettingOutlined } from '@ant-design/icons';
import { App as AntApp, Button, Tooltip, Typography, theme } from 'antd';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityPanel, PendingPanel, useDashboardSummary, WelcomeHeader } from '../components/DashboardOverview';
import { AssistantDock } from '../components/warroom/AssistantDock';
import { KpiStrip } from '../components/warroom/KpiStrip';
import { MapCard } from '../components/warroom/MapCard';
import { StagePipeline } from '../components/warroom/StagePipeline';
import { TrendPanel } from '../components/warroom/TrendPanel';
import { stageOf } from '../lib/customerMap';
import {
  defaultLayout,
  fetchDashboardLayout,
  moveWidget,
  saveDashboardLayout,
  type DashboardLayoutPayload,
} from '../lib/dashboardLayout';
import { resolveMapProvider } from '../lib/mapProviders';
import { effectivePermissions } from '../lib/permissions';
import {
  countsByStage,
  customersInCity,
  useCityBoundary,
  useCustomerMap,
  useStoreCity,
  useWarRoomKpis,
} from '../lib/useWarRoom';
import { useWarRoomTrend } from '../lib/warRoomTrend';
import type { JourneyStageKey } from '../lib/journey';
import { PAGE_GUTTER } from '../theme/tokens';
import { useAuth } from '../store/AuthContext';

const { Text } = Typography;
const { useToken } = theme;

/** 卡片在 12 栏栅格里的跨度：趋势 7 + 待办 5 并排，其余整行（窄屏由 CSS 统一压成整行） */
const WIDGET_SPAN: Record<string, number> = {
  kpi: 12,
  map: 12,
  pipeline: 12,
  trend: 7,
  pending: 5,
  activity: 12,
};

/**
 * 门店经营看板（1.7.13；1.8.2 起首页布局可自定义并按用户存服务端）。
 *
 * 首页是**经营概况**，不是内容创作台：
 *   顶部 6 个 KPI（今日待办 / 在跟客户 / 待报价 / 本月签约 / 交付中 / 本月客资与转化）
 *   主视觉 3D 客户地图（门店城市、覆盖圈 + 雷达扫描、客户圆点全量显示、城市轮廓、小区）
 *   8 段交付 pipeline + 近 7/30 天趋势 + 待办 + 最近动态
 * AI 助手收成右下角浮动入口，不再占主画面。
 *
 * **首页布局不写死**：六张卡片（核心指标 / 客户地图 / 交付进度 / 趋势 / 待处理事项 / 最近动态）
 * 的顺序与显隐由「自定义首页布局」调整，读写 `GET/PUT /api/dashboard/layout`（按登录用户存
 * `UserPreference`）。换浏览器、换设备都保持；Agent 也通过同一对接口管理这份偏好。
 *
 * 每一块都对应真实接口；没权限/没数据的区块显示「—」或整块隐藏，不编数字。
 */
export function Dashboard(): ReactNode {
  const { token } = useToken();
  const { message } = AntApp.useApp();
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

  /**
   * 城市轮廓 / 覆盖半径（1.8.2）：以门店城市中心为圆心、覆盖整个市域轮廓的圆。
   * 首页按这个半径筛本城客户（远郊也算本城），地图用同一份轮廓画轮廓与覆盖圈。
   */
  const { boundary: cityBoundary, boundaryNote, coverageKm } = useCityBoundary(city);

  const inCity = useMemo(() => customersInCity(allItems, city, coverageKm), [allItems, city, coverageKm]);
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

  // ---------- 首页布局（按用户存服务端） ----------
  const [layoutData, setLayoutData] = useState<DashboardLayoutPayload>(() => defaultLayout());
  const [editing, setEditing] = useState(false);
  const [layoutSaving, setLayoutSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchDashboardLayout()
      .then((res) => {
        if (alive) setLayoutData(res);
      })
      .catch(() => {
        // 读不到（接口故障/离线）就按默认顺序显示，不阻断首页；保存失败时会明确提示
      });
    return () => {
      alive = false;
    };
  }, []);

  const commitLayout = useCallback((next: DashboardLayoutPayload['layout']): void => {
    const prev = layoutData.layout;
    setLayoutData((cur) => ({ ...cur, layout: next }));
    setLayoutSaving(true);
    saveDashboardLayout(next)
      .then((res) => {
        if (res?.layout) setLayoutData((cur) => ({ ...cur, layout: res.layout }));
      })
      .catch((e: unknown) => {
        setLayoutData((cur) => ({ ...cur, layout: prev }));
        message.error((e as Error).message || '首页布局没保存成功');
      })
      .finally(() => setLayoutSaving(false));
  }, [layoutData.layout, message]);

  const widgetLabel = useMemo(() => {
    const map: Record<string, string> = {};
    for (const w of layoutData.widgets) map[w.id] = w.label;
    return map;
  }, [layoutData.widgets]);

  const visibleOrder = useMemo(
    () => layoutData.layout.order.filter((id) => !layoutData.layout.hidden.includes(id)),
    [layoutData.layout],
  );
  const hiddenIds = useMemo(
    () => layoutData.layout.order.filter((id) => layoutData.layout.hidden.includes(id)),
    [layoutData.layout],
  );

  const renderWidget = (id: string): ReactNode => {
    switch (id) {
      case 'kpi':
        return (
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
        );
      case 'map':
        return (
          <div id="warroom-map">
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
              cityBoundary={cityBoundary}
              coverageKm={coverageKm}
              boundaryNote={boundaryNote}
            />
          </div>
        );
      case 'pipeline':
        return (
          <StagePipeline
            counts={counts}
            active={stageFilter}
            onSelect={setStageFilter}
            unlocated={mapState.data?.unlocated ?? 0}
            cityName={city?.name ?? null}
            loading={mapState.loading}
          />
        );
      case 'trend':
        return <TrendPanel state={trend} days={trendDays} onDaysChange={setTrendDays} onReload={trend.reload} />;
      case 'pending':
        return <PendingPanel summary={summary} loading={summaryLoading} />;
      case 'activity':
        return <ActivityPanel summary={summary} loading={summaryLoading} />;
      default:
        return null;
    }
  };

  return (
    <div style={{ background: token.colorBgLayout, minHeight: 'calc(100dvh - var(--app-header-height))' }}>
      <div className="warroom-page" style={{ padding: `${PAGE_GUTTER} ${PAGE_GUTTER} 40px` }}>
        <WelcomeHeader summary={summary} loading={summaryLoading} onRefresh={() => { reloadSummary(); mapState.reload(); trend.reload(); }} />

        <div className="dash-layout-bar">
          <Button
            size="small"
            type={editing ? 'primary' : 'default'}
            icon={editing ? <EyeOutlined /> : <SettingOutlined />}
            onClick={() => setEditing((v) => !v)}
            loading={layoutSaving && !editing}
          >
            {editing ? '完成布局设置' : '自定义首页布局'}
          </Button>
          {editing ? (
            <Text type="secondary" style={{ fontSize: 12 }}>
              用上下按钮调整卡片顺序，点「隐藏」收起来；布局按你的账号保存，换设备也生效
            </Text>
          ) : null}
        </div>

        {editing && hiddenIds.length > 0 ? (
          <div className="dash-hidden-bar">
            <Text style={{ fontSize: 12 }}>已隐藏：</Text>
            {hiddenIds.map((id) => (
              <Button
                key={id}
                size="small"
                icon={<EyeOutlined />}
                onClick={() => commitLayout({ ...layoutData.layout, hidden: layoutData.layout.hidden.filter((h) => h !== id) })}
              >
                显示「{widgetLabel[id] ?? id}」
              </Button>
            ))}
          </div>
        ) : null}

        {summaryError ? (
          <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: -8, marginBottom: 12 }}>
            概览数据本次没取到：{summaryError}
          </Text>
        ) : null}

        <div className="dash-grid">
          {visibleOrder.map((id, index) => (
            <section
              key={id}
              className="dash-widget"
              data-widget={id}
              style={{ gridColumn: `span ${editing ? 12 : WIDGET_SPAN[id] ?? 12}` }}
            >
              {editing ? (
                <div className="dash-widget-edit">
                  <Text strong style={{ fontSize: 12 }}>{index + 1}. {widgetLabel[id] ?? id}</Text>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <Tooltip title="上移">
                      <Button
                        size="small"
                        icon={<ArrowUpOutlined />}
                        aria-label={`上移 ${widgetLabel[id] ?? id}`}
                        disabled={index === 0}
                        onClick={() => commitLayout({ ...layoutData.layout, order: moveWidget(layoutData.layout.order, id, -1, layoutData.layout.hidden) })}
                      />
                    </Tooltip>
                    <Tooltip title="下移">
                      <Button
                        size="small"
                        icon={<ArrowDownOutlined />}
                        aria-label={`下移 ${widgetLabel[id] ?? id}`}
                        disabled={index === visibleOrder.length - 1}
                        onClick={() => commitLayout({ ...layoutData.layout, order: moveWidget(layoutData.layout.order, id, 1, layoutData.layout.hidden) })}
                      />
                    </Tooltip>
                    <Button
                      size="small"
                      icon={<EyeInvisibleOutlined />}
                      onClick={() => commitLayout({ ...layoutData.layout, hidden: [...layoutData.layout.hidden, id] })}
                    >
                      隐藏
                    </Button>
                  </div>
                </div>
              ) : null}
              {renderWidget(id)}
            </section>
          ))}
        </div>
      </div>
      <AssistantDock />
    </div>
  );
}
