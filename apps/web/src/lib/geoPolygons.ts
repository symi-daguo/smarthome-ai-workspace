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

