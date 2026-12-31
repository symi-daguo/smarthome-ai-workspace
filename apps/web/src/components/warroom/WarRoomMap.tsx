import {
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Point,
  type GeoJSONSource,
  type MapGeoJSONFeature,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import { stageOf, STAGE_COLORS, type MapCustomer } from '../../lib/customerMap';
import { JOURNEY_LABELS } from '../../lib/journey';
import { CHINA_TEN_DASH_LINE } from '../../data/boundary/tenDashLine';
import { COUNTRY_LABEL_SPECS, layoutMapLabels, type MapLabelSpec } from '../../lib/mapLabels';
import { spreadOverlaps } from '../../lib/mapSpread';
import type { GeoCollection } from '../../lib/cityGeo';
import { hasWebgl2 } from '../../lib/mapCapability';
import {
  CHINA_OUTLINE_DATA,
  COUNTRY_BOUNDS,
  COUNTRY_VIEW,
  MAP_THEME,
  buildMapStyle,
  type MapProviderMeta,
  type MapTheme,
  type CityPreset,
  type MapMode,
} from '../../lib/mapProviders';

/**
 * 门店作战台 3D 地图（1.7.13）。
 *
 * 只负责「把数据画到地图上 + 把交互抛出去」，不取数、不管业务：
 * 底图源由 `lib/mapProviders.ts` 决定（当前为内置示意底图），
 * 客户数据由 `lib/customerMap.ts` 取，卡片等 UI 在 MapCard 里。
 *
 * 3D 是硬要求，所以这里不做「WebGL 不可用就退 2D 贴图」的静默降级：
 * WebGL2 缺失时把错误交给上层明确提示（并提供列表视图，而不是假地图）。
 */

export interface MapView {
  lng: number;
  lat: number;
  zoom: number;
  pitch: number;
  bearing: number;
  /** 同一个视口多次触发（例如重复搜索同一客户）时靠它强制生效 */
  nonce: number;
  /** 是否用飞行动画 */
  animate: boolean;
  /** fitBounds 的最大缩放（城市轮廓取景时压低，避免小城市被放大到街区级） */
  maxZoom?: number;
  /**
   * 需要完整框住的经纬度范围（城市视图用）。
   * 有 bounds 时走 fitBounds：本店客户可能横跨整个市域，固定 zoom 会把大半标记留在屏外。
   */
  bounds?: [[number, number], [number, number]];
}

interface WarRoomMapProps {
  items: MapCustomer[];
  selectedId: string | null;
  onSelect: (item: MapCustomer | null) => void;
  provider: MapProviderMeta;
  /** 全国视图 / 城市视图：决定底图用本地轮廓还是 OpenFreeMap 城市瓦片 */
  mode: MapMode;
  theme: MapTheme;
  view: MapView;
  city: CityPreset | null;
  /** 需要画「待办飞线」的客户（从门店到客户） */
  trailItems: MapCustomer[];
  /** 门店城市轮廓（1.8.1）：GeoJSON 多边形，城市视图绘制并作为默认取景范围 */
  cityBoundary?: GeoCollection | null;
  /** 搜到的小区高亮（1.8.1）：按名称检索得到的真实坐标多边形 */
  focusAreas?: GeoCollection | null;
  /** 点击底图上的居住区（小区）轮廓：回传名称与点击位置 */
  onAreaSelect?: (name: string, lng: number, lat: number) => void;
  autoRotate: boolean;
  reducedMotion: boolean;
  onReady: () => void;
  onError: (message: string) => void;
  /**
   * 底图瓦片加载状态（1.7.20）：true = 正在拉瓦片，false = 已 idle。
   * 只用来显示一条「加载底图…」提示，不参与布局。
   */
  onTilesChange?: (loading: boolean) => void;
  /**
   * 运行期发现 WebGL2 不可用：交给上层切到 2D 地图。
   *
   * 不能走 `onError` —— 那会显示「地图渲染失败」，而事实上我们有可用的 2D 降级。
   * 也不能静默返回空容器 —— 用户会看到一块什么都没有的区域。
   */
  onUnsupported?: () => void;
  /**
   * 用户手动平移/缩放/旋转（接管相机）。1.7.18 起与 2D 降级同一口径：
   * 上层据此决定「筛选与搜索是否还移动地图」。
   * 只认 `originalEvent` 存在的事件 —— MapLibre 的程序化 flyTo 也会发 dragstart/zoomstart，
   * 把它们当成「用户接管」会让相机永远停在第一次筛选的位置。
   */
  onUserMove?: () => void;
  /**
   * 城市底图不可达（离网 / 内网 / 瓦片源挂了）时回调。
   * 上层收到后切到本地示意底图并提示「暂无地图数据」，而不是留一块白屏。
   */
  onTileFallback?: () => void;
  /**
   * 「补坐标」选点模式（1.7.13）：开启后点击地图只回报经纬度，不触发客户选中。
   * 用 ref 读取最新值 —— 地图事件只绑定一次，闭包里的 props 会过期。
   */
  pickMode?: boolean;
  onPick?: (point: { longitude: number; latitude: number }) => void;
}

const MARKERS_SOURCE = 'warroom-markers';
const TRAIL_SOURCE = 'warroom-trails';
const COMET_SOURCE = 'warroom-comets';
const SELECTED_SOURCE = 'warroom-selected';
const BLOCKS_SOURCE = 'warroom-blocks';
const STREETS_SOURCE = 'warroom-streets';
/** 标签引线：国尺度上港澳标签错开摆放时，用来指回真实坐标（1.7.13 修 B1） */
const LABEL_LEADER_SOURCE = 'warroom-label-leaders';
/** 城市轮廓（1.8.1）：GeoJSON 边界多边形，由 API 按 adcode 取回 */
const CITY_BOUNDARY_SOURCE = 'warroom-city-boundary';
/** 搜到的小区高亮（1.8.1） */
const AREA_FOCUS_SOURCE = 'warroom-area-focus';
/** 底图矢量瓦片上的居住区图层（真实 OSM 小区/居住区边界，随瓦片加载，不额外发请求） */
const RESIDENTIAL_FILL_LAYER = 'warroom-residential-fill';
const RESIDENTIAL_LINE_LAYER = 'warroom-residential-line';
const RESIDENTIAL_LABEL_LAYER = 'warroom-residential-label';

/** 客户点 → GeoJSON（聚合靠 cluster，阶段色由属性带出） */
function markersGeoJson(items: MapCustomer[]) {
  return {
    type: 'FeatureCollection' as const,
    features: items.map((it) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [it.longitude, it.latitude] },
      properties: {
        pointId: it.pointId,
        stage: stageOf(it),
        label: it.customerName,
      },
    })),
  };
}

/**
 * 全国视图的标记位置（1.7.19）。
 *
 * 整座城市在全国视图里只有 1–2 像素宽，同城客户的标记完全重合：
 * 聚合会把 3 个点收成 1 个圈（KPI 说 3 位、地图只画 1 个），
 * 不聚合则后画的盖住先画的，被盖住的点连真实鼠标都点不到。
 *
 * 这里按**屏幕坐标**把重合的点错开（`lib/mapSpread.ts` 纯函数），
 * 再反投影回经纬度交给 MapLibre —— 于是每个客户都有自己的标记与命中区，
 * 点数恒等于筛选结果，与 KPI / 列表同数。
 *
 * 只在国家视图生效：城市视图的相机由 fitBounds 拉开点位，不需要也不该错位
 * （那里错位会让标记偏离真实坐标几百米）。
 */
function countryMarkerPositions(map: MapLibreMap, items: MapCustomer[]): Map<string, [number, number]> {
  const projected = items.map((it) => {
    const p = map.project([it.longitude, it.latitude]);
    return { id: it.pointId, x: p.x, y: p.y };
  });
  const spread = spreadOverlaps(projected);
  const out = new Map<string, [number, number]>();
  for (const sp of spread) {
    const ll = map.unproject([sp.x, sp.y]);
    out.set(sp.id, [ll.lng, ll.lat]);
  }
  return out;
}

/**
 * 城市级「合成建筑」。
 *
 * 示意底图没有真实建筑数据，用确定性伪随机生成的体块表达「城市肌理」：
 * 同一城市每次生成的形状一致（刷新不变），刻意不写「真实建筑」的假象。
 * 停车/绿地格留空，避免整片一模一样的方盒子。
 */
function buildCityBlocks(city: CityPreset, items: MapCustomer[]) {
  const features: Array<{
    type: 'Feature';
    geometry: { type: 'Polygon'; coordinates: number[][][] };
    properties: { height: number };
  }> = [];
  const streets: Array<{
    type: 'Feature';
    geometry: { type: 'LineString'; coordinates: number[][] };
    properties: Record<string, never>;
  }> = [];

  // 客户可能横跨整个市域（十几到几十公里）。格子边长跟着范围走：
  // 近看是街区尺度，远看是城市组团尺度 —— 永远能看出体块，而不是缩成一个点。
  const lngs = [city.lng, ...items.map((it) => it.longitude)];
  const lats = [city.lat, ...items.map((it) => it.latitude)];
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const spanKmX = Math.max(0.6, (maxLng - minLng) * 111.32 * Math.cos((city.lat * Math.PI) / 180));
  const spanKmY = Math.max(0.6, (maxLat - minLat) * 111.32);
  const cellKm = Math.min(1.2, Math.max(0.26, Math.max(spanKmX, spanKmY) / 22));
  const latStep = cellKm / 111.32;
  const lngStep = cellKm / (111.32 * Math.cos((city.lat * Math.PI) / 180));
  const padX = lngStep * 0.9;
  const padY = latStep * 0.9;
  const cols = Math.min(30, Math.max(3, Math.round((maxLng - minLng + padX * 2) / lngStep)));
  const rows = Math.min(30, Math.max(3, Math.round((maxLat - minLat + padY * 2) / latStep)));
  const originLng = minLng - padX;
  const originLat = minLat - padY;

  const rand = (i: number, j: number, k: number): number => {
    const x = Math.sin(i * 127.1 + j * 311.7 + k * 74.7 + city.lat * 7.3) * 43758.5453;
    return x - Math.floor(x);
  };

  for (let i = 0; i < cols; i += 1) {
    for (let j = 0; j < rows; j += 1) {
      const kind = rand(i, j, 1);
      // 约 18% 的格子留空（绿地 / 水体 / 未建模）
      if (kind < 0.18) continue;
      const lots = kind > 0.74 ? 1 : 2;
      const lotLng = lngStep / lots;
      const lotLat = latStep / lots;
      for (let a = 0; a < lots; a += 1) {
        for (let b = 0; b < lots; b += 1) {
          if (lots === 2 && rand(i, j, 7 + a * 2 + b) < 0.28) continue;
          const inset = 0.18;
          const x0 = originLng + i * lngStep + a * lotLng + lotLng * inset;
          const x1 = originLng + i * lngStep + (a + 1) * lotLng - lotLng * inset;
          const y0 = originLat + j * latStep + b * lotLat + lotLat * inset;
          const y1 = originLat + j * latStep + (b + 1) * lotLat - lotLat * inset;
          features.push({
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] },
            properties: { height: Math.round(16 + rand(i, j, 23 + a + b) ** 2 * 88) },
          });
        }
      }
    }
  }

  for (let i = 0; i <= cols; i += 1) {
    const lng = originLng + i * lngStep;
    streets.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [[lng, originLat], [lng, originLat + rows * latStep]] },
      properties: {},
    });
  }
  for (let j = 0; j <= rows; j += 1) {
    const lat = originLat + j * latStep;
    streets.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [[originLng, lat], [originLng + cols * lngStep, lat]] },
      properties: {},
    });
  }

  return {
    blocks: { type: 'FeatureCollection' as const, features },
    streets: { type: 'FeatureCollection' as const, features: streets },
  };
}

/** 门店 → 客户的贝塞尔飞线（只用于「有待办」的客户，数量由上层截断） */
function buildTrails(city: CityPreset, items: MapCustomer[]) {
  const lines: Array<{ type: 'Feature'; geometry: { type: 'LineString'; coordinates: number[][] }; properties: { id: string } }> = [];
  const paths: Array<{ id: string; points: number[][]; phase: number }> = [];
  items.forEach((it, index) => {
    const from: [number, number] = [city.lng, city.lat];
    const to: [number, number] = [it.longitude, it.latitude];
    const dLng = to[0] - from[0];
    const dLat = to[1] - from[1];
    // 控制点在中点法线方向抬起，得到一条弧线（直线飞线看起来像数据错误）
    const control: [number, number] = [
      (from[0] + to[0]) / 2 - dLat * 0.22,
      (from[1] + to[1]) / 2 + dLng * 0.22,
    ];
    const points: number[][] = [];
    const steps = 36;
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps;
      const x = (1 - t) ** 2 * from[0] + 2 * (1 - t) * t * control[0] + t ** 2 * to[0];
      const y = (1 - t) ** 2 * from[1] + 2 * (1 - t) * t * control[1] + t ** 2 * to[1];
      points.push([x, y]);
    }
    lines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: points }, properties: { id: it.pointId } });
    paths.push({ id: it.pointId, points, phase: (index * 0.17) % 1 });
  });
  return { lines, paths };
}

function labelElement(text: string, theme: MapTheme, minor = false): HTMLDivElement {
  const el = document.createElement('div');
  el.className = minor ? 'warroom-city-label warroom-city-label--minor' : 'warroom-city-label';
  el.textContent = text;
  const c = MAP_THEME[theme];
  el.style.color = c.label;
  el.style.textShadow = `0 0 4px ${c.labelHalo}, 0 0 2px ${c.labelHalo}`;
  return el;
}

/**
 * 国家视图的定位标签规格已移到 `lib/mapLabels.ts`（3D / 2D 降级共用同一份）。
 *
 * 历史原因记一笔：这份规格原在本文件里，2D 降级（1.7.17）要用同一批标签，
 * 而从这里 import 会把整个 maplibre-gl 拖进 2D 那条路径 —— 于是搬到 lib。
 */

export function WarRoomMap({
  items,
  selectedId,
  onSelect,
  provider,
  mode,
  theme,
  view,
  city,
  trailItems,
  cityBoundary = null,
  focusAreas = null,
  onAreaSelect,
  autoRotate,
  reducedMotion,
  onReady,
  onError,
  onTilesChange,
  onUnsupported,
  onUserMove,
  onTileFallback,
  pickMode = false,
  onPick,
}: WarRoomMapProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const cityMarkersRef = useRef<Marker[]>([]);
  const storeMarkerRef = useRef<Marker | null>(null);
  /**
   * 全国视图的客户标记（1.7.19，DOM 标记）。
   *
   * 不能用 canvas 的 circle 层：全国视图有一块 220km 高的「国家板」挤出体，
   * canvas 图层要过深度测试 —— 陆地上的标记会被板子挡住（实测上海 3 个点里
   * 最上面那一个直接不显示，靠海的两个因为落在海岸线外侧才看得见）。
   * DOM 标记永远画在 canvas 之上，既能看全，也能被真实鼠标点到。
   */
  const dotMarkersRef = useRef<Map<string, Marker>>(new Map());
  /** 城市视图聚合圈里的数量（1.7.20）：DOM 文本，按 cluster_id 复用 */
  const clusterCountRef = useRef<Map<string, Marker>>(new Map());
  const trailsRef = useRef<Array<{ points: number[][]; phase: number }>>([]);
  const styleReadyRef = useRef(false);
  const callbacksRef = useRef({ onSelect, onError, onReady, onTileFallback, onUnsupported, onUserMove, onTilesChange, onAreaSelect });
  callbacksRef.current = { onSelect, onError, onReady, onTileFallback, onUnsupported, onUserMove, onTilesChange, onAreaSelect };
  const pickRef = useRef({ pickMode: Boolean(pickMode), onPick });
  pickRef.current = { pickMode: Boolean(pickMode), onPick };
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const trailsItemsRef = useRef(trailItems);
  trailsItemsRef.current = trailItems;
  /**
   * 样式加载回调里要读的是**当前**的地图参数。
   * 如果直接用初始化时的 props，切到城市视图后重装 overlay 仍按「国家视图」处理，
   * 中国的 fill 会把整个城市盖住（看起来地图是空白/米色）。
   */
  const renderRef = useRef({ items, selectedId, city, theme, provider, mode, cityBoundary, focusAreas });
  renderRef.current = { items, selectedId, city, theme, provider, mode, cityBoundary, focusAreas };

  // 初始化一次；样式切换、数据更新都在后续 effect 里做（重建地图会丢相机）
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    /**
     * 构造 MapLibre 之前先确认这台机器真能画 WebGL2（1.7.17）。
     *
     * 顺序很重要：`new MapLibreMap()` 在缺 WebGL2 时**同步抛错**，
     * 而且会顺带往控制台写一条 `WebGL2 is required` —— 那条报错被用户看到就是
     * 「地图渲染失败」。先探测再构造，这条路径根本不会发生。
     */
    if (!hasWebgl2()) {
      callbacksRef.current.onUnsupported?.();
      return undefined;
    }

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container,
        style: buildMapStyle(provider, theme, mode),
        center: [COUNTRY_VIEW.lng, COUNTRY_VIEW.lat],
        zoom: COUNTRY_VIEW.zoom,
        pitch: COUNTRY_VIEW.pitch,
        bearing: 0,
        maxPitch: 75,
        minZoom: 2,
        attributionControl: false,
        canvasContextAttributes: { antialias: true },
      });
    } catch (e) {
      callbacksRef.current.onError((e as Error).message || '地图初始化失败');
      return undefined;
    }
    mapRef.current = map;
    map.addControl(new NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
    /**
     * 不再挂 MapLibre 的 AttributionControl（1.7.20）：
     * 它和卡片里自绘的中文署名条指向同一个来源，3D 下会同时出现两份 ©。
     * 署名统一由 MapCard 的中文条承担（含 © OpenFreeMap / © OpenStreetMap 贡献者）。
     */

    // 瓦片加载状态：dataloading → 提示「加载底图…」；idle → 收起
    map.on('dataloading', () => callbacksRef.current.onTilesChange?.(true));
    map.on('idle', () => callbacksRef.current.onTilesChange?.(false));

    const onStyleLoad = (): void => {
      styleReadyRef.current = true;
      const cur = renderRef.current;
      installOverlays(map, cur.theme, cur.provider, cur.mode);
      applyData(map, cur.items, cur.selectedId, cur.city, trailsItemsRef.current, cur.provider, cur.mode, cur.cityBoundary, cur.focusAreas);
      callbacksRef.current.onReady();
    };
    map.on('style.load', onStyleLoad);

    // 用户接管相机（1.7.18）：只认带 originalEvent 的事件，程序化 flyTo 不算
    const notifyUserMove = (event: { originalEvent?: unknown }): void => {
      if (event?.originalEvent) callbacksRef.current.onUserMove?.();
    };
    map.on('dragstart', notifyUserMove);
    map.on('zoomstart', notifyUserMove);
    map.on('rotatestart', notifyUserMove);
    map.on('pitchstart', notifyUserMove);

    map.on('error', (event) => {
      const message = (event as unknown as { error?: { message?: string } }).error?.message;
      // 城市底图请求失败（离网 / 内网 / 源不可达）：交给上层切本地示意底图，不留白屏
      if (message && /Failed to fetch|NetworkError|Load failed|tiles\.openfreemap\.org/i.test(message)) {
        callbacksRef.current.onTileFallback?.();
        return;
      }
      // 只上报第一条：底图源不可达时错误会连续刷屏，日志里第一条才有信息量
      if (message && !message.includes('tile')) callbacksRef.current.onError(message);
    });

    map.on('click', (event) => {
      // 选点模式优先：这一下点击是在给房屋定位，不是在挑客户
      if (pickRef.current.pickMode) {
        pickRef.current.onPick?.({ longitude: event.lngLat.lng, latitude: event.lngLat.lat });
        return;
      }
      const layers = [MARKERS_SOURCE, 'warroom-clusters'];
      const hits = map.queryRenderedFeatures(event.point, { layers });
      const hit = hits[0] as MapGeoJSONFeature | undefined;
      if (!hit) {
        callbacksRef.current.onSelect(null);
        return;
      }
      if (hit.properties?.cluster) {
        const clusterId = Number(hit.properties.cluster_id);
        const source = map.getSource(MARKERS_SOURCE) as GeoJSONSource | undefined;
        void source?.getClusterExpansionZoom(clusterId).then((zoom) => {
          const [lng, lat] = (hit.geometry as unknown as { coordinates: [number, number] }).coordinates;
          map.easeTo({ center: [lng, lat], zoom, duration: reducedMotion ? 0 : 500 });
        });
        return;
      }
      const pointId = String(hit.properties?.pointId ?? '');
      const found = itemsRef.current.find((it) => it.pointId === pointId) ?? null;
      callbacksRef.current.onSelect(found);
    });

    // 点在没有客户标记的地方：再看是不是点在一处居住区（小区）轮廓上
    map.on('click', (event) => {
      if (pickRef.current.pickMode) return;
      if (!map.getLayer(RESIDENTIAL_FILL_LAYER)) return;
      const markerHit = map.queryRenderedFeatures(event.point, { layers: [MARKERS_SOURCE, 'warroom-clusters'] });
      if (markerHit.length > 0) return;
      const areaHit = map.queryRenderedFeatures(event.point, { layers: [RESIDENTIAL_FILL_LAYER] })[0];
      if (!areaHit) return;
      const name = String(areaHit.properties?.name ?? '').trim();
      if (name) callbacksRef.current.onAreaSelect?.(name, event.lngLat.lng, event.lngLat.lat);
    });

    map.on('mouseenter', [MARKERS_SOURCE, 'warroom-clusters'], () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', [MARKERS_SOURCE, 'warroom-clusters'], () => {
      map.getCanvas().style.cursor = '';
    });
    map.on('mouseenter', RESIDENTIAL_FILL_LAYER, () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', RESIDENTIAL_FILL_LAYER, () => {
      map.getCanvas().style.cursor = '';
    });

    return () => {
      for (const marker of cityMarkersRef.current) marker.remove();
      cityMarkersRef.current = [];
      storeMarkerRef.current?.remove();
      storeMarkerRef.current = null;
      for (const dot of dotMarkersRef.current.values()) dot.remove();
      dotMarkersRef.current.clear();
      for (const label of clusterCountRef.current.values()) label.remove();
      clusterCountRef.current.clear();
      styleReadyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
    // 初始化只跑一次：provider / theme 变化走 setStyle 分支
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 底图源 / 明暗主题变化：换样式后重装 overlay（setStyle 会清掉自建图层）
  const appliedStyleRef = useRef(`${provider.id}:${theme}:${mode}`);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const key = `${provider.id}:${theme}:${mode}`;
    // 首次挂载（含 StrictMode 的二次挂载）用的就是这份样式：
    // 此时 setStyle 会撞上「Style is not done loading」，只增噪音
    if (appliedStyleRef.current === key) return;
    appliedStyleRef.current = key;
    styleReadyRef.current = false;
    map.setStyle(buildMapStyle(provider, theme, mode));
    // style.load 回调里会重装；这里兜一层：样式已就绪但事件早于监听的情况
    if (map.isStyleLoaded()) {
      styleReadyRef.current = true;
      installOverlays(map, theme, provider, mode);
      applyData(map, items, selectedId, city, trailItems, provider, mode, cityBoundary, focusAreas);
    }
  }, [provider, theme, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // 城市底图看门狗：9 秒内 openmaptiles 源仍未就绪 → 判定不可达，切本地示意底图。
  // 离网/内网部署时「一块白底 + 一堆标记悬空」比没有地图更糟，必须有可用降级。
  useEffect(() => {
    const map = mapRef.current;
    if (!map || provider.id !== 'openfreemap' || mode !== 'city') return undefined;
    let settled = false;
    const onSourceData = (event: { sourceId?: string; isSourceLoaded?: boolean }): void => {
      if (event.sourceId === 'openmaptiles' && event.isSourceLoaded) settled = true;
    };
    map.on('sourcedata', onSourceData);
    const timer = window.setTimeout(() => {
      if (settled) return;
      if (!map.isSourceLoaded('openmaptiles')) callbacksRef.current.onTileFallback?.();
    }, 9000);
    return () => {
      window.clearTimeout(timer);
      map.off('sourcedata', onSourceData);
    };
  }, [provider.id, mode, theme]);

  // 选点模式的光标：十字准星，告诉用户「这一下点下去是定位置」
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pickMode ? 'crosshair' : '';
  }, [pickMode]);

  // 数据 / 选中 / 城市变化
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    applyData(map, items, selectedId, city, trailItems, provider, mode, cityBoundary, focusAreas);
  }, [items, selectedId, city, trailItems, provider, mode, cityBoundary, focusAreas]);

  /**
   * 全国视图：客户标记用 DOM 标记渲染，并按当前缩放错开重合点（1.7.19）。
   *
   * 为什么不用 canvas 图层：
   *   1. 国家视图有一块 220km 高的国家板（fill-extrusion），canvas 图层要过深度测试，
   *      陆地上的圆点会被板子挡掉 —— 实测 3 个同城点只显示 2 个，第三个完全不见；
   *   2. 同城客户在全国视图下的屏幕距离是 0–1px，不聚合就互相盖住、聚合就变成 1 个圈，
   *      两种都与 KPI / 列表的「3 位」对不上。
   * DOM 标记画在 canvas 之上（连地名标签也压不住），每个客户各有一个可点的圆点，
   * 位置由 `countryMarkerPositions` 按屏幕距离错开后再反投影，缩放停止时重算一次。
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    if (mode !== 'country') {
      for (const dot of dotMarkersRef.current.values()) dot.remove();
      dotMarkersRef.current.clear();
      return undefined;
    }

    const sync = (): void => {
      const list = itemsRef.current;
      const positions = countryMarkerPositions(map, list);
      const alive = new Set<string>();
      for (const it of list) {
        const pos = positions.get(it.pointId);
        if (!pos) continue;
        alive.add(it.pointId);
        const stage = stageOf(it);
        let marker = dotMarkersRef.current.get(it.pointId);
        if (!marker) {
          const node = document.createElement('button');
          node.type = 'button';
          node.className = 'warroom-country-dot';
          node.dataset.pointId = it.pointId;
          // 压过同层的地名标签（两者都是 .maplibregl-marker，DOM 顺序不定）
          node.style.zIndex = '2';
          node.addEventListener('click', (e) => {
            e.stopPropagation();
            const cur = itemsRef.current.find((x) => x.pointId === it.pointId) ?? null;
            callbacksRef.current.onSelect(cur);
          });
          marker = new Marker({ element: node, anchor: 'center' }).setLngLat(pos).addTo(map);
          dotMarkersRef.current.set(it.pointId, marker);
        } else {
          marker.setLngLat(pos);
        }
        const node = marker.getElement();
        node.style.background = STAGE_COLORS[stage];
        node.classList.toggle('is-selected', renderRef.current.selectedId === it.pointId);
        const label = `${it.customerName}（${JOURNEY_LABELS[stage]}）`;
        node.title = label;
        node.setAttribute('aria-label', label);
      }
      // 数据变少 / 换城市视图后残留的点要清掉，否则会出现「点还在、列表里没有」
      for (const [id, marker] of dotMarkersRef.current) {
        if (alive.has(id)) continue;
        marker.remove();
        dotMarkersRef.current.delete(id);
      }
    };

    sync();
    map.on('zoomend', sync);
    map.on('moveend', sync);
    map.on('resize', sync);
    return () => {
      map.off('zoomend', sync);
      map.off('moveend', sync);
      map.off('resize', sync);
      for (const dot of dotMarkersRef.current.values()) dot.remove();
      dotMarkersRef.current.clear();
    };
  }, [mode, items, selectedId, theme]);

  /**
   * 城市视图聚合数量（1.7.20）。
   *
   * 聚合圈的半径是数量线索，但没有数字 —— 离线包不带字体 glyph，canvas 的 symbol 层
   * 写不出文字。这里用 DOM 标记叠在聚合圈中心（与全国视图的客户圆点同一套方案），
   * 文本直接来自 `querySourceFeatures` 的 `point_count`。
   *
   * `pointer-events: none`：点数字要穿透到下面的画布，仍然走同一套「点击聚合放大」逻辑。
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const clear = (): void => {
      for (const label of clusterCountRef.current.values()) label.remove();
      clusterCountRef.current.clear();
    };
    if (mode !== 'city') {
      clear();
      return undefined;
    }

    const sync = (): void => {
      if (!map.getSource(MARKERS_SOURCE)) return;
      const seen = new Set<string>();
      const features = map.querySourceFeatures(MARKERS_SOURCE, { filter: ['has', 'point_count'] });
      for (const feature of features) {
        const count = Number(feature.properties?.point_count ?? 0);
        const clusterId = String(feature.properties?.cluster_id ?? '');
        if (!count || !clusterId) continue;
        seen.add(clusterId);
        const coords = (feature.geometry as unknown as { coordinates: [number, number] }).coordinates;
        let label = clusterCountRef.current.get(clusterId);
        if (!label) {
          const el = document.createElement('div');
          el.className = 'warroom-cluster-count';
          label = new Marker({ element: el, anchor: 'center' }).setLngLat(coords).addTo(map);
          clusterCountRef.current.set(clusterId, label);
        } else {
          label.setLngLat(coords);
        }
        const el = label.getElement();
        el.textContent = String(count);
        // 圈内是品牌色的浅底，文字用品牌主色，再补一层同色系光晕保证在瓦片上也清楚
        el.style.color = theme === 'dark' ? '#A9B4FF' : '#3F4AB5';
        el.style.textShadow = theme === 'dark' ? '0 0 3px rgba(8,8,10,.9)' : '0 0 3px rgba(255,255,255,.95)';
      }
      for (const [id, label] of clusterCountRef.current) {
        if (seen.has(id)) continue;
        label.remove();
        clusterCountRef.current.delete(id);
      }
    };

    let raf = 0;
    const schedule = (): void => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        sync();
      });
    };
    sync();
    map.on('move', schedule);
    map.on('moveend', schedule);
    map.on('idle', schedule);
    map.on('sourcedata', schedule);
    map.on('resize', schedule);
    map.on('style.load', schedule);
    return () => {
      cancelAnimationFrame(raf);
      map.off('move', schedule);
      map.off('moveend', schedule);
      map.off('idle', schedule);
      map.off('sourcedata', schedule);
      map.off('resize', schedule);
      map.off('style.load', schedule);
      clear();
    };
  }, [mode, items, theme]);

  // 视口目标（城市切换、搜索 flyTo、复位）
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const duration = view.animate && !reducedMotion ? 1100 : 0;
    if (view.bounds) {
      map.fitBounds(view.bounds, {
        // 国尺度时留白就是浪费画布：padding 收小，中国全图在宽屏上才铺得开
        padding: { top: 36, bottom: 28, left: 24, right: 24 },
        pitch: view.pitch,
        bearing: view.bearing,
        duration,
        maxZoom: view.maxZoom ?? 14,
        essential: true,
      });
      return;
    }
    map.flyTo({
      center: [view.lng, view.lat],
      zoom: view.zoom,
      pitch: view.pitch,
      bearing: view.bearing,
      duration,
      essential: true,
    });
  }, [view.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * 全国视图在窗口尺寸变化后重新 fit。
   *
   * 固定 zoom 在 1440 上刚好，拉到 2560 就缩成中间一小块，缩到 390 又会超出画布；
   * fitBounds 才能随画布比例铺满。防抖 120ms，拖动窗口时不会连续重算。
   * 只对全国视图生效：城市视图的相机是用户自己调过的，resize 不该把他拉回城中心。
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mode !== 'country' || city) return undefined;
    let timer = 0;
    const onResize = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!mapRef.current) return;
        map.fitBounds(COUNTRY_BOUNDS, {
          padding: { top: 36, bottom: 28, left: 24, right: 24 },
          pitch: COUNTRY_VIEW.pitch,
          bearing: COUNTRY_VIEW.bearing,
          duration: 0,
          maxZoom: 14,
        });
      }, 120);
    };
    map.on('resize', onResize);
    return () => {
      window.clearTimeout(timer);
      map.off('resize', onResize);
    };
  }, [mode, city]);

  // 城市标签与门店脉冲（DOM 标记，跟随主题重建）
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    for (const marker of cityMarkersRef.current) marker.remove();
    cityMarkersRef.current = [];
    storeMarkerRef.current?.remove();
    storeMarkerRef.current = null;

    const allSpecs: MapLabelSpec[] = city
      ? [{ key: `city:${city.key}`, name: city.name, lng: city.lng, lat: city.lat, priority: 0 }]
      : COUNTRY_LABEL_SPECS;
    const markers = new Map<string, Marker>();
    for (const spec of allSpecs) {
      const el = labelElement(spec.name, theme, spec.minor);
      const marker = new Marker({ element: el, anchor: 'center' }).setLngLat([spec.lng, spec.lat]).addTo(map);
      markers.set(spec.key, marker);
      cityMarkersRef.current.push(marker);
    }

    /**
     * 按当前投影摆位（1.7.13 修 B1）。
     *
     * 每次相机变化（缩放 / 平移 / 旋转 / 俯仰）都重算一次：
     * 国尺度挤不下时港澳分别上下错开、并用引线连回真实坐标；
     * 放大到区域尺度后同一套算法算出 0 位移，标签回到各自所在地。
     */
    let raf = 0;
    const apply = (): void => {
      const canvas = map.getCanvas();
      const width = canvas.clientWidth || containerRef.current?.clientWidth || 0;
      const height = canvas.clientHeight || containerRef.current?.clientHeight || 0;
      if (!width || !height) return;
      /**
       * 窄屏（手机）只保留必显的行政区划标签：14 个标签塞进 390px 宽的画布，
       * 只能靠大幅错位「挤下来」，反而看不清。城市名在窄屏本来就是次要信息。
       */
      const compact = width < 640;
      const specs = compact ? allSpecs.filter((s) => s.priority <= 4) : allSpecs;
      const visibleKeys = new Set(specs.map((s) => s.key));
      for (const [key, marker] of markers) {
        marker.getElement().style.display = visibleKeys.has(key) ? '' : 'none';
      }
      const placed = layoutMapLabels(
        (lng, lat) => {
          const p = map.project([lng, lat]);
          return [p.x, p.y];
        },
        specs,
        { width, height, zoom: map.getZoom() },
      );
      const features: Array<{
        type: 'Feature';
        geometry: { type: 'LineString'; coordinates: number[][] };
        properties: Record<string, never>;
      }> = [];
      for (const p of placed) {
        markers.get(p.key)?.setOffset(p.offset);
        if (!p.leader) continue;
        const anchor = map.project([p.lng, p.lat]);
        // 引线从真实坐标连到文字框最近的一条边，指向关系一眼能看出来
        const edge = {
          x: Math.min(Math.max(anchor.x, p.box.x), p.box.x + p.box.w),
          y: Math.min(Math.max(anchor.y, p.box.y), p.box.y + p.box.h),
        };
        const target = map.unproject(new Point(edge.x, edge.y));
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [[p.lng, p.lat], [target.lng, target.lat]] },
          properties: {},
        });
      }
      /**
       * 源必须每次现取：它在 `installOverlays()`（`style.load` 时才跑）里才创建，
       * 而本 effect 首屏挂载早于 `style.load` —— 在 effect 顶部取一次的话，
       * 闭包里永远是 `undefined`，首屏那条 `style.load → apply()` 会空转，
       * 引线要等用户第一次缩放/换主题才出现（1.7.13 终验 B1）。
       */
      const leaderSource = map.getSource(LABEL_LEADER_SOURCE) as GeoJSONSource | undefined;
      leaderSource?.setData({ type: 'FeatureCollection', features } as never);
    };
    const schedule = (): void => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        apply();
      });
    };
    apply();
    map.on('move', schedule);
    map.on('resize', schedule);
    // 换样式 / 首次加载后自建图层会重建：这里直接 apply（不走 rAF），
    // 保证首屏就能拿到刚创建的引线源，页面不可见时也不会因为 rAF 不触发而漏画
    map.on('style.load', apply);

    if (city) {
      const el = document.createElement('div');
      el.className = reducedMotion ? 'warroom-store no-pulse' : 'warroom-store';
      el.title = `门店位置：${city.name}`;
      const marker = new Marker({ element: el, anchor: 'center' }).setLngLat([city.lng, city.lat]).addTo(map);
      storeMarkerRef.current = marker;
    }

    return () => {
      map.off('move', schedule);
      map.off('resize', schedule);
      map.off('style.load', apply);
      cancelAnimationFrame(raf);
    };
  }, [city, theme, reducedMotion]);

  // 待办飞线的彗星动画：自定义 rAF，不依赖任何第三方动画库
  useEffect(() => {
    const map = mapRef.current;
    trailsRef.current = [];
    if (!map || reducedMotion || trailItems.length === 0 || !city) return undefined;
    const { paths } = buildTrails(city, trailItems);
    trailsRef.current = paths;
    if (paths.length === 0) return undefined;

    let raf = 0;
    let last = 0;
    const started = performance.now();
    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick);
      if (now - last < 60) return;
      last = now;
      if (document.hidden) return;
      const source = map.getSource(COMET_SOURCE) as GeoJSONSource | undefined;
      if (!source) return;
      const elapsed = (now - started) / 4200;
      const features = trailsRef.current.map((path) => {
        const t = (elapsed + path.phase) % 1;
        const idx = Math.min(path.points.length - 1, Math.floor(t * (path.points.length - 1)));
        return {
          type: 'Feature' as const,
          geometry: { type: 'Point' as const, coordinates: path.points[idx] },
          properties: {},
        };
      });
      source.setData({ type: 'FeatureCollection', features });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [city, trailItems, reducedMotion, provider, theme]);

  // 自动旋转：默认关；开启时自动尊重「减少动态效果」系统设置
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !autoRotate || reducedMotion) return undefined;
    const timer = window.setInterval(() => {
      if (!document.hidden) map.setBearing(map.getBearing() + 0.6);
    }, 400);
    return () => window.clearInterval(timer);
  }, [autoRotate, reducedMotion]);

  return <div ref={containerRef} className="warroom-map-canvas" />;
}

/** 在样式就绪后装一次自建图层（幂等：已存在就跳过） */
function installOverlays(map: MapLibreMap, theme: MapTheme, provider: MapProviderMeta, mode: MapMode): void {
  const c = MAP_THEME[theme];
  // 底图自带的国界与国家标签一律隐藏：中国国界口径由我们自己的图层负责，
  // 不能让两套边界同时出现在视野里（城市视图虽然看不到国界，标签仍会在低缩放露头）
  if (provider.id === 'openfreemap') {
    for (const id of ['boundary_3', 'boundary_disputed', 'label_country_3', 'label_country_2', 'label_country_1']) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
    }
  }
  if (!map.getSource('warroom-china')) {
    map.addSource('warroom-china', { type: 'geojson', data: CHINA_OUTLINE_DATA as never });
    map.addLayer({
      id: 'warroom-china-land',
      type: 'fill',
      source: 'warroom-china',
      paint: { 'fill-color': c.land, 'fill-opacity': mode === 'country' && provider.id !== 'standard' ? 1 : 0 },
    });
    map.addLayer({
      id: 'warroom-china-3d',
      type: 'fill-extrusion',
      source: 'warroom-china',
      maxzoom: 7,
      paint: {
        'fill-extrusion-color': c.landSide,
        // 国家视图的高度是示意性的（真实地形起伏在底图源里），只为让俯仰有体积感
        'fill-extrusion-height': 220_000,
        'fill-extrusion-base': 0,
        'fill-extrusion-opacity': mode === 'country' && provider.id !== 'standard' ? 0.92 : 0,
      },
    });
  }

  /**
   * 城市轮廓（1.8.1）：真实边界多边形，明显品牌色描边 + 淡填充。
   * 数据在 applyData 里写入；这里只建空源与图层（幂等）。
   */
  if (!map.getSource(CITY_BOUNDARY_SOURCE)) {
    map.addSource(CITY_BOUNDARY_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'warroom-city-boundary-fill',
      type: 'fill',
      source: CITY_BOUNDARY_SOURCE,
      paint: { 'fill-color': theme === 'dark' ? '#A9B4FF' : '#3F4AB5', 'fill-opacity': theme === 'dark' ? 0.12 : 0.08 },
    });
    map.addLayer({
      id: 'warroom-city-boundary-line',
      type: 'line',
      source: CITY_BOUNDARY_SOURCE,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': theme === 'dark' ? '#A9B4FF' : '#3F4AB5',
        'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2, 11, 3, 14, 3.6],
        'line-opacity': 1,
      },
    });
  }

  /**
   * 居住区（小区）轮廓（1.8.1）：直接用城市底图矢量瓦片的 landuse 图层绘制，
   * 几何是 OpenStreetMap 的真实居住区边界（随瓦片一起到，不额外发请求）。
   * 只在开源矢量底图（openfreemap）下存在；内置示意底图没有矢量瓦片，跳过。
   */
  if (provider.id === 'openfreemap' && map.getSource('openmaptiles') && !map.getLayer(RESIDENTIAL_FILL_LAYER)) {
    map.addLayer({
      id: RESIDENTIAL_FILL_LAYER,
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['==', ['get', 'class'], 'residential'],
      minzoom: 9,
      paint: { 'fill-color': theme === 'dark' ? '#A9B4FF' : '#3F4AB5', 'fill-opacity': theme === 'dark' ? 0.1 : 0.07 },
    });
    map.addLayer({
      id: RESIDENTIAL_LINE_LAYER,
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['==', ['get', 'class'], 'residential'],
      minzoom: 11,
      paint: {
        'line-color': theme === 'dark' ? '#A9B4FF' : '#3F4AB5',
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.5, 15, 1.3],
        'line-opacity': 0.5,
      },
    });
    map.addLayer({
      id: RESIDENTIAL_LABEL_LAYER,
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['all', ['==', ['get', 'class'], 'residential'], ['!=', ['get', 'name'], '']],
      minzoom: 13.5,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Regular'],
        'text-size': 11,
        'text-max-width': 8,
        'text-padding': 4,
      },
      paint: {
        'text-color': c.label,
        'text-halo-color': c.labelHalo,
        'text-halo-width': 1.2,
      },
    });
  }

  /** 搜到的小区高亮（1.8.1）：名称检索结果的多边形，品牌色实线 + 稍深填充 */
  if (!map.getSource(AREA_FOCUS_SOURCE)) {
    map.addSource(AREA_FOCUS_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'warroom-area-focus-fill',
      type: 'fill',
      source: AREA_FOCUS_SOURCE,
      paint: { 'fill-color': theme === 'dark' ? '#A9B4FF' : '#3F4AB5', 'fill-opacity': 0.2 },
    });
    map.addLayer({
      id: 'warroom-area-focus-line',
      type: 'line',
      source: AREA_FOCUS_SOURCE,
      paint: { 'line-color': theme === 'dark' ? '#A9B4FF' : '#3F4AB5', 'line-width': 2.2, 'line-opacity': 0.95 },
    });
  }

  // OpenFreeMap 的深色样式不带 3D 建筑：用同一个 openmaptiles 源自己补一层挤出
  if (provider.id === 'openfreemap' && mode === 'city' && theme === 'dark' && map.getSource('openmaptiles') && !map.getLayer('warroom-ofm-3d')) {
    map.addLayer({
      id: 'warroom-ofm-3d',
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13.5,
      paint: {
        'fill-extrusion-color': c.building,
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height'], 12],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': 0.92,
      },
    });
  }

  // 十段线只在国家视图绘制：它是国家主权要素，不能跟着城市视图一起缩放漂移
  if (mode === 'country' && !map.getSource('warroom-ten-dash')) {
    map.addSource('warroom-ten-dash', { type: 'geojson', data: CHINA_TEN_DASH_LINE as never });
    map.addLayer({
      id: 'warroom-ten-dash',
      type: 'line',
      source: 'warroom-ten-dash',
      paint: {
        'line-color': theme === 'dark' ? '#8A93C9' : '#3F4AB5',
        'line-width': 1.6,
        'line-opacity': 0.72,
      },
    });
  }

  if (!map.getSource(STREETS_SOURCE)) {
    map.addSource(STREETS_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'warroom-streets',
      type: 'line',
      source: STREETS_SOURCE,
      paint: { 'line-color': c.street, 'line-width': 1 },
    });
  }

  // 标签引线：细虚线，颜色跟标签一致；数据由标签布局在每次相机变化后写入
  if (!map.getSource(LABEL_LEADER_SOURCE)) {
    map.addSource(LABEL_LEADER_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: LABEL_LEADER_SOURCE,
      type: 'line',
      source: LABEL_LEADER_SOURCE,
      paint: {
        'line-color': c.label,
        'line-width': 0.8,
        'line-opacity': 0.45,
        'line-dasharray': [2, 2],
      },
    });
  }

  if (!map.getSource(BLOCKS_SOURCE)) {
    map.addSource(BLOCKS_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'warroom-blocks-3d',
      type: 'fill-extrusion',
      source: BLOCKS_SOURCE,
      minzoom: 10,
      paint: {
        'fill-extrusion-color': [
          'interpolate',
          ['linear'],
          ['get', 'height'],
          0,
          c.building,
          90,
          c.buildingTop,
        ],
        'fill-extrusion-height': ['get', 'height'],
        'fill-extrusion-base': 0,
        'fill-extrusion-opacity': 0.95,
      },
    });
  }

  if (!map.getSource(TRAIL_SOURCE)) {
    map.addSource(TRAIL_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'warroom-trails',
      type: 'line',
      source: TRAIL_SOURCE,
      paint: {
        'line-color': theme === 'dark' ? '#A9B4FF' : '#3F4AB5',
        'line-width': 1.4,
        'line-opacity': 0.45,
        'line-dasharray': [2, 2],
      },
    });
  }

  if (!map.getSource(COMET_SOURCE)) {
    map.addSource(COMET_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'warroom-comets',
      type: 'circle',
      source: COMET_SOURCE,
      paint: {
        'circle-radius': 3.5,
        'circle-color': theme === 'dark' ? '#A9B4FF' : '#3F4AB5',
        'circle-blur': 0.2,
      },
    });
  }

  if (!map.getSource(MARKERS_SOURCE)) {
    /**
     * 聚合**只在城市视图**开（1.7.19）。
     *
     * 全国视图下同城客户的屏幕距离是 0–1px，聚合会把 3 个点收成一个圈：
     * 圆按 point_count 放大，却没有数字（离线不带 glyph），用户只看到「1 个」，
     * 与 KPI / 列表的 3 位对不上，被收进圈里的点也点不开。国家视图因此改成
     * 「不聚合 + 屏幕错位」（见 `countryMarkerPositions`），每个客户各有一个可点的标记。
     */
    map.addSource(MARKERS_SOURCE, {
      type: 'geojson',
      data: markersGeoJson([]),
      cluster: mode === 'city',
      clusterRadius: 46,
      clusterMaxZoom: 15,
    });
    map.addLayer({
      id: 'warroom-clusters',
      type: 'circle',
      source: MARKERS_SOURCE,
      filter: ['has', 'point_count'],
      paint: {
        // 聚合圈的大小就是「数量」，不依赖字体 glyph，离线也能渲染
        'circle-color': theme === 'dark' ? 'rgba(169, 180, 255, 0.22)' : 'rgba(63, 74, 181, 0.16)',
        'circle-stroke-color': theme === 'dark' ? '#A9B4FF' : '#3F4AB5',
        'circle-stroke-width': 1,
        'circle-radius': ['step', ['get', 'point_count'], 15, 5, 20, 15, 26, 40, 33],
      },
    });
    map.addLayer({
      id: MARKERS_SOURCE,
      type: 'circle',
      source: MARKERS_SOURCE,
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-radius': 7,
        'circle-color': [
          'match',
          ['get', 'stage'],
          'intake', STAGE_COLORS.intake,
          'invite', STAGE_COLORS.invite,
          'visit', STAGE_COLORS.visit,
          'design', STAGE_COLORS.design,
          'deal', STAGE_COLORS.deal,
          'engineering', STAGE_COLORS.engineering,
          'acceptance', STAGE_COLORS.acceptance,
          'aftercare', STAGE_COLORS.aftercare,
          STAGE_COLORS.intake,
        ],
        'circle-stroke-color': theme === 'dark' ? '#0B0C10' : '#FFFFFF',
        'circle-stroke-width': 2,
      },
    });
  }

  if (!map.getSource(SELECTED_SOURCE)) {
    map.addSource(SELECTED_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'warroom-selected',
      type: 'circle',
      source: SELECTED_SOURCE,
      paint: {
        'circle-radius': 17,
        'circle-color': 'rgba(0,0,0,0)',
        'circle-stroke-color': theme === 'dark' ? '#FFFFFF' : '#121214',
        'circle-stroke-width': 2,
        'circle-stroke-opacity': 0.75,
      },
    });
  }
}

/** 数据 → 图层（城市切换时只换数据，不重建样式） */
function applyData(
  map: MapLibreMap,
  items: MapCustomer[],
  selectedId: string | null,
  city: CityPreset | null,
  trailItems: MapCustomer[],
  provider: MapProviderMeta,
  mode: MapMode,
  cityBoundary?: GeoCollection | null,
  focusAreas?: GeoCollection | null,
): void {
  // 城市轮廓只在城市视图画；全国视图有自己的轮廓层
  const boundarySource = map.getSource(CITY_BOUNDARY_SOURCE) as GeoJSONSource | undefined;
  boundarySource?.setData((mode === 'city' && cityBoundary ? cityBoundary : { type: 'FeatureCollection', features: [] }) as never);
  const focusSource = map.getSource(AREA_FOCUS_SOURCE) as GeoJSONSource | undefined;
  focusSource?.setData((mode === 'city' && focusAreas ? focusAreas : { type: 'FeatureCollection', features: [] }) as never);
  const markers = map.getSource(MARKERS_SOURCE) as GeoJSONSource | undefined;
  /**
   * 国家视图的客户点由 DOM 标记负责（`dotMarkers` effect）：canvas 圆点会被国家板深度遮挡，
   * 而 DOM 标记永远在上层。这里把 canvas 源清空，避免同一客户被画两次。
   * 城市视图仍走 canvas（有聚合、有街区块，点位已被 fitBounds 拉开）。
   */
  markers?.setData(markersGeoJson(mode === 'country' ? [] : items) as never);

  const selected = items.find((it) => it.pointId === selectedId);
  const selectedSource = map.getSource(SELECTED_SOURCE) as GeoJSONSource | undefined;
  selectedSource?.setData({
    type: 'FeatureCollection',
    features: selected && mode !== 'country'
      ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [selected.longitude, selected.latitude] }, properties: {} }]
      : [],
  } as never);

  const blocksSource = map.getSource(BLOCKS_SOURCE) as GeoJSONSource | undefined;
  const streetsSource = map.getSource(STREETS_SOURCE) as GeoJSONSource | undefined;
  if (city && provider.id === 'placeholder' && mode === 'city') {
    const { blocks, streets } = buildCityBlocks(city, items);
    blocksSource?.setData(blocks as never);
    streetsSource?.setData(streets as never);
  } else {
    blocksSource?.setData({ type: 'FeatureCollection', features: [] } as never);
    streetsSource?.setData({ type: 'FeatureCollection', features: [] } as never);
  }

  const trailSource = map.getSource(TRAIL_SOURCE) as GeoJSONSource | undefined;
  const cometSource = map.getSource(COMET_SOURCE) as GeoJSONSource | undefined;
  if (city && trailItems.length > 0) {
    const { lines } = buildTrails(city, trailItems);
    trailSource?.setData({ type: 'FeatureCollection', features: lines } as never);
    cometSource?.setData({ type: 'FeatureCollection', features: [] });
  } else {
    trailSource?.setData({ type: 'FeatureCollection', features: [] });
    cometSource?.setData({ type: 'FeatureCollection', features: [] });
  }
}
