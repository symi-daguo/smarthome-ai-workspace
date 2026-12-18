import type { StyleSpecification } from 'maplibre-gl';
import { CHINA_OUTLINE } from '../data/chinaOutline';

/**
 * 底图源抽象与城市视图参数（1.7.13）。
 *
 * 为什么必须抽象：中国地图的国界（含台湾省）是硬约束，公开的境外矢量瓦片
 * （OpenFreeMap / OSM 默认样式）国界口径与我国官方主张不一致，**不能作为最终底图**。
 * 底图必须换成持牌/审图合规源（天地图等），而这类源都要 Key、且能力各不相同
 * （有的只有栅格瓦片、没有 3D 建筑）。把「源」与「地图交互」解耦后，
 * 换源只改这里，地图组件（WarRoomMap）不动。
 *
 * 当前默认是 `openfreemap`：城市视图用它的矢量瓦片做 3D 建筑（免费、无 Key）；
 * 全国视图**不使用**它的国界，改画内置中国轮廓（含台湾省、香港特别行政区、
 * 澳门特别行政区、海南省）与南海诸岛十段线。该轮廓数据不是标准地图，
 * 界面会明确标注；拿到审图合规源与 Key 后把 `VITE_MAP_PROVIDER` 改成 `tianditu`、
 * `VITE_MAP_KEY` 填 Key 即可，无需改组件代码。
 */

export type MapProviderId = 'openfreemap' | 'placeholder' | 'tianditu' | 'amap' | 'baidu';

export interface MapProviderMeta {
  id: MapProviderId;
  label: string;
  /** 渲染方式：本地矢量 / OGC 栅格瓦片 / 厂商自有 SDK */
  kind: 'local' | 'wmts' | 'sdk';
  /** 能否与 MapLibre 组合（SDK 型不能） */
  mapLibreCompatible: boolean;
  /** 是否具备城市级 3D 建筑（fill-extrusion 或厂商 3D 引擎） */
  buildings3d: boolean;
  /** 国界口径 */
  boundary: string;
  keyRequired: boolean;
  /** 授权/合规要点（结论见交付报告，界面只显示短句） */
  licensing: string;
  /** 是否已实现可渲染的样式构建 */
  implemented: boolean;
  note: string;
}

/**
 * 调研结论（2026-12，逐项核对官方文档）：
 *
 * - 天地图：OGC WMTS，可直接与 MapLibre 组合；国界与审图口径合规；
 *   公开 API 是二维瓦片（vec/cva），城市级 3D 建筑只在部分省级节点/三维服务里，
 *   需要单独申请。个人开发者约 1 万次/日配额，商用需按平台条款申请授权。
 * - 高德：JS API 2.0 的 `viewMode: '3D'` 支持俯仰/旋转与 3D 建筑，但是自有引擎，
 *   瓦片端点不对外开放，不能与 MapLibre 组合；商用需购买技术服务许可；坐标为 GCJ-02。
 * - 百度：JSAPI 4.0（WebGL）支持 3D 视角，自有引擎、需 Key、商用需授权；坐标为 BD-09。
 *
 * 因此「MapLibre + 合规国界」当前只有天地图这条可落地路径；它的公开瓦片没有 3D 建筑，
 * 3D 建筑要么等省级三维服务，要么由我们按授权数据自己挤出。在拿到 Key 之前，
 * 用本地示意底图保证「国界含台湾、可俯仰旋转缩放、标记与交互完整」，并显著标注。
 */
export const MAP_PROVIDERS: MapProviderMeta[] = [
  {
    id: 'openfreemap',
    label: 'OpenFreeMap（开源）',
    kind: 'local',
    mapLibreCompatible: true,
    buildings3d: true,
    boundary: '城市级矢量瓦片；国界不使用底图口径，全国视图改画自带中国轮廓（含台湾）',
    keyRequired: false,
    licensing: '瓦片数据 © OpenStreetMap 贡献者（ODbL），样式来自 OpenFreeMap 开源项目；免费、无需 Key，必须署名',
    implemented: true,
    note: '城市 3D 主视觉：免费矢量瓦片 + 建筑挤出；全国视图不用它的国界，改画本地中国轮廓。',
  },
  {
    id: 'placeholder',
    label: '示意底图（内置）',
    kind: 'local',
    mapLibreCompatible: true,
    buildings3d: true,
    boundary: '中国示意轮廓：大陆 31 个省级行政区 + 台湾省 + 香港特别行政区 + 澳门特别行政区 + 海南省 + 南海诸岛十段线；非标准地图',
    keyRequired: false,
    licensing: '轮廓数据 Natural Earth（公有领域）；十段线 © OpenStreetMap 贡献者（ODbL）；合成建筑体块由本项目生成',
    implemented: true,
    note: '未接入持牌底图源时的占位：国家视图含台湾，城市视图为合成建筑体块，不冒充真实底图。',
  },
  {
    id: 'tianditu',
    label: '天地图',
    kind: 'wmts',
    mapLibreCompatible: true,
    buildings3d: false,
    boundary: '国家地理信息公共服务平台标准底图（审图合规）',
    keyRequired: true,
    licensing: '需在天地图开发者平台申请 Key；商用按平台条款申请授权，保留「天地图」署名',
    implemented: true,
    note: 'OGC WMTS 栅格瓦片（vec_w + cva_w），可直接叠在 MapLibre 上；公开瓦片不带 3D 建筑。',
  },
  {
    id: 'amap',
    label: '高德地图',
    kind: 'sdk',
    mapLibreCompatible: false,
    buildings3d: true,
    boundary: '高德自有底图（GCJ-02）',
    keyRequired: true,
    licensing: '商用需购买高德技术服务使用许可；瓦片端点不对外开放',
    implemented: false,
    note: '3D 效果最好，但只能整页换用高德 JS API，无法与 MapLibre 组合。',
  },
  {
    id: 'baidu',
    label: '百度地图',
    kind: 'sdk',
    mapLibreCompatible: false,
    buildings3d: true,
    boundary: '百度自有底图（BD-09）',
    keyRequired: true,
    licensing: '商用需申请授权；自有 JSAPI 4.0 引擎',
    implemented: false,
    note: 'BD-09 坐标需要额外换算，且同样无法与 MapLibre 组合。',
  },
];

const ENV = import.meta.env as unknown as Record<string, string | undefined>;

/** 按 id 取底图源元信息（城市底图不可达时切回本地示意底图用） */
export function providerById(id: MapProviderId): MapProviderMeta {
  return MAP_PROVIDERS.find((p) => p.id === id) ?? MAP_PROVIDERS[0];
}

/** 请求的底图源（部署期配置）；默认 OpenFreeMap（免费、无 Key） */
export const REQUESTED_PROVIDER = (ENV.VITE_MAP_PROVIDER ?? 'openfreemap') as MapProviderId;

/** 底图 Key（天地图等需要 Key 的源） */
export const PROVIDER_KEY = ENV.VITE_MAP_KEY ?? '';

export interface ResolvedProvider {
  /** 实际用于渲染的源 */
  active: MapProviderMeta;
  /** 请求的源（可能因缺 Key / 未实现而回退） */
  requested: MapProviderMeta;
  /** 回退原因；null 表示按请求的源渲染 */
  fallbackReason: string | null;
}

function metaOf(id: MapProviderId): MapProviderMeta {
  return MAP_PROVIDERS.find((p) => p.id === id) ?? MAP_PROVIDERS[0];
}

/**
 * 解析当前底图源。
 *
 * 缺 Key、源未实现、源不能与 MapLibre 组合时**回退到示意底图，并把原因返回给界面** ——
 * 不静默降级：用户必须看到「现在看的不是最终底图」以及差哪一步。
 */
export function resolveMapProvider(): ResolvedProvider {
  const requested = metaOf(REQUESTED_PROVIDER);
  // 缺 Key / 未实现时回退到开源底图，而不是空白地图；原因照样回显给界面
  const fallback = (reason: string): ResolvedProvider => ({ active: metaOf('openfreemap'), requested, fallbackReason: reason });
  if (!requested.implemented) return fallback(`${requested.label} 尚未接入（${requested.note}）`);
  if (!requested.mapLibreCompatible) return fallback(`${requested.label} 是自有引擎，不能与 MapLibre 组合`);
  if (requested.keyRequired && !PROVIDER_KEY.trim()) {
    return fallback(`${requested.label} 需要配置 VITE_MAP_KEY，当前未配置`);
  }
  return { active: requested, requested, fallbackReason: null };
}

/** 地图主题色：明暗两套，与全站 token 同一色系（黑白体系 + 一个靛蓝强调色） */
export const MAP_THEME = {
  light: {
    ocean: '#EEF0F4',
    land: '#F5F3EF',
    landSide: '#D9D5CE',
    building: '#DCD8D2',
    buildingTop: '#C9C4BB',
    street: 'rgba(18, 18, 20, 0.10)',
    label: 'rgba(18, 18, 20, 0.72)',
    labelHalo: 'rgba(255, 255, 255, 0.85)',
    pulse: 'rgba(63, 74, 181, 0.35)',
  },
  dark: {
    ocean: '#0B0C10',
    land: '#17181C',
    landSide: '#1F2126',
    building: '#32343B',
    buildingTop: '#3E414A',
    street: 'rgba(255, 255, 255, 0.08)',
    label: 'rgba(244, 244, 245, 0.74)',
    labelHalo: 'rgba(8, 8, 10, 0.85)',
    pulse: 'rgba(169, 180, 255, 0.42)',
  },
} as const;

export type MapTheme = keyof typeof MAP_THEME;

/** 底图署名：无论哪个源都显示（OpenStreetMap 只在天地图不适用，因此按源区分） */
export function attributionOf(provider: MapProviderMeta): string {
  if (provider.id === 'tianditu') return '© 天地图 · 国家地理信息公共服务平台';
  if (provider.id === 'openfreemap') return '城市底图 © OpenFreeMap · © OpenStreetMap 贡献者（ODbL） · 全国视图为本地中国轮廓（含台湾省）';
  if (provider.id === 'placeholder') return '示意轮廓 © Natural Earth（公有领域） · 合成建筑由本工作台生成';
  return `© ${provider.label}`;
}

/** 天地图 WMTS 瓦片模板（OGC WMTS，MapLibre 会替换 URL 里的 {z}/{x}/{y}） */
function tiandituTile(layer: string, matrix: string, key: string): string {
  return (
    `https://t0.tianditu.gov.cn/${layer}_${matrix}/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0` +
    `&LAYER=${layer}&STYLE=default&TILEMATRIXSET=${matrix}&FORMAT=tiles` +
    `&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${encodeURIComponent(key)}`
  );
}

/**
 * 构建 MapLibre 样式。
 *
 * 国家轮廓与合成建筑体块由地图组件以 overlay 方式叠加（城市切换只换数据，不重建样式），
 * 所以这里只放背景与「陆地」底色；天地图则放两套 WMTS 栅格源（底图 + 注记）。
 */
export type MapMode = 'country' | 'city';

/** OpenFreeMap 开源样式（免费、无 Key；必须显示署名） */
const OPENFREEMAP_STYLE: Record<MapTheme, string> = {
  light: 'https://tiles.openfreemap.org/styles/liberty',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};

export function buildMapStyle(provider: MapProviderMeta, theme: MapTheme, mode: MapMode): StyleSpecification | string {
  const c = MAP_THEME[theme];
  /**
   * 全国视图**不用**底图自带的国界：OpenFreeMap / OSM 的中国边界口径不符合要求。
   * 城市视图才用它的矢量瓦片（城市级看不到国界），这样既拿到免费 3D 建筑，
   * 又不会把错误的国界与「China / Taiwan」标签露出来。
   */
  if (provider.id === 'openfreemap' && mode === 'city') return OPENFREEMAP_STYLE[theme];
  if (provider.id === 'tianditu') {
    return {
      version: 8,
      name: 'warroom-tianditu',
      sources: {
        'tdt-vec': {
          type: 'raster',
          tiles: [tiandituTile('vec', 'w', PROVIDER_KEY)],
          tileSize: 256,
          maxzoom: 18,
          attribution: attributionOf(provider),
        },
        'tdt-cva': {
          type: 'raster',
          tiles: [tiandituTile('cva', 'w', PROVIDER_KEY)],
          tileSize: 256,
          maxzoom: 18,
        },
      },
      layers: [
        { id: 'tdt-bg', type: 'background', paint: { 'background-color': c.ocean } },
        { id: 'tdt-vec', type: 'raster', source: 'tdt-vec', paint: { 'raster-opacity': 1 } },
        { id: 'tdt-cva', type: 'raster', source: 'tdt-cva', paint: { 'raster-opacity': 1 } },
      ],
    };
  }
  // placeholder / OpenFreeMap 的全国视图：纯色背景 + 本地轮廓（轮廓在 overlay 里绘制）
  return {
    version: 8,
    name: 'warroom-placeholder',
    sources: {},
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': c.ocean } }],
  };
}

/** 中国示意轮廓（作为 overlay 数据源使用） */
export const CHINA_OUTLINE_DATA = CHINA_OUTLINE;

export interface CityPreset {
  key: string;
  name: string;
  lng: number;
  lat: number;
}

/**
 * 城市预设（含台湾省与港澳）。
 *
 * 这里只是「视口导航」的目标点，不是行政区划数据；最终底图由持牌源提供，
 * 城市列表也会按门店档案与客户分布收敛，不需要 370 条。
 */
export const CITY_PRESETS: CityPreset[] = [
  { key: 'beijing', name: '北京', lng: 116.4074, lat: 39.9042 },
  { key: 'shanghai', name: '上海', lng: 121.4737, lat: 31.2304 },
  { key: 'guangzhou', name: '广州', lng: 113.2644, lat: 23.1291 },
  { key: 'shenzhen', name: '深圳', lng: 114.0579, lat: 22.5431 },
  { key: 'hangzhou', name: '杭州', lng: 120.1551, lat: 30.2741 },
  { key: 'nanjing', name: '南京', lng: 118.7969, lat: 32.0603 },
  { key: 'suzhou', name: '苏州', lng: 120.5853, lat: 31.2989 },
  { key: 'chengdu', name: '成都', lng: 104.0665, lat: 30.5723 },
  { key: 'chongqing', name: '重庆', lng: 106.5516, lat: 29.563 },
  { key: 'wuhan', name: '武汉', lng: 114.3054, lat: 30.5931 },
  { key: 'xian', name: '西安', lng: 108.9398, lat: 34.3416 },
  { key: 'changsha', name: '长沙', lng: 112.9388, lat: 28.2282 },
  { key: 'zhengzhou', name: '郑州', lng: 113.6254, lat: 34.7466 },
  { key: 'qingdao', name: '青岛', lng: 120.3826, lat: 36.0671 },
  { key: 'shenyang', name: '沈阳', lng: 123.4315, lat: 41.8057 },
  { key: 'kunming', name: '昆明', lng: 102.8329, lat: 24.8801 },
  { key: 'xiamen', name: '厦门', lng: 118.0894, lat: 24.4798 },
  { key: 'hefei', name: '合肥', lng: 117.2272, lat: 31.8206 },
  { key: 'jinan', name: '济南', lng: 117.1205, lat: 36.651 },
  { key: 'harbin', name: '哈尔滨', lng: 126.5349, lat: 45.8038 },
  { key: 'urumqi', name: '乌鲁木齐', lng: 87.6168, lat: 43.8256 },
  { key: 'lhasa', name: '拉萨', lng: 91.1409, lat: 29.6456 },
  { key: 'taipei', name: '台北', lng: 121.5654, lat: 25.033 },
  { key: 'hongkong', name: '香港', lng: 114.1694, lat: 22.3193 },
  { key: 'macao', name: '澳门', lng: 113.5439, lat: 22.1987 },
];

/** 国家视图：中国全图（含台湾省） */
export const COUNTRY_VIEW = { lng: 105.5, lat: 24.0, zoom: 2.1, pitch: 18, bearing: 0 } as const;

/**
 * 国家视图的框选范围：西起帕米尔（73.4°E）、东到黑瞎子岛（135.2°E）、
 * 北到漠河（53.6°N）、南到曾母暗沙（3.4°N，十段线最南端）。
 * 用 fitBounds 而不是固定 zoom，1920/2560/3840 宽屏下中国才不会缩成中间一小块。
 */
export const COUNTRY_BOUNDS: [[number, number], [number, number]] = [
  [73.4, 3.4],
  [135.2, 53.6],
];

/** 城市视图：俯仰约 50°，允许旋转 */
export const CITY_VIEW = { zoom: 13.2, pitch: 52, bearing: -18 } as const;

/** 城市归属半径（km）：用于把客户归到最近的门店城市 */
const CITY_RADIUS_KM = 60;

export function distanceKm(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 坐标落在哪个预设城市半径内（都没有则 null） */
export function cityOfPoint(lng: number, lat: number): CityPreset | null {
  let best: CityPreset | null = null;
  let bestKm = CITY_RADIUS_KM;
  for (const city of CITY_PRESETS) {
    const km = distanceKm(lng, lat, city.lng, city.lat);
    if (km <= bestKm) {
      best = city;
      bestKm = km;
    }
  }
  return best;
}

/**
 * 从客户坐标推断门店城市（众数）。
 *
 * 「门店城市」不能只做临时下拉：默认值应当由本店真实客户分布推出来，
 * 并且按租户分别持久化（见 readStoreCity / writeStoreCity）。
 */
export function inferStoreCity(items: { longitude: number; latitude: number }[]): CityPreset | null {
  const tally = new Map<string, { city: CityPreset; count: number }>();
  for (const it of items) {
    const city = cityOfPoint(it.longitude, it.latitude);
    if (!city) continue;
    const hit = tally.get(city.key);
    if (hit) hit.count += 1;
    else tally.set(city.key, { city, count: 1 });
  }
  let best: { city: CityPreset; count: number } | null = null;
  for (const v of tally.values()) if (!best || v.count > best.count) best = v;
  return best?.city ?? null;
}

const CITY_STORAGE_PREFIX = 'warroom.store-city.v1';

/** 门店城市按租户隔离存放：换租户不会沿用上一家的城市 */
export function readStoreCity(tenantId: string): CityPreset | null {
  try {
    const key = localStorage.getItem(`${CITY_STORAGE_PREFIX}:${tenantId}`);
    return key ? CITY_PRESETS.find((c) => c.key === key) ?? null : null;
  } catch {
    return null;
  }
}

export function writeStoreCity(tenantId: string, cityKey: string | null): void {
  try {
    const storageKey = `${CITY_STORAGE_PREFIX}:${tenantId}`;
    if (cityKey) localStorage.setItem(storageKey, cityKey);
    else localStorage.removeItem(storageKey);
  } catch {
    // 隐私模式下 localStorage 不可写：城市只在本次会话生效，不阻断地图
  }
}
