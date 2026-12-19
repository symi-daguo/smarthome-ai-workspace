import { searchCustomers, type MapCustomer } from './customerMap';
import { cityOfPoint, type CityPreset } from './mapProviders';

/**
 * 看板与地图联动的纯逻辑（1.7.16）。
 *
 * 抽出来的目的：KPI 卡 / pipeline 点击后「筛哪些点、飞到哪个范围」与
 * 「搜索命中了别的城市」这两件事都是可离线验算的数学，不需要启动地图。
 * `check-delivery-templates` 直接 import 本文件断言，避免只有浏览器里点过才算数。
 */

export interface FocusBounds {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

/**
 * 一组点的包络（用于 fitBounds）。
 *
 * 单点也要给一个最小外扩：退化成一个点的 bounds 会让 fitBounds 直接拉到最大缩放，
 * 看起来像「地图坏了」。0.008° 约 800 米，正好是街区尺度。
 */
export function boundsOfPoints(
  points: Array<{ longitude: number; latitude: number }>,
  padRatio = 0.18,
): FocusBounds | null {
  if (points.length === 0) return null;
  let minLng = points[0].longitude;
  let maxLng = points[0].longitude;
  let minLat = points[0].latitude;
  let maxLat = points[0].latitude;
  for (const p of points) {
    minLng = Math.min(minLng, p.longitude);
    maxLng = Math.max(maxLng, p.longitude);
    minLat = Math.min(minLat, p.latitude);
    maxLat = Math.max(maxLat, p.latitude);
  }
  const padLng = Math.max((maxLng - minLng) * padRatio, 0.008);
  const padLat = Math.max((maxLat - minLat) * padRatio, 0.008);
  return {
    minLng: minLng - padLng,
    minLat: minLat - padLat,
    maxLng: maxLng + padLng,
    maxLat: maxLat + padLat,
  };
}

/** 包络 → MapLibre fitBounds 的 [[西南], [东北]] */
export function boundsToLngLat(b: FocusBounds): [[number, number], [number, number]] {
  return [[b.minLng, b.minLat], [b.maxLng, b.maxLat]];
}

export interface OtherCityHit {
  city: CityPreset;
  count: number;
  /** 最近的一位匹配客户，切城市后直接飞到这里 */
  nearest: MapCustomer;
}

/**
 * 城市视图里搜索命中其他城市的结果。
 *
 * 之前搜索只在当前城市的 `items` 里做：客户明明在系统里，切到城市视图后
 * 搜出来却是「没有匹配」，用户会以为数据丢了。这里把「其他城市有 N 位」明确说出来，
 * 并给出可切换的城市入口，不静默无结果。
 */
export function otherCityMatches(
  allItems: MapCustomer[],
  city: CityPreset | null,
  keyword: string,
): OtherCityHit[] {
  if (!city || !keyword.trim()) return [];
  const hits = searchCustomers(allItems, keyword);
  const grouped = new Map<string, OtherCityHit>();
  for (const item of hits) {
    const target = cityOfPoint(item.longitude, item.latitude);
    if (!target || target.key === city.key) continue;
    const hit = grouped.get(target.key);
    if (hit) hit.count += 1;
    else grouped.set(target.key, { city: target, count: 1, nearest: item });
  }
  return [...grouped.values()].sort((a, b) => b.count - a.count || a.city.name.localeCompare(b.city.name));
}
