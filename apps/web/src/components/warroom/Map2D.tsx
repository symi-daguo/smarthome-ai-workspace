import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { stageOf, type MapCustomer } from '../../lib/customerMap';
import { JOURNEY_LABELS } from '../../lib/journey';
import { STAGE_COLORS } from '../../lib/customerMap';
import { CHINA_OUTLINE } from '../../data/chinaOutline';
import { CHINA_TEN_DASH_LINE } from '../../data/boundary/tenDashLine';
import { COUNTRY_LABEL_SPECS, layoutMapLabels, type MapLabelSpec } from '../../lib/mapLabels';
import { spreadOverlaps } from '../../lib/mapSpread';
import { polygonsOf, type GeoCollection } from '../../lib/cityGeo';
import {
  cameraForBounds,
  clampZoom,
  panCamera,
  projectPoint,
  unitOf,
  unprojectPoint,
  worldSizeOf,
  zoomCameraAt,
  type MapCamera,
  type ViewportSize,
} from '../../lib/mapProjection';
import {
  COUNTRY_BOUNDS,
  MAP_THEME,
  type MapTheme,
  type CityPreset,
  type MapMode,
} from '../../lib/mapProviders';
import type { MapView } from './WarRoomMap';

/**
 * 2D 降级地图（1.7.17）。
 *
 * 什么时候走这里：浏览器拿不到 `webgl2` 上下文（远程预览、老机器、关了硬件加速）。
 * 3D 那条路径会直接抛「WebGL2 is required」，用户看到的是「地图渲染失败」；
 * 而「看不到 3D 建筑」和「看不到自己的客户」是两件严重程度完全不同的事 ——
 * 所以这里用 SVG 把**业务信息**全部保留：标记、名称、点选、筛选、搜索、补坐标、390 布局。
 *
 * 刻意不做的：3D 建筑挤出、俯仰与旋转、飞线彗星动画。这些依赖真实三维视图，
 * 在平面画布上模仿只会得到一张看不出所以然的图。提示条会如实说明「已切 2D」。
 *
 * 实现上是「自己算投影」：墨卡托投影 + 相机（中心经纬度 + zoom），
 * 几何数学都在 `lib/mapProjection.ts` 里（纯函数，可单独验算），
 * 这里只负责画 SVG 与处理指针交互。
 */

interface Map2DProps {
  /** 已按城市 / 阶段 / 搜索过滤后的客户 */
  items: MapCustomer[];
  selectedId: string | null;
  onSelect: (item: MapCustomer | null) => void;
  mode: MapMode;
  theme: MapTheme;
  view: MapView;
  city: CityPreset | null;
  /** 门店城市轮廓（1.8.1）：2D 同样画出城市边界与搜到的小区高亮 */
  cityBoundary?: GeoCollection | null;
  /** 城市覆盖圈（1.8.2）：以门店城市中心为圆心、覆盖整个市域轮廓的圆 */
  coverage?: GeoCollection | null;
  focusAreas?: GeoCollection | null;
  reducedMotion: boolean;
  onReady: () => void;
  /** 用户手动平移/缩放（接管相机）：上层据此决定筛选/搜索是否还移动地图 */
  onUserMove?: () => void;
  /** 「补坐标」选点模式：点地图只回报经纬度 */
  pickMode?: boolean;
  onPick?: (point: { longitude: number; latitude: number }) => void;
}

/** 客户名称估算宽度：中日韩字符按 11px，其余按 6px（不测 DOM，避免每帧 reflow） */
function labelWidth(name: string): number {
  let units = 0;
  for (const ch of name) units += /[\u3400-\u9fff]/.test(ch) ? 1 : 0.55;
  return units * 11 + 6;
}

/**
 * 城市视图自动适配的参数（1.7.18）。
 *
 * 留 44px：名称写在圆点右侧、边缘折叠标记贴边，少于这个宽度会压到标签或边框。
 * 最大 zoom 14：单点或两点重合时 `cameraForBounds` 的跨度趋近 0，
 * 不设上限会一路放大到 17（整屏只有一块灰色），门店级视野才是「城市视图」该有的尺度。
 */
const CITY_FIT_PADDING = 44;
const CITY_FIT_MAX_ZOOM = 14;
/** 视口外多少像素内仍按「屏内」处理（圆点半径与描边不出画布） */
const EDGE_MARGIN = 24;
/** 折叠标记贴边的内缩量 */
const EDGE_INSET = 14;
/** 拖拽判定阈值（像素）：位移超过它才算「拖地图」，否则仍按点击处理 */
const DRAG_THRESHOLD = 4;

/** MultiPolygon → SVG path（坐标用「单位世界」，再靠外层 transform 缩放） */
function outlinePath(): string {
  const parts: string[] = [];
  for (const feature of CHINA_OUTLINE.features) {
    for (const polygon of feature.geometry.coordinates) {
      for (const ring of polygon) {
        ring.forEach(([lng, lat], i) => {
          const [x, y] = unitOf(lng, lat);
          parts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(6)},${y.toFixed(6)}`);
        });
        parts.push('Z');
      }
    }
  }
  return parts.join('');
}

/** MultiLineString（十段线）→ SVG path */
function tenDashPath(): string {
  const parts: string[] = [];
  for (const line of CHINA_TEN_DASH_LINE.geometry.coordinates) {
    line.forEach(([lng, lat], i) => {
      const [x, y] = unitOf(lng, lat);
      parts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(6)},${y.toFixed(6)}`);
    });
  }
  return parts.join('');
}

export function Map2D({
  items,
  selectedId,
  onSelect,
  mode,
  theme,
  view,
  city,
  cityBoundary = null,
  coverage = null,
  focusAreas = null,
  reducedMotion,
  onReady,
  onUserMove,
  pickMode = false,
  onPick,
}: Map2DProps): React.ReactElement {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const callbacksRef = useRef({ onUserMove });
  callbacksRef.current = { onUserMove };
  const [size, setSize] = useState<ViewportSize>({ width: 0, height: 0 });
  const [camera, setCamera] = useState<MapCamera>({ lng: view.lng, lat: view.lat, zoom: view.zoom });
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  /**
   * 相机控制权（1.7.18）。
   *
   * 用户手动平移/缩放过 → `true`：之后筛选与搜索改变可见集合时**不再改相机**
   * （否则「我刚刚拖到的那个街角」会被一次筛选夺走，用户会以为地图坏了）。
   * 应用主动下发视口（城市切换、复位、KPI/pipeline 的 fitBounds、搜索定位）→ 归零，
   * 因为那是用户明确要求「去这里看」。
   * 点标记 / 边缘折叠标记都**不算**移动相机。
   */
  const userMovedRef = useRef(false);

  const colors = MAP_THEME[theme];
  const readyRef = useRef(onReady);
  readyRef.current = onReady;

  // 容器尺寸：投影要按真实像素算，尺寸为 0 时算出来的相机是离谱的
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const apply = (): void => {
      const next = { width: el.clientWidth, height: el.clientHeight };
      setSize((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 2D 没有异步样式加载：首帧就是完整可交互状态
  useEffect(() => {
    readyRef.current();
  }, []);

  const fitCountry = useCallback((viewport: ViewportSize) => cameraForBounds(COUNTRY_BOUNDS, viewport, 28, 14), []);

  /** 把当前可见的已定位点整体框进视口（城市视图的自适配） */
  const fitToPoints = useCallback((viewport: ViewportSize, list: MapCustomer[]): MapCamera | null => {
    const located = list.filter((it) => Number.isFinite(it.longitude) && Number.isFinite(it.latitude));
    if (located.length === 0) return null;
    const lngs = located.map((it) => it.longitude);
    const lats = located.map((it) => it.latitude);
    return cameraForBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      viewport,
      CITY_FIT_PADDING,
      CITY_FIT_MAX_ZOOM,
    );
  }, []);

  const cityKey = city ? city.adcode : '';
  const pointsSig = useMemo(() => items.map((it) => it.pointId).sort().join('|'), [items]);

  /**
   * 视口指令（城市切换 / 搜索 flyTo / KPI 与 pipeline 联动 / 复位）。
   * 3D 侧走 `flyTo` / `fitBounds`，这里等价地重设相机 —— 交互结果一致，
   * 只是没有飞行动画（`reducedMotion` 时 3D 本来也是瞬移）。
   */
  useEffect(() => {
    if (size.width === 0 || size.height === 0) return;
    userMovedRef.current = false; // 应用主动下发视口 → 相机控制权交还自动适配
    if (view.bounds) {
      setCamera(cameraForBounds(view.bounds, size, 28, view.maxZoom ?? 14));
      return;
    }
    if (city) {
      /**
       * 城市视图的「视口指令」不带 bounds 时（默认视口 / 搜索定位单个客户），
       * **按当前可见点 fit**，而不是回到固定的 z15.1（1.7.18）。
       *
       * 部署实测的根因就是这个固定 zoom：门店中心 z15.1 只能覆盖纵向约 ±1.1km，
       * 画布 396px 高时更小 —— 上海那三家客户里有两家纵向 1.2km 外，
       * 首屏只剩 1 个标记。数据加载完 Dashboard 会再下发一次视口（nonce+1），
       * 若这里仍写死 z15.1，就会把刚 fit 好的相机又推回去。
       */
      const fit = fitToPoints(size, items);
      if (fit) {
        setCamera(fit);
        return;
      }
    }
    setCamera({ lng: view.lng, lat: view.lat, zoom: clampZoom(view.zoom) });
  }, [view.nonce, view.bounds, size.width, size.height]);

  /**
   * 城市视图自适配（1.7.18）。
   *
   * 部署实测缺陷：相机固定在门店中心 z≈15，而画布只有 396px 高（390 宽时 300px）——
   * 1.2km 外的客户纵向直接出界，首屏只剩 1 个标记，看起来像「有三个客户但地图只画了一个」。
   * 现在：**进入城市视图（含切城市、清除城市）按当前已定位点 fit**；
   * 可见集合（KPI/pipeline/搜索）变化时，若用户没手动动过相机也跟着 fit。
   */
  const lastCityRef = useRef(cityKey);
  useEffect(() => {
    if (size.width === 0 || size.height === 0) return;
    const cityChanged = lastCityRef.current !== cityKey;
    lastCityRef.current = cityKey;
    if (!city) {
      // 清除城市 → 全国视图，按国界 fit（不把城市视角的 zoom 带进全国视图）
      setCamera(fitCountry(size));
      return;
    }
    if (cityChanged) userMovedRef.current = false;
    if (userMovedRef.current) return; // 用户接管了相机：不抢镜头，屏外点由边缘折叠标记兜住
    const fit = fitToPoints(size, items);
    if (fit) setCamera(fit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cityKey, pointsSig, size.width, size.height]);

  /**
   * 容器尺寸变化后重新适配：固定 zoom 在 2560 宽屏会缩成一小块、在 390 会出界。
   * 全国视图按国界 fit；城市视图在用户没手动调过时按点 fit。
   */
  const lastSizeRef = useRef(size);
  useEffect(() => {
    const prev = lastSizeRef.current;
    lastSizeRef.current = size;
    if (size.width === 0 || size.height === 0) return;
    if (prev.width === size.width && prev.height === size.height) return;
    if (!city) {
      setCamera(fitCountry(size));
      return;
    }
    if (userMovedRef.current) return;
    const fit = fitToPoints(size, items);
    if (fit) setCamera(fit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height]);

  // ---------- 指针交互：拖拽平移 / 滚轮与双击缩放 ----------
  const dragRef = useRef<{ startX: number; startY: number; from: MapCamera; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  /**
   * pointerdown 只记录起点，**不在这里 setPointerCapture**。
   *
   * 1.7.18 的阻断缺陷（B1）：原来一按下就 `svg.setPointerCapture(pointerId)`，
   * 指针被重定向到 `<svg>`，随后的 `click` 目标也是 `<svg>` —— 标记 `<g>` 上的
   * onSelect 永远不执行，反而命中 svg 的 onClick 把选中清空。
   * 脚本派发 DOM `click`（不经指针）因此能过，真实鼠标却点不开卡片。
   *
   * 现在的分工：
   * - 按下落在标记上 → 根本不启动平移（否则拖动阈值一到就吞掉这次 click）；
   * - 位移超过阈值、**确认进入拖拽**时才捕获指针（拖到画布外仍能收到 pointermove）；
   * - pointerup 释放捕获；拖拽后的那次 click 由 `suppressClickRef` 吃掉，不当成「点空白」。
   */
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>): void => {
    if (e.button !== 0) return;
    /**
     * 新的一次交互先把「拖拽后的 click 抑制」清掉。
     *
     * 抑制标记只在同一次手势内有效（pointerup 置位 → 紧随其后的 click 消费）。
     * 如果那次拖拽因为任何原因没派发 click（浏览器差异 / 指针在画布外抬起），
     * 标记会一直留到下一次点击，把「点标记」当空白吞掉 —— 判据是「本次手势起点」，
     * 所以在这里清零，而不是指望每次都有 click 来复位。
     */
    suppressClickRef.current = false;
    const target = e.target as Element | null;
    if (target?.closest?.('[data-point-id]')) return;
    dragRef.current = { startX: e.clientX, startY: e.clientY, from: cameraRef.current, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>): void => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) <= DRAG_THRESHOLD) return; // 阈值内仍可能是「点击」
      drag.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    setCamera(panCamera(drag.from, dx, dy));
  };
  const endDrag = (e: React.PointerEvent<SVGSVGElement>): void => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!drag.moved) return; // 没位移 = 一次普通点击，交给 click 处理
    userMovedRef.current = true; // 手动平移：接管相机
    callbacksRef.current.onUserMove?.();
    suppressClickRef.current = true; // 拖拽后浏览器补发的 click 不能当作「点空白」关卡片
  };

  // 滚轮必须用原生监听（passive: false）：React 的 onWheel 是 passive，preventDefault 无效，
  // 缩放时整页会跟着滚 —— 这是自研 2D 地图最典型的手感 bug。
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      userMovedRef.current = true; // 手动缩放：接管相机
      callbacksRef.current.onUserMove?.();
      const rect = el.getBoundingClientRect();
      const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const delta = -e.deltaY * 0.0022;
      const viewport = { width: rect.width, height: rect.height };
      setCamera((prev) => zoomCameraAt(prev, prev.zoom + delta, anchor, viewport));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const zoomBy = (step: number): void => {
    if (size.width === 0) return;
    userMovedRef.current = true; // 手动缩放：接管相机
    callbacksRef.current.onUserMove?.();
    const anchor = { x: size.width / 2, y: size.height / 2 };
    setCamera((prev) => zoomCameraAt(prev, prev.zoom + step, anchor, size));
  };

  const onClick = (e: React.MouseEvent<SVGSVGElement>): void => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const point = unprojectPoint(e.clientX - rect.left, e.clientY - rect.top, camera, size);
    if (pickMode) onPick?.({ longitude: point.lng, latitude: point.lat });
    else onSelect(null);
  };

  // ---------- 几何 ----------
  const outline = useMemo(outlinePath, []);

  const tenDash = useMemo(tenDashPath, []);
  const world = worldSizeOf(camera.zoom);
  const [centerX, centerY] = unitOf(camera.lng, camera.lat);
  const offsetX = size.width / 2 - centerX * world;
  const offsetY = size.height / 2 - centerY * world;

  const toScreen = useCallback(
    (lng: number, lat: number): [number, number] => {
      const p = projectPoint(lng, lat, camera, size);
      return [p.x, p.y];
    },
    [camera, size],
  );

  /**
   * 多边形集合 → 屏幕 SVG path（覆盖圈 / 城市轮廓 / 小区高亮共用，只投影视口附近的形状）。
   * 必须放在 `toScreen` 之后：useMemo 回调在渲染时立即执行，放在前面会撞上 const 的暂时性死区。
   */
  const pathOfPolygons = (fc: GeoCollection | null, margin: number): string => {
    if (!fc || size.width === 0) return '';
    const parts: string[] = [];
    for (const rings of polygonsOf(fc)) {
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i += 1) {
          const [x, y] = toScreen(ring[i][0], ring[i][1]);
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          if (x < -margin || y < -margin || x > size.width + margin || y > size.height + margin) continue;
          parts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
        }
        parts.push('Z');
      }
    }
    return parts.join('');
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const coveragePath = useMemo(() => pathOfPolygons(city ? coverage : null, 400), [city, coverage, camera, size]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const boundaryPath = useMemo(() => pathOfPolygons(city ? cityBoundary : null, 4000), [city, cityBoundary, camera, size]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const focusPath = useMemo(() => pathOfPolygons(city ? focusAreas : null, 200), [city, focusAreas, camera, size]);

  /** 国家视图标签：窄屏只留必显行政区划（与 3D 同一套规则） */
  const countryLabels = useMemo(() => {
    if (city || size.width === 0) return [];
    const specs: MapLabelSpec[] = size.width < 640 ? COUNTRY_LABEL_SPECS.filter((s) => s.priority <= 4) : COUNTRY_LABEL_SPECS;
    return layoutMapLabels(toScreen, specs, { width: size.width, height: size.height, zoom: camera.zoom });
  }, [city, size.width, size.height, camera.zoom, toScreen]);

  /**
   * 标记 + 名称（1.7.18）。
   *
   * 两条硬规则：
   * 1. **不静默丢点**：视口外的点折到最近边缘继续画、继续可点（`edge: true`）。
   *    选折叠而不是「再 fit 一次」，是因为 fit 之后仍可能出界（用户手动缩到街区级、
   *    或某个点离其余点几百公里），每次都自动 fit 就等于抢镜头，与「用户手动后不抢」冲突。
   *    折叠点仍带 `data-point-id`，所以「地图上的点」与「列表里的行」永远同数。
   * 2. **名称不越界**：贴近右缘时翻到圆点左侧，否则 390 上会被裁掉（1.7.17 验收项）。
   */
  const markers = useMemo(() => {
    if (size.width === 0) return [];
    const placedBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];
    const showNames = items.length <= 14;
    /**
     * 同城点散开（1.7.19）：先算投影，再把互相重合的点错开。
     *
     * 全国视图下一个城市只占 1–2 像素，同城客户完全重合 —— 后画的盖住先画的，
     * 结果是「KPI 说 3 位，地图上只有 1 个」，被盖住的点连真实鼠标都点不到。
     * 散开只在屏幕坐标上做，**不合并、不丢弃**，点数与筛选结果永远相等。
     */
    const projected = items.map((item) => {
      const [x, y] = toScreen(item.longitude, item.latitude);
      return { id: item.pointId, x, y };
    });
    /**
     * 错位口径与 3D 一致：全国视图错开 30px；城市视图缩略尺度保留真实坐标（不错位），
     * 放大到街区级（zoom ≥ 12.5）后用 14px 小半径把同小区重合的点分开。
     */
    const noSpread = projected.map((p) => ({ ...p, groupSize: 1, spread: false, offsetX: 0, offsetY: 0 }));
    const spread = city
      ? (camera.zoom >= 12.5 ? spreadOverlaps(projected, 14) : noSpread)
      : spreadOverlaps(projected);
    return items.map((item, i) => {
      const rawX = spread[i].x;
      const rawY = spread[i].y;
      const inView =
        rawX >= -EDGE_MARGIN && rawX <= size.width + EDGE_MARGIN && rawY >= -EDGE_MARGIN && rawY <= size.height + EDGE_MARGIN;
      const x = inView ? rawX : Math.min(size.width - EDGE_INSET, Math.max(EDGE_INSET, rawX));
      const y = inView ? rawY : Math.min(size.height - EDGE_INSET, Math.max(EDGE_INSET, rawY));
      const selected = item.pointId === selectedId;
      const w = labelWidth(item.customerName);
      /**
       * 名称摆放（1.7.19）：散开组里的点把名称**朝组外**放。
       *
       * 原先一律「点在左、名在右」，三个 30px 间距的点挤在 326 宽的画布上时，
       * 后两个名称必然互相压住，第三个只能被隐藏（实测 390 只显示 2 个名字）。
       * 现在按点在组内的相对位置决定方向：上方的点标在上方、左边的点标在左边、
       * 右边的点标在右边，并夹在画布内（不裁切）—— 三个名字都放得下。
       */
      const sp = spread[i];
      const outward: 'above' | 'left' | 'right' | null =
        sp.groupSize > 1
          ? (sp.offsetY < -4 ? 'above' : sp.offsetX < 0 ? 'left' : 'right')
          : null;
      let labelSide: 'right' | 'left' | 'above' = outward ?? (x + 10 + w <= size.width - 4 ? 'right' : 'left');
      let labelX = 0;
      let labelY = 0;
      let boxX = 0;
      let boxY = 0;
      if (labelSide === 'above') {
        // 上方居中：夹在画布内，绝不裁切
        const cx = Math.min(size.width - 4 - w / 2, Math.max(4 + w / 2, x));
        boxX = cx - w / 2;
        boxY = Math.max(0, y - 14 - 8);
        labelX = cx;
        labelY = boxY + 8;
      } else {
        if (labelSide === 'right' && x + 10 + w > size.width - 4) labelSide = 'left';
        if (labelSide === 'left' && x - 10 - w < 4) labelSide = 'right';
        boxX = labelSide === 'right'
          ? Math.min(x + 10, size.width - 4 - w)
          : Math.max(4, x - 10 - w);
        boxY = Math.min(size.height - 16, Math.max(0, y - 9));
        labelX = labelSide === 'right' ? boxX : boxX + w;
        labelY = boxY + 12;
      }
      let showLabel = selected || showNames;
      if (showLabel) {
        const box = { x: boxX, y: boxY, w, h: 16 };
        const collides = placedBoxes.some(
          (b) => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h,
        );
        if (collides && !selected) showLabel = false;
        else placedBoxes.push(box);
      }
      return { item, x, y, edge: !inView, selected, showLabel, labelSide, labelX, labelY };
    });
  }, [items, selectedId, size.width, size.height, toScreen]);

  const storeScreen = city ? toScreen(city.lng, city.lat) : null;
  const cursor = pickMode ? 'crosshair' : dragRef.current ? 'grabbing' : 'grab';

  return (
    <div
      ref={wrapRef}
      className="warroom-map-canvas warroom-map-2d"
      data-testid="warroom-map-2d"
      style={{ background: colors.ocean }}
    >
      {size.width > 0 ? (
        <svg
          width={size.width}
          height={size.height}
          role="img"
          aria-label={`2D 客户地图（${city ? city.name : '全国'}）`}
          style={{ display: 'block', cursor, touchAction: 'none' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onClick={onClick}
          onDoubleClick={() => zoomBy(0.8)}
        >
          {/* 城市视图的街网格：只是「这是城市尺度」的视觉提示，不假装是真实路网 */}
          {city ? (
            <g stroke={colors.street} strokeWidth={1} shapeRendering="crispEdges">
              {Array.from({ length: Math.ceil(size.height / 56) + 1 }, (_, i) => (
                <line key={`h${i}`} x1={0} y1={i * 56} x2={size.width} y2={i * 56} />
              ))}
              {Array.from({ length: Math.ceil(size.width / 56) + 1 }, (_, i) => (
                <line key={`v${i}`} x1={i * 56} y1={0} x2={i * 56} y2={size.height} />
              ))}
            </g>
          ) : null}

          {/* 中国轮廓 + 十段线：单位世界坐标，靠 transform 缩放（只算一次 path） */}
          {!city ? (
            <g transform={`translate(${offsetX} ${offsetY}) scale(${world})`}>
              <path
                d={outline}
                fill={colors.land}
                stroke={colors.landSide}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
                fillRule="evenodd"
              />
              <path
                d={tenDash}
                fill="none"
                stroke={theme === 'dark' ? '#8A93C9' : '#3F4AB5'}
                strokeWidth={1.5}
                strokeOpacity={0.75}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ) : null}

          {/* 城市覆盖圈（1.8.2）：以门店城市中心为圆心的虚线圆，包住整个市域轮廓 */}
          {city && coveragePath ? (
            <path
              d={coveragePath}
              fill={theme === 'dark' ? '#A9B4FF' : '#3F4AB5'}
              fillOpacity={0.03}
              stroke={theme === 'dark' ? '#A9B4FF' : '#3F4AB5'}
              strokeOpacity={0.6}
              strokeWidth={1.6}
              strokeDasharray="6 4"
              fillRule="evenodd"
            />
          ) : null}

          {/* 城市轮廓（1.8.1）：真实边界多边形，品牌色描边 + 淡填充 */}
          {city && boundaryPath ? (
            <g>
              <path
                d={boundaryPath}
                fill={theme === 'dark' ? '#A9B4FF' : '#3F4AB5'}
                fillOpacity={0.05}
                stroke={theme === 'dark' ? '#A9B4FF' : '#3F4AB5'}
                strokeWidth={2}
                strokeOpacity={0.9}
                fillRule="evenodd"
              />
            </g>
          ) : null}

          {/* 搜到的小区高亮（1.8.1） */}
          {city && focusPath ? (
            <path
              d={focusPath}
              fill={theme === 'dark' ? '#A9B4FF' : '#3F4AB5'}
              fillOpacity={0.2}
              stroke={theme === 'dark' ? '#A9B4FF' : '#3F4AB5'}
              strokeWidth={1.8}
              fillRule="evenodd"
            />
          ) : null}

          {/* 城市中心 + 门店脉冲（3D 用 DOM 标记，这里用 SVG，同一套视觉语言） */}
          {storeScreen && city ? (
            <g>
              <circle
                cx={storeScreen[0]}
                cy={storeScreen[1]}
                r={26}
                fill={colors.pulse}
                className={reducedMotion ? undefined : 'warroom-store-2d-pulse'}
              />
              <circle cx={storeScreen[0]} cy={storeScreen[1]} r={6} fill="#3F4AB5" stroke="#FFFFFF" strokeWidth={2} />
              <title>{`门店位置：${city.name}`}</title>
            </g>
          ) : null}

          {/* 国家视图标签（含台湾省 / 香港 / 澳门 / 海南省 / 南海诸岛） */}
          {countryLabels.map((label) => {
            const [ax, ay] = toScreen(label.lng, label.lat);
            const anchorVisible = ax >= 0 && ax <= size.width && ay >= 0 && ay <= size.height;
            if (!anchorVisible) return null;
            const [dx, dy] = label.offset;
            return (
              <g key={label.key}>
                {label.leader ? (
                  <line
                    x1={ax}
                    y1={ay}
                    x2={ax + dx}
                    y2={ay + dy}
                    stroke={colors.label}
                    strokeWidth={0.8}
                    strokeDasharray="2 2"
                    strokeOpacity={0.45}
                  />
                ) : null}
                <text
                  x={ax + dx}
                  y={ay + dy}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={label.minor ? 9.5 : 12}
                  fill={colors.label}
                  stroke={colors.labelHalo}
                  strokeWidth={2.4}
                  paintOrder="stroke"
                  style={{ userSelect: 'none' }}
                >
                  {label.name}
                </text>
              </g>
            );
          })}

          {/* 客户标记：阶段着色 + 名称 + 键盘可达（点选行为与 3D 完全一致） */}
          {markers.map(({ item, x, y, edge, selected, showLabel, labelSide, labelX, labelY }) => {
            const stage = stageOf(item);
            const radius = selected ? 8 : 6;
            return (
              <g
                key={item.pointId}
                data-point-id={item.pointId}
                data-edge={edge ? '1' : undefined}
                role="button"
                tabIndex={0}
                aria-label={`${item.customerName}（${JOURNEY_LABELS[stage]}${edge ? '，在视野外，已折叠到边缘' : ''}）`}
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                    return;
                  }
                  onSelect(item);
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  onSelect(item);
                }}
              >
                <title>{`${item.customerName} · ${JOURNEY_LABELS[stage]}${edge ? '（在视野外，已折叠到边缘）' : ''}`}</title>
                {/*
                  透明扩大命中区：圆点只有 6px，真实鼠标/手指很难精确点中；
                  它同时让「按下点在这块区域」也走标记分支（不启动平移，click 不被吞）。
                */}
                <circle cx={x} cy={y} r={selected ? 16 : 13} fill="transparent" />
                {selected ? (
                  <circle cx={x} cy={y} r={14} fill="none" stroke={theme === 'dark' ? '#FFFFFF' : '#121214'} strokeWidth={2} strokeOpacity={0.75} />
                ) : null}
                {edge ? (
                  // 折叠标记：空心虚线环 + 实心内点，明确「这个客户在视野外」
                  <>
                    <circle cx={x} cy={y} r={7} fill={colors.ocean} stroke={STAGE_COLORS[stage]} strokeWidth={2} strokeDasharray="2 2" />
                    <circle cx={x} cy={y} r={2.5} fill={STAGE_COLORS[stage]} />
                  </>
                ) : (
                  <circle cx={x} cy={y} r={radius} fill={STAGE_COLORS[stage]} stroke={theme === 'dark' ? '#0B0C10' : '#FFFFFF'} strokeWidth={2} />
                )}
                {showLabel ? (
                  <text
                    x={labelX}
                    y={labelY}
                    textAnchor={labelSide === 'right' || labelSide === 'left' ? (labelSide === 'right' ? 'start' : 'end') : 'middle'}
                    fontSize={11}
                    fill={colors.label}
                    stroke={colors.labelHalo}
                    strokeWidth={2.4}
                    paintOrder="stroke"
                    style={{ userSelect: 'none', pointerEvents: 'none' }}
                  >
                    {item.customerName}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      ) : null}

      {/* 门店雷达扫描（1.8.2）：与 3D 同一套 CSS，定位在门店屏幕坐标上 */}
      {city && storeScreen && size.width > 0 ? (
        <div
          className={reducedMotion ? 'warroom-store-radar warroom-2d-radar no-sweep' : 'warroom-store-radar warroom-2d-radar'}
          style={{ left: storeScreen[0], top: storeScreen[1] }}
          aria-hidden="true"
        >
          <span className="warroom-store-radar-sweep" />
          <span className="warroom-store-radar-ring" />
        </div>
      ) : null}

      {/* 缩放控件：390 上没有滚轮，必须给按钮 */}
      <div className="warroom-map-2d-controls">
        <button type="button" aria-label="放大" onClick={() => zoomBy(0.7)}>＋</button>
        <button type="button" aria-label="缩小" onClick={() => zoomBy(-0.7)}>－</button>
      </div>
      {!city ? (
        <div className="warroom-map-2d-hint">全国视图 · 可拖动平移、滚轮或按钮缩放</div>
      ) : null}
    </div>
  );
}
