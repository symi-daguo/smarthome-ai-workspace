import { api } from './api';
import { searchBboxOf, type CityBoundaryResponse, type ResidentialResponse } from './geoPolygons';

export type {
  CityBoundaryResponse,
  GeoCollection,
  GeoFeature,
  GeoGeometry,
  ResidentialResponse,
} from './geoPolygons';
export { geoBounds, polygonCenter, polygonsOf, searchBboxOf } from './geoPolygons';

/**
 * 城市轮廓与小区检索的前端取数与缓存（1.8.1）。
 *
 * 两块数据都从本仓库 API 取（`/api/map/city-boundary`、`/api/map/residential`），
 * 不在浏览器里直连外部数据源：上游地址、超时与缓存都由服务端统一管，
 * 离线/内网部署也能用环境变量指向自建镜像。
 *
 * 失败一律降级为「没有这块数据 + 原因」，不抛给页面：客户标记、筛选与列表不受影响。
 */

const BOUNDARY_CACHE_KEY = 'warroom.city-boundary.v1';
const memoryBoundary = new Map<string, CityBoundaryResponse>();

/**
 * 取城市轮廓（带内存 + 会话缓存）。
 *
 * 缓存的是「成功拿到轮廓」的结果；失败不缓存，下次进页面会重试。
 */
export async function fetchCityBoundary(adcode: string): Promise<CityBoundaryResponse> {
  const mem = memoryBoundary.get(adcode);
  if (mem) return mem;
  try {
    const raw = sessionStorage.getItem(`${BOUNDARY_CACHE_KEY}:${adcode}`);
    if (raw) {
      const parsed = JSON.parse(raw) as CityBoundaryResponse;
      if (parsed && parsed.boundary) {
        memoryBoundary.set(adcode, parsed);
        return parsed;
      }
    }
  } catch {
    // 会话存储不可用：直接走网络
  }
  try {
    const res = await api<CityBoundaryResponse>(`/api/map/city-boundary?adcode=${encodeURIComponent(adcode)}`);
    if (res?.boundary) {
      memoryBoundary.set(adcode, res);
      try {
        sessionStorage.setItem(`${BOUNDARY_CACHE_KEY}:${adcode}`, JSON.stringify(res));
      } catch {
        // 配额或隐私模式：只用内存缓存
      }
    }
    return res ?? { boundary: null, dataAsOf: '', reason: '城市轮廓数据为空' };
  } catch (e) {
    return { boundary: null, dataAsOf: '', reason: (e as Error).message || '城市轮廓没取到' };
  }
}

/** 按名称检索城市范围内的小区（真实坐标多边形） */
export async function searchResidential(
  adcode: string,
  center: { lng: number; lat: number },
  q: string,
): Promise<ResidentialResponse> {
  const params = new URLSearchParams({ adcode, q, bbox: searchBboxOf(center) });
  try {
    const res = await api<ResidentialResponse>(`/api/map/residential?${params.toString()}`);
    if (res && res.areas) return res;
    return { areas: { type: 'FeatureCollection', features: [] }, total: 0, named: 0, dataAsOf: null, reason: '小区检索返回为空' };
  } catch (e) {
    return {
      areas: { type: 'FeatureCollection', features: [] },
      total: 0,
      named: 0,
      dataAsOf: null,
      reason: (e as Error).message || '小区检索失败',
    };
  }
}
