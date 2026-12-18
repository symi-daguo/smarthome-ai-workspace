import {
  AttributionControl,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  type GeoJSONSource,
  type MapGeoJSONFeature,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import { stageOf, STAGE_COLORS, type MapCustomer } from '../../lib/customerMap';
import { CHINA_TEN_DASH_LINE } from '../../data/chinaOutline';
import {
  CHINA_OUTLINE_DATA,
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
  autoRotate: boolean;
  reducedMotion: boolean;
  onReady: () => void;
  onError: (message: string) => void;
  /**
   * 城市底图不可达（离网 / 内网 / 瓦片源挂了）时回调。
   * 上层收到后切到本地示意底图并提示「暂无地图数据」，而不是留一块白屏。
   */
  onTileFallback?: () => void;
}

const MARKERS_SOURCE = 'warroom-markers';
const TRAIL_SOURCE = 'warroom-trails';
const COMET_SOURCE = 'warroom-comets';
const SELECTED_SOURCE = 'warroom-selected';
const BLOCKS_SOURCE = 'warroom-blocks';
const STREETS_SOURCE = 'warroom-streets';

/** 客户点 → GeoJSON（聚合靠 cluster，阶段色由属性带出） */
function markersGeoJson(items: MapCustomer[]) {
  return {
    type: 'FeatureCollection' as const,
    features: items.map((it) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [it.longitude, it.latitude] },
      properties: {
        houseId: it.houseId,
        stage: stageOf(it),
        label: it.customerName,
      },
    })),
  };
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
    lines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: points }, properties: { id: it.houseId } });
    paths.push({ id: it.houseId, points, phase: (index * 0.17) % 1 });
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
 * 国家视图的定位标签。
 *
 * 用词按官方口径：台湾省 / 香港特别行政区 / 澳门特别行政区 / 海南省 / 南海诸岛，
 * 不写「地区」「国家」这类模糊措辞。香港与澳门在国尺度上只差几像素，
 * 用较小的字号 + 左右错位避免叠字（`minor`）。
 */
const COUNTRY_LABELS: Array<{ name: string; lng: number; lat: number; offset?: [number, number]; minor?: boolean }> = [
  { name: '北京', lng: 116.4074, lat: 39.9042 },
  { name: '上海', lng: 121.4737, lat: 31.2304 },
  { name: '广州', lng: 113.2644, lat: 23.1291 },
  { name: '成都', lng: 104.0665, lat: 30.5723 },
  { name: '武汉', lng: 114.3054, lat: 30.5931 },
  { name: '西安', lng: 108.9398, lat: 34.3416 },
  { name: '沈阳', lng: 123.4315, lat: 41.8057 },
  { name: '乌鲁木齐', lng: 87.6168, lat: 43.8256 },
  { name: '拉萨', lng: 91.1409, lat: 29.6456 },
  { name: '台湾省', lng: 121.0, lat: 23.7, offset: [0, 2] },
  { name: '香港特别行政区', lng: 114.1694, lat: 22.3193, offset: [46, -6], minor: true },
  { name: '澳门特别行政区', lng: 113.5439, lat: 22.1987, offset: [-52, 10], minor: true },
  { name: '海南省', lng: 109.8, lat: 19.2, offset: [0, 4] },
  { name: '南海诸岛', lng: 112.0, lat: 7.6, minor: true },
];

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
  autoRotate,
  reducedMotion,
  onReady,
  onError,
  onTileFallback,
}: WarRoomMapProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const cityMarkersRef = useRef<Marker[]>([]);
  const storeMarkerRef = useRef<Marker | null>(null);
  const trailsRef = useRef<Array<{ points: number[][]; phase: number }>>([]);
  const styleReadyRef = useRef(false);
  const callbacksRef = useRef({ onSelect, onError, onReady, onTileFallback });
  callbacksRef.current = { onSelect, onError, onReady, onTileFallback };
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const trailsItemsRef = useRef(trailItems);
  trailsItemsRef.current = trailItems;
  /**
   * 样式加载回调里要读的是**当前**的地图参数。
   * 如果直接用初始化时的 props，切到城市视图后重装 overlay 仍按「国家视图」处理，
   * 中国的 fill 会把整个城市盖住（看起来地图是空白/米色）。
   */
  const renderRef = useRef({ items, selectedId, city, theme, provider, mode });
  renderRef.current = { items, selectedId, city, theme, provider, mode };

  // 初始化一次；样式切换、数据更新都在后续 effect 里做（重建地图会丢相机）
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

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
    map.addControl(new AttributionControl({ compact: false }), 'bottom-right');

    const onStyleLoad = (): void => {
      styleReadyRef.current = true;
      const cur = renderRef.current;
      installOverlays(map, cur.theme, cur.provider, cur.mode);
      applyData(map, cur.items, cur.selectedId, cur.city, trailsItemsRef.current, cur.provider, cur.mode);
      callbacksRef.current.onReady();
    };
    map.on('style.load', onStyleLoad);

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
      const houseId = String(hit.properties?.houseId ?? '');
      const found = itemsRef.current.find((it) => it.houseId === houseId) ?? null;
      callbacksRef.current.onSelect(found);
    });

    map.on('mouseenter', [MARKERS_SOURCE, 'warroom-clusters'], () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', [MARKERS_SOURCE, 'warroom-clusters'], () => {
      map.getCanvas().style.cursor = '';
    });

    return () => {
      for (const marker of cityMarkersRef.current) marker.remove();
      cityMarkersRef.current = [];
      storeMarkerRef.current?.remove();
      storeMarkerRef.current = null;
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
      applyData(map, items, selectedId, city, trailItems, provider, mode);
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

  // 数据 / 选中 / 城市变化
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    applyData(map, items, selectedId, city, trailItems, provider, mode);
  }, [items, selectedId, city, trailItems, provider, mode]);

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
        maxZoom: 14,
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

  // 城市标签与门店脉冲（DOM 标记，跟随主题重建）
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const marker of cityMarkersRef.current) marker.remove();
    cityMarkersRef.current = [];
    storeMarkerRef.current?.remove();
    storeMarkerRef.current = null;

    type MapLabel = { name: string; lng: number; lat: number; offset?: [number, number]; minor?: boolean };
    const labels: MapLabel[] = city ? [{ name: city.name, lng: city.lng, lat: city.lat }] : COUNTRY_LABELS;
    for (const label of labels) {
      const el = labelElement(label.name, theme, label.minor);
      const marker = new Marker({ element: el, anchor: 'center', offset: label.offset ?? [0, -18] })
        .setLngLat([label.lng, label.lat])
        .addTo(map);
      cityMarkersRef.current.push(marker);
    }

    if (city) {
      const el = document.createElement('div');
      el.className = reducedMotion ? 'warroom-store no-pulse' : 'warroom-store';
      el.title = `门店位置：${city.name}`;
      const marker = new Marker({ element: el, anchor: 'center' }).setLngLat([city.lng, city.lat]).addTo(map);
      storeMarkerRef.current = marker;
    }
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
      paint: { 'fill-color': c.land, 'fill-opacity': mode === 'country' && provider.id !== 'tianditu' ? 1 : 0 },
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
        'fill-extrusion-opacity': mode === 'country' && provider.id !== 'tianditu' ? 0.92 : 0,
      },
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
    map.addSource(MARKERS_SOURCE, {
      type: 'geojson',
      data: markersGeoJson([]),
      cluster: true,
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
): void {
  const markers = map.getSource(MARKERS_SOURCE) as GeoJSONSource | undefined;
  markers?.setData(markersGeoJson(items) as never);

  const selected = items.find((it) => it.houseId === selectedId);
  const selectedSource = map.getSource(SELECTED_SOURCE) as GeoJSONSource | undefined;
  selectedSource?.setData({
    type: 'FeatureCollection',
    features: selected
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
