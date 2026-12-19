/**
 * 地图标签布局（1.7.13 修 B1）。
 *
 * 为什么不能再用固定像素偏移：港澳在国尺度上相距不到 5px，写死 `[46,-6]`
 * 相当于把「香港特别行政区」整体东移约 7.7°（实测 5.97 px/度时 46px≈7.7°），
 * 正好压到台湾岛上；澳门写死 `[-52,10]` 则被甩到广西/云南上空。
 *
 * 这里的做法是**按当前投影算**：标签先取真实经纬度在屏幕上的像素位置，
 * 再按「优先级 + 候选位置 + 碰撞检测」摆放文字框 ——
 * 国尺度挤不下时向下/向上错开并用引线连回真实位置，
 * 放大到区域尺度后同一套逻辑自然算出 0 位移，标签回到各自所在地。
 *
 * 纯函数、不依赖 MapLibre：投影函数由调用方传入（浏览器传 `map.project`，
 * 自检脚本传等价的墨卡托投影），保证「布局算法」本身可离线验算。
 */

export interface MapLabelSpec {
  key: string;
  name: string;
  lng: number;
  lat: number;
  /** 越小越先占位：必显要素（台湾省 / 港澳 / 海南省）先落位，城市名让位 */
  priority: number;
  minor?: boolean;
}

export interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedLabel extends MapLabelSpec {
  /** 相对真实坐标的像素位移（MapLibre Marker 的 offset，锚点为 center） */
  offset: [number, number];
  /** 文字框（屏幕像素，左上角） */
  box: LabelBox;
  /** 位移过大时用引线连回真实坐标，避免「字跑得离岛太远」 */
  leader: boolean;
}

export interface LayoutViewport {
  width: number;
  height: number;
  /** 当前缩放级别：区域尺度（≥7）时中心已拉开，标签自然回到 0 位移 */
  zoom: number;
}

/**
 * 国家视图的定位标签（3D 与 2D 降级共用同一份规格）。
 *
 * 用词按官方口径：台湾省 / 香港特别行政区 / 澳门特别行政区 / 海南省 / 南海诸岛，
 * 不写「地区」「国家」这类模糊措辞。
 *
 * **不写固定像素偏移**：国尺度上港澳相距不到 5px，写死偏移会把香港标签
 * 整体推到台湾岛上（1.7.13 审查 B1）。这里只给真实经纬度与优先级，
 * 具体摆位由本文件的 `layoutMapLabels` 按当前投影算，挤不下时错开并用引线连回原位。
 */
export const COUNTRY_LABEL_SPECS: MapLabelSpec[] = [
  { key: 'taiwan', name: '台湾省', lng: 121.0, lat: 23.7, priority: 0 },
  { key: 'hongkong', name: '香港特别行政区', lng: 114.1694, lat: 22.3193, priority: 1, minor: true },
  { key: 'macao', name: '澳门特别行政区', lng: 113.5439, lat: 22.1987, priority: 2, minor: true },
  { key: 'hainan', name: '海南省', lng: 109.8, lat: 19.2, priority: 3 },
  { key: 'south-sea', name: '南海诸岛', lng: 112.0, lat: 7.6, priority: 4, minor: true },
  { key: 'beijing', name: '北京', lng: 116.4074, lat: 39.9042, priority: 10 },
  { key: 'shanghai', name: '上海', lng: 121.4737, lat: 31.2304, priority: 10 },
  { key: 'guangzhou', name: '广州', lng: 113.2644, lat: 23.1291, priority: 10 },
  { key: 'chengdu', name: '成都', lng: 104.0665, lat: 30.5723, priority: 10 },
  { key: 'wuhan', name: '武汉', lng: 114.3054, lat: 30.5931, priority: 10 },
  { key: 'xian', name: '西安', lng: 108.9398, lat: 34.3416, priority: 10 },
  { key: 'shenyang', name: '沈阳', lng: 123.4315, lat: 41.8057, priority: 10 },
  { key: 'urumqi', name: '乌鲁木齐', lng: 87.6168, lat: 43.8256, priority: 10 },
  { key: 'lhasa', name: '拉萨', lng: 91.1409, lat: 29.6456, priority: 10 },
];

/** 与 styles.css 的 `.warroom-city-label` / `--minor` 对齐 */
const FONT_SIZE = 12;
const MINOR_FONT_SIZE = 9.5;
const BOX_PADDING_X = 3;
const BOX_PADDING_Y = 2;
/** 文字框之间至少留的间距 */
const GAP = 4;
/** 文字框离画布边缘的最小距离 */
const VIEWPORT_MARGIN = 4;

/** 估算文字框：中日韩字符按 1 个字宽，其余按 0.56 个字宽（不依赖 DOM 测量，离线也算得出） */
export function estimateLabelBox(name: string, minor = false): { w: number; h: number } {
  const size = minor ? MINOR_FONT_SIZE : FONT_SIZE;
  let units = 0;
  for (const ch of name) units += /[\u3400-\u9fff]/.test(ch) ? 1 : 0.56;
  return {
    w: Math.ceil(units * size) + BOX_PADDING_X * 2,
    h: Math.ceil(size + BOX_PADDING_Y * 2),
  };
}

/** 重叠面积（a 外扩 GAP：留白也算冲突，文字框才不会贴在一起） */
function overlapArea(a: LabelBox, b: LabelBox): number {
  const w = Math.min(a.x + a.w + GAP, b.x + b.w) - Math.max(a.x - GAP, b.x);
  const h = Math.min(a.y + a.h + GAP, b.y + b.h) - Math.max(a.y - GAP, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function outsideScore(box: LabelBox, view: LayoutViewport): number {
  let score = 0;
  if (box.x < VIEWPORT_MARGIN) score += VIEWPORT_MARGIN - box.x;
  if (box.y < VIEWPORT_MARGIN) score += VIEWPORT_MARGIN - box.y;
  if (box.x + box.w > view.width - VIEWPORT_MARGIN) score += box.x + box.w - (view.width - VIEWPORT_MARGIN);
  if (box.y + box.h > view.height - VIEWPORT_MARGIN) score += box.y + box.h - (view.height - VIEWPORT_MARGIN);
  return score;
}

/**
 * 候选位移，按「离真实坐标从近到远」排序。
 *
 * 前两个是常规的「点上方 / 点下方」，也是绝大多数标签最终使用的位置；
 * 后面的环形与纵向候选只在密集处（港澳、珠三角）才用得上。
 * 所有候选都以真实坐标为中心：横向位移不会把文字带到别的省上空太远。
 */
function candidatesFor(box: { w: number; h: number }, zoom: number): Array<[number, number]> {
  // 区域尺度（放大后）点间距足够，只保留常规位置，避免无意义的偏移
  if (zoom >= 7) return [[0, -18], [0, 16], [0, -18 - box.h - 8], [0, 16 + box.h + 8]];
  return [
    [0, -18],
    [0, 16],
    [0, -18 - box.h - 8],
    [0, 16 + box.h + 8],
    [box.w / 2 + 12, -6],
    [-box.w / 2 - 12, -6],
    [box.w / 2 + 12, -24],
    [-box.w / 2 - 12, -24],
    [box.w / 2 + 12, 22],
    [-box.w / 2 - 12, 22],
    [0, -34 - box.h],
    [0, 32 + box.h],
  ];
}

/** 位移超过这个范围就画引线：近距错位读起来仍像「就地标注」，远距才需要连线 */
function needsLeader(dx: number, dy: number): boolean {
  return Math.abs(dx) > 1 || dy < -26 || dy > 26;
}

/**
 * 计算全部标签的摆放。
 *
 * 顺序即优先级：必显要素先落位，城市名后落位并为它们让路。
 * 找不到无冲突位置时选「重叠面积最小 + 出界最少」的候选，保证标签一定画出来
 * （宁可轻微压字，也不能让行政区划标签消失）。
 */
export function layoutMapLabels(
  project: (lng: number, lat: number) => [number, number],
  labels: MapLabelSpec[],
  view: LayoutViewport,
): PlacedLabel[] {
  const ordered = [...labels].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  const placed: PlacedLabel[] = [];

  for (const label of ordered) {
    const [px, py] = project(label.lng, label.lat);
    const size = estimateLabelBox(label.name, label.minor);
    /**
     * 锚点本身在画布外时不做「出界惩罚」：放大到城市级别时，
     * 画布外的城市标签本来就不该为了「少出界几像素」被挪动，
     * 否则同一份规格在不同视口下会得到不同的偏移量。
     */
    const anchorVisible = px >= 0 && px <= view.width && py >= 0 && py <= view.height;
    let best: { dx: number; dy: number; box: LabelBox; cost: number } | null = null;

    for (const [dx, dy] of candidatesFor(size, view.zoom)) {
      const box: LabelBox = { x: px + dx - size.w / 2, y: py + dy - size.h / 2, w: size.w, h: size.h };
      const collisions = placed.reduce((sum, p) => sum + overlapArea(box, p.box), 0);
      const cost = collisions * 100
        + (anchorVisible ? outsideScore(box, view) * 10 : 0)
        + Math.abs(dx) * 0.2
        + Math.abs(dy + 18) * 0.05;
      if (!best || cost < best.cost) best = { dx, dy, box, cost };
      if (collisions === 0 && (!anchorVisible || outsideScore(box, view) === 0)) break;
    }

    const pick = best as { dx: number; dy: number; box: LabelBox; cost: number };
    placed.push({
      ...label,
      offset: [pick.dx, pick.dy],
      box: pick.box,
      leader: needsLeader(pick.dx, pick.dy) && Math.abs(pick.dx) + Math.abs(pick.dy + 18) > 10,
    });
  }
  return placed;
}
