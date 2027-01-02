import type { RasterSourceSpecification, StyleSpecification } from 'maplibre-gl';
import { CHINA_OUTLINE } from '../data/chinaOutline';
import { CHINA_CITIES_AS_OF, CITY_SEEDS } from '../data/chinaCities';
import { BRAND_PRIMARY, BRAND_PRIMARY_DARK } from '../theme/tokens';

/**
 * 底图源抽象与城市视图参数（1.7.13，1.8.1 起城市清单扩至全国地级行政区）。
 *
 * 为什么必须抽象：中国地图的国界口径是硬约束，公开的境外矢量瓦片
 * （OpenFreeMap / OSM 默认样式）国界口径与我国官方主张不一致，**不能作为最终底图**。
 * 底图必须换成持牌/审图合规源（标准地图服务等），而这类源都要 Key、且能力各不相同
 * （有的只有栅格瓦片、没有 3D 建筑）。把「源」与「地图交互」解耦后，
 * 换源只改这里，地图组件（WarRoomMap）不动。
 *
 * 当前默认是 `openfreemap`：城市视图用它的矢量瓦片做 3D 建筑（免费、无 Key）；
 * 全国视图**不使用**它的国界，改画内置中国轮廓（覆盖全国省级行政区与南海诸岛十段线）。
 * 该轮廓数据不是标准地图，界面会明确标注；拿到审图合规源后，把 `VITE_MAP_PROVIDER`
 * 指向标准地图服务那一档，并用 `VITE_STANDARD_MAP_WMTS_URL`（及可选的注记层变量）
 * 填部署方自己的 WMTS 端点与 Key，无需改组件代码（界面显示「标准地图服务」）。
 */

export type MapProviderId = 'openfreemap' | 'placeholder' | 'standard';

export interface MapProviderMeta {
  id: MapProviderId;
  /** 界面上显示的源名称：只用中性描述，不出现任何厂商名 */
  label: string;
  /** 授权 / 合规要点（界面在底图角标的 tooltip 里显示，必须是中性表述） */
  licensing: string;
  note: string;
}

/**
 * 调研结论（2026-12，逐项核对官方文档；结论只写能力与约束，不写厂商名）：
 *
 * - 标准地图服务（政务平台）：OGC WMTS，可直接与 MapLibre 组合；国界与审图口径合规；
 *   公开 API 是二维瓦片（底图 + 注记两层），城市级 3D 建筑需另行申请三维服务；
 *   有每日配额，商用需按平台条款申请授权。
 * - 商业地图服务 A / B：自有 WebGL 引擎，原生支持俯仰 / 旋转与 3D 建筑，
 *   但瓦片端点不对外开放，不能与 MapLibre 组合，商用需购买授权；
 *   两者的坐标系分别是 GCJ-02 与 BD-09，入库前必须换算。
 *
 * 因此「MapLibre + 合规国界」当前只有标准地图服务这条可落地路径；它的公开瓦片
 * 没有 3D 建筑，3D 建筑要么等三维服务，要么按授权数据自己挤出。在拿到 Key 之前，
 * 用本地示意底图保证「国界口径合规、可俯仰旋转缩放、标记与交互完整」，并显著标注。
 */
export const MAP_PROVIDERS: MapProviderMeta[] = [
  {
    id: 'openfreemap',
    label: '开源矢量底图',
    licensing: '瓦片数据 © OpenStreetMap 贡献者（ODbL），样式来自 OpenFreeMap 开源项目；免费、无需 Key，必须署名',
    note: '城市 3D 主视觉：免费矢量瓦片 + 建筑挤出；全国视图不用它的国界，改画本地中国轮廓。',
  },
  {
    id: 'placeholder',
    label: '示意底图（内置）',
    licensing: '轮廓数据 Natural Earth（公有领域）；十段线 © OpenStreetMap 贡献者（ODbL）；合成建筑体块由本项目生成',
    note: '未接入持牌底图源时的占位：全国视图画本地轮廓，城市视图为合成建筑体块，不冒充真实底图。',
  },
  {
    id: 'standard',
    label: '标准地图服务',
    licensing: '端点与 Key 由部署方按所购服务条款填入；商用需自行完成授权，并保留平台要求的署名',
    note: 'OGC WMTS 栅格瓦片（底图 + 注记两层），可直接叠在 MapLibre 上；公开瓦片不带 3D 建筑。',
  },
];

/**
 * 部署期环境变量。
 * 用可选链兜底：`import.meta.env` 只存在 Vite 里，Node 端跑纯逻辑自检脚本时它是 undefined，
 * 直接取属性会让「城市清单 / 范围计算」这类纯函数连导入都失败。
 */
const ENV = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {});

/** 按 id 取底图源元信息（城市底图不可达时切回本地示意底图用） */
export function providerById(id: MapProviderId): MapProviderMeta {
  return MAP_PROVIDERS.find((p) => p.id === id) ?? MAP_PROVIDERS[0];
}

/** 请求的底图源（部署期配置）；默认 OpenFreeMap（免费、无 Key） */
export const REQUESTED_PROVIDER = (ENV.VITE_MAP_PROVIDER ?? 'openfreemap') as MapProviderId;

/**
 * 标准地图服务的 WMTS 瓦片模板，由部署方按所购服务的文档填入，
 * 形如 `https://<端点>?SERVICE=WMTS&...&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=<Key>`。
 * 代码里不写任何厂商域名：未配置时该分支不启用，直接回退到开源底图。
 */
export const STANDARD_WMTS_URL = (ENV.VITE_STANDARD_MAP_WMTS_URL ?? '').trim();

/** 标准地图服务的注记层模板（可选；不填则只叠底图层） */
export const STANDARD_WMTS_LABEL_URL = (ENV.VITE_STANDARD_MAP_WMTS_LABEL_URL ?? '').trim();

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
 * 缺 Key 时**回退到开源底图，并把原因返回给界面** —— 不静默降级：
 * 用户必须看到「现在看的不是最终底图」以及差哪一步。
 */
export function resolveMapProvider(): ResolvedProvider {
  const requested = metaOf(REQUESTED_PROVIDER);
  const fallback = (reason: string): ResolvedProvider => ({ active: metaOf('openfreemap'), requested, fallbackReason: reason });
  if (requested.id === 'standard' && !STANDARD_WMTS_URL) {
    return fallback('标准地图服务未配置 WMTS 端点（VITE_STANDARD_MAP_WMTS_URL），已回退到开源底图');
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
    brand: BRAND_PRIMARY,
    brandSoft: BRAND_PRIMARY,
    store: BRAND_PRIMARY,
    onStore: '#FFFFFF',
    selectedRing: '#121214',
    markerStroke: '#FFFFFF',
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
    brand: BRAND_PRIMARY_DARK,
    brandSoft: '#8A93C9',
    store: BRAND_PRIMARY,
    onStore: '#FFFFFF',
    selectedRing: '#FFFFFF',
    markerStroke: '#0B0C10',
  },
} as const;

export type MapTheme = keyof typeof MAP_THEME;

/** 底图署名：无论哪个源都显示（开源数据按 ODbL / 公有领域署名，标准地图服务按平台要求署名） */
export function attributionOf(provider: MapProviderMeta): string {
  if (provider.id === 'standard') return '© 标准地图服务（按平台要求署名）';
  if (provider.id === 'openfreemap') return '城市底图 © OpenFreeMap · © OpenStreetMap 贡献者（ODbL） · 全国视图为本地轮廓';
  if (provider.id === 'placeholder') return '示意轮廓 © Natural Earth（公有领域） · 合成建筑由本工作台生成';
  return `© ${provider.label}`;
}

/**
 * 标准地图服务的栅格瓦片源：模板由部署方提供（含 {z}/{y}/{x} 占位与 Key），
 * 代码只做占位替换，不内置任何厂商端点。
 */
function wmtsSource(url: string, attribution?: string): RasterSourceSpecification {
  return {
    type: 'raster',
    tiles: [url],
    tileSize: 256,
    maxzoom: 18,
    ...(attribution ? { attribution } : {}),
  };
}

/**
 * 构建 MapLibre 样式。
 *
 * 国家轮廓与合成建筑体块由地图组件以 overlay 方式叠加（城市切换只换数据，不重建样式），
 * 所以这里只放背景与「陆地」底色；标准地图服务则放两套 WMTS 栅格源（底图 + 注记）。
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
  if (provider.id === 'standard') {
    return {
      version: 8,
      name: 'warroom-standard-map',
      sources: {
        'std-vec': wmtsSource(STANDARD_WMTS_URL, attributionOf(provider)),
        ...(STANDARD_WMTS_LABEL_URL ? { 'std-cva': wmtsSource(STANDARD_WMTS_LABEL_URL) } : {}),
      },
      layers: [
        { id: 'std-bg', type: 'background', paint: { 'background-color': c.ocean } },
        { id: 'std-vec', type: 'raster', source: 'std-vec', paint: { 'raster-opacity': 1 } },
        ...(STANDARD_WMTS_LABEL_URL
          ? [{ id: 'std-cva', type: 'raster', source: 'std-cva', paint: { 'raster-opacity': 1 } } as const]
          : []),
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
  /** GB/T 2260 行政区划代码：租户档案与城市清单之间唯一的稳定标识 */
  adcode: string;
  lng: number;
  lat: number;
}

/** 城市清单的数据日期（对齐 2026-12-31 的行政区划与边界数据） */
export const CITY_DATA_AS_OF = CHINA_CITIES_AS_OF;

/**
 * 城市清单（1.8.1 起为全国地级行政区，取代只有 40 个城市的预设表）。
 *
 * 之前只有 40 个预设：部署方的门店在清单之外时只能选邻近城市，地图中心、客户归属
 * 与城市轮廓全错。现在覆盖 363 个地级行政区（含省直辖县级行政区划）与香港、澳门、台北。
 * `key` 直接用 adcode，旧版按拼音 key 存的本地缓存通过 `cityByLegacyKey` 迁移。
 */
export const CITY_PRESETS: CityPreset[] = CITY_SEEDS.map((c) => ({
  key: c.adcode,
  name: c.name,
  adcode: c.adcode,
  lng: c.lng,
  lat: c.lat,
}));

/**
 * 1.7.x 时代本地缓存里的拼音 key → adcode（只用于平滑迁移旧 localStorage 与旧链接参数）。
 * 全国清单已改为 adcode 作 key；读到旧 key 时映射回城市，避免「升级后门店城市丢了」。
 */
export const LEGACY_CITY_KEYS: Record<string, string> = {
  beijing: '110000', tianjin: '120000', shanghai: '310000', chongqing: '500000',
  shijiazhuang: '130100', taiyuan: '140100', hohhot: '150100', shenyang: '210100',
  changchun: '220100', harbin: '230100', nanjing: '320100', hangzhou: '330100',
  hefei: '340100', fuzhou: '350100', nanchang: '360100', jinan: '370100',
  zhengzhou: '410100', wuhan: '420100', changsha: '430100', guangzhou: '440100',
  shenzhen: '440300', nanning: '450100', haikou: '460100', sanya: '460200',
  sansha: '460300', danzhou: '460400', chengdu: '510100', guiyang: '520100',
  kunming: '530100', lhasa: '540100', xian: '610100', lanzhou: '620100',
  xining: '630100', yinchuan: '640100', urumqi: '650100', suzhou: '320500',
  qingdao: '370200', xiamen: '350200', taipei: '710000', hongkong: '810000', macao: '820000',
};

/** 按 adcode 找城市（租户档案里存的是 adcode，不存展示名） */
export function cityByAdcode(adcode: string | null | undefined): CityPreset | null {
  if (!adcode) return null;
  return CITY_PRESETS.find((c) => c.adcode === adcode) ?? null;
}

/** 按 key 找城市；兼容 1.7.x 的拼音 key（升级后旧缓存仍能定位） */
export function cityByKey(key: string | null | undefined): CityPreset | null {
  if (!key) return null;
  const direct = CITY_PRESETS.find((c) => c.key === key);
  if (direct) return direct;
  const migrated = LEGACY_CITY_KEYS[key];
  return migrated ? cityByAdcode(migrated) : null;
}

/** 离给定坐标最近的城市（不设半径上限：「定位我的城市」按真实位置归属） */
export function nearestCity(lng: number, lat: number): CityPreset | null {
  let best: CityPreset | null = null;
  let bestKm = Infinity;
  for (const city of CITY_PRESETS) {
    const km = distanceKm(lng, lat, city.lng, city.lat);
    if (km < bestKm) {
      best = city;
      bestKm = km;
    }
  }
  return best;
}

/** 国家视图：全国轮廓（本地内置） */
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
    return key ? cityByKey(key) : null;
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
