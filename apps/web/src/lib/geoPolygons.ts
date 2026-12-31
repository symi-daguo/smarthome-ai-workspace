/**
 * 多边形几何的纯函数（1.8.1）：GeoJSON 类型、包围盒、多边形展开与检索范围。
 *
 * 单独成文件是为了能在 Node 里直接 import 做纯逻辑回归（`apps/web/scripts/check-map-projection.mjs`），
 * 不依赖 `lib/api.ts`（那边读了 `import.meta.env`）。取数函数在 `lib/cityGeo.ts`。
 */

export interface GeoGeometry {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: number[][][] | number[][][][];
}

export interface GeoFeature {
  type: 'Feature';
  geometry: GeoGeometry;
  properties: Record<string, unknown>;
}

export interface GeoCollection {
  type: 'FeatureCollection';
  features: GeoFeature[];
}

export interface CityBoundaryResponse {
  boundary: GeoCollection | null;
  dataAsOf: string;
  reason: string | null;
}

export interface ResidentialResponse {
  areas: GeoCollection;
  total: number;
  named: number;
  dataAsOf: string | null;
  reason: string | null;
}

/** 小区检索的城市范围：以城市中心为轴 ±0.8°（约 160km × 175km，面积 2.56 平方度，在服务端上限 6 以内） */
const SEARCH_SPAN_DEG = 0.8;

export function searchBboxOf(center: { lng: number; lat: number }): string {
  const w = Math.max(-180, center.lng - SEARCH_SPAN_DEG);
  const e = Math.min(180, center.lng + SEARCH_SPAN_DEG);
  const s = Math.max(-90, center.lat - SEARCH_SPAN_DEG);
  const n = Math.min(90, center.lat + SEARCH_SPAN_DEG);
  return [w, s, e, n].map((v) => v.toFixed(3)).join(',');
}

/** 一个 GeoJSON 集合里所有多边形的外接矩形（[[西, 南], [东, 北]]）；空集合 / 非法坐标返回 null */
export function geoBounds(fc: GeoCollection | null | undefined): [[number, number], [number, number]] | null {
  if (!fc || !Array.isArray(fc.features) || fc.features.length === 0) return null;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  const walk = (coords: unknown): void => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      const lng = coords[0] as number;
      const lat = coords[1] as number;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      if (lng < w) w = lng;
      if (lng > e) e = lng;
      if (lat < s) s = lat;
      if (lat > n) n = lat;
      return;
    }
    for (const child of coords) walk(child);
  };
  for (const f of fc.features) walk(f.geometry?.coordinates);
  if (!Number.isFinite(w)) return null;
  return [[w, s], [e, n]];
}

/**
 * 几何 → 多边形数组（每个多边形是若干环，每个环是 [lng, lat][]）。
 * 统一 Polygon / MultiPolygon 两种类型，渲染层只认这一种形状。
 */
export function polygonsOf(fc: GeoCollection | null | undefined): number[][][][] {
  const out: number[][][][] = [];
  if (!fc || !Array.isArray(fc.features)) return out;
  for (const f of fc.features) {
    const g = f.geometry;
    if (!g) continue;
    if (g.type === 'Polygon') {
      const rings = g.coordinates as number[][][];
      if (Array.isArray(rings) && rings.length > 0) out.push(rings);
    } else if (g.type === 'MultiPolygon') {
      for (const poly of g.coordinates as number[][][][]) {
        if (Array.isArray(poly) && poly.length > 0) out.push(poly);
      }
    }
  }
  return out;
}

/** 多边形环的近似中心（经纬度均值，仅用于把标签/标记放在形状中间，不用于精确计算） */
export function polygonCenter(rings: number[][][]): { lng: number; lat: number } | null {
  const outer = rings[0];
  if (!outer || outer.length === 0) return null;
  // 闭合环首尾是同一个点：不去掉会让中心被起点多拉一次
  const first = outer[0];
  const last = outer[outer.length - 1];
  const pts = outer.length > 1 && first[0] === last[0] && first[1] === last[1] ? outer.slice(0, -1) : outer;
  let sx = 0;
  let sy = 0;
  for (const pt of pts) {
    sx += pt[0];
    sy += pt[1];
  }
  return { lng: sx / pts.length, lat: sy / pts.length };
}


/** 两个经纬度点之间的球面距离（km，haversine 公式） */
export function groundDistanceKm(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 无城市轮廓时的兜底覆盖半径（km）：与客户归属的旧口径一致 */
export const DEFAULT_COVERAGE_KM = 60;

/**
 * 城市覆盖半径（km，1.8.2）：以门店城市中心为圆心，覆盖**整个市域轮廓**的最小圆半径。
 *
 * 取边界所有顶点到中心的最大距离并向上取整；没有轮廓（该城市暂无边界数据）时
 * 回退 DEFAULT_COVERAGE_KM。它同时决定「客户归属本城的半径」与地图上的覆盖圈大小，
 * 保证远郊客户也落在这个圆里、不会被旧的固定 60km 半径挡在城市视图之外。
 */
export function coverageRadiusKm(
  center: { lng: number; lat: number },
  boundary: GeoCollection | null | undefined,
): number {
  if (!boundary) return DEFAULT_COVERAGE_KM;
  let max = 0;
  for (const rings of polygonsOf(boundary)) {
    for (const ring of rings) {
      for (const pt of ring) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const km = groundDistanceKm(center.lng, center.lat, pt[0], pt[1]);
        if (km > max) max = km;
      }
    }
  }
  if (!Number.isFinite(max) || max <= 0) return DEFAULT_COVERAGE_KM;
  return Math.max(1, Math.ceil(max));
}

/**
 * 覆盖圆 → GeoJSON Polygon（64 边近似）。半径按纬度折算经度跨度（cos(lat)），
 * 圆在东向西方向不会因为经度收缩而变扁。
 */
export function circlePolygon(
  center: { lng: number; lat: number },
  radiusKm: number,
  steps = 64,
): GeoCollection {
  const ring: number[][] = [];
  const latRad = (center.lat * Math.PI) / 180;
  const dLat = radiusKm / 111.32;
  const dLng = radiusKm / (111.32 * Math.max(0.05, Math.cos(latRad)));
  for (let i = 0; i < steps; i += 1) {
    const t = (i / steps) * Math.PI * 2;
    ring.push([
      Math.round((center.lng + Math.cos(t) * dLng) * 1e5) / 1e5,
      Math.round((center.lat + Math.sin(t) * dLat) * 1e5) / 1e5,
    ]);
  }
  ring.push([...ring[0]]);
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [ring] },
        properties: { kind: 'coverage', radiusKm },
      },
    ],
  };
}
