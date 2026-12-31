import { BadRequestException, Injectable } from '@nestjs/common';

/**
 * 城市轮廓与小区名称检索（1.8.1）。
 *
 * 两个只读的地理数据代理，都带内存缓存、失败不抛 500 而是「返回空结果 + 原因」：
 * 地图是看板首屏，底图数据源不可达不能让整页打不开，客户标记与筛选仍要能用。
 *
 * 1. 城市轮廓：公开行政区划边界（GeoAtlas，按 adcode 取单个地级行政区的边界），
 *    数据日期 2026-12-31。边界几何不下发到前端仓库，运行时按需取、服务端缓存。
 * 2. 小区（居住区）名称检索：OpenStreetMap Overpass，按「landuse=residential + name」
 *    在城市范围内匹配，返回带真实坐标的多边形（ODbL，返回体带数据时间戳）。
 *    地图上少区轮廓由底图矢量瓦片的 landuse 图层直接画出，这里只补「哪些小区、
 *    叫什么名字、在哪」的按名检索。
 *
 * 上游地址可用环境变量覆盖（内网/离线部署走自建镜像）：
 *   MAP_GEO_BOUNDARY_URL 形如 https://<host>/areas_v3/bound/{adcode}.json
 *   MAP_GEO_OVERPASS_URL 形如 https://<host>/api/interpreter
 */
const DEFAULT_BOUNDARY_URL = 'https://geo.datav.aliyun.com/areas_v3/bound/{adcode}.json';
const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const OVERPASS_FALLBACK_URL = 'https://overpass.openstreetmap.fr/api/interpreter';

/** 数据截止日期：城市清单、轮廓与小区检索都按这一天的数据口径核对 */
export const GEO_DATA_AS_OF = '2026-12-31';

const BOUNDARY_TTL_MS = 7 * 24 * 3600 * 1000;
const BOUNDARY_MAX = 400;
const RESIDENTIAL_TTL_MS = 12 * 3600 * 1000;
const RESIDENTIAL_MAX = 32;
const MAX_FEATURES = 200;

type Ring = number[][];
interface PolygonGeometry {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: number[][][] | number[][][][];
}

export interface GeoFeature {
  type: 'Feature';
  geometry: PolygonGeometry;
  properties: Record<string, unknown>;
}

export interface GeoFeatureCollection {
  type: 'FeatureCollection';
  features: GeoFeature[];
}

export interface CityBoundaryResult {
  boundary: GeoFeatureCollection | null;
  dataAsOf: string;
  reason: string | null;
}

export interface ResidentialResult {
  areas: GeoFeatureCollection;
  total: number;
  named: number;
  dataAsOf: string | null;
  reason: string | null;
}

@Injectable()
export class GeoService {
  private readonly boundaryCache = new Map<string, { at: number; value: CityBoundaryResult }>();
  private readonly residentialCache = new Map<string, { at: number; value: ResidentialResult }>();

  private boundaryUrl(adcode: string): string {
    const tpl = (process.env.MAP_GEO_BOUNDARY_URL || DEFAULT_BOUNDARY_URL).trim();
    return tpl.replace('{adcode}', encodeURIComponent(adcode));
  }

  /** 城市轮廓：成功返回 FeatureCollection，失败返回 boundary=null 与原因（不抛 5xx） */
  async cityBoundary(adcode: string): Promise<CityBoundaryResult> {
    const hit = this.boundaryCache.get(adcode);
    if (hit && Date.now() - hit.at < BOUNDARY_TTL_MS) return hit.value;

    let result: CityBoundaryResult;
    try {
      const res = await fetch(this.boundaryUrl(adcode), {
        signal: AbortSignal.timeout(10_000),
        headers: { Accept: 'application/json', 'User-Agent': 'smarthome-ai-workspace/1.8 (+map)' },
      });
      if (!res.ok) {
        // 404 = 该 adcode 没有单独的城市级边界（如部分省直辖县级市以外的省级条目）
        result = { boundary: null, dataAsOf: GEO_DATA_AS_OF, reason: res.status === 404 ? '该城市暂无边界数据' : `边界数据源返回 ${res.status}` };
      } else {
        const raw = (await res.json()) as { features?: Array<{ geometry?: PolygonGeometry; properties?: Record<string, unknown> }> };
        const features: GeoFeature[] = [];
        for (const f of raw.features ?? []) {
          const geometry = normalizeGeometry(f.geometry);
          if (!geometry) continue;
          features.push({ type: 'Feature', geometry, properties: { adcode, name: String(f.properties?.name ?? '') } });
        }
        result = features.length > 0
          ? { boundary: { type: 'FeatureCollection', features }, dataAsOf: GEO_DATA_AS_OF, reason: null }
          : { boundary: null, dataAsOf: GEO_DATA_AS_OF, reason: '边界数据为空' };
      }
    } catch {
      result = { boundary: null, dataAsOf: GEO_DATA_AS_OF, reason: '城市轮廓数据源暂不可达' };
    }
    if (result.reason === null) {
      if (this.boundaryCache.size >= BOUNDARY_MAX) this.boundaryCache.clear();
      this.boundaryCache.set(adcode, { at: Date.now(), value: result });
    }
    return result;
  }

  /**
   * 小区按名检索。
   *
   * bbox 是城市范围 [west, south, east, north]；限制面积（不超过 6 平方度）避免
   * 有人拿全国 bbox 来扫 Overpass —— 那既慢又不礼貌。
   */
  async searchResidential(params: { adcode: string; bbox: [number, number, number, number]; q: string }): Promise<ResidentialResult> {
    const { adcode, bbox, q } = params;
    const [w, s, e, n] = bbox;
    if (![w, s, e, n].every((v) => Number.isFinite(v)) || w >= e || s >= n || s < -90 || n > 90 || w < -180 || e > 180) {
      throw new BadRequestException('MAP_BBOX_INVALID');
    }
    if ((e - w) * (n - s) > 6) throw new BadRequestException('MAP_BBOX_TOO_LARGE');

    const key = `${adcode}:${q.toLowerCase()}`;
    const hit = this.residentialCache.get(key);
    if (hit && Date.now() - hit.at < RESIDENTIAL_TTL_MS) return hit.value;

    const pattern = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/"/g, '');
    // Overpass 的 bbox 顺序是 (south, west, north, east)
    // 注意 Overpass 语法：大小写不敏感标志 `,i` 写在过滤条件**内部**（["name"~"...",i]），
    // 写到条件外面会 400（实测：`["name"~"x"],i(bbox)` 被拒，改回条件内正常返回）
    const query = `[out:json][timeout:15];way["landuse"="residential"]["name"~"${pattern}",i](${s},${w},${n},${e});out geom ${MAX_FEATURES};`;

    const endpoints = [process.env.MAP_GEO_OVERPASS_URL || DEFAULT_OVERPASS_URL, OVERPASS_FALLBACK_URL];
    let lastReason = '小区数据源暂不可达';
    for (const endpoint of endpoints) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          signal: AbortSignal.timeout(16_000),
          headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'smarthome-ai-workspace/1.8 (+map)' },
          body: `data=${encodeURIComponent(query)}`,
        });
        if (!res.ok) {
          lastReason = `小区数据源返回 ${res.status}`;
          continue;
        }
        const raw = (await res.json()) as {
          elements?: Array<{ type?: string; id?: number; tags?: Record<string, string>; geometry?: Array<{ lat: number; lon: number }> }>;
          osm3s?: { timestamp_osm_base?: string };
        };
        const features: GeoFeature[] = [];
        for (const el of raw.elements ?? []) {
          if (el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 4) continue;
          const ring: Ring = el.geometry.map((p) => [round5(p.lon), round5(p.lat)]);
          const first = ring[0];
          const last = ring[ring.length - 1];
          if (first[0] !== last[0] || first[1] !== last[1]) ring.push([...first]);
          if (ring.length < 4) continue;
          features.push({
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: [ring] },
            properties: { id: `osm:${el.id}`, name: String(el.tags?.name ?? '') },
          });
        }
        features.sort((a, b) => String(a.properties.name).localeCompare(String(b.properties.name), 'zh-Hans-CN'));
        const named = features.filter((f) => f.properties.name).length;
        const stamp = raw.osm3s?.timestamp_osm_base ?? null;
        const value: ResidentialResult = {
          areas: { type: 'FeatureCollection', features },
          total: features.length,
          named,
          dataAsOf: stamp ? stamp.slice(0, 10) : GEO_DATA_AS_OF,
          reason: null,
        };
        if (this.residentialCache.size >= RESIDENTIAL_MAX) this.residentialCache.clear();
        this.residentialCache.set(key, { at: Date.now(), value });
        return value;
      } catch {
        lastReason = '小区数据源暂不可达';
      }
    }
    return { areas: { type: 'FeatureCollection', features: [] }, total: 0, named: 0, dataAsOf: null, reason: lastReason };
  }
}

function round5(v: number): number {
  return Math.round(v * 1e5) / 1e5;
}

function roundRing(ring: number[][]): number[][] {
  return ring.map((pt) => [round5(pt[0]), round5(pt[1])]);
}

/** 规整边界几何：只接受 Polygon / MultiPolygon，坐标统一保留 5 位小数（约 1m 精度） */
function normalizeGeometry(input: PolygonGeometry | undefined): PolygonGeometry | null {
  if (!input || !Array.isArray(input.coordinates)) return null;
  if (input.type === 'Polygon') {
    const rings = (input.coordinates as number[][][]).filter((r) => Array.isArray(r) && r.length >= 4);
    if (rings.length === 0) return null;
    return { type: 'Polygon', coordinates: rings.map(roundRing) };
  }
  if (input.type === 'MultiPolygon') {
    const polys = (input.coordinates as number[][][][])
      .map((poly) => (Array.isArray(poly) ? poly.filter((r) => Array.isArray(r) && r.length >= 4).map(roundRing) : []))
      .filter((poly) => poly.length > 0);
    if (polys.length === 0) return null;
    return { type: 'MultiPolygon', coordinates: polys };
  }
  return null;
}
