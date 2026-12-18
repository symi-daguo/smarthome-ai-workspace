/**
 * 坐标系换算（1.7.13）。
 *
 * 三套坐标系的关系：
 *   - **WGS84**：GPS 原始坐标，本项目唯一落库口径；
 *   - **GCJ-02**：国内地图服务商使用的偏移坐标，由 WGS84 经国测局算法加偏得到；
 *   - **BD-09**：在 GCJ-02 之上再加一层偏移的坐标系（BD-09 坐标系）。
 *
 * 为什么要换：客户从第三方地图拾取的点位直接当 WGS84 存，落图会整体偏移几百米。
 * 反过来，把 WGS84 当 GCJ-02 交给第三方地图，同样偏几百米。**存哪套、读哪套必须说清楚**，
 * 所以这里只放纯函数，落库前统一转 WGS84（见 map.service.ts）。
 *
 * 算法是公开的国测局加偏公式（业界广泛使用的公开实现，非本项目原创）；
 * 中国境外不加偏 —— 加偏公式只在国内有效，境外套用反而会污染坐标。
 */

/** GCJ-02 加偏参数（国测局公开公式使用的克拉索夫斯基椭球参数） */
const PI = Math.PI;
const AXIS = 6378245.0;
const ECCENTRICITY = 0.00669342162296594323;
/** BD-09 的极坐标换算常数 */
const X_PI = (PI * 3000.0) / 180.0;

/** 经纬度合法范围；schema 与换算函数共用同一份常量，避免两处各写一遍 */
export const LNG_MIN = -180;
export const LNG_MAX = 180;
export const LAT_MIN = -90;
export const LAT_MAX = 90;

/** 输入坐标系白名单（落库前全部转 WGS84） */
export const COORDINATE_SYSTEMS = ['WGS84', 'GCJ02', 'BD09'] as const;
export type CoordinateSystem = (typeof COORDINATE_SYSTEMS)[number];

export interface LngLat {
  longitude: number;
  latitude: number;
}

/** 是否在中国境外（境外不做 GCJ-02 加偏） */
function outOfChina(longitude: number, latitude: number): boolean {
  return !(longitude > 73.66 && longitude < 135.05 && latitude > 3.86 && latitude < 53.55);
}

function transformLatitude(x: number, y: number): number {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLongitude(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

/** WGS84 → GCJ-02（境外原样返回） */
export function wgs84ToGcj02(longitude: number, latitude: number): LngLat {
  if (outOfChina(longitude, latitude)) return { longitude, latitude };
  let dLat = transformLatitude(longitude - 105.0, latitude - 35.0);
  let dLng = transformLongitude(longitude - 105.0, latitude - 35.0);
  const radLat = (latitude / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - ECCENTRICITY * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((AXIS * (1 - ECCENTRICITY)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((AXIS / sqrtMagic) * Math.cos(radLat) * PI);
  return { longitude: longitude + dLng, latitude: latitude + dLat };
}

/**
 * GCJ-02 → WGS84。
 *
 * 加偏公式没有解析逆，这里用迭代逼近：每轮把「当前 WGS84 加偏后与目标的差」反向扣掉。
 * 迭代 30 轮、误差阈值 1e-12，实测往返误差在 1e-9 度以内（约 0.1 毫米），
 * 远低于业务要求的 1e-5 度（约 1 米）。不要为了省几行代码改成「单次减偏移量」，
 * 那种做法误差约 1~2 米，正好落在「看起来对、实际偏一堵墙」的区间。
 */
export function gcj02ToWgs84(longitude: number, latitude: number): LngLat {
  if (outOfChina(longitude, latitude)) return { longitude, latitude };
  let lng = longitude;
  let lat = latitude;
  for (let i = 0; i < 30; i += 1) {
    const approx = wgs84ToGcj02(lng, lat);
    const dLng = approx.longitude - longitude;
    const dLat = approx.latitude - latitude;
    if (Math.abs(dLng) < 1e-12 && Math.abs(dLat) < 1e-12) break;
    lng -= dLng;
    lat -= dLat;
  }
  return { longitude: lng, latitude: lat };
}

/** BD-09 → GCJ-02（BD-09 在 GCJ-02 上又加了一层偏移） */
export function bd09ToGcj02(longitude: number, latitude: number): LngLat {
  const x = longitude - 0.0065;
  const y = latitude - 0.006;
  const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI);
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI);
  return { longitude: z * Math.cos(theta), latitude: z * Math.sin(theta) };
}

/** BD-09 → WGS84：先退回 GCJ-02，再走迭代逆算 */
export function bd09ToWgs84(longitude: number, latitude: number): LngLat {
  const gcj = bd09ToGcj02(longitude, latitude);
  return gcj02ToWgs84(gcj.longitude, gcj.latitude);
}

/**
 * 把任意受支持坐标系的点转成 WGS84。
 *
 * 范围校验不在这里做：非法输入由 zod 在入口拦下并返回 400（错误信息能说清哪个字段超界），
 * 这里是纯换算，不做副作用，也不吞掉异常值。
 */
export function toWgs84(longitude: number, latitude: number, system: CoordinateSystem): LngLat {
  if (system === 'GCJ02') return gcj02ToWgs84(longitude, latitude);
  if (system === 'BD09') return bd09ToWgs84(longitude, latitude);
  return { longitude, latitude };
}
