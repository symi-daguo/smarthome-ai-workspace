import {
  AimOutlined,
  BulbFilled,
  BulbOutlined,
  CloseOutlined,
  CompassOutlined,
  EnvironmentOutlined,
  ExpandOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { Alert, Button, Empty, Input, Segmented, Select, Skeleton, Spin, Switch, Tag, Tooltip, Typography, theme as antdTheme } from 'antd';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { JOURNEY_LABELS, JOURNEY_STAGES, journeyIndex, type JourneyStageKey } from '../../lib/journey';
import { nextStepOf, searchCustomers, STAGE_COLORS, stageOf, type MapCustomer } from '../../lib/customerMap';
import {
  CITY_PRESETS,
  CITY_VIEW,
  COUNTRY_BOUNDS,
  COUNTRY_VIEW,
  MAP_THEME,
  attributionOf,
  providerById,
  type CityPreset,
  type MapProviderMeta,
  type MapTheme,
} from '../../lib/mapProviders';
import { useTheme } from '../../theme/ThemeProvider';
import type { MapView } from './WarRoomMap';

/**
 * 地图库按需加载（maplibre-gl 约 1.2MB）：首屏先出 KPI / 列表 / AI 助手，
 * 地图 chunk 到了再挂载 —— 不让一个只为一块区域服务的库拖慢整页可交互时间。
 */
const WarRoomMap = lazy(() => import('./WarRoomMap').then((m) => ({ default: m.WarRoomMap })));

const { Text } = Typography;
const { useToken } = antdTheme;

interface MapCardProps {
  /** 已按城市 / 阶段 / 搜索过滤后的客户（地图与列表都用这一份） */
  items: MapCustomer[];
  /** 当前筛选前的总数与定位情况（用于说明「筛掉了多少」） */
  located: number;
  unlocated: number;
  total: number;
  loading: boolean;
  error: string | null;
  demo: boolean;
  onRetry: () => void;
  onLoadDemo: () => void;
  city: CityPreset | null;
  onCityChange: (key: string | null) => void;
  /** 已保存的门店城市 key（null = 还没保存过） */
  savedCityKey: string | null;
  /** 按本店客户分布推断出的建议城市（只在没有保存过时展示） */
  suggestedCity: CityPreset | null;
  onSaveStoreCity: () => void;
  stageFilter: JourneyStageKey | null;
  onStageFilter: (stage: JourneyStageKey | null) => void;
  provider: MapProviderMeta;
  providerFallback: string | null;
}

/** 视口断点：需求口径是 1280 / 768，与 antd 的 xl/md 不完全一致，单独判断 */
function useMediaQuery(query: string): boolean {
  const [hit, setHit] = useState(() => (typeof window === 'undefined' ? false : window.matchMedia(query).matches));
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = (e: MediaQueryListEvent): void => setHit(e.matches);
    media.addEventListener('change', onChange);
    setHit(media.matches);
    return () => media.removeEventListener('change', onChange);
  }, [query]);
  return hit;
}

/** 客户点包络（含门店点），用于 fitBounds */
function boundsOf(city: CityPreset, items: MapCustomer[]): [[number, number], [number, number]] {
  let minLng = city.lng;
  let maxLng = city.lng;
  let minLat = city.lat;
  let maxLat = city.lat;
  for (const it of items) {
    minLng = Math.min(minLng, it.longitude);
    maxLng = Math.max(maxLng, it.longitude);
    minLat = Math.min(minLat, it.latitude);
    maxLat = Math.max(maxLat, it.latitude);
  }
  const padLng = Math.max((maxLng - minLng) * 0.12, 0.008);
  const padLat = Math.max((maxLat - minLat) * 0.12, 0.008);
  return [[minLng - padLng, minLat - padLat], [maxLng + padLng, maxLat + padLat]];
}

function centroidOf(city: CityPreset, items: MapCustomer[]): [number, number] {
  if (items.length === 0) return [city.lng, city.lat];
  const lng = items.reduce((sum, it) => sum + it.longitude, 0) / items.length;
  const lat = items.reduce((sum, it) => sum + it.latitude, 0) / items.length;
  return [lng, lat];
}

/**
 * 城市视图。
 *
 * 默认落在客户重心的 3D 街区视图（z14）：低一档就没有建筑挤出，3D 只剩一个平面。
 * 想看全城用工具条上的「全城」按钮 —— 那时只显示聚合圈，不假装有 3D 建筑。
 */
function viewOf(city: CityPreset | null, items: MapCustomer[], animate: boolean, nonce: number, fitAll = false): MapView {
  if (!city) {
    // 全国视图用 bounds：宽屏（1920/2560/3840）下也把中国全图铺满，而不是缩在中间
    return {
      lng: COUNTRY_VIEW.lng,
      lat: COUNTRY_VIEW.lat,
      zoom: COUNTRY_VIEW.zoom,
      pitch: COUNTRY_VIEW.pitch,
      bearing: COUNTRY_VIEW.bearing,
      animate,
      nonce,
      bounds: COUNTRY_BOUNDS,
    };
  }
  if (items.length > 1 && fitAll) {
    return {
      lng: city.lng,
      lat: city.lat,
      zoom: CITY_VIEW.zoom,
      pitch: CITY_VIEW.pitch,
      bearing: CITY_VIEW.bearing,
      animate,
      nonce,
      bounds: boundsOf(city, items),
    };
  }
  const [lng, lat] = centroidOf(city, items);
  // 3D 建筑（OpenFreeMap liberty）从 z14 起才有挤出；z15 左右单体建筑才看得清
  return { lng, lat, zoom: 15.1, pitch: CITY_VIEW.pitch, bearing: CITY_VIEW.bearing, animate, nonce };
}

/** 8 段进度：小方块，当前段高亮；不用第二套图表库 */
function StageDots({ stage }: { stage: JourneyStageKey }): ReactNode {
  const index = journeyIndex(stage);
  return (
    <div style={{ display: 'flex', gap: 3 }} aria-label={`当前阶段：${JOURNEY_LABELS[stage]}`}>
      {JOURNEY_STAGES.map((s, i) => (
        <Tooltip key={s} title={JOURNEY_LABELS[s]}>
          <span
            style={{
              width: 16,
              height: 5,
              borderRadius: 3,
              background: i <= index ? STAGE_COLORS[s] : 'var(--warroom-stage-off)',
              opacity: i === index ? 1 : i < index ? 0.8 : 0.35,
            }}
          />
        </Tooltip>
      ))}
    </div>
  );
}

/**
 * 门店地图卡。
 *
 * 布局按需求的三档断点：
 *   ≥1280 —— 地图是主视觉，列表在地图下方；
 *   768–1279 —— 地图 + 列表上下排；
 *   <768 —— 列表优先，地图用分段控件切换（不把 300px 高的地图塞在列表前面挡路）。
 */
export function MapCard({
  items,
  located,
  unlocated,
  total,
  loading,
  error,
  demo,
  onRetry,
  onLoadDemo,
  city,
  onCityChange,
  savedCityKey,
  suggestedCity,
  onSaveStoreCity,
  stageFilter,
  onStageFilter,
  provider,
  providerFallback,
}: MapCardProps): ReactNode {
  const { token } = useToken();
  const navigate = useNavigate();
  const { resolved, setMode } = useTheme();
  const isDark = resolved === 'dark';
  const mapTheme: MapTheme = isDark ? 'dark' : 'light';
  const isNarrow = !useMediaQuery('(min-width: 768px)');
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  // 城市底图不可达（离网 / 内网 / 瓦片源故障）时切本地示意底图，不留白屏
  const [tileFallback, setTileFallback] = useState(false);
  const effectiveProvider: MapProviderMeta = tileFallback ? providerById('placeholder') : provider;
  const [mobilePanel, setMobilePanel] = useState<'list' | 'map'>('list');
  const [view, setView] = useState<MapView>(() => viewOf(city, [], false, 0));
  const [fitAll, setFitAll] = useState(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // 城市变化（含首次推断出来）→ 飞过去；城市由上层持有，这里只跟随
  const cityKey = city?.key ?? null;
  useEffect(() => {
    setFitAll(false);
    setView((prev) => viewOf(city, itemsRef.current, prev.nonce > 0, prev.nonce + 1));
    // 换城市 / 换主题都重新给底图一次机会：上一处不可达不代表这一处不可达
    setTileFallback(false);
  }, [cityKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => searchCustomers(items, search), [items, search]);
  const selected = useMemo(() => filtered.find((it) => it.houseId === selectedId) ?? null, [filtered, selectedId]);

  const flyToCustomer = useCallback((item: MapCustomer) => {
    setSelectedId(item.houseId);
    setView((prev) => ({
      lng: item.longitude,
      lat: item.latitude,
      zoom: Math.max(CITY_VIEW.zoom, 14.6),
      pitch: CITY_VIEW.pitch,
      bearing: CITY_VIEW.bearing,
      animate: true,
      nonce: prev.nonce + 1,
    }));
    if (isNarrow) setMobilePanel('map');
  }, [isNarrow]);

  const onSubmitSearch = useCallback(() => {
    if (filtered.length === 0) return;
    // 多个命中时定位第一个，其余留在下方列表里，不静默丢掉搜索结果
    flyToCustomer(filtered[0]);
  }, [filtered, flyToCustomer]);

  const resetView = useCallback(() => {
    setView((prev) => viewOf(city, items, true, prev.nonce + 1, fitAll));
  }, [city, items, fitAll]);

  const showAll = useCallback(() => {
    setFitAll(true);
    setView((prev) => viewOf(city, items, true, prev.nonce + 1, true));
  }, [city, items]);

  const trailItems = useMemo(
    () => filtered.filter((it) => it.nextAction && it.nextAction.trim()).slice(0, 6),
    [filtered],
  );

  const t = token;
  const border = `1px solid ${t.colorBorderSecondary}`;

  const toolbar = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <Input
        allowClear
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onPressEnter={onSubmitSearch}
        prefix={<SearchOutlined style={{ color: t.colorTextTertiary }} />}
        placeholder="搜索客户 / 小区 / 地址"
        style={{ width: isNarrow ? '100%' : 240 }}
        aria-label="搜索客户、小区或地址"
      />
      <Select
        value={city?.key ?? 'country'}
        onChange={(v) => onCityChange(v === 'country' ? null : v)}
        style={{ minWidth: 132 }}
        options={[
          { value: 'country', label: '全国（含台湾省）' },
          ...CITY_PRESETS.map((c) => ({ value: c.key, label: c.name })),
        ]}
        aria-label="门店城市"
      />
      {city && savedCityKey === city.key ? (
        <Tag style={{ marginInlineEnd: 0 }}>门店城市</Tag>
      ) : null}
      {!savedCityKey && suggestedCity ? (
        <Tooltip title={`按本店客户分布推断：${suggestedCity.name}。保存后下次进入直接定位到这里`}>
          <Button size="small" onClick={onSaveStoreCity}>建议门店城市：{suggestedCity.name}</Button>
        </Tooltip>
      ) : null}
      <Tooltip title={reducedMotion ? '系统已开启「减少动态效果」，自动旋转不可用' : '开启后地图缓慢自转（默认关闭）'}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: t.colorTextSecondary }}>
          <CompassOutlined />
          自动旋转
          <Switch size="small" checked={autoRotate} disabled={reducedMotion} onChange={setAutoRotate} />
        </span>
      </Tooltip>
      <Tooltip title="回到当前城市（或全国）视角">
        <Button size="small" icon={<ExpandOutlined />} onClick={resetView} aria-label="复位视角">复位</Button>
      </Tooltip>
      {city ? (
        <Tooltip title="把本店在这个城市的客户全部框进视野">
          <Button size="small" icon={<AimOutlined />} onClick={showAll} aria-label="全城视图">全城</Button>
        </Tooltip>
      ) : null}
      <Tooltip title={isDark ? '切换到浅色主题' : '切换到深色主题'}>
        <Button
          size="small"
          icon={isDark ? <BulbFilled /> : <BulbOutlined />}
          onClick={() => setMode(isDark ? 'light' : 'dark')}
          aria-label="切换昼夜主题"
        >
          {isDark ? '白天' : '夜间'}
        </Button>
      </Tooltip>
    </div>
  );

  const list = (
    <div style={{ maxHeight: isNarrow ? 'none' : 300, overflowY: isNarrow ? 'visible' : 'auto', borderTop: border, paddingTop: 10 }}>
      {filtered.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={(
            <Text type="secondary" style={{ fontSize: 12 }}>
              {search ? `没有匹配「${search}」的客户` : city ? `${city.name} 还没有已定位的客户` : '还没有已定位的客户'}
            </Text>
          )}
          style={{ margin: '10px 0' }}
        >
          {unlocated > 0 ? (
            <Text type="secondary" style={{ fontSize: 12 }}>
              还有 {unlocated} 套房屋没有坐标，可在客户详情里补上
            </Text>
          ) : null}
        </Empty>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: isNarrow ? '1fr' : 'repeat(auto-fill, minmax(320px, 1fr))', gap: 8 }}>
          {filtered.map((it) => {
            const stage = stageOf(it);
            const active = selectedId === it.houseId;
            return (
              <button
                key={it.houseId}
                type="button"
                onClick={() => flyToCustomer(it)}
                className="warroom-customer-row"
                aria-pressed={active}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 10,
                  background: active ? t.colorFillTertiary : 'transparent',
                  border: `1px solid ${active ? t.colorBorder : 'transparent'}`,
                  cursor: 'pointer',
                  textAlign: 'left',
                  minWidth: 0,
                }}
              >
                <span
                  aria-hidden
                  style={{ width: 8, height: 8, borderRadius: 999, background: STAGE_COLORS[stage], flex: 'none' }}
                />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <Text strong style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {it.customerName}
                    </Text>
                    <Tag style={{ marginInlineEnd: 0, color: STAGE_COLORS[stage], borderColor: STAGE_COLORS[stage] }}>
                      {JOURNEY_LABELS[stage]}
                    </Tag>
                  </span>
                  <Text type="secondary" style={{ display: 'block', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {it.community || it.address || '未填小区'}
                    {it.projectName ? ` · ${it.projectName}` : ''}
                  </Text>
                </span>
                <AimOutlined style={{ color: t.colorTextTertiary, flex: 'none' }} />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  const mapArea = (
    <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', border, background: MAP_THEME[mapTheme].ocean }}>
      <Suspense
        fallback={(
          <div className="warroom-map-canvas" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Spin description="正在加载地图…">
              <div style={{ width: 1, height: 1 }} />
            </Spin>
          </div>
        )}
      >
        <WarRoomMap
          items={filtered}
          selectedId={selectedId}
          onSelect={(it) => setSelectedId(it?.houseId ?? null)}
          provider={effectiveProvider}
          mode={city ? 'city' : 'country'}
          theme={mapTheme}
          view={view}
          city={city}
          trailItems={trailItems}
          autoRotate={autoRotate}
          reducedMotion={reducedMotion}
          onReady={() => setMapError(null)}
          onError={(msg) => setMapError(msg)}
          onTileFallback={() => {
            setTileFallback(true);
            // 降级后把本城客户整体框进视野：没有实景瓦片时，逐个街区看没有意义
            setView((prev) => viewOf(city, items, true, prev.nonce + 1, true));
          }}
        />
      </Suspense>
      {/* 地图内左下角的源署名：MapLibre 自带的 attribution 之外再给一句可读的中文说明 */}
      <div
        style={{
          position: 'absolute',
          left: 8,
          bottom: 8,
          padding: '2px 8px',
          borderRadius: 6,
          background: isDark ? 'rgba(8,8,10,.62)' : 'rgba(255,255,255,.78)',
          color: t.colorTextTertiary,
          fontSize: 10,
          lineHeight: 1.6,
          pointerEvents: 'none',
          maxWidth: 'calc(100% - 120px)',
        }}
      >
        {effectiveProvider.id === 'tianditu' ? attributionOf(effectiveProvider) : city && !tileFallback ? (
          <>
            城市底图 © <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a>
            {' · '}数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap 贡献者</a>
            {'（ODbL）'}
          </>
        ) : (
          <>
            全国视图：中国轮廓 © Natural Earth（公有领域）· 十段线 ©{' '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap 贡献者</a>
            {'（ODbL）'}
          </>
        )}
      </div>
      {mapError ? (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: isDark ? 'rgba(8,8,10,.72)' : 'rgba(255,255,255,.86)', padding: 16 }}>
          <Alert
            type="warning"
            showIcon
            title="地图渲染失败"
            description={mapError}
            action={<Button size="small" onClick={onRetry}>重新加载</Button>}
          />
        </div>
      ) : null}
      {selected ? (
        <div
          style={{
            position: 'absolute',
            top: 10,
            right: 10,
            width: isNarrow ? 'calc(100% - 20px)' : 320,
            maxHeight: 'calc(100% - 20px)',
            overflowY: 'auto',
            background: t.colorBgElevated,
            border,
            borderRadius: 12,
            boxShadow: t.boxShadowSecondary,
            padding: '12px 14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Text strong style={{ fontSize: 15 }}>{selected.customerName}</Text>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                <Tag style={{ marginInlineEnd: 0, color: STAGE_COLORS[stageOf(selected)], borderColor: STAGE_COLORS[stageOf(selected)] }}>
                  {JOURNEY_LABELS[stageOf(selected)]}
                </Tag>
                <Text type="secondary" style={{ fontSize: 12 }}>{selected.phone}</Text>
              </div>
            </div>
            <Button size="small" type="text" icon={<CloseOutlined />} onClick={() => setSelectedId(null)} aria-label="关闭客户卡片" />
          </div>
          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <Text style={{ fontSize: 12 }}>
              <EnvironmentOutlined style={{ marginInlineEnd: 6, color: t.colorTextTertiary }} />
              {selected.community || '未填小区'}{selected.address ? ` · ${selected.address}` : ''}
            </Text>
            <Text style={{ fontSize: 12 }}>
              项目：{selected.projectName || <Text type="secondary" style={{ fontSize: 12 }}>还没有关联项目</Text>}
            </Text>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
              <StageDots stage={stageOf(selected)} />
              <Text type="secondary" style={{ fontSize: 11 }}>8 段进度</Text>
            </div>
            <Text style={{ fontSize: 12, color: t.colorText }}>
              下一步：{nextStepOf(selected)}
            </Text>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
            <Button
              size="small"
              type="primary"
              onClick={() => navigate(selected.projectId ? `/projects/${selected.projectId}` : `/projects/new?customerId=${selected.customerId}`)}
            >
              {selected.projectId ? '进入工作区' : '建项目'}
            </Button>
            <Button
              size="small"
              disabled={!selected.projectId}
              title={selected.projectId ? '生成报价' : '先创建项目'}
              onClick={() => navigate(`/quote?projectId=${selected.projectId}`)}
            >
              报价
            </Button>
            <Button
              size="small"
              disabled={!selected.projectId}
              title={selected.projectId ? '打开方案' : '先创建项目'}
              onClick={() => navigate(`/plan?projectId=${selected.projectId}`)}
            >
              方案
            </Button>
            <Button
              size="small"
              disabled={!selected.projectId}
              title={selected.projectId ? '点位布局' : '先创建项目'}
              onClick={() => navigate(`/device-layout?projectId=${selected.projectId}`)}
            >
              点位
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );

  return (
    <section
      style={{
        background: t.colorBgContainer,
        border,
        borderRadius: 12,
        padding: 14,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        minWidth: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text strong style={{ fontSize: 14 }}>客户地图</Text>
          <Tag color={demo ? 'orange' : undefined} style={{ marginInlineEnd: 0 }}>
            {demo ? '示例数据' : `已定位 ${located} · 未定位 ${unlocated}`}
          </Tag>
          {demo ? <Text type="secondary" style={{ fontSize: 12 }}>示例数据不参与业务写操作</Text> : null}
          <Tooltip
            title={`${effectiveProvider.note} 授权：${effectiveProvider.licensing}`}
          >
            <Tag style={{ marginInlineEnd: 0 }}>{effectiveProvider.label}</Tag>
          </Tooltip>
          {providerFallback ? (
            <Tooltip title={providerFallback}>
              <Tag color="warning" style={{ marginInlineEnd: 0 }}>未接入持牌底图</Tag>
            </Tooltip>
          ) : null}
        </div>
        {stageFilter ? (
          <Button size="small" type="link" onClick={() => onStageFilter(null)}>清除阶段筛选</Button>
        ) : null}
      </div>

      {providerFallback ? (
        <Alert
          type="info"
          showIcon
          title="当前是示意底图，不是最终底图"
          description={`${providerFallback}。示意轮廓含台湾省、香港特别行政区、澳门特别行政区、海南省与南海诸岛十段线；接入合规底图源后国界、注记与 3D 建筑由底图源提供。`}
        />
      ) : null}

      {tileFallback ? (
        <Alert
          type="warning"
          showIcon
          title="城市底图源暂时连不上，已切换为本地示意底图"
          description="城市级实景瓦片暂无地图数据（离网或内网时属正常现象）；客户标记、搜索、卡片与筛选不受影响，联网后可重试。"
          action={<Button size="small" onClick={() => setTileFallback(false)}>重试底图</Button>}
        />
      ) : null}

      {toolbar}

      {error ? (
        <Alert
          type="warning"
          showIcon
          title="客户地图数据没取到"
          description={error}
          action={(
            <div style={{ display: 'flex', gap: 6 }}>
              <Button size="small" onClick={onRetry}>重试</Button>
              <Button size="small" type="link" onClick={onLoadDemo}>查看示例数据</Button>
            </div>
          )}
        />
      ) : null}

      {loading && !error ? (
        <div style={{ display: 'grid', gap: 8 }}>
          <Skeleton active title={false} paragraph={{ rows: 6 }} />
        </div>
      ) : (
        <>
          {!city ? (
            <Text type="secondary" style={{ fontSize: 11 }}>
              全国视图：本地中国轮廓含大陆 31 个省级行政区、台湾省、香港特别行政区、澳门特别行政区、海南省，并画南海诸岛十段线；
              南海诸岛逐岛要素暂无地图数据，审图号矢量尚未接入，正式发布前替换为 2023 版标准地图。
            </Text>
          ) : null}
          {isNarrow ? (
            <Segmented
              block
              value={mobilePanel}
              onChange={(v) => setMobilePanel(v as 'list' | 'map')}
              options={[
                { value: 'list', label: `客户列表 ${filtered.length}` },
                { value: 'map', label: '地图' },
              ]}
            />
          ) : null}
          {isNarrow ? (
            mobilePanel === 'map' ? mapArea : list
          ) : (
            <>
              {mapArea}
              {list}
            </>
          )}
          {!isNarrow && filtered.length > 0 ? (
            <Text type="secondary" style={{ fontSize: 12 }}>
              本店共 {total} 套房屋，当前显示 {filtered.length} 套 · 点击圆点或列表定位；圈越大代表该处客户越多。
              {city ? ' 城市视图为 3D 街区，点「全城」可看全部客户。' : ''}
              {stageFilter ? ` 已按「${JOURNEY_LABELS[stageFilter]}」筛选。` : ''}
            </Text>
          ) : null}
          {demo ? (
            <Button size="small" onClick={onRetry}>回到真实数据</Button>
          ) : null}
        </>
      )}
    </section>
  );
}
