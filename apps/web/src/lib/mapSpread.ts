/**
 * 同城点散开（1.7.19）。
 *
 * 为什么需要：全国视图下整座城市只占 1–2 像素，同城客户在屏幕上**完全重合**
 * （实测 3 个点的像素距离 0–1px）。MapLibre 的聚合把它们收成一个圈、SVG 2D 则
 * 后画的盖住先画的 —— 两种表现都是「KPI 说 3 位，地图上只看见 1 个」，
 * 且被盖住的点连真实鼠标都点不到。
 *
 * 口径：**不合并、只错位**。每个客户始终有自己的标记与命中区，
 * 因此「地图上的点数」永远等于「筛选后的客户数」，与 KPI / 列表同数。
 * 与聚合的区别就在这里 —— 聚合是把 N 个点换成一个圈，数字对得上但点少了一个。
 *
 * 实现是纯函数（输入屏幕坐标，输出错位后的屏幕坐标），3D 与 2D 两条渲染路径共用：
 * 3D 把错位后的屏幕坐标反投影回经纬度再交给 MapLibre，2D 直接画到 SVG 上。
 */

export interface SpreadInput {
  /** 稳定标识（客户点位 id），只用于回传时对齐，不参与布局计算 */
  id: string;
  /** 屏幕坐标（相对地图画布左上角，像素） */
  x: number;
  y: number;
}

export interface SpreadPoint extends SpreadInput {
  /** 该点所属的重叠组大小；1 表示没有与任何点重叠 */
  groupSize: number;
  /** 是否被错位过（groupSize > 1） */
  spread: boolean;
  /**
   * 相对**组中心**的位移（未错位的点与单点都是 0）。
   *
   * 调用方靠它判断「这个点摆在组里的哪个方向」——2D 的名称标签据此朝外放
   * （上方的点标在上方、左边的点标在左边），三个标签才都放得下、互不压字。
   */
  offsetX: number;
  offsetY: number;
}

/**
 * 两个标记之间的最小像素间距。
 *
 * 取值依据：3D 标记半径 7px（直径 14）、2D 圆点半径 6 ~ 8px、名称文字另算。
 * 30px 让相邻两个点之间留出 16px 空隙 —— 既不会误点到邻居，
 * 又能在 390 宽（实测画布最小 326×300）上把 3 个点摆得下。
 */
export const SPREAD_MIN_GAP = 30;

/** 第一圈最多放几个：6 个点时正六边形的弦长正好等于 SPREAD_MIN_GAP */
const FIRST_RING_CAPACITY = 6;

/**
 * 把屏幕距离小于 `minGap` 的点错开到环形上。
 *
 * 规则：
 * - 单点不动（不能因为「附近没有别人」也被挪走）；
 * - 互相重叠的点按**传递闭包**分组（A 近 B、B 近 C，即使 A 不近 C 也算一组），
 *   组的几何中心保持不动，成员均匀摆在以中心为圆心的圆环上；
 * - 第一圈半径按成员数解出「弦长 = minGap」，成员多于 6 个时再往外加一圈，
 *   外圈半径固定为 minGap 的整数倍，保证内外圈之间也不小于 minGap；
 * - 输出顺序与输入一致（调用方靠下标对齐），布局只依赖入参，同样输入必得同样结果。
 */
export function spreadOverlaps(points: SpreadInput[], minGap = SPREAD_MIN_GAP): SpreadPoint[] {
  const n = points.length;
  if (n === 0) return [];
  const parent = points.map((_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    // 路径压缩：多次 find 后保持近似常数
    let cur = i;
    while (parent[cur] !== cur) {
      const next = parent[cur];
      parent[cur] = root;
      cur = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const gap = Math.max(1, minGap);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const dx = points[i].x - points[j].x;
      const dy = points[i].y - points[j].y;
      // 平方比较，省掉每个点对的 sqrt
      if (dx * dx + dy * dy < gap * gap) union(i, j);
    }
  }

  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i += 1) {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(i);
    else groups.set(root, [i]);
  }

  const out: SpreadPoint[] = points.map((p) => ({ ...p, groupSize: 1, spread: false, offsetX: 0, offsetY: 0 }));
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const cx = members.reduce((sum, i) => sum + points[i].x, 0) / members.length;
    const cy = members.reduce((sum, i) => sum + points[i].y, 0) / members.length;
    let cursor = 0;
    let ring = 1;
    while (cursor < members.length) {
      const remaining = members.length - cursor;
      const capacity = FIRST_RING_CAPACITY * ring;
      const count = Math.min(capacity, remaining);
      /**
       * 第一圈半径解「弦长 = gap」：r = gap / (2 sin(π/count))。
       * 只有 2 个点时弦长退化成直径，r = gap/2；再往上半径会收敛到 gap 附近。
       * 第二圈起用固定半径 gap × (ring + 1)：比「弦长解」更靠外，
       * 保证内外圈的点之间也留得下 gap。
       */
      const radius = ring === 1
        ? (count > 1 ? gap / (2 * Math.sin(Math.PI / count)) : gap)
        : gap * (ring + 1);
      for (let k = 0; k < count; k += 1) {
        const index = members[cursor + k];
        // 从正上方开始顺时针摆：第一个点落在圆心上方，视觉上不遮住原位置
        const angle = -Math.PI / 2 + (2 * Math.PI * k) / count;
        out[index] = {
          id: points[index].id,
          x: cx + radius * Math.cos(angle),
          y: cy + radius * Math.sin(angle),
          groupSize: members.length,
          spread: true,
          offsetX: radius * Math.cos(angle),
          offsetY: radius * Math.sin(angle),
        };
      }
      cursor += count;
      ring += 1;
    }
  }
  return out;
}

/** 组内任意两点是否都不小于 minGap（自检用：回归脚本与浏览器验收共用同一判据） */
export function spreadRespectsGap(points: SpreadPoint[], minGap = SPREAD_MIN_GAP): boolean {
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const dx = points[i].x - points[j].x;
      const dy = points[i].y - points[j].y;
      // 允许 0.5px 的浮点余量（同一个圆环上等分角度的解析解不带误差，但不做死断言）
      if (Math.hypot(dx, dy) < minGap - 0.5) return false;
    }
  }
  return true;
}
