/**
 * Web 墨卡托投影与视口计算（1.7.17，2D 降级地图用）。
 *
 * 为什么单独抽一个文件：3D 走 MapLibre 自己的相机，而 2D 降级要**自己算**
 * 「经纬度 → 屏幕像素」与「屏幕像素 → 经纬度」。这段纯几何一旦算错，
 * 表现是「标记整体偏移 / 点哪里都选不中 / 缩放后跑出画布」，肉眼极难定位，
 * 所以做成无依赖纯函数，能单独验算，也能被浏览器测试直接调用。
 *
 * 口径与 MapLibre 一致：世界宽高 = 512 × 2^zoom，墨卡托纬度上限 ±85.051129°。
 */

export interface MapCamera {
  lng: number;
  lat: number;
  zoom: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

/** 缩放下限：国家视图在 2 左右；再小中国就只剩几个像素 */
export const MIN_ZOOM = 1.2;
/** 缩放上限：与 3D 侧的城市视图（15 左右）对齐，再放大没有更多信息 */
export const MAX_ZOOM = 17;
/** 墨卡托投影能表示的纬度范围 */
export const MAX_MERCATOR_LAT = 85.051129;
const TILE_SIZE = 512;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** 当前缩放下的世界边长（像素） */
export function worldSizeOf(zoom: number): number {
  return TILE_SIZE * 2 ** zoom;
}

/** 经度 → 世界归一化 x（0..1） */
function lngToUnit(lng: number): number {
  return (lng + 180) / 360;
}

/** 纬度 → 世界归一化 y（0..1，向下为正） */
function latToUnit(lat: number): number {
  const clamped = Math.min(MAX_MERCATOR_LAT, Math.max(-MAX_MERCATOR_LAT, lat));
  const rad = (clamped * Math.PI) / 180;
  return 0.5 - Math.log((1 + Math.sin(rad)) / (1 - Math.sin(rad))) / (4 * Math.PI);
}

function unitToLng(x: number): number {
  return x * 360 - 180;
}

function unitToLat(y: number): number {
  const n = Math.PI * (1 - 2 * y);
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

/** 经纬度 → 世界归一化坐标（与缩放无关，给 SVG 的 transform 用） */
export function unitOf(lng: number, lat: number): [number, number] {
  return [lngToUnit(lng), latToUnit(lat)];
}

export function lngLatOfUnit(x: number, y: number): { lng: number; lat: number } {
  return { lng: unitToLng(x), lat: unitToLat(y) };
}

/** 经纬度 → 屏幕像素（相对地图容器左上角） */
export function projectPoint(
  lng: number,
  lat: number,
  camera: MapCamera,
  size: ViewportSize,
): { x: number; y: number } {
  const world = worldSizeOf(camera.zoom);
  const [cx, cy] = unitOf(camera.lng, camera.lat);
  const [ux, uy] = unitOf(lng, lat);
  return {
    x: size.width / 2 + (ux - cx) * world,
    y: size.height / 2 + (uy - cy) * world,
  };
}

/** 屏幕像素 → 经纬度（补坐标点选用） */
export function unprojectPoint(
  x: number,
  y: number,
  camera: MapCamera,
  size: ViewportSize,
): { lng: number; lat: number } {
  const world = worldSizeOf(camera.zoom);
  const [cx, cy] = unitOf(camera.lng, camera.lat);
  return lngLatOfUnit(cx + (x - size.width / 2) / world, cy + (y - size.height / 2) / world);
}

/** 平移：把相机中心按屏幕位移反向移动（拖拽时「地图跟着手指走」） */
export function panCamera(camera: MapCamera, dx: number, dy: number): MapCamera {
  const world = worldSizeOf(camera.zoom);
  const [cx, cy] = unitOf(camera.lng, camera.lat);
  const next = lngLatOfUnit(cx - dx / world, cy - dy / world);
  return { lng: next.lng, lat: next.lat, zoom: camera.zoom };
}

/**
 * 以某个屏幕点为锚点缩放：锚点下的经纬度在缩放前后必须停在同一个像素。
 *
 * 不这么做的话，滚轮缩放会以画布中心为锚 —— 想放大看的地方会「跑掉」，
 * 用户要反复拖回来，这是所有自研 2D 地图最容易被吐槽的一点。
 */
export function zoomCameraAt(
  camera: MapCamera,
  targetZoom: number,
  anchor: { x: number; y: number },
  size: ViewportSize,
): MapCamera {
  const zoom = clampZoom(targetZoom);
  const before = unprojectPoint(anchor.x, anchor.y, camera, size);
  const world = worldSizeOf(zoom);
  const [ax, ay] = unitOf(before.lng, before.lat);
  // 让 before 这个点落在 anchor 上，反推相机中心
  const cx = ax - (anchor.x - size.width / 2) / world;
  const cy = ay - (anchor.y - size.height / 2) / world;
  const center = lngLatOfUnit(cx, cy);
  return { lng: center.lng, lat: center.lat, zoom };
}

/**
 * 把经纬度范围完整框进视口。
 *
 * 3D 侧直接用 MapLibre 的 `fitBounds`；2D 没有相机，这里按世界坐标算：
 * 先求范围在「单位世界」里的宽高，再解出能装下它的最大 zoom，最后取中心。
 * `maxZoom` 与 3D 侧一致（14）：客户都挤在几百米内时不该把地图拉到街区级空白。
 */
export function cameraForBounds(
  bounds: [[number, number], [number, number]],
  size: ViewportSize,
  padding = 28,
  maxZoom = 14,
): MapCamera {
  const [x0u, y0u] = unitOf(bounds[0][0], bounds[0][1]);
  const [x1u, y1u] = unitOf(bounds[1][0], bounds[1][1]);
  const minX = Math.min(x0u, x1u);
  const maxX = Math.max(x0u, x1u);
  const minY = Math.min(y0u, y1u);
  const maxY = Math.max(y0u, y1u);
  const usableW = Math.max(40, size.width - padding * 2);
  const usableH = Math.max(40, size.height - padding * 2);
  const spanX = Math.max(maxX - minX, 1e-9);
  const spanY = Math.max(maxY - minY, 1e-9);
  const zoomX = Math.log2(usableW / (spanX * TILE_SIZE));
  const zoomY = Math.log2(usableH / (spanY * TILE_SIZE));
  const zoom = clampZoom(Math.min(zoomX, zoomY, maxZoom));
  const center = lngLatOfUnit((minX + maxX) / 2, (minY + maxY) / 2);
  return { lng: center.lng, lat: center.lat, zoom };
}
