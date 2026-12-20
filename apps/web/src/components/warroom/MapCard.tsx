import {
  AimOutlined,
  CloseOutlined,
  CompassOutlined,
  EnvironmentOutlined,
  ExpandOutlined,
  InfoCircleOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { Alert, Button, Empty, Input, Popover, Segmented, Select, Skeleton, Spin, Switch, Tag, Tooltip, Typography, theme as antdTheme } from 'antd';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { JOURNEY_LABELS, JOURNEY_STAGES, journeyIndex, type JourneyStageKey } from '../../lib/journey';
import { nextStepOf, searchCustomers, STAGE_COLORS, stageOf, stageTextColor, type MapCustomer } from '../../lib/customerMap';
import { boundsOfPoints, boundsToLngLat, otherCityMatches } from '../../lib/mapFocus';
import {
  CITY_PRESETS,
  CITY_VIEW,
  COUNTRY_BOUNDS,
  COUNTRY_VIEW,
  MAP_THEME,
  attributionOf,
  cityOfPoint,
  providerById,
  type CityPreset,
  type MapProviderMeta,
  type MapTheme,
} from '../../lib/mapProviders';
import { useTheme } from '../../theme/ThemeProvider';
import { useAuth } from '../../store/AuthContext';
import { effectivePermissions } from '../../lib/permissions';
import { hasWebgl2 } from '../../lib/mapCapability';
import { LocationDialog, type LocationPoint } from './LocationDialog';
import { Map2D } from './Map2D';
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
  /** 当前范围内 8 段的人数（与 pipeline 同一份，图例用来显示数量） */
  stageCounts: Record<JourneyStageKey, number>;
  provider: MapProviderMeta;
  providerFallback: string | null;
  /** 门店城市正在保存（服务端持久化） */
  citySaving: boolean;
  /** 城市读取/保存失败的原因：读失败时按缓存显示，写失败已退回原值 */
  cityError: string | null;
  /** 未定位项目数（项目口径，与房屋 unlocated 分开） */
  projectsUnlocated: number;
  /** 外部要求把地图复位到「全部客户」的触发器（KPI 在跟客户） */
  focusAllNonce: number;
  /** 全部已定位的房屋（不受城市 / 阶段 / 搜索筛选影响）；「补坐标」用它判断预填 */
  allItems: MapCustomer[];
  /** 坐标保存后回调：上层重新拉 `/api/map/customers`，标记立即更新 */
  onLocationsChanged: () => void;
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

/**
 * 城市视图。
 *
 * 进城市时落在**门店城市中心**的 3D 街区视图（z15 左右、pitch 52）：
 * 这是「同一租户换设备 / 重新登录后地图仍以该城市为中心」的口径，
 * 不因为客户分布偏向城西就把中心挪走（那样两台设备看到的中心还不一样）。
 * 想看全部客户点「全城」（只显示聚合，不假装有 3D 建筑）。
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
  return { lng: city.lng, lat: city.lat, zoom: 15.1, pitch: CITY_VIEW.pitch, bearing: CITY_VIEW.bearing, animate, nonce };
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
  stageCounts,
  provider,
  providerFallback,
  citySaving,
  cityError,
  projectsUnlocated,
  focusAllNonce,
  allItems,
  onLocationsChanged,
}: MapCardProps): ReactNode {
  const { token } = useToken();
  const navigate = useNavigate();
  const { resolved } = useTheme();
  const { user } = useAuth();
  const canWrite = useMemo(() => effectivePermissions(user).has('order:write'), [user]);
  const isDark = resolved === 'dark';
  const mapTheme: MapTheme = isDark ? 'dark' : 'light';
  const isNarrow = !useMediaQuery('(min-width: 768px)');
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  /** 3D 瓦片是否仍在加载：只影响一条提示，不改变画布尺寸 */
  const [tilesLoading, setTilesLoading] = useState(false);
  // 城市底图不可达（离网 / 内网 / 瓦片源故障）时切本地示意底图，不留白屏
  const [tileFallback, setTileFallback] = useState(false);
  const effectiveProvider: MapProviderMeta = tileFallback ? providerById('placeholder') : provider;
  const [mobilePanel, setMobilePanel] = useState<'list' | 'map'>('list');
  /**
   * WebGL2 能力（1.7.17）：决定走 MapLibre 3D 还是 SVG 2D。
   *
   * 先探测再决定渲染哪个组件 —— 3D 组件是 lazy 加载的，
   * 不支持时**连 chunk 都不会拉**（maplibre-gl 约 1.2MB，拉下来只会换来一条报错）。
   * 运行期也可能变（用户中途关掉硬件加速），所以留着 setWebgl2 给 3D 侧回退。
   */
  const [webgl2, setWebgl2] = useState(() => hasWebgl2());
  /**
   * 相机控制权（1.7.18，3D 与 2D 同一口径）。
   *
   * - 切城市 / 复位 / 全城 / 补坐标选点：**始终**跟随，并把标记清零；
   * - KPI / pipeline / 阶段 / 搜索：只在**未接管**时跟随；接管后只改筛选结果，不动机位；
   * - 点标记、点折叠标记：不算接管，也不动机位。
   *
   * 3D 由 MapLibre 的 dragstart/zoomstart（带 originalEvent）上报，2D 由组件内部上报，
   * 两边都落到这一个 ref，所以文档里只写一条规则。
   */
  const userMovedRef = useRef(false);
  const markUserMove = useCallback(() => {
    userMovedRef.current = true;
  }, []);
  const [view, setView] = useState<MapView>(() => viewOf(city, [], false, 0));
  const [fitAll, setFitAll] = useState(false);
  /**
   * 补坐标（1.7.13）：弹窗 + 地图选点。
   * 选点时先关弹窗（Modal 会挡住地图），点完拿着经纬度再打开同一个弹窗，
   * 弹窗不销毁，已选的客户与房屋不会丢。
   */
  const [locOpen, setLocOpen] = useState(false);
  const [locTarget, setLocTarget] = useState<'house' | 'project'>('house');
  const [pickMode, setPickMode] = useState(false);
  const [picked, setPicked] = useState<LocationPoint | null>(null);
  const openLocation = useCallback((target: 'house' | 'project' = 'house') => {
    setLocTarget(target);
    setPicked(null);
    setLocOpen(true);
  }, []);
  const onMapPick = useCallback((point: LocationPoint) => {
    setPicked(point);
    setPickMode(false);
    setLocOpen(true);
  }, []);
  const cancelPick = useCallback(() => {
    setPickMode(false);
    setLocOpen(true);
  }, []);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  /**
   * 从全国视图点客户时要先切城市（1.7.13 审查 B2）：
   * 全国视图没有街区瓦片，只把 zoom 调到 14.6 会得到一块米色画布 + 一个点。
   * 这里记下「切完城市后要飞到的坐标」，cityKey 的 effect 会消费它。
   */
  const pendingFocusRef = useRef<{ lng: number; lat: number } | null>(null);
  /** 客户附近没有预设城市时的提示（带城市选择入口，不留空白画布） */
  const [focusHint, setFocusHint] = useState<{ name: string; lng: number; lat: number } | null>(null);

  // 城市变化（含首次推断出来）→ 飞过去；城市由上层持有，这里只跟随
  const cityKey = city?.key ?? null;
  useEffect(() => {
    setFitAll(false);
    // 换了城市，「附近没有预设城市」的提示就不再成立
    setFocusHint(null);
    userMovedRef.current = false; // 切城市是显式导航：交还相机控制权
    const focus = pendingFocusRef.current;
    pendingFocusRef.current = null;
    setView((prev) => (
      focus
        // 刚为了定位客户切了城市：直接飞到该客户，而不是回到城市重心
        ? { lng: focus.lng, lat: focus.lat, zoom: 15.1, pitch: CITY_VIEW.pitch, bearing: CITY_VIEW.bearing, animate: prev.nonce > 0, nonce: prev.nonce + 1 }
        : viewOf(city, itemsRef.current, prev.nonce > 0, prev.nonce + 1)
    ));
    // 换城市 / 换主题都重新给底图一次机会：上一处不可达不代表这一处可达
    setTileFallback(false);
  }, [cityKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => searchCustomers(items, search), [items, search]);
  const selected = useMemo(() => filtered.find((it) => it.pointId === selectedId) ?? null, [filtered, selectedId]);
  /** 城市视图里搜到的「其他城市」结果：不静默显示「没有匹配」 */
  const otherCities = useMemo(() => otherCityMatches(allItems, city, search), [allItems, city, search]);

  /**
   * 定位某位客户。
   *
   * `locate` 用于区分两种入口：
   * - **搜索**（`locate = false`）：受相机控制权约束 —— 用户接管后只改选中与筛选，不动机位；
   * - **列表行的定位按钮**（`locate = true`）：这是用户明确指定「去这里看」，永远跟随。
   */
  const flyToCustomer = useCallback((item: MapCustomer, locate = false) => {
    setSelectedId(item.pointId);
    /**
     * 搜索定位（1.7.18 口径）：用户手动拖拽/缩放接管相机后，搜索**只改选中与筛选结果**，
     * 不动机位，也不借搜索去切城市 —— 切城市只由用户显式操作（城市选择器 / 复位 / 全城）触发。
     * 这条与「KPI / pipeline / 阶段」同一条规则，见文件顶部相机控制权说明。
     */
    if (!locate && userMovedRef.current) {
      if (isNarrow) setMobilePanel('map');
      return;
    }
    if (!city) {
      const target = cityOfPoint(item.longitude, item.latitude);
      setFocusHint(null);
      if (target) {
        // 附近有预设城市：切到城市视图（有街区底图），cityKey 的 effect 负责飞到客户
        pendingFocusRef.current = { lng: item.longitude, lat: item.latitude };
        onCityChange(target.key);
      } else {
        // 附近没有预设城市：不放大到空白画布，留在全国视图并给出明确提示与城市入口
        setFocusHint({ name: item.customerName, lng: item.longitude, lat: item.latitude });
      }
      if (isNarrow) setMobilePanel('map');
      return;
    }
    setView((prev) => ({
      lng: item.longitude,
      lat: item.latitude,
      zoom: 15.1,
      pitch: CITY_VIEW.pitch,
      bearing: CITY_VIEW.bearing,
      animate: true,
      nonce: prev.nonce + 1,
    }));
    if (isNarrow) setMobilePanel('map');
  }, [city, isNarrow, onCityChange]);

  const onSubmitSearch = useCallback(() => {
    if (filtered.length === 0) {
      /**
       * 本城没命中但其他城市有：**不自动切城市**。
       *
       * 自动切会让人莫名「城市怎么变了」；改为保留当前城市并显示
       * 「在其他城市还有 N 位」的提示与切换按钮（见下方 Alert），
       * 由用户决定要不要切过去。搜索本身仍然不是静默无结果。
       */
      if (isNarrow && city && otherCities.length > 0) setMobilePanel('list');
      return;
    }
    // 多个命中时定位第一个，其余留在下方列表里，不静默丢掉搜索结果
    flyToCustomer(filtered[0]);
  }, [filtered, flyToCustomer, otherCities, city, isNarrow]);

  const resetView = useCallback(() => {
    userMovedRef.current = false; // 复位是显式导航
    setView((prev) => viewOf(city, items, true, prev.nonce + 1, fitAll));
  }, [city, items, fitAll]);

  // 选点模式下 Esc = 放弃选点，回到弹窗（手填经纬度仍然可用）
  useEffect(() => {
    if (!pickMode) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      cancelPick();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pickMode, cancelPick]);

  const showAll = useCallback(() => {
    setFitAll(true);
    userMovedRef.current = false; // 全城是显式导航
    setView((prev) => viewOf(city, items, true, prev.nonce + 1, true));
  }, [city, items]);

  /**
   * KPI 卡与 pipeline 点击后的联动（1.7.16；1.7.18 起受相机控制权约束）。
   *
   * 未接管时把匹配点整体框进视野；**用户拖拽/缩放接管后只改筛选结果，不动机位**
   * —— 否则「我刚拖到的那个街角」会在点一次阶段后被夺走。
   */
  const stageRef = useRef<JourneyStageKey | null>(stageFilter);
  useEffect(() => {
    if (stageRef.current === stageFilter) return;
    stageRef.current = stageFilter;
    if (userMovedRef.current) return; // 已接管：只筛结果，不动相机
    if (!stageFilter) {
      setView((prev) => viewOf(city, itemsRef.current, true, prev.nonce + 1, fitAll));
      return;
    }
    const range = boundsOfPoints(filtered);
    if (!range) return;
    setView((prev) => ({
      lng: (range.minLng + range.maxLng) / 2,
      lat: (range.minLat + range.maxLat) / 2,
      zoom: city ? CITY_VIEW.zoom : COUNTRY_VIEW.zoom,
      pitch: city ? CITY_VIEW.pitch : COUNTRY_VIEW.pitch,
      bearing: city ? CITY_VIEW.bearing : COUNTRY_VIEW.bearing,
      animate: true,
      nonce: prev.nonce + 1,
      bounds: boundsToLngLat(range),
    }));
  }, [stageFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * KPI「在跟客户」：清掉阶段筛选；相机口径与 pipeline / 搜索一致 ——
   * 用户已接管时只改筛选结果，不动机位（否则等于绕过规则把镜头夺走）。
   */
  useEffect(() => {
    if (focusAllNonce <= 0) return;
    setFitAll(true);
    if (userMovedRef.current) return;
    setView((prev) => viewOf(city, itemsRef.current, true, prev.nonce + 1, true));
  }, [focusAllNonce]); // eslint-disable-line react-hooks/exhaustive-deps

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
      <Tooltip title={!webgl2 ? '2D 地图不支持旋转（需要 WebGL2 才有 3D 视角）' : reducedMotion ? '系统已开启「减少动态效果」，自动旋转不可用' : '开启后地图缓慢自转（默认关闭）'}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: t.colorTextSecondary }}>
          <CompassOutlined />
          自动旋转
          <Switch size="small" checked={webgl2 && autoRotate} disabled={!webgl2 || reducedMotion} onChange={setAutoRotate} />
        </span>
      </Tooltip>
      <Tooltip title="回到当前城市（或全国）视角">
        <Button size="small" icon={<ExpandOutlined />} onClick={resetView} aria-label="复位视角">复位</Button>
      </Tooltip>
      {canWrite ? (
        <Tooltip title="给客户房屋写坐标：地图点选或手填经纬度，保存后标记立即刷新">
          <Button size="small" icon={<EnvironmentOutlined />} onClick={() => openLocation('house')} aria-label="补坐标">补坐标</Button>
        </Tooltip>
      ) : null}
      {city ? (
        <Tooltip title="把本店在这个城市的客户全部框进视野">
          <Button size="small" icon={<AimOutlined />} onClick={showAll} aria-label="全城视图">全城</Button>
        </Tooltip>
      ) : null}
    </div>
  );

  const list = (
    <div style={{ maxHeight: isNarrow ? 'none' : 300, overflowY: isNarrow ? 'visible' : 'auto', borderTop: border, paddingTop: 10 }}>
      {filtered.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={(
            <Text type="secondary" style={{ fontSize: 12 }}>
              {search
                ? `没有匹配「${search}」的客户`
                : stageFilter
                  // 阶段筛选筛空 ≠ 没有已定位客户：写错会让人以为地图数据丢了
                  ? `${city ? `${city.name} ` : ''}没有处于「${JOURNEY_LABELS[stageFilter]}」阶段的客户`
                  : city ? `${city.name} 还没有已定位的客户` : '还没有已定位的客户'}
            </Text>
          )}
          style={{ margin: '10px 0' }}
        >
          {stageFilter ? (
            <Button size="small" onClick={() => onStageFilter(null)}>清除阶段筛选</Button>
          ) : null}
          {unlocated > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                还有 {unlocated} 套房屋没有坐标，标上位置后就会出现在地图上
              </Text>
              {canWrite ? (
                <Button size="small" icon={<EnvironmentOutlined />} onClick={() => openLocation('house')} aria-label="补坐标">补坐标</Button>
              ) : (
                <Text type="secondary" style={{ fontSize: 12 }}>需要「订单」写权限的成员来补坐标</Text>
              )}
            </div>
          ) : null}
        </Empty>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: isNarrow ? '1fr' : 'repeat(auto-fill, minmax(320px, 1fr))', gap: 8 }}>
          {filtered.map((it) => {
            const stage = stageOf(it);
            const active = selectedId === it.pointId;
            return (
              <button
                key={it.pointId}
                type="button"
                onClick={() => flyToCustomer(it, true)}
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
                    <Tag style={{ marginInlineEnd: 0, color: stageTextColor(stage, isDark), borderColor: STAGE_COLORS[stage] }}>
                      {JOURNEY_LABELS[stage]}
                    </Tag>
                  </span>
                  <Text type="secondary" style={{ display: 'block', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {it.community || it.address || '未填小区'}
                    {it.houseName ? ` · ${it.houseName}` : ''}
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

  /**
   * 图例（1.7.20）：阶段色块 + 阶段名 + 数量，点一项与 pipeline 同一套筛选。
   * 叠在地图内而不是卡片下方：不增加地图卡高度，也不随着列表滚动与地图分离。
   * 390 上横向滚动，容器自身可滚、页面不整页横滚。
   */
  const legend = (
    <div className="warroom-map-legend" role="group" aria-label="地图图例">
      {JOURNEY_STAGES.map((stage) => (
        <button
          key={stage}
          type="button"
          aria-pressed={stageFilter === stage}
          onClick={() => onStageFilter(stageFilter === stage ? null : stage)}
          title={`只看「${JOURNEY_LABELS[stage]}」：${stageCounts[stage]} 个`}
        >
          <span className="warroom-legend-dot" style={{ background: STAGE_COLORS[stage] }} />
          {JOURNEY_LABELS[stage]}
          <span style={{ color: 'var(--app-ink-muted)' }}>{stageCounts[stage]}</span>
        </button>
      ))}
      <span className="warroom-legend-note">圈越大客户越多 · 门店为品牌色脉冲</span>
    </div>
  );

  const mapArea = (
    <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', border, background: MAP_THEME[mapTheme].ocean }}>
      {webgl2 ? (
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
            onSelect={(it) => setSelectedId(it?.pointId ?? null)}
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
            onTilesChange={setTilesLoading}
            onUnsupported={() => setWebgl2(false)}
            onUserMove={markUserMove}
            onTileFallback={() => {
              setTileFallback(true);
              // 降级后把本城客户整体框进视野：没有实景瓦片时，逐个街区看没有意义
              userMovedRef.current = false; // 系统级重新适配，不算用户接管
              setView((prev) => viewOf(city, items, true, prev.nonce + 1, true));
            }}
            pickMode={pickMode}
            onPick={onMapPick}
          />
        </Suspense>
      ) : (
        <Map2D
          items={filtered}
          selectedId={selectedId}
          onSelect={(it) => setSelectedId(it?.pointId ?? null)}
          mode={city ? 'city' : 'country'}
          theme={mapTheme}
          view={view}
          city={city}
          reducedMotion={reducedMotion}
          onReady={() => setMapError(null)}
          onUserMove={markUserMove}
          pickMode={pickMode}
          onPick={onMapPick}
        />
      )}
      {pickMode ? (
        <div
          style={{
            position: 'absolute',
            top: 10,
            left: 10,
            right: 10,
            zIndex: 5,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 10px',
            borderRadius: 10,
            background: t.colorBgElevated,
            border,
            boxShadow: t.boxShadowSecondary,
          }}
        >
          <AimOutlined style={{ color: t.colorPrimary }} />
          <Text style={{ flex: 1, minWidth: 0, fontSize: 12 }}>
            在地图上点一下，把这里作为房屋位置（按 Esc 取消，手填经纬度也可以）
          </Text>
          <Button size="small" onClick={cancelPick}>取消</Button>
        </div>
      ) : null}
      {/*
        地图源署名（1.7.20 收敛为一条）。
        - 3D：叠在地图右下角；MapLibre 自带的 AttributionControl 已移除（原先右下另有一份），
          这里的中文条同时承担「给人看的说明」与「© 署名」，地图区域内 © 只出现一次；
        - 2D：改成画布**下方**的静态条（1.7.17 验收项：叠在左下角会压住标记名与图例，
          390 上尤其明显）。静态条不遮任何标记，且不会随拖动跑。
      */}
      <div
        style={
          webgl2
            ? {
                position: 'absolute',
                right: 8,
                bottom: 8,
                padding: '2px 8px',
                borderRadius: 6,
                background: isDark ? 'rgba(8,8,10,.62)' : 'rgba(255,255,255,.78)',
                color: t.colorTextTertiary,
                fontSize: 10,
                lineHeight: 1.6,
                pointerEvents: 'none',
                maxWidth: 'calc(100% - 120px)',
              }
            : {
                padding: '4px 10px',
                borderTop: `1px solid ${t.colorBorderSecondary}`,
                color: t.colorTextTertiary,
                fontSize: 10,
                lineHeight: 1.6,
                background: 'transparent',
              }
        }
        className={webgl2 ? undefined : 'warroom-map-attribution-inline'}
      >
        {!webgl2 ? (
          <>
            2D 示意底图由本机绘制（不加载第三方瓦片）· 全国轮廓 Natural Earth（公有领域）
          </>
        ) : effectiveProvider.id === 'standard' ? attributionOf(effectiveProvider) : city && !tileFallback ? (
          <>
            城市底图 © <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a>
            {' · 数据源 '}<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap 贡献者</a>
            {'（ODbL）'}
          </>
        ) : (
          <>
            全国视图：中国轮廓 Natural Earth（公有领域）· 十段线数据 ©{' '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap 贡献者</a>
            {'（ODbL）'}
          </>
        )}
      </div>
      {legend}
      {webgl2 && city && !tileFallback && tilesLoading ? (
        <div className="warroom-map-loading" role="status">
          <Spin size="small" />
          加载底图…
        </div>
      ) : null}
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
          className="warroom-map-selected"
          style={{
            background: t.colorBgElevated,
            border,
            boxShadow: t.boxShadowSecondary,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Text strong style={{ fontSize: 15 }}>{selected.customerName}</Text>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                <Tag style={{ marginInlineEnd: 0, color: stageTextColor(stageOf(selected), isDark), borderColor: STAGE_COLORS[stageOf(selected)] }}>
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
              {selected.source === 'project'
                ? '位置：项目级坐标（该项目没有挂房屋）'
                : `房屋：${selected.houseName || '未命名房屋'}`}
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
          {/* 底图来源保留一个短标签（390 上与计数、门店城市同屏），详细授权在右侧说明 Popover 里 */}
          <Tooltip title={`${effectiveProvider.note} 授权：${effectiveProvider.licensing}`}>
            <Tag style={{ marginInlineEnd: 0 }}>{effectiveProvider.label}</Tag>
          </Tooltip>
          {/*
            标题行只留「标题 + 计数 + 数据说明 + 当前筛选」四类信息。
            底图来源、授权、项目未定位、示例数据说明都收进 Popover ——
            它们不是每天要看的东西，摊在标题行会把「客户地图」这个主信息冲掉。
          */}
          <Popover
            trigger="click"
            title="地图数据说明"
            content={(
              <div style={{ maxWidth: 300, display: 'grid', gap: 6, fontSize: 12 }}>
                <div>{effectiveProvider.label}：{effectiveProvider.note}</div>
                <div>授权：{effectiveProvider.licensing}</div>
                {providerFallback ? <div>未接入持牌底图：{providerFallback}</div> : null}
                <div>圈越大代表该处客户越多；门店为品牌色脉冲点。</div>
                {!demo && projectsUnlocated > 0 ? (
                  <div>
                    另有 {projectsUnlocated} 个项目没有坐标（无房屋项目可标项目级坐标）。
                    <Button size="small" type="link" onClick={() => openLocation('project')}>标注项目位置</Button>
                  </div>
                ) : null}
                {demo ? <div>示例数据不参与业务写操作。</div> : null}
              </div>
            )}
          >
            <Button size="small" type="text" icon={<InfoCircleOutlined />} aria-label="地图数据说明" />
          </Popover>
          {citySaving ? (
            <Text type="secondary" style={{ fontSize: 11 }}>正在保存门店城市…</Text>
          ) : null}
          {stageFilter ? (
            <Tag closable onClose={() => onStageFilter(null)} style={{ marginInlineEnd: 0 }}>
              阶段：{JOURNEY_LABELS[stageFilter]}
            </Tag>
          ) : null}
        </div>
      </div>

      {cityError ? (
        <Alert
          type="warning"
          showIcon
          title="门店城市没同步成功"
          description={`${cityError}。地图按本机缓存显示；重新选择城市会再写一次服务端。`}
        />
      ) : null}

      {providerFallback ? (
        <Alert
          type="info"
          showIcon
          title="当前是示意底图，不是最终底图"
          description={`${providerFallback}。示意轮廓含台湾省、香港特别行政区、澳门特别行政区、海南省与南海诸岛十段线；接入合规底图源后国界、注记与 3D 建筑由底图源提供。`}
        />
      ) : null}

      {/*
        WebGL2 不可用（1.7.17）：不是「地图坏了」，而是「这台机器只能看 2D」。
        提示条要一次说清三件事：现状（已切 2D）、原因（缺 WebGL2）、怎么拿到 3D（换浏览器/开硬件加速）。
        不把这条放进 mapError —— 那是真失败，这里是可用降级。
      */}
      {!webgl2 ? (
        <Alert
          type="info"
          showIcon
          title="当前浏览器不支持 WebGL2，已切换 2D 地图"
          description="3D 建筑需在支持 WebGL2 的 Chrome/Edge 打开硬件加速。2D 地图保留客户标记与名称、点选卡片、搜索、阶段筛选、跨城提示与补坐标，业务操作不受影响。"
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

      {/*
        全国视图点客户（1.7.13 审查 B2）：全国轮廓没有街区瓦片，
        自动切到客户所在城市；附近没有预设城市时给明确提示与选择入口，
        不把视口放大到一块没有地理信息的画布上。
      */}
      {focusHint ? (
        <Alert
          type="info"
          showIcon
          title={`「${focusHint.name}」附近没有预设城市，全国视图不显示街区`}
          description="选择离客户最近的城市后，地图会切到城市视图并定位到这套房屋；也可以打开客户详情查看地址。"
          action={(
            <Select
              size="small"
              placeholder="选择城市"
              style={{ width: 140 }}
              aria-label="选择客户所在城市"
              options={CITY_PRESETS.map((c) => ({ value: c.key, label: c.name }))}
              onChange={(key) => {
                const target = CITY_PRESETS.find((c) => c.key === key);
                if (!target) return;
                pendingFocusRef.current = { lng: focusHint.lng, lat: focusHint.lat };
                setFocusHint(null);
                onCityChange(key);
              }}
            />
          )}
          closable
          onClose={() => setFocusHint(null)}
        />
      ) : null}

      {/*
        城市视图搜索命中其他城市（1.7.16）：本城没搜到不代表系统里没有。
        直接给出「在哪个城市、有几位」与一键切换，而不是显示一个没有匹配的空列表。
      */}
      {city && search.trim() && otherCities.length > 0 ? (
        <Alert
          type="info"
          showIcon
          title={`「${search.trim()}」在其他城市还有 ${otherCities.reduce((n, hit) => n + hit.count, 0)} 位`}
          description={(
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {otherCities.slice(0, 3).map((hit) => (
                <Button
                  key={hit.city.key}
                  size="small"
                  onClick={() => {
                    pendingFocusRef.current = { lng: hit.nearest.longitude, lat: hit.nearest.latitude };
                    setSelectedId(hit.nearest.pointId);
                    onCityChange(hit.city.key);
                  }}
                >
                  切到{hit.city.name}（{hit.count} 位）
                </Button>
              ))}
            </div>
          )}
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
        /*
          骨架按终态占位（1.7.20）：画布用与 .warroom-map-canvas 同一档高度，
          列表区 300px（与桌面 max-height 同值）。加载完成时地图与列表不整体上移。
        */
        <div style={{ display: 'grid', gap: 10 }} aria-busy="true">
          <div className="warroom-map-skeleton-canvas" />
          <div className="warroom-map-skeleton-list">
            <Skeleton active title={false} paragraph={{ rows: 6 }} />
          </div>
        </div>
      ) : (
        <>
          {!city ? (
            <Text type="secondary" style={{ fontSize: 11 }}>
              全国视图：本地中国轮廓含大陆 31 个省级行政区、台湾省、香港特别行政区、澳门特别行政区、海南省，并画南海诸岛十段线；
              南海诸岛逐岛要素暂无地图数据。当前是开源占位轮廓，没有审图号，公开商用前替换为标准地图。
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
              本店共 {total} 套房屋，当前显示 {filtered.length} 套 · 点击圆点或列表定位。
              {city ? (webgl2 ? ' 城市视图为 3D 街区，点「全城」可看全部客户。' : ' 城市视图为 2D 简化底图，点「全城」可看全部客户。') : ''}
              {stageFilter ? ` 已按「${JOURNEY_LABELS[stageFilter]}」筛选，点图例或上方标签可取消。` : ''}
              {projectsUnlocated > 0 ? ` 另有 ${projectsUnlocated} 个项目未定位。` : ''}
            </Text>
          ) : null}
          {demo ? (
            <Button size="small" onClick={onRetry}>回到真实数据</Button>
          ) : null}
        </>
      )}
      <LocationDialog
        open={locOpen}
        onClose={() => setLocOpen(false)}
        onSaved={onLocationsChanged}
        located={allItems}
        picked={picked}
        allowProject={locTarget === 'project'}
        onRequestPick={() => {
          setLocOpen(false);
          setPickMode(true);
        }}
      />
    </section>
  );
}
